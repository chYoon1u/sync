package com.sync.server;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.nio.file.Path;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.jdbc.core.JdbcTemplate;

// Development launcher only. Keep local accounts and data separate from the configured DB.
public class LocalServer {
    public static void main(String[] args) throws IOException {
        var postgres = EmbeddedPostgres.builder()
                .setServerConfig("listen_addresses", "127.0.0.1")
                .setDataDirectory(Path.of(".local", "postgres"))
                .setCleanDataDirectory(false)
                .setRegisterShutdownHook(true)
                .start();
        // The persistent V1–V6 schema belongs to postgres. Keep that login for Flyway only.
        var admin = new JdbcTemplate(postgres.getPostgresDatabase());
        if (!Boolean.TRUE.equals(admin.queryForObject(
                "SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = 'sync_app')", Boolean.class))) {
            admin.execute("CREATE ROLE sync_app LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION");
        }
        String database = "jdbc:postgresql://127.0.0.1:" + postgres.getPort() + "/postgres";
        new SpringApplicationBuilder(SyncApplication.class)
                .profiles("local")
                .run("--server.address=127.0.0.1",
                        "--spring.flyway.url=" + database,
                        "--spring.flyway.user=postgres",
                        "--spring.flyway.password=",
                        "--spring.datasource.url=" + database,
                        "--spring.datasource.username=sync_app",
                        "--spring.datasource.password=");
    }
}
