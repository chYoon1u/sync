package com.sync.server.auth;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.redirectedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.sync.server.PostgresTestConfig;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.util.UriComponentsBuilder;
import org.springframework.web.util.UriUtils;

@SpringBootTest(properties = "sync.app-url=http://127.0.0.1:5173")
@Import({PostgresTestConfig.class, GoogleLoginTest.TestProvider.class})
class GoogleLoginTest {
    private static final String APP = "http://127.0.0.1:5173";
    private static final String CLIENT = "sync-test";
    private static final String CALLBACK = "/login/oauth2/code/google";

    @Autowired TestProvider provider;
    private MockMvc mvc;

    @BeforeEach
    void setup(@Autowired WebApplicationContext context) {
        mvc = webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void testAccountLoginIsNotAvailableInTheDefaultProfile() throws Exception {
        mvc.perform(get("/api/auth/config")).andExpect(jsonPath("$.googleEnabled").value(true))
                .andExpect(jsonPath("$.localEnabled").value(false));
        mvc.perform(post("/api/auth/local/a").with(csrf())).andExpect(status().isUnauthorized());
    }

    @Test
    void verifiedIdTokenCreatesSyncSession() throws Exception {
        var session = login(CLIENT, true, "/");
        assertThat(session).isNotNull();
        mvc.perform(get("/api/me").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").isNotEmpty())
                .andExpect(jsonPath("$.displayName").value("Sync Tester"))
                .andExpect(jsonPath("$.email").value("tester@example.com"))
                .andExpect(jsonPath("$.sub").doesNotExist())
                .andExpect(jsonPath("$.accessToken").doesNotExist());
    }

    @Test
    void correctlySignedTokenForAnotherClientIsRejected() throws Exception {
        assertLoginRejected("other-client", true);
    }

    @Test
    void unverifiedEmailInIdTokenIsRejectedEvenWhenUserInfoSaysVerified() throws Exception {
        assertLoginRejected(CLIENT, false);
    }

    private void assertLoginRejected(String audience, boolean verified) throws Exception {
        var session = login(audience, verified, "/?login=error");
        var request = get("/api/me");
        if (session != null) request.session(session);
        mvc.perform(request).andExpect(status().isUnauthorized());
    }

    private MockHttpSession login(String audience, boolean verified, String expectedPath) throws Exception {
        var start = mvc.perform(get("/oauth2/authorization/google"))
                .andExpect(status().is3xxRedirection()).andReturn();
        String location = start.getResponse().getRedirectedUrl();
        assertThat(location).startsWith(provider.issuer + "/authorize?");
        var params = UriComponentsBuilder.fromUriString(location).build().getQueryParams();
        String state = UriUtils.decode(params.getFirst("state"), UTF_8);
        String code = provider.issueCode(audience, verified, UriUtils.decode(params.getFirst("nonce"), UTF_8));

        var callback = mvc.perform(get(CALLBACK)
                        .session((MockHttpSession) start.getRequest().getSession(false))
                        .param("state", state).param("code", code))
                .andExpect(redirectedUrl(APP + expectedPath)).andReturn();
        return (MockHttpSession) callback.getRequest().getSession(false);
    }

    // Only the provider is substituted. Spring still exchanges the code and verifies the JWT.
    @TestConfiguration(proxyBeanMethods = false)
    static class TestProvider {
        private static final String PROFILE = """
                {"sub":"1234567890","name":"Sync Tester","email":"tester@example.com","email_verified":true}
                """;
        private final ConcurrentHashMap<String, String> tokens = new ConcurrentHashMap<>();
        private final RSAKey key;
        private final HttpServer server;
        private final String issuer;

        TestProvider() throws Exception {
            key = new RSAKeyGenerator(2048).keyID("test-key").generate();
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            issuer = "http://127.0.0.1:" + server.getAddress().getPort();
            server.createContext("/jwks", e -> json(e, new JWKSet(key.toPublicJWK()).toString()));
            server.createContext("/userinfo", e -> json(e, PROFILE));
            server.createContext("/token", e -> {
                String body = new String(e.getRequestBody().readAllBytes(), UTF_8);
                String code = UriComponentsBuilder.newInstance().query(body).build().getQueryParams().getFirst("code");
                String token = tokens.remove(code);
                json(e, """
                        {"access_token":"test-token","token_type":"Bearer","expires_in":300,"id_token":"%s"}
                        """.formatted(token));
            });
            server.start();
        }

        @Bean
        @Primary
        ClientRegistrationRepository testRegistrations() {
            return new InMemoryClientRegistrationRepository(ClientRegistration.withRegistrationId("google")
                    .clientId(CLIENT).clientSecret("test-secret")
                    .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                    .redirectUri(APP + CALLBACK).scope("openid", "profile", "email")
                    .issuerUri(issuer).authorizationUri(issuer + "/authorize").tokenUri(issuer + "/token")
                    .jwkSetUri(issuer + "/jwks").userInfoUri(issuer + "/userinfo")
                    .userNameAttributeName("sub").build());
        }

        String issueCode(String audience, boolean verified, String nonce) throws Exception {
            Instant now = Instant.now();
            var claims = new JWTClaimsSet.Builder(JWTClaimsSet.parse(PROFILE))
                    .issuer(issuer).audience(audience).claim("nonce", nonce).claim("email_verified", verified)
                    .issueTime(Date.from(now)).expirationTime(Date.from(now.plusSeconds(300))).build();
            var jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(key.getKeyID()).build(), claims);
            jwt.sign(new RSASSASigner(key));
            String code = UUID.randomUUID().toString();
            tokens.put(code, jwt.serialize());
            return code;
        }

        private static void json(HttpExchange exchange, String body) throws IOException {
            try (exchange) {
                byte[] data = body.getBytes(UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, data.length);
                exchange.getResponseBody().write(data);
            }
        }

        @PreDestroy
        void stop() {
            server.stop(0);
        }
    }
}
