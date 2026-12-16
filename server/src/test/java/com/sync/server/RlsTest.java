package com.sync.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@ActiveProfiles("local")
@Import(PostgresTestConfig.class)
class RlsTest {
    private static final List<String> TABLES = List.of("user_account", "shared_calendar", "calendar_member",
            "calendar_invitation", "todo", "calendar_event", "event_revision", "agenda_change");
    private static final String INSERT_TODO = """
            INSERT INTO todo (id, owner_id, calendar_id, title, priority) VALUES (?, ?, ?, 'Task', 'medium')
            """;
    private static final String INSERT_EVENT = """
            INSERT INTO calendar_event (id, owner_id, calendar_id, title, event_date)
            VALUES (?, ?, ?, 'Event', DATE '2026-12-16')
            """;
    private static final String INVITE = """
            INSERT INTO calendar_invitation (id, calendar_id, inviter_id, recipient_id, role)
            VALUES (?, ?, ?, ?, 'VIEWER')
            """;
    private static final String CLAIM = """
            INSERT INTO agenda_change (user_id, change_id, kind, request_hash) VALUES (?, ?, 'todos', ?)
            """;

    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;
    @Autowired PostgresTestConfig fixture;
    private TransactionTemplate transactions;

    private final UUID owner = UUID.randomUUID(), editor = UUID.randomUUID(), viewer = UUID.randomUUID();
    private final UUID recipient = UUID.randomUUID(), outsider = UUID.randomUUID();
    private final UUID calendar = UUID.randomUUID(), otherCalendar = UUID.randomUUID();
    private final UUID invitation = UUID.randomUUID(), change = UUID.randomUUID();
    private final UUID privateTodo = UUID.randomUUID(), privateEvent = UUID.randomUUID();
    private final UUID sharedTodo = UUID.randomUUID(), sharedEvent = UUID.randomUUID();

    @BeforeEach
    void seed() {
        transactions = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        JdbcTemplate admin = fixture.admin();
        new TransactionTemplate(new DataSourceTransactionManager(admin.getDataSource())).executeWithoutResult(status -> {
            DbActor.bind(admin, owner);
            for (UUID id : List.of(owner, editor, viewer, recipient, outsider)) {
                admin.update("INSERT INTO user_account (id, subject, display_name, email) VALUES (?, ?, 'RLS', ?)",
                        id, "rls:" + id, id + "@example.test");
            }
            for (UUID id : List.of(calendar, otherCalendar)) {
                admin.update("INSERT INTO shared_calendar (id, name) VALUES (?, 'Group')", id);
                admin.update("INSERT INTO calendar_member (calendar_id, user_id, role) VALUES (?, ?, 'OWNER')", id, owner);
                admin.update("INSERT INTO calendar_member (calendar_id, user_id, role) VALUES (?, ?, 'EDITOR')", id, editor);
            }
            admin.update("INSERT INTO calendar_member (calendar_id, user_id, role) VALUES (?, ?, 'VIEWER')", calendar, viewer);
            admin.update(INVITE, invitation, calendar, owner, recipient);
            admin.update(INSERT_TODO, privateTodo, owner, null);
            admin.update(INSERT_TODO, sharedTodo, null, calendar);
            admin.update(INSERT_EVENT, privateEvent, owner, null);
            admin.update(INSERT_EVENT, sharedEvent, null, calendar);
            admin.update(CLAIM, owner, change, new byte[32]);
        });
    }

    private void as(UUID actor, Runnable work) {
        transactions.executeWithoutResult(status -> {
            if (actor != null) DbActor.bind(jdbc, actor);
            work.run();
        });
    }

    // USING can make a target invisible. WITH CHECK, immutable scopes and missing grants raise 42501.
    // Run each attempt in its own transaction and never accept a constraint or syntax error as a denial.
    private void denied(UUID actor, String sql, Object... args) {
        transactions.executeWithoutResult(status -> {
            if (actor != null) DbActor.bind(jdbc, actor);
            status.setRollbackOnly();
            try {
                assertThat(jdbc.update(sql, args)).as(sql).isZero();
            } catch (DataAccessException error) {
                assertThat(error.getMostSpecificCause()).as(sql).isInstanceOfSatisfying(SQLException.class,
                        cause -> assertThat(cause.getSQLState()).as(sql).isEqualTo("42501"));
            }
        });
    }

    private void empty(String table) {
        assertThat(jdbc.queryForObject("SELECT count(*) FROM " + table, Integer.class)).as(table).isZero();
    }

    private List<UUID> ids(String table) {
        return jdbc.queryForList("SELECT id FROM " + table, UUID.class);
    }

    @Test
    void runtimeLoginIsNeitherOwnerNorPrivilegedAndAllEightPoliciesAreActive() {
        assertThat(jdbc.queryForObject("SELECT session_user", String.class)).isEqualTo("sync_app");
        assertThat(jdbc.queryForObject("SELECT current_user", String.class)).isEqualTo("sync_app");
        assertThat(jdbc.queryForObject("""
                SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user
                """, Boolean.class)).isFalse();
        assertThat(jdbc.queryForList("""
                SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace
                    AND relkind = 'r' AND relrowsecurity AND relforcerowsecurity AND row_security_active(oid::regclass)
                    AND NOT pg_has_role(relowner, 'MEMBER')
                """, String.class)).containsAll(TABLES);
    }

    @Test
    void identityRequiresATransactionAndCannotSwitchAccountsMidRequest() {
        assertThatThrownBy(() -> DbActor.bind(jdbc, owner)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> DbActor.login(jdbc, "rls:" + owner)).isInstanceOf(IllegalStateException.class);
        as(owner, () -> {
            assertThatThrownBy(() -> DbActor.bind(jdbc, editor)).isInstanceOf(IllegalStateException.class);
            assertThat(ids("user_account")).containsExactly(owner);
        });
    }

    @Test
    void missingActorAndNonMemberCannotReadRowsEvenWithoutAnyWhereClause() {
        as(null, () -> TABLES.forEach(this::empty));
        denied(null, INSERT_TODO, UUID.randomUUID(), owner, null);
        denied(null, "UPDATE calendar_event SET title = 'Overwrite', version = version + 1");
        denied(null, "DELETE FROM todo");
        as(outsider, () -> {
            assertThat(ids("user_account")).containsExactly(outsider);
            TABLES.stream().filter(table -> !table.equals("user_account")).forEach(this::empty);
        });
        denied(outsider, "UPDATE user_account SET email = 'other@example.test' WHERE id = ?", owner);
        denied(outsider, "UPDATE user_account SET display_name = 'Spoofed' WHERE id = ?", outsider);
        denied(outsider, "DELETE FROM user_account WHERE id = ?", owner);
        denied(outsider, """
                INSERT INTO user_account (id, subject, display_name, email) VALUES (?, ?, 'Fake', 'fake@example.test')
                """, UUID.randomUUID(), "rls:" + UUID.randomUUID());
        denied(outsider, "UPDATE todo SET completed = true WHERE id = ?", privateTodo);
        denied(outsider, "DELETE FROM calendar_event WHERE id = ?", privateEvent);
    }

    @Test
    void unfilteredUpdatesAndDeletesAreStillRestrictedToTheActorsRows() {
        UUID otherTodo = UUID.randomUUID();
        as(outsider, () -> {
            assertThat(jdbc.update(INSERT_TODO, otherTodo, outsider, null)).isOne();
            assertThat(jdbc.update("UPDATE todo SET completed = true")).isOne();
            assertThat(jdbc.queryForObject("SELECT completed FROM todo", Boolean.class)).isTrue();
            assertThat(jdbc.update("DELETE FROM todo")).isOne();
        });
        as(owner, () -> {
            assertThat(ids("todo")).containsExactlyInAnyOrder(privateTodo, sharedTodo);
            assertThat(jdbc.queryForList("SELECT completed FROM todo", Boolean.class)).containsOnly(false);
        });
    }

    @Test
    void actorIsClearedOnTheSameBackendAfterCommitAndRollback() throws SQLException {
        try (Connection connection = dataSource.getConnection()) {
            var pinned = new SingleConnectionDataSource(connection, true);
            var db = new JdbcTemplate(pinned);
            var tx = new TransactionTemplate(new DataSourceTransactionManager(pinned));
            Integer pid = db.queryForObject("SELECT pg_backend_pid()", Integer.class);
            for (boolean rollback : List.of(false, true)) {
                tx.executeWithoutResult(status -> {
                    DbActor.login(db, "rls:" + editor);
                    assertThat(db.queryForList("SELECT id FROM user_account", UUID.class)).containsExactly(editor);
                    assertThat(db.queryForList("SELECT id FROM todo", UUID.class)).isEmpty();
                    if (rollback) status.setRollbackOnly();
                });
                tx.executeWithoutResult(status -> {
                    assertThat(db.queryForObject("SELECT nullif(current_setting('sync.login_subject', true), '')",
                            String.class)).isNull();
                    DbActor.bind(db, owner);
                    assertThat(db.queryForObject("SELECT pg_backend_pid()", Integer.class)).isEqualTo(pid);
                    assertThat(db.queryForList("SELECT id FROM todo", UUID.class)).contains(privateTodo);
                    if (rollback) status.setRollbackOnly();
                });
                tx.executeWithoutResult(status -> {
                    assertThat(db.queryForObject("SELECT pg_backend_pid()", Integer.class)).isEqualTo(pid);
                    assertThat(db.queryForObject("SELECT nullif(current_setting('sync.user_id', true), '')",
                            String.class)).isNull();
                    assertThat(db.queryForList("SELECT id FROM todo", UUID.class)).isEmpty();
                    DbActor.bind(db, outsider);
                    assertThat(db.queryForList("SELECT id FROM user_account", UUID.class)).containsExactly(outsider);
                    assertThat(db.queryForList("SELECT id FROM todo", UUID.class)).isEmpty();
                });
            }
        }
    }

    @Test
    void ownerAndEditorCannotWriteIntoSomeoneElsesPrivateScopeOrAnUnauthorizedCalendar() {
        as(owner, () -> {
            assertThat(ids("todo")).containsExactlyInAnyOrder(privateTodo, sharedTodo);
            assertThat(ids("calendar_event")).containsExactlyInAnyOrder(privateEvent, sharedEvent);
        });
        denied(editor, INSERT_TODO, UUID.randomUUID(), owner, null);
        denied(editor, INSERT_EVENT, UUID.randomUUID(), owner, null);
        denied(owner, "UPDATE todo SET owner_id = ?, version = version + 1 WHERE id = ?", editor, privateTodo);
        denied(owner, "UPDATE calendar_event SET owner_id = ?, version = version + 1 WHERE id = ?", editor, privateEvent);
        UUID mine = UUID.randomUUID();
        as(outsider, () -> assertThat(jdbc.update(INSERT_TODO, mine, outsider, null)).isOne());
        denied(outsider, "UPDATE todo SET owner_id = NULL, calendar_id = ?, version = version + 1 WHERE id = ?",
                calendar, mine);
        as(outsider, () -> assertThat(ids("todo")).containsExactly(mine));
        as(editor, () -> {
            assertThat(ids("todo")).containsExactly(sharedTodo);
            assertThat(ids("calendar_event")).containsExactly(sharedEvent);
        });
    }

    @Test
    void viewerCanReadSharedRowsButCannotWriteAndEditorCanOnlyEditInPlace() {
        as(viewer, () -> {
            assertThat(ids("todo")).containsExactly(sharedTodo);
            assertThat(ids("calendar_event")).containsExactly(sharedEvent);
            assertThat(jdbc.queryForList("SELECT event_id FROM event_revision", UUID.class)).containsExactly(sharedEvent);
        });
        denied(viewer, INSERT_TODO, UUID.randomUUID(), null, calendar);
        denied(viewer, INSERT_EVENT, UUID.randomUUID(), null, calendar);
        denied(viewer, "UPDATE todo SET completed = true, version = version + 1 WHERE id = ?", sharedTodo);
        denied(viewer, "DELETE FROM todo WHERE id = ?", sharedTodo);
        denied(viewer, "UPDATE calendar_event SET deleted_at = now(), version = version + 1 WHERE id = ?", sharedEvent);
        denied(viewer, "DELETE FROM calendar_event WHERE id = ?", sharedEvent);
        as(editor, () -> {
            assertThat(jdbc.update("UPDATE todo SET completed = true, version = version + 1 WHERE id = ?", sharedTodo)).isOne();
            assertThat(jdbc.update("UPDATE calendar_event SET title = 'Edited', version = version + 1 WHERE id = ?",
                    sharedEvent)).isOne();
        });
        for (String table : List.of("todo", "calendar_event")) {
            UUID id = table.equals("todo") ? sharedTodo : sharedEvent;
            denied(editor, "UPDATE " + table + " SET calendar_id = NULL, owner_id = ?, version = version + 1 WHERE id = ?",
                    editor, id);
            denied(editor, "UPDATE " + table + " SET calendar_id = ?, version = version + 1 WHERE id = ?", otherCalendar, id);
        }
        as(viewer, () -> {
            assertThat(jdbc.queryForObject("SELECT completed FROM todo WHERE id = ?", Boolean.class, sharedTodo)).isTrue();
            assertThat(jdbc.queryForObject("SELECT editor_id FROM event_revision WHERE event_id = ? AND version = 2",
                    UUID.class, sharedEvent)).isEqualTo(editor);
        });
    }

    @Test
    void neitherKnowingTheCalendarIdNorReceivingAnInvitationGrantsMembership() {
        as(recipient, () -> {
            assertThat(ids("shared_calendar")).containsExactly(calendar);
            assertThat(ids("calendar_invitation")).containsExactly(invitation);
            empty("calendar_member");
            empty("todo");
            empty("calendar_event");
            empty("event_revision");
        });
        denied(outsider, "INSERT INTO calendar_member (calendar_id, user_id, role) VALUES (?, ?, 'OWNER')",
                calendar, outsider);
        denied(outsider, "INSERT INTO calendar_member (calendar_id, user_id, role) VALUES (?, ?, 'EDITOR')",
                calendar, outsider);
        denied(recipient, "INSERT INTO calendar_member (calendar_id, user_id, role) VALUES (?, ?, 'EDITOR')",
                calendar, recipient);
        denied(viewer, "UPDATE calendar_member SET role = 'EDITOR' WHERE calendar_id = ? AND user_id = ?",
                calendar, viewer);
        denied(editor, "DELETE FROM calendar_member WHERE calendar_id = ? AND user_id = ?", calendar, viewer);
        denied(outsider, INVITE, UUID.randomUUID(), calendar, owner, outsider);
        denied(editor, INVITE, UUID.randomUUID(), calendar, editor, outsider);
        denied(recipient, "UPDATE calendar_invitation SET role = 'EDITOR' WHERE id = ?", invitation);
        denied(outsider, "UPDATE calendar_invitation SET status = 'ACCEPTED' WHERE id = ?", invitation);
        denied(viewer, "DELETE FROM calendar_invitation WHERE id = ?", invitation);
        denied(editor, "UPDATE shared_calendar SET name = 'Changed' WHERE id = ?", calendar);
        denied(editor, "DELETE FROM shared_calendar WHERE id = ?", calendar);
        as(outsider, () -> assertThat(answerInvitation()).isEmpty());
        as(recipient, () -> {
            assertThat(answerInvitation()).containsExactly(true);
            assertThat(answerInvitation()).containsExactly(false);
            assertThat(jdbc.queryForList("SELECT role FROM calendar_member", String.class)).containsExactly("VIEWER");
            assertThat(ids("todo")).containsExactly(sharedTodo);
        });
        denied(recipient, "DELETE FROM todo WHERE id = ?", sharedTodo);
    }

    private List<Boolean> answerInvitation() {
        return jdbc.queryForList("SELECT answered FROM public.sync_answer_invitation(?, true)", Boolean.class, invitation);
    }

    @Test
    void scopedContactAndNotificationLookupsCannotEnumerateUnrelatedUsers() {
        as(owner, () -> {
            assertThat(ids("user_account")).containsExactly(owner);
            assertThat(jdbc.queryForList("SELECT email FROM public.sync_contact(?, ?)", String.class, calendar, viewer))
                    .containsExactly(viewer + "@example.test");
            assertThat(jdbc.queryForList("SELECT email FROM public.sync_contact(?, ?)", String.class, calendar, outsider))
                    .isEmpty();
        });
        as(viewer, () -> {
            assertThat(jdbc.queryForList("SELECT email FROM public.sync_contact(?, ?)", String.class, calendar, editor))
                    .isEmpty();
            assertThat(jdbc.queryForList("SELECT id FROM public.sync_invitees(?, ?)", UUID.class,
                    calendar, outsider + "@example.test")).isEmpty();
            assertThat(jdbc.queryForList("SELECT user_id FROM public.sync_calendar_recipients(?)", UUID.class,
                    calendar)).isEmpty();
            assertThat(jdbc.queryForObject("SELECT public.sync_inviter_name(?)", String.class, invitation)).isNull();
        });
    }

    @Test
    void removedEditorLosesRowsAndHistoryOnTheirNextTransaction() {
        as(editor, () -> assertThat(ids("calendar_event")).contains(sharedEvent));
        as(owner, () -> assertThat(jdbc.update("DELETE FROM calendar_member WHERE calendar_id = ? AND user_id = ?",
                calendar, editor)).isOne());
        as(editor, () -> {
            empty("todo");
            empty("calendar_event");
            empty("event_revision");
            assertThat(ids("shared_calendar")).doesNotContain(calendar);
        });
        denied(editor, INSERT_EVENT, UUID.randomUUID(), null, calendar);
        denied(editor, "DELETE FROM todo WHERE id = ?", sharedTodo);
        denied(editor, "UPDATE calendar_event SET title = 'Again', version = version + 1 WHERE id = ?", sharedEvent);
    }

    @Test
    void sharingAnEventDoesNotPublishPrivateHistoryOrAllowForgedSnapshots() {
        as(owner, () -> {
            assertThat(versions(privateEvent)).containsExactly(1);
            assertThat(jdbc.update("""
                    UPDATE calendar_event SET owner_id = NULL, calendar_id = ?, title = 'Published',
                        version = version + 1 WHERE id = ?
                    """, calendar, privateEvent)).isOne();
        });
        as(viewer, () -> {
            assertThat(versions(privateEvent)).containsExactly(2);
            assertThat(jdbc.queryForObject("SELECT public.sync_editor_name(?, 1)", String.class, privateEvent)).isNull();
            assertThat(jdbc.queryForObject("SELECT public.sync_editor_name(?, 2)", String.class, privateEvent)).isEqualTo("RLS");
        });
        denied(editor, """
                INSERT INTO event_revision (event_id, version, action, editor_id, calendar_id, title, event_date)
                VALUES (?, 3, 'UPDATE', ?, ?, 'Fake', DATE '2026-12-16')
                """, privateEvent, owner, calendar);
        denied(editor, "UPDATE event_revision SET title = 'Changed' WHERE event_id = ?", privateEvent);
        denied(owner, "DELETE FROM event_revision WHERE event_id = ?", privateEvent);
        as(editor, () -> assertThat(versions(privateEvent)).containsExactly(2));
    }

    private List<Integer> versions(UUID id) {
        return jdbc.queryForList("SELECT version FROM event_revision WHERE event_id = ? ORDER BY version", Integer.class, id);
    }

    @Test
    void idempotencyKeysCanBeReusedByAnotherActorWithoutExposingOrReplacingTheOriginal() {
        as(editor, () -> {
            empty("agenda_change");
            assertThat(jdbc.update(CLAIM, editor, change, new byte[32])).isOne();
            assertThat(jdbc.queryForList("SELECT user_id FROM agenda_change", UUID.class)).containsExactly(editor);
        });
        denied(editor, CLAIM, owner, UUID.randomUUID(), new byte[32]);
        denied(editor, "UPDATE agenda_change SET kind = 'other' WHERE user_id = ?", owner);
        denied(editor, "DELETE FROM agenda_change WHERE user_id = ?", owner);
        denied(editor, "DELETE FROM agenda_change WHERE user_id = ?", editor);
        as(owner, () -> assertThat(jdbc.queryForList("SELECT user_id FROM agenda_change WHERE change_id = ?",
                UUID.class, change)).containsExactly(owner));
    }
}
