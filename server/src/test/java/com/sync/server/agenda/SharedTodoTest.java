package com.sync.server.agenda;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup;

import com.jayway.jsonpath.JsonPath;
import com.sync.server.PostgresTestConfig;
import com.sync.server.account.AccountService;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.context.WebApplicationContext;

@SpringBootTest
@ActiveProfiles("local")
@Import(PostgresTestConfig.class)
class SharedTodoTest {
    @Autowired PostgresTestConfig fixture;
    @Autowired JdbcTemplate jdbc;
    private MockMvc mvc;
    private UUID owner, member, calendar;

    @BeforeEach
    void setup(@Autowired WebApplicationContext context, @Autowired AccountService accounts) {
        mvc = webAppContextSetup(context).apply(springSecurity()).build();
        owner = accounts.signIn("test:" + UUID.randomUUID(), "Owner", "owner@example.test", null).id();
        member = accounts.signIn("test:" + UUID.randomUUID(), "Member", "member@example.test", null).id();
        calendar = UUID.randomUUID();
        fixture.admin().update("""
                WITH created AS (INSERT INTO shared_calendar (id, name) VALUES (?, 'Group') RETURNING id)
                INSERT INTO calendar_member (calendar_id, user_id, role) SELECT id, ?, 'OWNER' FROM created
                """, calendar, owner);
        fixture.admin().update("INSERT INTO calendar_member(calendar_id,user_id,role) VALUES (?,?,'EDITOR')", calendar, member);
    }

    @Test
    void migrationPreservesPersonalTodosAndStartsAtVersionOne(@Autowired TodoService todos) {
        UUID id = UUID.randomUUID();
        fixture.upgradeLegacy("v5_upgrade_test", admin -> admin.update("""
                INSERT INTO todo (id, owner_id, title, priority) VALUES (?, ?, 'Existing', 'medium')
                """, id, owner), "V5__shared_todos.sql");
        fixture.readLegacy(jdbc, "v5_upgrade_test", () -> {
            assertThat(todos.list(owner, null, null)).singleElement().satisfies(todo -> {
                assertThat(todo.id()).isEqualTo(id);
                assertThat(todo.version()).isEqualTo(1);
                assertThat(todo.calendarId()).isNull();
            });
        });
        fixture.readLegacy(jdbc, "v5_upgrade_test", () -> assertThat(todos.list(member, null, null)).isEmpty());
    }

    @Test
    void sharedWritesRequireCurrentEditorAccessBeforeCheckingVersions() throws Exception {
        String id = createShared(member);
        String url = "/api/todos/" + id;
        as(owner, get("/api/agenda?from=2026-12-16&to=2026-12-16"))
                .andExpect(jsonPath("$.todos[0].id").value(id))
                .andExpect(jsonPath("$.todos[0].calendarId").value(calendar.toString()));
        as(owner, put(url).content("""
                {"title":"Done","calendarId":"%s","baseVersion":1,"completed":true}
                """.formatted(calendar))).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2)).andExpect(jsonPath("$.baseVersion").doesNotExist());
        fixture.admin().update("UPDATE calendar_member SET role='VIEWER' WHERE calendar_id=? AND user_id=?", calendar, member);
        as(member, get("/api/agenda")).andExpect(jsonPath("$.todos[0].completed").value(true));
        as(member, post("/api/todos").content("""
                {"title":"Viewer","calendarId":"%s"}
                """.formatted(calendar))).andExpect(status().isForbidden());
        as(member, put(url).content("""
                {"title":"Stale","calendarId":"%s","baseVersion":1}
                """.formatted(calendar))).andExpect(status().isForbidden()).andExpect(jsonPath("$.current").doesNotExist());
        as(member, delete(url + "?baseVersion=1")).andExpect(status().isForbidden());
        as(member, post("/api/todos/batch").content("""
                {"deleted":["%s"],"deleteVersions":{"%s":2}}
                """.formatted(id, id))).andExpect(status().isForbidden());
        fixture.admin().update("DELETE FROM calendar_member WHERE calendar_id=? AND user_id=?", calendar, member);
        as(member, get("/api/agenda")).andExpect(jsonPath("$.todos").isEmpty());
        as(member, delete(url + "?baseVersion=2")).andExpect(status().isNotFound());
        fixture.admin().update("DELETE FROM shared_calendar WHERE id=?", calendar);
        as(owner, get("/api/agenda")).andExpect(jsonPath("$.todos").isEmpty());
        assertThat(fixture.admin().queryForObject("SELECT count(*) FROM todo WHERE id=?", Integer.class, UUID.fromString(id)))
                .isZero();
    }

    @Test
    void routineOccurrencesStayPersonalWhenUpdatingOrCreating() throws Exception {
        UUID routine = UUID.randomUUID();
        String url = "/api/todos/" + create(member, """
                {"title":"Routine","routineId":"%s"}
                """.formatted(routine));
        as(member, put(url).content("""
                {"title":"Shared","calendarId":"%s","baseVersion":1}
                """.formatted(calendar))).andExpect(status().isBadRequest());
        as(member, post("/api/todos").content("""
                {"title":"Shared","calendarId":"%s","routineId":"%s"}
                """.formatted(calendar, routine))).andExpect(status().isBadRequest());
        as(owner, get("/api/agenda")).andExpect(jsonPath("$.todos").isEmpty());
    }

    @Test
    void onlyEditorsCanMoveTheirOwnPersonalTodoIntoASharedCalendarAndCannotMoveItBack() throws Exception {
        String url = "/api/todos/" + create(member, "{\"title\":\"Personal\"}");
        String share = """
                {"title":"For everyone","calendarId":"%s","baseVersion":1}
                """.formatted(calendar);
        as(owner, put(url).content(share)).andExpect(status().isNotFound());
        fixture.admin().update("UPDATE calendar_member SET role='VIEWER' WHERE calendar_id=? AND user_id=?", calendar, member);
        as(member, put(url).content(share)).andExpect(status().isForbidden());
        as(owner, get("/api/agenda")).andExpect(jsonPath("$.todos").isEmpty());
        fixture.admin().update("UPDATE calendar_member SET role='EDITOR' WHERE calendar_id=? AND user_id=?", calendar, member);
        as(member, put(url).content(share)).andExpect(status().isOk()).andExpect(jsonPath("$.version").value(2));
        as(owner, get("/api/agenda")).andExpect(jsonPath("$.todos[0].title").value("For everyone"));
        as(member, put(url).content("""
                {"title":"Old private tab","baseVersion":1}
                """)).andExpect(status().isConflict()).andExpect(jsonPath("$.current.calendarId").value(calendar.toString()));
        as(member, put(url).content("""
                {"title":"Personal again","baseVersion":2}
                """)).andExpect(status().isForbidden());
        as(member, delete(url + "?baseVersion=1")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.current.version").value(2));
        as(member, delete(url + "?baseVersion=2")).andExpect(status().isNoContent());
        as(owner, delete(url + "?baseVersion=2")).andExpect(status().isNotFound());
    }

    @Test
    void versionsAreRequiredAndCannotBeSuppliedThroughResponseFields() throws Exception {
        String id = createShared(owner);
        String url = "/api/todos/" + id;
        as(owner, put(url).content("""
                {"title":"Invalid","calendarId":"%s","version":1}
                """.formatted(calendar))).andExpect(status().isBadRequest());
        as(owner, put(url).content("""
                {"title":"Invalid","calendarId":"%s","baseVersion":1.2}
                """.formatted(calendar))).andExpect(status().isBadRequest());
        as(owner, delete(url)).andExpect(status().isBadRequest());
        as(owner, delete(url + "?baseVersion=0")).andExpect(status().isBadRequest());
        as(owner, post("/api/todos/batch").content("""
                {"deleted":["%s"]}
                """.formatted(id))).andExpect(status().isBadRequest());
        as(owner, post("/api/todos/batch").content("""
                {"deleted":["%s"],"deleteVersions":{"%s":1.5}}
                """.formatted(id, id))).andExpect(status().isBadRequest());
        as(owner, get("/api/agenda")).andExpect(jsonPath("$.todos[0].version").value(1));
    }

    @Test
    void batchIsAtomicAndSuccessfulRetryDoesNotApplyTwice() throws Exception {
        String first = createShared(owner);
        String second = createShared(member);
        UUID privateId = UUID.randomUUID();
        UUID changeId = UUID.randomUUID();
        String body = """
                {"created":[{"id":"%s","title":"Only on my list"}],
                 "updated":[{"id":"%s","title":"Updated","calendarId":"%s","baseVersion":1}],
                 "deleted":["%s"],"deleteVersions":{"%s":5}}
                """.formatted(privateId, first, calendar, second, second);
        as(member, batch(changeId, body)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.current.id").value(second)).andExpect(jsonPath("$.message").isNotEmpty());
        as(member, get("/api/agenda")).andExpect(jsonPath("$.todos.length()").value(2))
                .andExpect(jsonPath("$.todos[1].title").value("Shared"));
        String fixed = body.replace(":5}", ":1}");
        as(member, batch(changeId, fixed)).andExpect(status().isNoContent());
        as(member, batch(changeId, fixed)).andExpect(status().isNoContent());
        as(member, batch(changeId, fixed.replace("Updated", "Different"))).andExpect(status().isConflict());
        as(owner, get("/api/agenda")).andExpect(jsonPath("$.todos.length()").value(1))
                .andExpect(jsonPath("$.todos[0].title").value("Updated"))
                .andExpect(jsonPath("$.todos[0].version").value(2));
        as(member, get("/api/agenda")).andExpect(jsonPath("$.todos.length()").value(2))
                .andExpect(jsonPath("$.todos[0].id").value(privateId.toString()));
        // Change IDs are scoped to the authenticated user.
        as(owner, batch(changeId, """
                {"deleted":["%s"],"deleteVersions":{"%s":2}}
                """.formatted(first, first))).andExpect(status().isNoContent());
    }

    @Test
    void batchCanCreateSharedTodosButReorderingOnlyChangesPersonalRows() throws Exception {
        UUID shared = UUID.randomUUID(), personal = UUID.randomUUID();
        as(member, post("/api/todos/batch").content("""
                {"created":[{"id":"%s","title":"Shared","calendarId":"%s","version":12},
                            {"id":"%s","title":"Private"}]}
                """.formatted(shared, calendar, personal))).andExpect(status().isNoContent());
        Long rank = fixture.admin().queryForObject("SELECT sort_rank FROM todo WHERE id=?", Long.class, shared);
        as(member, post("/api/todos/batch").content("""
                {"order":["%s","%s"]}
                """.formatted(personal, shared))).andExpect(status().isNoContent());
        assertThat(fixture.admin().queryForObject("SELECT sort_rank FROM todo WHERE id=?", Long.class, shared)).isEqualTo(rank);
        assertThat(fixture.admin().queryForObject("SELECT sort_rank FROM todo WHERE id=?", Long.class, personal)).isNegative();
        as(owner, get("/api/agenda")).andExpect(jsonPath("$.todos.length()").value(1))
                .andExpect(jsonPath("$.todos[0].version").value(1));
    }

    @Test
    void concurrentEditsYieldOneWinnerAndOneLatestSnapshot() throws Exception {
        String url = "/api/todos/" + createShared(owner);
        var gate = new CyclicBarrier(2);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(() -> edit(gate, owner, url, "First"));
            var second = pool.submit(() -> edit(gate, member, url, "Second"));
            var left = first.get(15, TimeUnit.SECONDS);
            var right = second.get(15, TimeUnit.SECONDS);
            assertThat(List.of(left.getStatus(), right.getStatus())).containsExactlyInAnyOrder(200, 409);
            var saved = left.getStatus() == 200 ? left : right;
            var conflict = left.getStatus() == 409 ? left : right;
            String winner = JsonPath.read(saved.getContentAsString(), "$.title");
            String current = JsonPath.read(conflict.getContentAsString(), "$.current.title");
            assertThat(current).isEqualTo(winner);
            as(owner, get("/api/agenda")).andExpect(jsonPath("$.todos[0].version").value(2))
                    .andExpect(jsonPath("$.todos[0].title").value(winner));
        } finally {
            pool.shutdownNow();
        }
    }

    private MockHttpServletResponse edit(CyclicBarrier gate, UUID user, String url, String title) throws Exception {
        var request = put(url).content("""
                {"title":"%s","calendarId":"%s","baseVersion":1}
                """.formatted(title, calendar));
        gate.await(10, TimeUnit.SECONDS);
        return as(user, request).andReturn().getResponse();
    }

    private MockHttpServletRequestBuilder batch(UUID changeId, String body) {
        return post("/api/todos/batch").header("X-Sync-Change-Id", changeId.toString()).content(body);
    }

    private String createShared(UUID user) throws Exception {
        return create(user, """
                {"title":"Shared","calendarId":"%s","dueDate":"2026-12-16","version":99}
                """.formatted(calendar));
    }

    private String create(UUID user, String body) throws Exception {
        var result = as(user, post("/api/todos").content(body)).andExpect(status().isCreated())
                .andExpect(jsonPath("$.version").value(1)).andReturn().getResponse();
        return JsonPath.read(result.getContentAsString(), "$.id");
    }

    private ResultActions as(UUID user, MockHttpServletRequestBuilder request) throws Exception {
        var token = UsernamePasswordAuthenticationToken.authenticated(user, null, List.of());
        return mvc.perform(request.contentType(MediaType.APPLICATION_JSON).with(authentication(token)).with(csrf()));
    }
}
