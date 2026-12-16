package com.sync.server.realtime;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup;

import com.jayway.jsonpath.JsonPath;
import com.sync.server.DbActor;
import com.sync.server.PostgresTestConfig;
import com.sync.server.account.AccountService;
import com.sync.server.account.UserAccount;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageHandler;
import org.springframework.messaging.SubscribableChannel;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;

@SpringBootTest
@ActiveProfiles("local")
@Import(PostgresTestConfig.class)
class AgendaNotificationsTest {
    @Autowired @Qualifier("brokerChannel") SubscribableChannel broker;
    @Autowired TransactionTemplate transactions;
    @Autowired JdbcTemplate jdbc;
    @Autowired AgendaNotifications notifications;
    @Autowired AccountService accounts;
    private final List<Message<?>> sent = new ArrayList<>();
    private final MessageHandler capture = sent::add;
    private MockMvc mvc;

    @BeforeEach
    void setUp(@Autowired WebApplicationContext context) {
        mvc = webAppContextSetup(context).apply(springSecurity()).build();
        broker.subscribe(capture);
    }

    @AfterEach
    void tearDown() {
        broker.unsubscribe(capture);
    }

    @Test
    void onlyCommittedChangesProduceSignals() {
        UUID user = UUID.randomUUID();
        transactions.executeWithoutResult(tx -> {
            notifications.user(user);
            assertThat(sent).isEmpty();
            tx.setRollbackOnly();
        });
        assertThat(sent).isEmpty();
        transactions.executeWithoutResult(tx -> {
            notifications.user(user);
            assertThat(sent).isEmpty();
        });
        expectRecipients(user);
    }

    @Test
    void calendarSignalsRespectCurrentMembershipAndPendingInvitations() throws Exception {
        var owner = account();
        var member = account();
        var pending = account();
        var result = as(owner, post("/api/calendars").content("{\"name\":\"팀\"}"), 201);
        String id = JsonPath.read(result, "$.id");
        String path = "/api/calendars/" + id;
        expectRecipients(owner.id());
        for (var recipient : List.of(member, pending)) {
            as(owner, post(path + "/invitations").content("""
                    {"email":"%s","role":"VIEWER"}
                    """.formatted(recipient.email())), 204);
            expectRecipients(owner.id(), recipient.id());
        }
        String invitation = JsonPath.read(as(member, get("/api/invitations"), 200), "$[0].id");
        as(member, post("/api/invitations/" + invitation + "/accept"), 204);
        expectRecipients(owner.id(), member.id());
        transactions.executeWithoutResult(tx -> {
            DbActor.bind(jdbc, owner.id());
            notifications.calendar(UUID.fromString(id));
        });
        expectRecipients(owner.id(), member.id());
        as(owner, patch(path + "/members/" + member.id()).content("{\"role\":\"EDITOR\"}"), 204);
        expectRecipients(owner.id(), member.id());
        as(owner, patch(path).content("{\"name\":\"변경\"}"), 204);
        expectRecipients(owner.id(), member.id(), pending.id());
        as(owner, delete(path + "/members/" + member.id()), 204);
        expectRecipients(owner.id(), member.id());
        as(owner, delete(path), 204);
        expectRecipients(owner.id(), pending.id());
    }

    private void expectRecipients(UUID... users) {
        assertThat(sent).allSatisfy(message ->
                assertThat(new String((byte[]) message.getPayload(), UTF_8)).isEqualTo("CHANGED"));
        assertThat(sent).extracting(message -> SimpMessageHeaderAccessor.getDestination(message.getHeaders()))
                .containsExactlyInAnyOrderElementsOf(List.of(users).stream()
                        .map(id -> "/user/" + id + "/queue/agenda").toList());
        sent.clear();
    }

    private UserAccount account() {
        String key = UUID.randomUUID().toString();
        return accounts.signIn("local:" + key, "사용자", key + "@example.com", null);
    }

    private String as(UserAccount user, MockHttpServletRequestBuilder request, int expected) throws Exception {
        var auth = UsernamePasswordAuthenticationToken.authenticated(user.id(), null, List.of());
        return mvc.perform(request.contentType(MediaType.APPLICATION_JSON).with(authentication(auth)).with(csrf()))
                .andExpect(status().is(expected)).andReturn().getResponse().getContentAsString();
    }
}
