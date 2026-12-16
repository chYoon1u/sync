package com.sync.server.calendar;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import com.sync.server.DbActor;
import com.sync.server.realtime.AgendaNotifications;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@Transactional
class SharedCalendarService {
    record CalendarInfo(UUID id, String name) {}
    record Member(UUID userId, String displayName, String email, String role) {}
    record Pending(UUID id, String email, String role) {}
    record Summary(UUID id, String name, String role, List<Member> members, List<Pending> pending) {}

    private final JdbcTemplate jdbc;
    private final CalendarAccess access;
    private final AgendaNotifications notifications;

    SharedCalendarService(JdbcTemplate jdbc, CalendarAccess access, AgendaNotifications notifications) {
        this.jdbc = jdbc;
        this.access = access;
        this.notifications = notifications;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<Summary> list(UUID userId) {
        DbActor.bind(jdbc, userId);
        var calendars = new LinkedHashMap<UUID, Summary>();
        jdbc.query("""
                SELECT c.id, c.name, m.role FROM shared_calendar c
                JOIN calendar_member m ON c.id = m.calendar_id
                WHERE m.user_id = ? ORDER BY c.created_at, c.id
                """, rs -> {
            UUID id = rs.getObject("id", UUID.class);
            calendars.put(id, new Summary(id, rs.getString("name"), rs.getString("role"),
                    new ArrayList<>(), new ArrayList<>()));
        }, userId);

        // Contact details and outstanding invitations are only visible to the owner.
        if (calendars.values().stream().anyMatch(c -> c.role().equals("OWNER"))) {
            jdbc.query("""
                    SELECT m.calendar_id, m.user_id, u.display_name, u.email, m.role
                    FROM calendar_member owner
                    JOIN calendar_member m ON m.calendar_id = owner.calendar_id
                    CROSS JOIN LATERAL public.sync_contact(m.calendar_id, m.user_id) u
                    WHERE owner.user_id = ? AND owner.role = 'OWNER'
                    ORDER BY (m.role = 'OWNER') DESC, u.display_name, m.user_id
                    """, rs -> {
                var calendar = calendars.get(rs.getObject("calendar_id", UUID.class));
                calendar.members().add(new Member(rs.getObject("user_id", UUID.class),
                        rs.getString("display_name"), rs.getString("email"), rs.getString("role")));
            }, userId);
            jdbc.query("""
                    SELECT i.calendar_id, i.id, u.email, i.role
                    FROM calendar_member owner
                    JOIN calendar_invitation i ON i.calendar_id = owner.calendar_id
                    CROSS JOIN LATERAL public.sync_contact(i.calendar_id, i.recipient_id) u
                    WHERE owner.user_id = ? AND owner.role = 'OWNER' AND i.status = 'PENDING'
                    ORDER BY i.created_at, i.id
                    """, rs -> {
                var calendar = calendars.get(rs.getObject("calendar_id", UUID.class));
                calendar.pending().add(new Pending(rs.getObject("id", UUID.class),
                        rs.getString("email"), rs.getString("role")));
            }, userId);
        }
        return List.copyOf(calendars.values());
    }

    public CalendarInfo create(UUID userId, String name) {
        DbActor.bind(jdbc, userId);
        String validName = validateName(name);
        UUID id = jdbc.queryForObject("SELECT public.sync_create_calendar(?)", UUID.class, validName);
        notifications.user(userId);
        return new CalendarInfo(id, validName);
    }

    public void rename(UUID userId, UUID calendarId, String name) {
        DbActor.bind(jdbc, userId);
        access.requireOwner(userId, calendarId);
        jdbc.update("UPDATE shared_calendar SET name = ? WHERE id = ?", validateName(name), calendarId);
        notifyCalendarAndInboxes(calendarId);
    }

    public void delete(UUID userId, UUID calendarId) {
        DbActor.bind(jdbc, userId);
        access.requireOwner(userId, calendarId);
        notifyCalendarAndInboxes(calendarId);
        jdbc.update("DELETE FROM shared_calendar WHERE id = ?", calendarId);
    }

    private void notifyCalendarAndInboxes(UUID calendarId) {
        notifications.calendar(calendarId);
        jdbc.queryForList("""
                SELECT recipient_id FROM calendar_invitation WHERE calendar_id = ? AND status = 'PENDING'
                """, UUID.class, calendarId).forEach(notifications::user);
    }

    private String validateName(String value) {
        String name = value == null ? "" : value.strip();
        if (name.isBlank() || name.length() > 100) {
            throw new ResponseStatusException(BAD_REQUEST, "캘린더 이름을 1~100자로 입력해 주세요.");
        }
        return name;
    }
}
