package com.sync.server.agenda;

import static com.sync.server.agenda.AgendaInput.require;

import com.sync.server.DbActor;
import com.sync.server.calendar.CalendarAccess;
import com.sync.server.realtime.AgendaNotifications;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
class TodoService {
    private static final RowMapper<Todo> ROW = (rs, row) -> new Todo(
            rs.getObject("id", UUID.class), rs.getString("title"), rs.getBoolean("completed"),
            rs.getString("priority"), rs.getObject("due_date", LocalDate.class),
            rs.getString("due_time_text"), rs.getString("memo"), rs.getObject("routine_id", UUID.class),
            rs.getObject("series_id", UUID.class), rs.getObject("created_at", OffsetDateTime.class).toInstant(),
            rs.getObject("calendar_id", UUID.class), rs.getInt("version"), null);

    private static final String SELECT = """
            SELECT *, to_char(due_time, 'HH24:MI') AS due_time_text FROM todo t
            """;
    private static final String INSERT = """
            INSERT INTO todo (title, completed, priority, due_date, due_time, memo, routine_id, series_id,
                owner_id, calendar_id, id, version)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING
            """;
    private static final String UPDATE = """
            UPDATE todo SET title = ?, completed = ?, priority = ?, due_date = ?, due_time = ?,
                memo = ?, routine_id = ?, series_id = ?, owner_id = ?, calendar_id = ?, version = version + 1
            WHERE id = ? AND version = ?
            """;
    private static final String DELETE = "DELETE FROM todo WHERE id = ? AND version = ?";

    private final JdbcTemplate jdbc;
    private final CalendarAccess access;
    private final AgendaNotifications notifications;
    private final ChangeLog changeLog;

    TodoService(JdbcTemplate jdbc, CalendarAccess access, AgendaNotifications notifications, ChangeLog changeLog) {
        this.jdbc = jdbc;
        this.access = access;
        this.notifications = notifications;
        this.changeLog = changeLog;
    }

    @Transactional
    List<Todo> list(UUID userId, LocalDate from, LocalDate to) {
        DbActor.bind(jdbc, userId);
        return jdbc.query(SELECT + """
                WHERE (t.owner_id = ? OR EXISTS (
                    SELECT 1 FROM calendar_member m WHERE m.calendar_id = t.calendar_id AND m.user_id = ?
                ))
                AND (?::date IS NULL OR due_date >= ?) AND (?::date IS NULL OR due_date <= ?)
                ORDER BY sort_rank DESC, id
                """, ROW, userId, userId, from, from, to, to);
    }

    @Transactional
    Todo save(UUID userId, UUID id, Todo input) {
        DbActor.bind(jdbc, userId);
        if (id == null) {
            id = UUID.randomUUID();
            write(userId, new Changes(List.of(input.withId(id)), null, null, null, null));
        } else {
            require(input.id() == null || id.equals(input.id()), "할 일 ID가 일치하지 않습니다.");
            write(userId, new Changes(null, List.of(input.withId(id)), null, null, null));
        }
        return jdbc.queryForObject(SELECT + " WHERE id = ?", ROW, id);
    }

    @Transactional
    void delete(UUID userId, UUID id, Integer baseVersion) {
        DbActor.bind(jdbc, userId);
        var versions = new HashMap<UUID, Number>();
        versions.put(id, baseVersion);
        write(userId, new Changes(null, null, List.of(id), versions, null));
    }

    record Changes(List<Todo> created, List<Todo> updated, List<UUID> deleted,
                   Map<UUID, Number> deleteVersions, List<UUID> order) {
        Changes {
            if (created == null) created = List.of();
            if (updated == null) updated = List.of();
            if (deleted == null) deleted = List.of();
            if (deleteVersions == null) deleteVersions = Map.of();
            if (order == null) order = List.of();
        }
    }

    // One UI action (a period, routine or drag) may change many rows. Never replace a snapshot.
    @Transactional
    boolean apply(UUID userId, Changes changes, UUID changeId) {
        DbActor.bind(jdbc, userId);
        if (!changeLog.claim(userId, changeId, "TODO_BATCH", changes)) return false;
        write(userId, changes);
        return true;
    }

    private void write(UUID userId, Changes changes) {
        var ids = new HashSet<UUID>();
        var calendars = new TreeSet<UUID>();
        for (Todo item : changes.updated()) {
            require(item != null, "수정할 할 일을 확인해 주세요.");
            addId(ids, item.id());
            if (item.calendarId() != null) calendars.add(item.calendarId());
        }
        for (UUID id : changes.deleted()) addId(ids, id);
        var existingIds = Set.copyOf(ids);
        for (Todo item : changes.created()) {
            require(item != null, "등록할 할 일을 확인해 주세요.");
            addId(ids, item.id());
            if (item.calendarId() != null) calendars.add(item.calendarId());
        }
        var orderedIds = new HashSet<UUID>();
        for (UUID id : changes.order()) addId(orderedIds, id);
        var current = lockWritable(userId, existingIds, calendars, orderedIds);

        var created = new ArrayList<Object[]>();
        var updated = new ArrayList<Object[]>();
        var deleted = new ArrayList<Object[]>();
        // Later sequence numbers sort first, so insert the last list item first.
        for (int i = changes.created().size() - 1; i >= 0; i--) {
            created.add(fields(userId, changes.created().get(i), 1));
        }
        for (Todo item : changes.updated()) {
            Todo prior = current.get(item.id());
            checkVersion(prior, item.baseVersion());
            require(prior.routineId() == null || prior.routineId().equals(item.routineId()),
                    "루틴 연결을 변경할 수 없습니다.");
            if (prior.calendarId() != null && !prior.calendarId().equals(item.calendarId())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "공유 할 일의 소속은 변경할 수 없습니다.");
            }
            updated.add(fields(userId, item, prior.version()));
        }
        for (UUID id : changes.deleted()) {
            Todo prior = current.get(id);
            checkVersion(prior, changes.deleteVersions().get(id));
            deleted.add(new Object[]{id, prior.version()});
        }
        if (!created.isEmpty()) {
            for (int count : jdbc.batchUpdate(INSERT, created)) checkWrite(count, true);
        }
        if (!updated.isEmpty()) {
            for (int count : jdbc.batchUpdate(UPDATE, updated)) checkWrite(count, false);
        }
        if (!deleted.isEmpty()) {
            for (int count : jdbc.batchUpdate(DELETE, deleted)) checkWrite(count, false);
        }
        boolean changed = !ids.isEmpty();
        if (!changes.order().isEmpty()) {
            // A new item receives a positive identity. Unseen items keep their existing rank.
            int reordered = jdbc.update("""
                    UPDATE todo t SET sort_rank = -o.rank
                    FROM unnest(?::uuid[]) WITH ORDINALITY AS o(id, rank)
                    WHERE t.owner_id = ? AND t.id = o.id
                    """, new SqlArrayValue("uuid", changes.order().toArray()), userId);
            if (reordered > 0) changed = true;
        }
        // A mover is also a member of the destination. Its broadcast reaches all their sessions.
        if (!calendars.isEmpty()) calendars.forEach(notifications::calendar);
        else if (changed) notifications.user(userId);
    }

    private Map<UUID, Todo> lockWritable(UUID userId, Set<UUID> ids, Set<UUID> calendars, Set<UUID> order) {
        // Lock every source and destination membership before any todo row. This is also the
        // calendar deletion lock order. Access must be established before returning conflict data.
        if (!ids.isEmpty()) {
            var sources = jdbc.queryForList("""
                    SELECT calendar_id FROM todo WHERE id = ANY(?)
                        AND (owner_id = ? OR calendar_id IS NOT NULL)
                    """, UUID.class, new SqlArrayValue("uuid", ids.toArray()), userId);
            if (sources.size() != ids.size()) throw missing();
            for (UUID id : sources) if (id != null) calendars.add(id);
        }
        for (UUID calendar : calendars) access.requireEditor(userId, calendar);
        if (ids.isEmpty() && order.isEmpty()) return Map.of();

        // Competing batches lock in the same order. After a wait the version check sees the
        // committed row. Reordering never locks or changes a shared item on its own.
        var personalIds = new HashSet<>(ids);
        personalIds.addAll(order);
        var rows = jdbc.query(SELECT + """
                WHERE (owner_id = ? AND id = ANY(?)) OR (calendar_id = ANY(?) AND id = ANY(?))
                ORDER BY id FOR UPDATE
                """, ROW, userId, new SqlArrayValue("uuid", personalIds.toArray()),
                new SqlArrayValue("uuid", calendars.toArray()), new SqlArrayValue("uuid", ids.toArray()));
        var current = new HashMap<UUID, Todo>();
        for (Todo row : rows) current.put(row.id(), row);
        if (!current.keySet().containsAll(ids)) throw missing();
        return current;
    }

    static class Conflict extends RuntimeException {
        private final Todo current;

        Conflict(Todo current) {
            super("다른 변경 사항이 먼저 저장되었습니다. 최신 할 일을 확인해 주세요.");
            this.current = current;
        }

        Todo current() {
            return current;
        }
    }

    private static void checkVersion(Todo current, Number baseVersion) {
        require(baseVersion instanceof Integer version && version > 0, "할 일의 기준 버전을 확인해 주세요.");
        if (!current.version().equals(baseVersion)) throw new Conflict(current);
    }

    private static void addId(Set<UUID> seen, UUID id) {
        require(id != null && seen.add(id), "할 일 ID가 없거나 중복되었습니다.");
    }

    private static Object[] fields(UUID userId, Todo todo, int version) {
        require(todo.calendarId() == null || todo.routineId() == null, "루틴 할 일은 개인 목록에만 저장할 수 있습니다.");
        String priority = todo.priority() == null ? "medium" : todo.priority();
        require(Set.of("low", "medium", "high").contains(priority), "우선순위를 확인해 주세요.");
        return new Object[]{AgendaInput.title(todo.title()), todo.completed(), priority,
                AgendaInput.date(todo.dueDate()), AgendaInput.time(todo.dueTime()),
                AgendaInput.text(todo.memo(), 10000), todo.routineId(), todo.seriesId(),
                todo.calendarId() == null ? userId : null, todo.calendarId(), todo.id(), version};
    }

    private static void checkWrite(int count, boolean create) {
        if (count != 0) return;
        if (create) throw new ResponseStatusException(HttpStatus.CONFLICT, "이미 등록된 할 일입니다.");
        throw missing();
    }

    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "할 일을 찾을 수 없습니다.");
    }
}
