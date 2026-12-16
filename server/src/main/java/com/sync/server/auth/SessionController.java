package com.sync.server.auth;

import com.sync.server.account.AccountService;
import com.sync.server.account.UserAccount;
import java.util.UUID;
import org.springframework.core.env.Environment;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class SessionController {
    private final AccountService accounts;
    private final boolean googleEnabled;
    private final boolean localEnabled;

    SessionController(AccountService accounts, ClientRegistrationRepository clients, Environment environment) {
        this.accounts = accounts;
        this.googleEnabled = clients.findByRegistrationId("google") != null;
        this.localEnabled = environment.matchesProfiles("local");
    }

    record AuthConfig(boolean googleEnabled, boolean localEnabled, String csrfToken, String csrfHeader) {}

    @GetMapping("/api/auth/config")
    AuthConfig authConfig(CsrfToken csrf) {
        return new AuthConfig(googleEnabled, localEnabled, csrf.getToken(), csrf.getHeaderName());
    }

    @GetMapping("/api/me")
    ResponseEntity<UserAccount> currentUser(@AuthenticationPrincipal UUID userId) {
        if (userId == null) return ResponseEntity.status(401).build();
        return accounts.findById(userId).map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.status(401).build());
    }
}
