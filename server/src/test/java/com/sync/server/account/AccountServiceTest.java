package com.sync.server.account;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;

import com.sync.server.PostgresTestConfig;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;

@SpringBootTest
@ActiveProfiles("local")
@Import(PostgresTestConfig.class)
class AccountServiceTest {
    @Autowired AccountService accounts;
    @Autowired PostgresTestConfig fixture;

    @Test
    void distinctSubjectsKeepSeparateAccountsEvenWithTheSameProfile() {
        String subject = UUID.randomUUID().toString();
        var google = accounts.signIn("google:" + subject, "동명", "same@example.com", null);
        var local = accounts.signIn("local:" + subject, "동명", "same@example.com", null);

        assertThat(google.id()).isNotEqualTo(local.id());
        assertThat(accounts.findById(google.id())).contains(google);
        assertThat(accounts.findById(local.id())).contains(local);
        assertThat(accounts.findById(UUID.randomUUID())).isEmpty();
    }

    @Test
    void signInRefreshesProfileWithoutChangingTheAccountId() {
        String subject = "google:" + UUID.randomUUID();
        var before = accounts.signIn(subject, "Old", "old@example.com", "https://example.com/old.png");
        var after = accounts.signIn(subject, "새 이름", "new@example.com", null);

        assertThat(after).isEqualTo(new UserAccount(before.id(), "새 이름", "new@example.com", null));
        assertThat(accounts.findById(before.id())).contains(after);
    }

    @Test
    void simultaneousFirstSignInsAndRetryReturnOneId() throws Exception {
        String subject = "google:" + UUID.randomUUID();
        var start = new CyclicBarrier(2);
        Callable<UserAccount> login = () -> {
            start.await(10, SECONDS);
            return accounts.signIn(subject, null, "user@example.com", null);
        };
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(login);
            var second = pool.submit(login);
            var account = first.get(10, SECONDS);
            assertThat(second.get(10, SECONDS)).isEqualTo(account);
            var retry = accounts.signIn(subject, "", "user@example.com", null);
            assertThat(retry).isEqualTo(account);
            assertThat(retry.displayName()).isEqualTo("user@example.com");
            assertThat(fixture.admin().queryForObject("SELECT count(*) FROM user_account WHERE subject = ?",
                    Long.class, subject)).isEqualTo(1L);
        } finally {
            pool.shutdownNow();
        }
    }
}
