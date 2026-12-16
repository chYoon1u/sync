package com.sync.server.agenda;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

@Service
class ChangeLog {
    static final String HEADER = "X-Sync-Change-Id";
    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY)
            .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
            .build();
    private final JdbcTemplate jdbc;

    ChangeLog(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // The claim must roll back together with a rejected or failed write.
    @Transactional(propagation = Propagation.MANDATORY)
    boolean claim(UUID userId, UUID changeId, String kind, Object request) {
        if (changeId == null) return true;
        byte[] hash = fingerprint(request);
        int inserted = jdbc.update("""
                INSERT INTO agenda_change (user_id, change_id, kind, request_hash) VALUES (?, ?, ?, ?)
                ON CONFLICT (user_id, change_id) DO NOTHING
                """, userId, changeId, kind, hash);
        if (inserted == 1) return true;

        // The INSERT waits for any concurrent writer. A new statement sees its committed row.
        Boolean identical = jdbc.queryForObject("""
                SELECT kind = ? AND request_hash = ? FROM agenda_change WHERE user_id = ? AND change_id = ?
                """, Boolean.class, kind, hash, userId, changeId);
        if (Boolean.TRUE.equals(identical)) return false;
        throw new ResponseStatusException(HttpStatus.CONFLICT, "이미 다른 요청에 사용한 변경 ID입니다.");
    }

    private static byte[] fingerprint(Object request) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(JSON.writeValueAsBytes(request));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
