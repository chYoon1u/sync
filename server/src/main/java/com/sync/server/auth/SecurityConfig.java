package com.sync.server.auth;

import com.sync.server.account.AccountService;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.oauth2.client.CommonOAuth2Provider;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.HttpSessionOAuth2AuthorizedClientRepository;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.util.Assert;

@Configuration(proxyBeanMethods = false)
class SecurityConfig {
    @Bean
    ClientRegistrationRepository googleClients(
            @Value("${GOOGLE_CLIENT_ID:}") String id,
            @Value("${GOOGLE_CLIENT_SECRET:}") String secret,
            @Value("${sync.app-url}") String appUrl) {
        if (id.isBlank() && secret.isBlank()) return registrationId -> null;
        Assert.isTrue(!id.isBlank() && !secret.isBlank(),
                "Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
        var google = CommonOAuth2Provider.GOOGLE.getBuilder("google")
                .clientId(id).clientSecret(secret)
                .scope("openid", "profile", "email")
                .issuerUri("https://accounts.google.com")
                .redirectUri(appUrl + "/login/oauth2/code/google")
                .build();
        return new InMemoryClientRegistrationRepository(google);
    }

    @Bean
    HttpSessionSecurityContextRepository sessions() {
        return new HttpSessionSecurityContextRepository();
    }

    @Bean
    SecurityFilterChain security(HttpSecurity http, Environment environment,
            ClientRegistrationRepository clients, HttpSessionSecurityContextRepository sessions,
            AccountService accounts, SyncSession syncSession, @Value("${sync.app-url}") String appUrl)
            throws Exception {
        http.securityContext(context -> context.securityContextRepository(sessions))
                .requestCache(cache -> cache.disable())
                .authorizeHttpRequests(auth -> {
                    auth.requestMatchers(HttpMethod.GET, "/api/auth/config").permitAll();
                    if (environment.matchesProfiles("local")) {
                        auth.requestMatchers(HttpMethod.POST, "/api/auth/local/*").permitAll();
                    }
                    auth.requestMatchers("/api/**").authenticated().anyRequest().denyAll();
                })
                .exceptionHandling(errors -> errors.authenticationEntryPoint((request, response, ex) ->
                        response.setStatus(HttpServletResponse.SC_UNAUTHORIZED)))
                .logout(logout -> logout.logoutUrl("/logout")
                        .deleteCookies("SYNCSESSION")
                        .logoutSuccessHandler((request, response, auth) ->
                                response.setStatus(HttpServletResponse.SC_NO_CONTENT)));

        if (clients.findByRegistrationId("google") != null) {
            http.oauth2Login(login -> login
                    .clientRegistrationRepository(clients)
                    .authorizedClientRepository(new HttpSessionOAuth2AuthorizedClientRepository())
                    .failureUrl(appUrl + "/?login=error")
                    .successHandler((request, response, authentication) -> {
                        // Spring has already verified the OIDC response. Never accept a subject from the UI.
                        var user = (OidcUser) authentication.getPrincipal();
                        var token = user.getIdToken();
                        syncSession.clear(request);
                        if (!Boolean.TRUE.equals(token.getEmailVerified()) || token.getEmail() == null
                                || token.getEmail().isBlank()) {
                            response.sendRedirect(appUrl + "/?login=error");
                            return;
                        }
                        var account = accounts.signIn("google:" + token.getSubject(),
                                user.getFullName(), token.getEmail(), user.getPicture());
                        syncSession.start(request, response, account);
                        response.sendRedirect(appUrl + "/");
                    }));
        }
        return http.build();
    }
}
