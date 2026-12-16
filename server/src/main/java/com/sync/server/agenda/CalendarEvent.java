package com.sync.server.agenda;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

@JsonInclude(JsonInclude.Include.NON_NULL)
record CalendarEvent(UUID id, UUID calendarId, String title, LocalDate date,
                     String startTime, String endTime, String description, String color,
                     int version, Instant deletedAt) {

    // Number preserves fractional JSON values for validation instead of truncating them to integers.
    record Input(UUID id, UUID calendarId, String title, LocalDate date, String startTime,
                 String endTime, String description, String color, Number baseVersion) {}
}
