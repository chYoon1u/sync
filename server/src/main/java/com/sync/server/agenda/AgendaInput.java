package com.sync.server.agenda;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

final class AgendaInput {
    private AgendaInput() {}

    static void require(boolean valid, String reason) {
        if (!valid) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, reason);
    }

    static String title(String value) {
        require(value != null && !value.isBlank(), "제목을 입력해 주세요.");
        return text(value.strip(), 500);
    }

    static String text(String value, int limit) {
        if (value == null || value.isBlank()) return null;
        require(value.indexOf('\0') < 0 && value.length() <= limit, "입력 내용은 " + limit + "자 이내여야 합니다.");
        return value;
    }

    static LocalDate date(LocalDate value) {
        require(value == null || (value.getYear() > 0 && value.getYear() <= 9999), "날짜를 확인해 주세요.");
        return value;
    }

    static LocalTime time(String value) {
        if (value == null || value.isBlank()) return null;
        require(value.length() == 5, "시간을 HH:mm 형식으로 입력해 주세요.");
        try {
            return LocalTime.parse(value);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "시간을 확인해 주세요.");
        }
    }
}
