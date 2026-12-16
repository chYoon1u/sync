package com.sync.server.agenda;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup;

import com.sync.server.PostgresTestConfig;
import com.sync.server.account.AccountService;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.context.WebApplicationContext;

@SpringBootTest
@ActiveProfiles("local")
@Import(PostgresTestConfig.class)
class ChangeLogTest {
    private static final String BATCH = "/api/todos/batch";
    private static final String EVENTS = "/api/events";
    private static final String CREATE = """
            {"id":"%s","title":"Meeting","date":"2026-12-31"}
            """;
    @Autowired AccountService accounts;
    private MockMvc mvc;
    private UUID user;

    @BeforeEach
    void setup(@Autowired WebApplicationContext context) {
        mvc = webAppContextSetup(context).apply(springSecurity()).build();
        user = account();
    }

    @Test
    void concurrentRetriesApplyOneBatchOfTenTodosAndPreserveMapKeyIndependence() throws Exception {
        UUID change = UUID.randomUUID();
        var ids = Stream.generate(UUID::randomUUID).limit(10).toList();
        String batch = ids.stream().map(id -> "{\"id\":\"" + id + "\",\"title\":\"Task\"}")
                .collect(Collectors.joining(",", "{\"created\":[", "]}"));
        assertThat(race(() -> send(change, post(BATCH).content(batch)))).containsExactly(204, 204);
        send(change, post(BATCH).content(batch.replace("Task", "Other"))).andExpect(status().isConflict());
        as(user, get("/api/agenda")).andExpect(jsonPath("$.todos.length()").value(10))
                .andExpect(jsonPath("$.todos[0].title").value("Task"));

        UUID removal = UUID.randomUUID();
        String delete = """
                {"deleted":["%s","%s"],"deleteVersions":{"%s":1,"%s":1}}
                """;
        var a = ids.get(0);
        var b = ids.get(1);
        send(removal, post(BATCH).content(delete.formatted(a, b, a, b))).andExpect(status().isNoContent());
        send(removal, post(BATCH).content(delete.formatted(a, b, b, a))).andExpect(status().isNoContent())
                .andExpect(header().string("X-Sync-Replayed", "true"));
        as(user, get("/api/agenda")).andExpect(jsonPath("$.todos.length()").value(8));
    }

    @Test
    void lostResponsesDoNotDuplicateEventRevisionsOrResurrectDeletedEvents() throws Exception {
        UUID event = UUID.randomUUID(), create = UUID.randomUUID(), edit = UUID.randomUUID(), remove = UUID.randomUUID();
        String path = EVENTS + "/" + event;
        String input = CREATE.formatted(event);
        String update = """
                {"title":"Edited","date":"2027-01-01","baseVersion":1}
                """;
        send(create, post(EVENTS).content(input)).andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(event.toString()));
        send(create, post(EVENTS).content(input)).andExpect(status().isNoContent()).andExpect(content().string(""));
        assertThat(race(() -> send(edit, put(path).content(update)))).containsExactlyInAnyOrder(200, 204);
        send(edit, put(path).content("""
                {"baseVersion":1,"date":"2027-01-01","title":"Edited"}
                """)).andExpect(status().isNoContent()).andExpect(content().string(""));
        send(edit, put(EVENTS + "/" + UUID.randomUUID()).content(update)).andExpect(status().isConflict());
        send(edit, delete(path + "?baseVersion=2")).andExpect(status().isConflict());
        send(remove, delete(path + "?baseVersion=2")).andExpect(status().isNoContent());
        send(remove, delete(path + "?baseVersion=2")).andExpect(status().isNoContent());
        send(remove, delete(path + "?baseVersion=3")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.current").doesNotExist());
        send(create, post(EVENTS).content(input)).andExpect(status().isNoContent());
        as(user, get("/api/agenda")).andExpect(jsonPath("$.events").isEmpty());
        as(user, get(path + "/revisions")).andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].action").value("DELETE"))
                .andExpect(jsonPath("$[1].action").value("UPDATE"))
                .andExpect(jsonPath("$[2].action").value("CREATE"));
    }

    @Test
    void failedRequestsRollBackClaimsAndAnotherAccountCannotReuseAnEventId() throws Exception {
        UUID change = UUID.randomUUID(), event = UUID.randomUUID(), other = account();
        send(change, post(EVENTS).content("{}")).andExpect(status().isBadRequest());
        send(change, post(EVENTS).content(CREATE.formatted(event))).andExpect(status().isCreated());
        as(other, post(EVENTS).header(ChangeLog.HEADER, change).content(CREATE.formatted(event)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.current").doesNotExist());
        as(other, post(EVENTS).header(ChangeLog.HEADER, change).content(CREATE.formatted(UUID.randomUUID())))
                .andExpect(status().isCreated());
        // Legacy requests continue to receive server-assigned IDs.
        as(other, post(EVENTS).content(CREATE.formatted(event))).andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(org.hamcrest.Matchers.not(event.toString())));
    }

    private List<Integer> race(Callable<ResultActions> request) throws Exception {
        var barrier = new CyclicBarrier(2);
        Callable<Integer> attempt = () -> {
            barrier.await(10, SECONDS);
            return request.call().andReturn().getResponse().getStatus();
        };
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(attempt);
            var second = pool.submit(attempt);
            return List.of(first.get(15, SECONDS), second.get(15, SECONDS));
        } finally {
            pool.shutdownNow();
        }
    }

    private UUID account() {
        String key = UUID.randomUUID().toString();
        return accounts.signIn("test:" + key, "사용자", key + "@example.test", null).id();
    }

    private ResultActions send(UUID changeId, MockHttpServletRequestBuilder request) throws Exception {
        return as(user, request.header("X-Sync-Change-Id", changeId));
    }

    private ResultActions as(UUID id, MockHttpServletRequestBuilder request) throws Exception {
        var auth = UsernamePasswordAuthenticationToken.authenticated(id, null, List.of());
        return mvc.perform(request.contentType(MediaType.APPLICATION_JSON).with(authentication(auth)).with(csrf()));
    }
}
