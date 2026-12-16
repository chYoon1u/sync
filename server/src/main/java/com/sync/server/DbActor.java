package com.sync.server;

import java.util.Objects;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** The server authenticates a principal. PostgreSQL sees it only until COMMIT or ROLLBACK. */
public final class DbActor {
    private DbActor() {}

    public static void bind(JdbcTemplate jdbc, UUID userId) {
        requireTransaction();
        String id = Objects.requireNonNull(userId).toString();
        String bound = jdbc.queryForObject("""
                SELECT CASE WHEN public.sync_actor() IS NULL
                            THEN set_config('sync.user_id', ?, true)
                            ELSE public.sync_actor()::text END
                WHERE nullif(current_setting('sync.login_subject', true), '') IS NULL
                """, String.class, id);
        if (!id.equals(bound)) throw new IllegalStateException("Cannot switch accounts inside a transaction");
    }

    // The verified provider subject is known before an internal account UUID is issued.
    public static void login(JdbcTemplate jdbc, String subject) {
        requireTransaction();
        jdbc.queryForObject("""
                SELECT set_config('sync.login_subject', ?, true)
                WHERE public.sync_actor() IS NULL AND nullif(current_setting('sync.login_subject', true), '') IS NULL
                """, String.class, subject);
    }

    private static void requireTransaction() {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Database identity requires a transaction");
        }
    }
}
