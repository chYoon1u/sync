package com.sync.server.agenda;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

@JsonInclude(JsonInclude.Include.NON_NULL)
record Todo(UUID id, String title, Boolean completed, String priority, LocalDate dueDate,
            String dueTime, String memo, UUID routineId, UUID seriesId, Instant createdAt,
            UUID calendarId, Integer version, Number baseVersion) {
    Todo {
        completed = Boolean.TRUE.equals(completed);
    }

    Todo withId(UUID newId) {
        return new Todo(newId, title, completed, priority, dueDate, dueTime, memo, routineId, seriesId,
                createdAt, calendarId, version, baseVersion);
    }
}
