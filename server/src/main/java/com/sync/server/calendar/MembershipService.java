package com.sync.server.calendar;

import static org.springframework.http.HttpStatus.*;

import com.sync.server.DbActor;
import com.sync.server.realtime.AgendaNotifications;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@Transactional
class MembershipService {
    record Invitation(UUID id, UUID calendarId, String calendarName, String inviterName, String role) {}
    private record Answer(UUID inviterId, boolean answered) {}

    private final JdbcTemplate jdbc;
    private final CalendarAccess access;
    private final AgendaNotifications notifications;

    MembershipService(JdbcTemplate jdbc, CalendarAccess access, AgendaNotifications notifications) {
        this.jdbc = jdbc;
        this.access = access;
        this.notifications = notifications;
    }

    public void invite(UUID userId, UUID calendarId, String email, String role) {
        DbActor.bind(jdbc, userId);
        access.requireOwner(userId, calendarId);
        validateRole(role);
        String address = email == null ? "" : email.strip();
        if (address.length() > 320 || !address.matches("[^@\\s]+@[^@\\s]+")) {
            throw new ResponseStatusException(BAD_REQUEST, "초대할 사용자의 이메일을 입력해 주세요.");
        }
        var matches = jdbc.queryForList("SELECT id FROM public.sync_invitees(?, ?) LIMIT 2",
                UUID.class, calendarId, address);
        if (matches.isEmpty()) throw new ResponseStatusException(NOT_FOUND, "Sync에 가입한 이메일을 입력해 주세요.");
        if (matches.size() > 1) throw new ResponseStatusException(CONFLICT, "같은 이메일의 계정이 여러 개입니다.");
        UUID recipient = matches.get(0);
        var members = jdbc.queryForList("SELECT role FROM calendar_member WHERE calendar_id = ? AND user_id = ?",
                String.class, calendarId, recipient);
        if (!members.isEmpty()) throw new ResponseStatusException(CONFLICT, "이미 이 캘린더의 구성원입니다.");
        int inserted = jdbc.update("""
                INSERT INTO calendar_invitation (id, calendar_id, inviter_id, recipient_id, role)
                VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
                """, UUID.randomUUID(), calendarId, userId, recipient, role);
        if (inserted == 0) throw new ResponseStatusException(CONFLICT, "이미 보낸 초대가 있습니다.");
        notifications.user(userId);
        notifications.user(recipient);
    }

    @Transactional(readOnly = true)
    public List<Invitation> inbox(UUID userId) {
        DbActor.bind(jdbc, userId);
        return jdbc.query("""
                SELECT i.id, i.calendar_id, c.name, public.sync_inviter_name(i.id) AS display_name, i.role
                FROM calendar_invitation i
                JOIN shared_calendar c ON c.id = i.calendar_id
                WHERE i.recipient_id = ? AND i.status = 'PENDING'
                ORDER BY i.created_at DESC, i.id
                """, (rs, row) -> new Invitation(rs.getObject("id", UUID.class),
                rs.getObject("calendar_id", UUID.class), rs.getString("name"),
                rs.getString("display_name"), rs.getString("role")), userId);
    }

    public void respond(UUID userId, UUID invitationId, boolean accept) {
        DbActor.bind(jdbc, userId);
        var answers = jdbc.query("SELECT inviter, answered FROM public.sync_answer_invitation(?, ?)",
                (rs, row) -> new Answer(rs.getObject("inviter", UUID.class), rs.getBoolean("answered")),
                invitationId, accept);
        if (answers.isEmpty()) throw new ResponseStatusException(FORBIDDEN, "본인의 초대에만 응답할 수 있습니다.");
        Answer answer = answers.get(0);
        if (!answer.answered()) throw new ResponseStatusException(CONFLICT, "이미 처리한 초대입니다.");
        notifications.user(answer.inviterId());
        notifications.user(userId);
    }

    public void changeRole(UUID userId, UUID calendarId, UUID memberId, String role) {
        DbActor.bind(jdbc, userId);
        checkManagement(userId, calendarId, memberId);
        validateRole(role);
        int changed = jdbc.update("""
                UPDATE calendar_member SET role = ?
                WHERE calendar_id = ? AND user_id = ? AND role <> 'OWNER'
                """, role, calendarId, memberId);
        if (changed == 0) throw new ResponseStatusException(NOT_FOUND, "구성원을 찾을 수 없습니다.");
        notifications.user(userId);
        notifications.user(memberId);
    }

    public void remove(UUID userId, UUID calendarId, UUID memberId) {
        DbActor.bind(jdbc, userId);
        checkManagement(userId, calendarId, memberId);
        int removed = jdbc.update("""
                DELETE FROM calendar_member WHERE calendar_id = ? AND user_id = ? AND role <> 'OWNER'
                """, calendarId, memberId);
        if (removed == 0) throw new ResponseStatusException(NOT_FOUND, "구성원을 찾을 수 없습니다.");
        notifications.user(userId);
        notifications.user(memberId);
    }

    private void checkManagement(UUID userId, UUID calendarId, UUID memberId) {
        access.requireOwner(userId, calendarId);
        if (userId.equals(memberId)) throw new ResponseStatusException(FORBIDDEN, "소유자는 변경하거나 제거할 수 없습니다.");
    }

    private void validateRole(String role) {
        if (!"EDITOR".equals(role) && !"VIEWER".equals(role)) {
            throw new ResponseStatusException(BAD_REQUEST, "편집 또는 보기 권한을 선택해 주세요.");
        }
    }
}
