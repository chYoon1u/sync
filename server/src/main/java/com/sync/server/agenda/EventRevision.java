package com.sync.server.agenda;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

@JsonInclude(JsonInclude.Include.NON_NULL)
record EventRevision(int version, String action, UUID editorId, String editorName, Instant changedAt,
                     String title, LocalDate date, String startTime, String endTime, String description) {}
