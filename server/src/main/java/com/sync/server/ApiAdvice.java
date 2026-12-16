package com.sync.server;

import java.sql.SQLException;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.server.ResponseStatusException;

@RestControllerAdvice(basePackages = {"com.sync.server.agenda", "com.sync.server.calendar"})
class ApiAdvice {
    // Another tab can replace the session cookie between rendering a form and submitting it.
    // This header can only reject a stale request, never select its owner.
    @ModelAttribute
    void checkWorkspace(@AuthenticationPrincipal UUID userId,
                        @RequestHeader(value = "X-Sync-Account", required = false) String expected) {
        if (userId == null || (expected != null && !userId.toString().equals(expected))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "로그인 계정이 변경되었습니다.");
        }
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Map<String, String>> status(ResponseStatusException ex) {
        String message = ex.getReason() == null ? "요청을 처리할 수 없습니다." : ex.getReason();
        return ResponseEntity.status(ex.getStatusCode()).body(Map.of("message", message));
    }

    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<Map<String, String>> databasePermission(DataAccessException ex) {
        if (ex.getMostSpecificCause() instanceof SQLException sql && "42501".equals(sql.getSQLState())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", "이 자료를 변경할 권한이 없습니다."));
        }
        throw ex;
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class,
            MissingServletRequestParameterException.class})
    ResponseEntity<Map<String, String>> invalidRequest() {
        return ResponseEntity.badRequest().body(Map.of("message", "입력 형식과 필수 값을 확인해 주세요."));
    }
}
