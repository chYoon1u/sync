package com.sync.server.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.oauth2.client.web.DefaultOAuth2AuthorizationRequestResolver;

class GoogleClientConfigTest {
    private static final String APP = "http://127.0.0.1:5173";
    private final SecurityConfig security = new SecurityConfig();

    @Test
    void googleUsesTheWebCallbackAndNeverPutsTheSecretInTheRedirect() {
        var clients = security.googleClients("example.apps.googleusercontent.com", "test-secret", APP);
        var resolver = new DefaultOAuth2AuthorizationRequestResolver(clients, "/oauth2/authorization");
        var request = resolver.resolve(new MockHttpServletRequest("GET", "/oauth2/authorization/google"), "google");
        assertThat(request.getRedirectUri()).isEqualTo(APP + "/login/oauth2/code/google");
        assertThat(request.getAuthorizationRequestUri())
                .startsWith("https://accounts.google.com/").doesNotContain("test-secret");
        assertThat(request.getScopes()).containsExactlyInAnyOrder("openid", "email", "profile");
        assertThat(request.getState()).isNotBlank();
    }

    @Test
    void missingCredentialsDisableGoogleAndPartialConfigurationFailsFast() {
        assertThat(security.googleClients("", "", APP).findByRegistrationId("google")).isNull();
        assertThatThrownBy(() -> security.googleClients("client", "", APP))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
