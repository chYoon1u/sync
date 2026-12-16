package com.sync.server.realtime;

import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Lazy;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.SimpMessageType;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.security.core.Authentication;
import org.springframework.web.socket.config.annotation.EnableWebSocketMessageBroker;
import org.springframework.web.socket.config.annotation.StompEndpointRegistry;
import org.springframework.web.socket.config.annotation.WebSocketMessageBrokerConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketTransportRegistration;

@Configuration(proxyBeanMethods = false)
@EnableWebSocketMessageBroker
class AgendaSocketConfig implements WebSocketMessageBrokerConfigurer {
    private final String origin;
    private final TaskScheduler scheduler;

    AgendaSocketConfig(@Value("${sync.app-url}") String origin,
            @Lazy @Qualifier("messageBrokerTaskScheduler") TaskScheduler scheduler) {
        this.origin = origin;
        this.scheduler = scheduler;
    }

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        // Changes are read back over HTTP. No ordering is needed for identical invalidations.
        // Spring's ordered channel reuses frozen headers when one account has several tabs.
        registry.addEndpoint("/api/ws").setAllowedOrigins(origin).addInterceptors(new SessionSockets(origin));
    }

    @Override
    public void configureWebSocketTransport(WebSocketTransportRegistration transport) {
        transport.addDecoratorFactory(SessionSockets.Handler::new);
    }

    @Override
    public void configureMessageBroker(MessageBrokerRegistry registry) {
        registry.enableSimpleBroker("/queue").setTaskScheduler(scheduler).setHeartbeatValue(new long[]{10000, 10000});
    }

    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        registration.interceptors(new InboxAccess());
    }

    static final class InboxAccess implements ChannelInterceptor {
        private static final String CONNECTED = InboxAccess.class.getName();

        @Override
        public Message<?> preSend(Message<?> message, MessageChannel channel) {
            var headers = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
            if (headers == null || headers.getSessionAttributes() == null) return null;
            if (headers.getCommand() == StompCommand.DISCONNECT || allowed(headers)) return message;
            // Reject the frame and close the unauthorized connection.
            SessionSockets.close(headers.getSessionAttributes());
            return null;
        }

        private boolean allowed(StompHeaderAccessor headers) {
            if (!(headers.getUser() instanceof Authentication auth) || !auth.isAuthenticated()
                    || !(auth.getPrincipal() instanceof UUID userId)) return false;
            var session = headers.getSessionAttributes();
            var command = headers.getCommand();
            if (command == StompCommand.CONNECT || command == StompCommand.STOMP) {
                return List.of(userId.toString()).equals(headers.getNativeHeader("X-Sync-Account"))
                        && session.putIfAbsent(CONNECTED, userId) == null;
            }
            if (!userId.equals(session.get(CONNECTED))) return false;
            return headers.getMessageType() == SimpMessageType.HEARTBEAT
                    || command == StompCommand.UNSUBSCRIBE
                    || (command == StompCommand.SUBSCRIBE
                        && ("/user" + AgendaNotifications.QUEUE).equals(headers.getDestination()));
        }
    }
}
