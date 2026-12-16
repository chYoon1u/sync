package com.sync.server;

import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Fail startup if connection settings would silently bypass any Sync table policy. */
@Component
final class DatabaseRoleCheck implements SmartInitializingSingleton {
    private final JdbcTemplate jdbc;

    DatabaseRoleCheck(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void afterSingletonsInstantiated() {
        Boolean restricted = jdbc.queryForObject("""
                SELECT current_user = 'sync_app' AND session_user = current_user
                    AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
                    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid)
                    AND NOT has_schema_privilege(current_user, 'public', 'CREATE')
                    AND NOT EXISTS (SELECT FROM pg_database WHERE datname = current_database() AND datdba = r.oid)
                    AND (SELECT count(*) = 8 AND bool_and(c.relowner <> r.oid AND c.relforcerowsecurity
                            AND row_security_active(c.oid) AND NOT has_table_privilege(c.oid, 'TRUNCATE'))
                         FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
                             AND c.relname IN ('user_account', 'shared_calendar', 'calendar_member',
                                 'calendar_invitation', 'todo', 'calendar_event', 'event_revision', 'agenda_change'))
                FROM pg_roles r WHERE r.rolname = current_user
                """, Boolean.class);
        if (!Boolean.TRUE.equals(restricted)) {
            throw new IllegalStateException("Sync requires a dedicated sync_app login with active row security. See server/README.md.");
        }
    }
}
