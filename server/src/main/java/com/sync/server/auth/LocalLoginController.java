package com.sync.server.auth;

import com.sync.server.account.AccountService;
import com.sync.server.account.UserAccount;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@Profile("local")
@RestController
class LocalLoginController {
    private final AccountService accounts;
    private final SyncSession sessions;

    LocalLoginController(AccountService accounts, SyncSession sessions) {
        this.accounts = accounts;
        this.sessions = sessions;
    }

    @PostMapping("/api/auth/local/{id:[ab]}")
    UserAccount login(@PathVariable("id") String id, HttpServletRequest request,
                      HttpServletResponse response) {
        var user = accounts.signIn("local:" + id, "시험 계정 " + id.toUpperCase(),
                id + "@sync.example", null);
        sessions.clear(request);
        sessions.start(request, response, user);
        return user;
    }
}
