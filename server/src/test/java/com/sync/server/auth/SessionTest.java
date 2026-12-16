package com.sync.server.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup;

import com.sync.server.PostgresTestConfig;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.context.WebApplicationContext;

@SpringBootTest
@ActiveProfiles("local")
@Import(PostgresTestConfig.class)
class SessionTest {
    private MockMvc mvc;

    @BeforeEach
    void setup(@Autowired WebApplicationContext context) {
        mvc = webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void loginAndLogoutRequireCsrfAndInvalidateTheOldSession() throws Exception {
        mvc.perform(get("/api/me")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/config"))
                .andExpect(jsonPath("$.localEnabled").value(true))
                .andExpect(jsonPath("$.csrfToken").isNotEmpty())
                .andExpect(jsonPath("$.csrfHeader").value("X-CSRF-TOKEN"));
        mvc.perform(post("/api/auth/local/a")).andExpect(status().isForbidden());

        var session = login("a");
        mvc.perform(get("/api/me").session(session))
                .andExpect(status().isOk()).andExpect(jsonPath("$.email").value("a@sync.example"))
                .andExpect(jsonPath("$.subject").doesNotExist());
        mvc.perform(post("/logout").session(session)).andExpect(status().isForbidden());
        mvc.perform(post("/logout").session(session).with(csrf())).andExpect(status().isNoContent())
                .andExpect(cookie().maxAge("SYNCSESSION", 0));
        assertThat(session.isInvalid()).isTrue();
        mvc.perform(get("/api/me").cookie(new jakarta.servlet.http.Cookie("SYNCSESSION", session.getId())))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void twoSessionsAreIndependentAndReloginKeepsTheSameUser() throws Exception {
        var first = login("a");
        var second = login("b");
        var a = mvc.perform(get("/api/me").session(first)).andReturn().getResponse().getContentAsString();
        mvc.perform(get("/api/me").session(second)).andExpect(jsonPath("$.email").value("b@sync.example"));
        mvc.perform(get("/api/me").session(login("a"))).andExpect(content().string(a));
        mvc.perform(get("/api/me").session(first)).andExpect(jsonPath("$.email").value("a@sync.example"));
    }

    private MockHttpSession login(String id) throws Exception {
        var anon = new MockHttpSession();
        var result = mvc.perform(post("/api/auth/local/" + id).session(anon).with(csrf()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").isNotEmpty()).andReturn();
        assertThat(anon.isInvalid()).isTrue();
        return (MockHttpSession) result.getRequest().getSession(false);
    }
}
