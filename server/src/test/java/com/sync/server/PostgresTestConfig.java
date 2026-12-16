package com.sync.server;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.util.function.Consumer;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.springframework.transaction.support.TransactionTemplate;

@TestConfiguration(proxyBeanMethods = false)
public class PostgresTestConfig {
    private JdbcTemplate admin;

    @Bean(destroyMethod = "close")
    EmbeddedPostgres postgres() throws IOException {
        var server = EmbeddedPostgres.builder()
                .setServerConfig("listen_addresses", "127.0.0.1")
                .start();
        admin = new JdbcTemplate(server.getPostgresDatabase());
        admin.execute("CREATE ROLE sync LOGIN");
        admin.execute("GRANT USAGE, CREATE ON SCHEMA public TO sync");
        admin.execute("CREATE ROLE sync_app LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION");
        return server;
    }

    // Use the normal Boot connection pool. Neither the schema owner nor a
    // superuser connection is ever injected into the application services.
    @Bean
    DynamicPropertyRegistrar databaseProperties(EmbeddedPostgres server) {
        String url = "jdbc:postgresql://127.0.0.1:" + server.getPort() + "/postgres";
        return registry -> {
            registry.add("spring.datasource.url", () -> url);
            registry.add("spring.datasource.username", () -> "sync_app");
            registry.add("spring.datasource.password", () -> "");
            registry.add("spring.flyway.url", () -> url);
            registry.add("spring.flyway.user", () -> "sync");
            registry.add("spring.flyway.password", () -> "");
        };
    }

    // Only direct fixture setup and schema assertions may use this handle.
    public JdbcTemplate admin() {
        return admin;
    }

    // Preserve legacy migration coverage without granting schema creation or
    // DDL rights to the application. Each test has a separate, disposable schema.
    public void upgradeLegacy(String schema, Consumer<JdbcTemplate> seed, String migration) {
        var source = admin.getDataSource();
        new TransactionTemplate(new DataSourceTransactionManager(source)).executeWithoutResult(status -> {
            admin.execute("CREATE SCHEMA " + schema);
            admin.execute("SET LOCAL search_path TO " + schema + ", public");
            new ResourceDatabasePopulator(new ClassPathResource("db/migration/V3__agenda.sql")).execute(source);
            seed.accept(admin);
            new ResourceDatabasePopulator(new ClassPathResource("db/migration/" + migration)).execute(source);
            admin.execute("GRANT USAGE ON SCHEMA " + schema + " TO sync_app");
            admin.execute("GRANT SELECT ON ALL TABLES IN SCHEMA " + schema + " TO sync_app");
        });
    }

    public void readLegacy(JdbcTemplate runtime, String schema, Runnable assertions) {
        var tx = new TransactionTemplate(new DataSourceTransactionManager(runtime.getDataSource()));
        tx.executeWithoutResult(status -> {
            runtime.execute("SET LOCAL search_path TO " + schema + ", public");
            assertions.run();
        });
    }
}
