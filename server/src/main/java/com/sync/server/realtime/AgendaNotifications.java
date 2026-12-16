package com.sync.server.realtime;

import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.event.TransactionalEventListener;

@Service
public class AgendaNotifications {
    static final String QUEUE = "/queue/agenda";
    private record Change(UUID recipient) {}

    private final JdbcTemplate jdbc;
    private final ApplicationEventPublisher events;
    private final SimpMessagingTemplate messages;

    public AgendaNotifications(JdbcTemplate jdbc, ApplicationEventPublisher events, SimpMessagingTemplate messages) {
        this.jdbc = jdbc;
        this.events = events;
        this.messages = messages;
    }

    public void user(UUID userId) {
        events.publishEvent(new Change(userId));
    }

    // Capture recipients under the caller's calendar lock, before any cascading deletion.
    public void calendar(UUID calendarId) {
        jdbc.queryForList("SELECT user_id FROM public.sync_calendar_recipients(?)", UUID.class, calendarId)
                .forEach(this::user);
    }

    // The default phase is AFTER_COMMIT. Clients reload data through the authorized HTTP endpoints.
    @TransactionalEventListener
    void send(Change change) {
        messages.convertAndSendToUser(change.recipient().toString(), QUEUE, "CHANGED");
    }
}
