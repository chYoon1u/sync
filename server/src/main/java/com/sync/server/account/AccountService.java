package com.sync.server.account;

import com.sync.server.DbActor;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.Assert;

@Service
public class AccountService {
    private static final RowMapper<UserAccount> ACCOUNT = (rs, row) -> new UserAccount(
            rs.getObject("id", UUID.class), rs.getString("display_name"),
            rs.getString("email"), rs.getString("profile_image_url"));

    private final JdbcTemplate jdbc;

    public AccountService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // Only the verified subject identifies an account. Email and name can change.
    @Transactional
    public UserAccount signIn(String subject, String displayName, String email, String profileImageUrl) {
        Assert.hasText(subject, "An authenticated subject is required");
        Assert.hasText(email, "An account email is required");
        DbActor.login(jdbc, subject);
        String name = displayName == null || displayName.isBlank() ? email : displayName;
        return jdbc.queryForObject("""
                INSERT INTO user_account (id, subject, display_name, email, profile_image_url)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (subject) DO UPDATE SET
                    display_name = EXCLUDED.display_name,
                    email = EXCLUDED.email,
                    profile_image_url = EXCLUDED.profile_image_url
                RETURNING id, display_name, email, profile_image_url
                """, ACCOUNT, UUID.randomUUID(), subject, name, email, profileImageUrl);
    }

    @Transactional(readOnly = true)
    public Optional<UserAccount> findById(UUID id) {
        DbActor.bind(jdbc, id);
        return jdbc.query("""
                SELECT id, display_name, email, profile_image_url
                FROM user_account WHERE id = ?
                """, ACCOUNT, id).stream().findFirst();
    }
}
