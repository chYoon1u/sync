package com.sync.server.calendar;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.http.HttpStatus.*;

import com.sync.server.PostgresTestConfig;
import com.sync.server.account.AccountService;
import com.sync.server.account.UserAccount;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@ActiveProfiles("local")
@Import(PostgresTestConfig.class)
class SharedCalendarTest {
    @Autowired SharedCalendarService calendars;
    @Autowired MembershipService members;
    @Autowired CalendarAccess access;
    @Autowired AccountService accounts;
    @Autowired PostgresTestConfig fixture;
    private UUID owner;
    private UUID calendar;
    private UserAccount guest;

    @BeforeEach
    void createAccounts() {
        owner = account("소유자").id();
        guest = account("초대 대상");
        calendar = calendars.create(owner, "  공동 작업  ").id();
    }

    private UserAccount account(String name) {
        String key = UUID.randomUUID().toString();
        return accounts.signIn("local:" + key, name, key + "@example.com", null);
    }

    private void expectError(HttpStatus status, Runnable operation) {
        assertThatThrownBy(operation::run).isInstanceOfSatisfying(ResponseStatusException.class,
                ex -> assertThat(ex.getStatusCode()).isEqualTo(status));
    }

    @Test
    void creationIsAtomicAndTheSoleOwnerIsProtected() {
        var created = calendars.list(owner).get(0);
        assertThat(created.name()).isEqualTo("공동 작업");
        assertThat(created.role()).isEqualTo("OWNER");
        assertThat(created.members()).extracting(SharedCalendarService.Member::userId).containsExactly(owner);
        expectError(FORBIDDEN, () -> members.remove(owner, calendar, owner));
        expectError(FORBIDDEN, () -> members.changeRole(owner, calendar, owner, "EDITOR"));
        assertThatThrownBy(() -> fixture.admin().update("DELETE FROM calendar_member WHERE calendar_id = ?", calendar))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> fixture.admin().update("""
                INSERT INTO calendar_member (calendar_id, user_id, role) VALUES (?, ?, 'OWNER')
                """, calendar, guest.id())).isInstanceOf(DataIntegrityViolationException.class);
        String name = UUID.randomUUID().toString();
        assertThatThrownBy(() -> calendars.create(UUID.randomUUID(), name))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(fixture.admin().queryForObject("SELECT count(*) FROM shared_calendar WHERE name = ?", Long.class, name))
                .isZero();
        access.requireEditor(owner, calendar);
    }

    @Test
    void onlyTheRecipientMayReplyAndDecliningDoesNotGrantMembership() {
        members.invite(owner, calendar, " " + guest.email().toUpperCase() + " ", "VIEWER");
        assertThat(calendars.list(guest.id())).isEmpty();
        assertThat(calendars.list(owner).get(0).pending()).hasSize(1);
        expectError(CONFLICT, () -> members.invite(owner, calendar, guest.email(), "EDITOR"));
        expectError(FORBIDDEN, () -> access.requireEditor(guest.id(), calendar));
        var invite = members.inbox(guest.id()).get(0);
        assertThat(invite.inviterName()).isEqualTo("소유자");
        expectError(FORBIDDEN, () -> members.respond(owner, invite.id(), true));
        members.respond(guest.id(), invite.id(), false);
        assertThat(members.inbox(guest.id())).isEmpty();
        assertThat(calendars.list(guest.id())).isEmpty();
        assertThat(calendars.list(owner).get(0).pending()).isEmpty();
        expectError(CONFLICT, () -> members.respond(guest.id(), invite.id(), true));
        members.invite(owner, calendar, guest.email(), "EDITOR");
        assertThat(members.inbox(guest.id())).hasSize(1);
    }

    @Test
    void permissionsAreScopedPerCalendarAndRemovedImmediately() {
        UUID second = calendars.create(owner, "다른 캘린더").id();
        members.invite(owner, calendar, guest.email(), "VIEWER");
        members.invite(owner, second, guest.email(), "EDITOR");
        for (var invite : members.inbox(guest.id())) members.respond(guest.id(), invite.id(), true);
        assertThat(calendars.list(guest.id())).hasSize(2).allSatisfy(c -> {
            assertThat(c.members()).isEmpty();
            assertThat(c.pending()).isEmpty();
        });
        expectError(FORBIDDEN, () -> access.requireEditor(guest.id(), calendar));
        access.requireEditor(guest.id(), second);
        expectError(FORBIDDEN, () -> calendars.rename(guest.id(), second, "수정"));
        expectError(FORBIDDEN, () -> calendars.delete(guest.id(), second));
        expectError(FORBIDDEN, () -> members.invite(guest.id(), second, "a@example.com", "EDITOR"));
        expectError(FORBIDDEN, () -> members.changeRole(guest.id(), calendar, guest.id(), "EDITOR"));
        expectError(CONFLICT, () -> members.invite(owner, calendar, guest.email(), "VIEWER"));
        expectError(BAD_REQUEST, () -> members.changeRole(owner, calendar, guest.id(), "OWNER"));
        members.changeRole(owner, calendar, guest.id(), "EDITOR");
        access.requireEditor(guest.id(), calendar);
        members.remove(owner, calendar, guest.id());
        expectError(FORBIDDEN, () -> access.requireEditor(guest.id(), calendar));
        assertThat(calendars.list(guest.id())).extracting(SharedCalendarService.Summary::id).containsExactly(second);
        calendars.rename(owner, second, "새 이름");
        assertThat(calendars.list(guest.id()).get(0).name()).isEqualTo("새 이름");
        var pending = account("대기자");
        members.invite(owner, second, pending.email(), "VIEWER");
        calendars.delete(owner, second);
        assertThat(calendars.list(guest.id())).isEmpty();
        assertThat(members.inbox(pending.id())).isEmpty();
    }

    @Test
    void invalidInputAndUnresolvableAccountsAreRejected() {
        expectError(BAD_REQUEST, () -> calendars.create(owner, null));
        expectError(BAD_REQUEST, () -> calendars.rename(owner, calendar, "  "));
        expectError(BAD_REQUEST, () -> calendars.rename(owner, calendar, "a".repeat(101)));
        expectError(BAD_REQUEST, () -> members.invite(owner, calendar, guest.email(), "OWNER"));
        expectError(BAD_REQUEST, () -> members.invite(owner, calendar, null, "EDITOR"));
        expectError(NOT_FOUND, () -> members.invite(owner, calendar, "not-found@example.com", "VIEWER"));
        accounts.signIn("local:" + UUID.randomUUID(), "다른 사용자", guest.email(), null);
        expectError(CONFLICT, () -> members.invite(owner, calendar, guest.email(), "VIEWER"));
        assertThat(calendars.list(owner).get(0).pending()).isEmpty();
    }

    @Test
    void concurrentAcceptanceCreatesOnlyOneMembership() throws Exception {
        members.invite(owner, calendar, guest.email(), "VIEWER");
        UUID invitation = members.inbox(guest.id()).get(0).id();
        var barrier = new CyclicBarrier(2);
        Callable<Integer> accept = () -> {
            barrier.await(10, SECONDS);
            try {
                members.respond(guest.id(), invitation, true);
                return 204;
            } catch (ResponseStatusException e) {
                return e.getStatusCode().value();
            }
        };
        var executor = Executors.newFixedThreadPool(2);
        try {
            var first = executor.submit(accept);
            var second = executor.submit(accept);
            assertThat(new Integer[]{first.get(15, SECONDS), second.get(15, SECONDS)})
                    .containsExactlyInAnyOrder(204, 409);
        } finally {
            executor.shutdownNow();
        }
        assertThat(calendars.list(owner).get(0).members()).hasSize(2);
        assertThat(members.inbox(guest.id())).isEmpty();
    }
}
