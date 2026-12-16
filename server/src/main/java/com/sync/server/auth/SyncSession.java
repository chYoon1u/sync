package com.sync.server.auth;

import com.sync.server.account.UserAccount;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.stereotype.Service;

@Service
class SyncSession {
    private final HttpSessionSecurityContextRepository sessions;

    SyncSession(HttpSessionSecurityContextRepository sessions) {
        this.sessions = sessions;
    }

    void clear(HttpServletRequest request) {
        SecurityContextHolder.clearContext();
        var previous = request.getSession(false);
        if (previous != null) previous.invalidate();
    }

    // Start a fresh session containing only the internal identity, not Google tokens.
    void start(HttpServletRequest request, HttpServletResponse response, UserAccount user) {
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(
                user.id(), null, AuthorityUtils.createAuthorityList("ROLE_USER")));
        SecurityContextHolder.setContext(context);
        sessions.saveContext(context, request, response);
    }
}
