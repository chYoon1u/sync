package com.sync.server.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.messaging.simp.stomp.StompCommand.*;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.http.server.ServletServerHttpResponse;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.adapter.standard.StandardWebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import org.springframework.web.socket.handler.WebSocketSessionDecorator;

class AgendaSocketTest {
    private static final String ORIGIN = "http://127.0.0.1:5173";
    private static final String QUEUE = "/user/queue/agenda";
    private final UUID id = UUID.randomUUID();
    private final UsernamePasswordAuthenticationToken user =
            UsernamePasswordAuthenticationToken.authenticated(id, null, List.of());
    private final Map<String, Object> attributes = new HashMap<>();
    private final AgendaSocketConfig.InboxAccess access = new AgendaSocketConfig.InboxAccess();
    private final MessageChannel channel = (message, timeout) -> true;

    private static final class TestSocket extends WebSocketSessionDecorator {
        private CloseStatus status;

        TestSocket() {
            super(new StandardWebSocketSession(new HttpHeaders(), Map.of(), null, null));
        }

        @Override public boolean isOpen() { return status == null; }
        @Override public void close(CloseStatus status) { this.status = status; }
    }

    @Test
    void handshakeRequiresAnAuthenticatedSessionAndTheExactAppOrigin() {
        var request = new MockHttpServletRequest();
        request.addHeader(HttpHeaders.ORIGIN, "http://127.0.0.1:8080");
        request.setSession(new MockHttpSession());
        var result = new MockHttpServletResponse();
        var response = new ServletServerHttpResponse(result);
        var handshake = new SessionSockets(ORIGIN);
        var handler = new TextWebSocketHandler();
        assertThat(handshake.beforeHandshake(new ServletServerHttpRequest(request), response, handler, attributes))
                .isFalse();
        assertThat(result.getStatus()).isEqualTo(HttpStatus.FORBIDDEN.value());
        request.removeHeader(HttpHeaders.ORIGIN);
        request.addHeader(HttpHeaders.ORIGIN, ORIGIN);
        assertThat(handshake.beforeHandshake(new ServletServerHttpRequest(request), response, handler, attributes))
                .isFalse();
        assertThat(result.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED.value());
    }

    @Test
    void sessionInvalidationClosesEveryAttachedTab() throws Exception {
        var request = new MockHttpServletRequest();
        var session = new MockHttpSession();
        request.setSession(session);
        request.setUserPrincipal(user);
        request.addHeader(HttpHeaders.ORIGIN, ORIGIN);
        var handler = new SessionSockets.Handler(new TextWebSocketHandler());
        var tabs = List.of(new TestSocket(), new TestSocket());
        for (var socket : tabs) {
            assertThat(new SessionSockets(ORIGIN).beforeHandshake(new ServletServerHttpRequest(request),
                    new ServletServerHttpResponse(new MockHttpServletResponse()), handler, socket.getAttributes()))
                    .isTrue();
            handler.afterConnectionEstablished(socket);
            assertThat(socket.isOpen()).isTrue();
        }
        session.invalidate();
        assertThat(tabs).allSatisfy(socket -> assertThat(socket.status).isEqualTo(CloseStatus.POLICY_VIOLATION));
    }

    @Test
    void onlyTheBoundAccountCanSubscribeAndClientsCannotPublish() {
        assertThat(accepted(SUBSCRIBE, null, QUEUE)).isFalse();
        assertThat(accepted(CONNECT, null, null)).isFalse();
        assertThat(accepted(CONNECT, UUID.randomUUID(), null)).isFalse();
        assertThat(accepted(CONNECT, id, null)).isTrue();
        assertThat(accepted(SUBSCRIBE, null, QUEUE)).isTrue();
        assertThat(accepted(SUBSCRIBE, null, "/queue/agenda")).isFalse();
        assertThat(accepted(SUBSCRIBE, null, "/user/" + id + "/queue/agenda")).isFalse();
        assertThat(accepted(SEND, null, QUEUE)).isFalse();
    }

    private boolean accepted(StompCommand command, UUID account, String destination) {
        var headers = StompHeaderAccessor.create(command);
        headers.setUser(user);
        headers.setSessionAttributes(attributes);
        if (account != null) headers.setNativeHeader("X-Sync-Account", account.toString());
        if (destination != null) headers.setDestination(destination);
        var message = MessageBuilder.createMessage(new byte[0], headers.getMessageHeaders());
        return access.preSend(message, channel) != null;
    }
}
