package com.sync.server.agenda;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/events")
class CalendarEventController {
    private final CalendarEventService events;

    CalendarEventController(CalendarEventService events) {
        this.events = events;
    }

    @PostMapping
    ResponseEntity<CalendarEvent> create(@AuthenticationPrincipal UUID userId, @RequestBody CalendarEvent.Input event,
            @RequestHeader(value = ChangeLog.HEADER, required = false) UUID changeId) {
        return events.create(userId, event, changeId)
                .map(created -> ResponseEntity.status(HttpStatus.CREATED).body(created))
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    @PutMapping("/{id}")
    ResponseEntity<CalendarEvent> update(@AuthenticationPrincipal UUID userId, @PathVariable("id") UUID id,
            @RequestBody CalendarEvent.Input event,
            @RequestHeader(value = ChangeLog.HEADER, required = false) UUID changeId) {
        return events.update(userId, id, event, changeId).map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal UUID userId, @PathVariable("id") UUID id,
                @RequestParam(value = "baseVersion", required = false) Integer baseVersion,
                @RequestHeader(value = ChangeLog.HEADER, required = false) UUID changeId) {
        events.delete(userId, id, baseVersion, changeId);
    }

    @GetMapping("/{id}/revisions")
    List<EventRevision> revisions(@AuthenticationPrincipal UUID userId, @PathVariable("id") UUID id) {
        return events.revisions(userId, id);
    }

    @ExceptionHandler(EventConflict.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    Map<String, Object> conflict(EventConflict conflict) {
        return Map.of("message", conflict.getMessage(), "current", conflict.current());
    }
}
