package com.sync.server.realtime;

import jakarta.servlet.http.HttpSession;
import jakarta.servlet.http.HttpSessionBindingEvent;
import jakarta.servlet.http.HttpSessionBindingListener;
import java.io.IOException;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.security.core.Authentication;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.WebSocketHandlerDecorator;
import org.springframework.web.socket.server.HandshakeInterceptor;

final class SessionSockets implements HandshakeInterceptor {
    private static final Logger log = LoggerFactory.getLogger(SessionSockets.class);
    private static final String HTTP = SessionSockets.class.getName() + ".http";
    private static final String SOCKET = SessionSockets.class.getName() + ".socket";
    private final String origin;

    SessionSockets(String origin) {
        this.origin = origin;
    }

    @Override
    public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response,
            WebSocketHandler handler, Map<String, Object> attributes) {
        // Also enforce the configured origin on direct connections to the backend.
        if (!origin.equals(request.getHeaders().getOrigin())) {
            response.setStatusCode(HttpStatus.FORBIDDEN);
            return false;
        }
        if (request instanceof ServletServerHttpRequest servlet
                && request.getPrincipal() instanceof Authentication auth && auth.isAuthenticated()
                && auth.getPrincipal() instanceof UUID) {
            HttpSession session = servlet.getServletRequest().getSession(false);
            if (session != null) {
                attributes.put(HTTP, session);
                return true;
            }
        }
        response.setStatusCode(HttpStatus.UNAUTHORIZED);
        return false;
    }

    @Override
    public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response,
            WebSocketHandler handler, Exception exception) {}

    static final class Handler extends WebSocketHandlerDecorator {
        Handler(WebSocketHandler delegate) {
            super(delegate);
        }

        @Override
        public void afterConnectionEstablished(WebSocketSession socket) throws Exception {
            var session = (HttpSession) socket.getAttributes().get(HTTP);
            socket.getAttributes().put(SOCKET, socket);
            super.afterConnectionEstablished(socket);
            try {
                session.setAttribute(SOCKET + socket.getId(), new CloseOnLogout(socket));
            } catch (IllegalStateException expiredDuringHandshake) {
                close(socket.getAttributes());
            }
        }

        @Override
        public void afterConnectionClosed(WebSocketSession socket, CloseStatus status) throws Exception {
            var session = (HttpSession) socket.getAttributes().get(HTTP);
            try {
                session.removeAttribute(SOCKET + socket.getId());
            } catch (IllegalStateException alreadyExpired) {
                // The session may have initiated this close.
            }
            super.afterConnectionClosed(socket, status);
        }
    }

    // Each browser tab gets its own binding. Invalidation and expiry unbind all of them.
    private record CloseOnLogout(WebSocketSession socket) implements HttpSessionBindingListener {
        @Override
        public void valueUnbound(HttpSessionBindingEvent event) {
            close(socket.getAttributes());
        }
    }

    static void close(Map<String, Object> attributes) {
        if (attributes.get(SOCKET) instanceof WebSocketSession socket && socket.isOpen()) {
            try {
                socket.close(CloseStatus.POLICY_VIOLATION);
            } catch (IOException ex) {
                log.warn("실시간 연결을 닫지 못했습니다.", ex);
            }
        }
    }
}
