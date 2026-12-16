package com.sync.server.calendar;

import static org.springframework.http.HttpStatus.FORBIDDEN;

import com.sync.server.DbActor;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class CalendarAccess {
    private final JdbcTemplate jdbc;

    public CalendarAccess(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // Keep the membership stable through the caller's event write transaction.
    @Transactional
    public void requireEditor(UUID userId, UUID calendarId) {
        DbActor.bind(jdbc, userId);
        var allowed = jdbc.queryForObject("SELECT public.sync_lock_calendar_editor(?)", Boolean.class, calendarId);
        if (!Boolean.TRUE.equals(allowed)) {
            throw new ResponseStatusException(FORBIDDEN, "이 캘린더의 일정과 할 일을 편집할 권한이 없습니다.");
        }
    }

    // Serialize changes to the calendar and its membership, including invitation responses.
    void requireOwner(UUID userId, UUID calendarId) {
        var allowed = jdbc.queryForList("""
                SELECT m.role FROM shared_calendar c
                JOIN calendar_member m ON m.calendar_id = c.id
                WHERE c.id = ? AND m.user_id = ? AND m.role = 'OWNER'
                FOR UPDATE OF c
                """, String.class, calendarId, userId);
        if (allowed.isEmpty()) throw new ResponseStatusException(FORBIDDEN, "캘린더 소유자만 관리할 수 있습니다.");
    }
}
