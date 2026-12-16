package com.sync.server.agenda;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.format.annotation.DateTimeFormat;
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
@RequestMapping("/api")
class AgendaController {
    private final TodoService todos;
    private final CalendarEventService events;

    AgendaController(TodoService todos, CalendarEventService events) {
        this.todos = todos;
        this.events = events;
    }

    record Agenda(UUID userId, List<Todo> todos, List<CalendarEvent> events) {}

    @GetMapping("/agenda")
    Agenda agenda(@AuthenticationPrincipal UUID userId,
            @RequestParam(value = "from", required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(value = "to", required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        AgendaInput.date(from);
        AgendaInput.date(to);
        AgendaInput.require(from == null || to == null || !from.isAfter(to), "조회 기간을 확인해 주세요.");
        return new Agenda(userId, todos.list(userId, from, to), events.list(userId, from, to));
    }

    @PostMapping("/todos")
    @ResponseStatus(HttpStatus.CREATED)
    Todo create(@AuthenticationPrincipal UUID userId, @RequestBody Todo todo) {
        return todos.save(userId, null, todo);
    }

    @PutMapping("/todos/{id}")
    Todo update(@AuthenticationPrincipal UUID userId, @PathVariable("id") UUID id, @RequestBody Todo todo) {
        return todos.save(userId, id, todo);
    }

    @DeleteMapping("/todos/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal UUID userId, @PathVariable("id") UUID id,
                @RequestParam(value = "baseVersion", required = false) Integer baseVersion) {
        todos.delete(userId, id, baseVersion);
    }

    @PostMapping("/todos/batch")
    ResponseEntity<Void> changeTodos(@AuthenticationPrincipal UUID userId, @RequestBody TodoService.Changes changes,
                     @RequestHeader(value = ChangeLog.HEADER, required = false) UUID changeId) {
        return todos.apply(userId, changes, changeId) ? ResponseEntity.noContent().build()
                : ResponseEntity.noContent().header("X-Sync-Replayed", "true").build();
    }

    @ExceptionHandler(TodoService.Conflict.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    Map<String, Object> conflict(TodoService.Conflict conflict) {
        return Map.of("message", conflict.getMessage(), "current", conflict.current());
    }
}
