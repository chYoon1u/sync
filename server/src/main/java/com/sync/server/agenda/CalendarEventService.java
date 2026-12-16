package com.sync.server.agenda;

import static com.sync.server.agenda.AgendaInput.require;

import com.sync.server.DbActor;
import com.sync.server.calendar.CalendarAccess;
import com.sync.server.realtime.AgendaNotifications;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class CalendarEventService {
    private static final RowMapper<CalendarEvent> ROW = (rs, row) -> {
        var deletedAt = rs.getObject("deleted_at", OffsetDateTime.class);
        return new CalendarEvent(
                rs.getObject("id", UUID.class), rs.getObject("calendar_id", UUID.class),
                rs.getString("title"), rs.getObject("event_date", LocalDate.class),
                rs.getString("start_text"), rs.getString("end_text"),
                rs.getString("description"), rs.getString("color"), rs.getInt("version"),
                deletedAt == null ? null : deletedAt.toInstant());
    };

    private static final String COLUMNS = """
            id, calendar_id, title, event_date, to_char(start_time, 'HH24:MI') AS start_text,
            to_char(end_time, 'HH24:MI') AS end_text, description, color, version, deleted_at
            """;

    // PostgreSQL rechecks this predicate after waiting for another writer on the same row.
    private static final String MATCH_VERSION = """
            WHERE id = ? AND (owner_id = ? OR calendar_id = ?)
              AND version = ? AND deleted_at IS NULL RETURNING
            """;

    private final JdbcTemplate jdbc;
    private final CalendarAccess access;
    private final AgendaNotifications notifications;
    private final ChangeLog changeLog;

    CalendarEventService(JdbcTemplate jdbc, CalendarAccess access, AgendaNotifications notifications,
                         ChangeLog changeLog) {
        this.jdbc = jdbc;
        this.access = access;
        this.notifications = notifications;
        this.changeLog = changeLog;
    }

    @Transactional
    List<CalendarEvent> list(UUID userId, LocalDate from, LocalDate to) {
        DbActor.bind(jdbc, userId);
        return jdbc.query("SELECT " + COLUMNS + """
                FROM calendar_event e
                WHERE e.deleted_at IS NULL AND (e.owner_id = ? OR EXISTS (
                    SELECT 1 FROM calendar_member m WHERE m.calendar_id = e.calendar_id AND m.user_id = ?
                ))
                AND (?::date IS NULL OR e.event_date >= ?) AND (?::date IS NULL OR e.event_date <= ?)
                ORDER BY e.event_date, e.start_time NULLS FIRST, e.id
                """, ROW, userId, userId, from, from, to, to);
    }

    @Transactional
    List<EventRevision> revisions(UUID userId, UUID id) {
        DbActor.bind(jdbc, userId);
        // Prior private snapshots must never become visible to members after a move.
        var history = jdbc.query("""
                SELECT r.version, r.action, r.editor_id, public.sync_editor_name(r.event_id, r.version) AS display_name,
                       r.changed_at, r.title, r.event_date,
                       to_char(r.start_time, 'HH24:MI') AS start_text, to_char(r.end_time, 'HH24:MI') AS end_text,
                       r.description
                FROM event_revision r JOIN calendar_event e ON e.id = r.event_id
                WHERE e.id = ? AND r.calendar_id IS NOT DISTINCT FROM e.calendar_id
                  AND (e.owner_id = ? OR EXISTS (
                      SELECT 1 FROM calendar_member m WHERE m.calendar_id = e.calendar_id AND m.user_id = ?
                  ))
                ORDER BY r.version DESC
                """, (rs, row) -> new EventRevision(rs.getInt("version"), rs.getString("action"),
                rs.getObject("editor_id", UUID.class), rs.getString("display_name"),
                rs.getObject("changed_at", OffsetDateTime.class).toInstant(), rs.getString("title"),
                rs.getObject("event_date", LocalDate.class), rs.getString("start_text"),
                rs.getString("end_text"), rs.getString("description")), id, userId, userId);
        if (history.isEmpty()) throw missing();
        return history;
    }

    @Transactional
    CalendarEvent create(UUID userId, CalendarEvent.Input event) {
        return create(userId, event, null).orElseThrow();
    }

    @Transactional
    Optional<CalendarEvent> create(UUID userId, CalendarEvent.Input event, UUID changeId) {
        DbActor.bind(jdbc, userId);
        if (!changeLog.claim(userId, changeId, "EVENT_CREATE", event)) return Optional.empty();
        if (event.calendarId() != null) access.requireEditor(userId, event.calendarId());
        var value = validate(event);
        UUID id = changeId != null && event.id() != null ? event.id() : UUID.randomUUID();
        var result = jdbc.query("""
                INSERT INTO calendar_event (id, owner_id, calendar_id, title, event_date,
                    start_time, end_time, description, color)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING
                """ + COLUMNS, ROW, id, event.calendarId() == null ? userId : null,
                event.calendarId(), value.title(), value.date(), value.start(), value.end(),
                value.description(), value.color());
        if (result.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT, "이미 등록된 일정입니다.");
        var created = result.get(0);
        notifyChange(userId, created);
        return Optional.of(created);
    }

    @Transactional
    CalendarEvent update(UUID userId, UUID id, CalendarEvent.Input event) {
        return update(userId, id, event, null).orElseThrow();
    }

    private record Edit(UUID id, CalendarEvent.Input event) {}
    private record Removal(UUID id, Integer baseVersion) {}

    @Transactional
    Optional<CalendarEvent> update(UUID userId, UUID id, CalendarEvent.Input event, UUID changeId) {
        DbActor.bind(jdbc, userId);
        if (!changeLog.claim(userId, changeId, "EVENT_UPDATE", new Edit(id, event))) return Optional.empty();
        UUID source = requireWrite(userId, id);
        if (source != null && !source.equals(event.calendarId())) {
            // An older personal editor may have stayed open during a move to a shared calendar.
            // Only the already authorized editor can see the new scope, and cannot move it back.
            if (event.baseVersion() instanceof Integer base && base > 0) {
                var current = currentForEditor(userId, id);
                if (base < current.version()) throw new EventConflict(current);
            }
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "공유 일정의 소속은 변경할 수 없습니다.");
        }
        if (source == null && event.calendarId() != null) access.requireEditor(userId, event.calendarId());
        checkVersion(event.baseVersion());
        require(event.id() == null || id.equals(event.id()), "일정 ID가 일치하지 않습니다.");
        var value = validate(event);
        var result = jdbc.query("""
                UPDATE calendar_event SET owner_id = ?, calendar_id = ?, title = ?, event_date = ?,
                    start_time = ?, end_time = ?, description = ?, color = ?, version = version + 1
                """ + MATCH_VERSION + COLUMNS, ROW, event.calendarId() == null ? userId : null, event.calendarId(),
                value.title(), value.date(), value.start(), value.end(), value.description(), value.color(),
                id, userId, source, event.baseVersion());
        if (result.isEmpty()) throw new EventConflict(currentForEditor(userId, id));
        var updated = result.get(0);
        // On a move the personal owner is necessarily an editor in the destination.
        // The calendar notification already reaches all of that user's sessions.
        notifyChange(userId, updated);
        return Optional.of(updated);
    }

    @Transactional
    void delete(UUID userId, UUID id, Integer baseVersion) {
        delete(userId, id, baseVersion, null);
    }

    @Transactional
    void delete(UUID userId, UUID id, Integer baseVersion, UUID changeId) {
        DbActor.bind(jdbc, userId);
        if (!changeLog.claim(userId, changeId, "EVENT_DELETE", new Removal(id, baseVersion))) return;
        UUID source = requireWrite(userId, id);
        checkVersion(baseVersion);
        var result = jdbc.query("""
                UPDATE calendar_event SET deleted_at = clock_timestamp(), version = version + 1
                """ + MATCH_VERSION + COLUMNS, ROW, id, userId, source, baseVersion);
        if (result.isEmpty()) throw new EventConflict(currentForEditor(userId, id));
        notifyChange(userId, result.get(0));
    }

    private static void checkVersion(Number baseVersion) {
        require(baseVersion instanceof Integer version && version > 0, "일정의 기준 버전을 확인해 주세요.");
    }

    private CalendarEvent currentForEditor(UUID userId, UUID id) {
        // The event may have moved from personal to shared during this request.
        var current = jdbc.query("SELECT " + COLUMNS + """
                FROM calendar_event e WHERE e.id = ? AND (e.owner_id = ? OR EXISTS (
                    SELECT 1 FROM calendar_member m WHERE m.calendar_id = e.calendar_id
                      AND m.user_id = ? AND m.role IN ('OWNER', 'EDITOR')
                ))
                """, ROW, id, userId, userId);
        if (current.isEmpty()) throw missing();
        return current.get(0);
    }

    // V9 records the revision in the same statement, before a notification can be scheduled.
    private void notifyChange(UUID userId, CalendarEvent event) {
        if (event.calendarId() == null) notifications.user(userId);
        else notifications.calendar(event.calendarId());
    }

    // A personal row has no calendar ID. Authorize shared edits against the stored membership.
    private UUID requireWrite(UUID userId, UUID id) {
        List<UUID> source = jdbc.queryForList("""
                SELECT calendar_id FROM calendar_event WHERE id = ? AND (owner_id = ? OR calendar_id IS NOT NULL)
                """, UUID.class, id, userId);
        if (source.isEmpty()) throw missing();
        UUID calendarId = source.get(0);
        if (calendarId != null) access.requireEditor(userId, calendarId);
        return calendarId;
    }

    private record Values(String title, LocalDate date, LocalTime start, LocalTime end,
                          String description, String color) {}

    private static Values validate(CalendarEvent.Input event) {
        require(event.date() != null, "날짜를 선택해 주세요.");
        var start = AgendaInput.time(event.startTime());
        var end = AgendaInput.time(event.endTime());
        require(end == null || (start != null && end.isAfter(start)), "종료 시간은 시작 시간보다 늦어야 합니다.");
        return new Values(AgendaInput.title(event.title()), AgendaInput.date(event.date()), start, end,
                AgendaInput.text(event.description(), 10000), AgendaInput.text(event.color(), 64));
    }

    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "일정을 찾을 수 없습니다.");
    }
}
