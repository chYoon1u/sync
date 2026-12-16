package com.sync.server.agenda;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup;

import com.jayway.jsonpath.JsonPath;
import com.sync.server.PostgresTestConfig;
import com.sync.server.account.AccountService;
import java.time.LocalDate;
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
import org.springframework.dao.DuplicateKeyException;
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
class AgendaTest {
    @Autowired PostgresTestConfig fixture;
    @Autowired JdbcTemplate jdbc;
    private MockMvc mvc;
    private UUID a;
    private UUID b;

    @BeforeEach
    void setup(@Autowired WebApplicationContext context, @Autowired AccountService accounts) {
        mvc = webAppContextSetup(context).apply(springSecurity()).build();
        a = accounts.signIn("test:" + UUID.randomUUID(), "A", "a@example.test", null).id();
        b = accounts.signIn("test:" + UUID.randomUUID(), "B", "b@example.test", null).id();
    }

    @Test
    void personalItemsAreScopedToTheSessionAndSurviveSeparateRequests() throws Exception {
        mvc.perform(get("/api/agenda")).andExpect(status().isUnauthorized());
        String id = create(a, "/api/todos", """
                {"title":"  Task  ","ownerId":"%s","dueDate":"2026-12-31","dueTime":"09:05","priority":"high"}
                """.formatted(b));
        String event = create(a, "/api/events", """
                {"title":"Meeting","date":"2026-12-31","startTime":"14:00","endTime":"15:15","ownerId":"%s"}
                """.formatted(b));
        as(a, get("/api/agenda")).andExpect(jsonPath("$.userId").value(a.toString()))
                .andExpect(jsonPath("$.todos[0].title").value("Task"))
                .andExpect(jsonPath("$.todos[0].completed").value(false))
                .andExpect(jsonPath("$.todos[0].version").value(1))
                .andExpect(jsonPath("$.todos[0].calendarId").doesNotExist())
                .andExpect(jsonPath("$.todos[0].createdAt").isNotEmpty())
                .andExpect(jsonPath("$.todos[0].dueTime").value("09:05"))
                .andExpect(jsonPath("$.events[0].version").value(1))
                .andExpect(jsonPath("$.events[0].deletedAt").doesNotExist())
                .andExpect(jsonPath("$.events[0].endTime").value("15:15"));
        as(b, get("/api/agenda")).andExpect(jsonPath("$.todos").isEmpty()).andExpect(jsonPath("$.events").isEmpty());
        as(b, put("/api/todos/" + id).content("{\"title\":\"forbidden\"}")).andExpect(status().isNotFound());
        as(b, delete("/api/todos/" + id)).andExpect(status().isNotFound());
        as(b, delete("/api/events/" + event)).andExpect(status().isNotFound());
        as(b, get("/api/events/" + event + "/revisions")).andExpect(status().isNotFound());
        as(a, put("/api/todos/" + id).content("""
                {"title":"Edited","completed":true,"memo":"details","baseVersion":1}
                """)).andExpect(status().isOk()).andExpect(jsonPath("$.completed").value(true))
                .andExpect(jsonPath("$.version").value(2)).andExpect(jsonPath("$.baseVersion").doesNotExist())
                .andExpect(jsonPath("$.dueDate").doesNotExist());
        as(a, delete("/api/todos/" + id + "?baseVersion=2")).andExpect(status().isNoContent());
        as(a, get("/api/agenda")).andExpect(jsonPath("$.todos").isEmpty())
                .andExpect(jsonPath("$.events[0].id").value(event));
    }

    @Test
    void movingAnEventAcrossMonthsChangesOnlyItsDateAndKeepsItsId() throws Exception {
        create(a, "/api/todos", "{\"title\":\"Task\",\"dueDate\":\"2026-12-31\"}");
        create(a, "/api/todos", "{\"title\":\"Undated\"}");
        String id = create(a, "/api/events", "{\"title\":\"Meeting\",\"date\":\"2026-12-31\"}");
        as(a, put("/api/events/" + id).content("""
                {"title":"Meeting","date":"2027-01-01","description":"New year","startTime":"00:00","baseVersion":1}
                """)).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id))
                .andExpect(jsonPath("$.version").value(2));
        as(a, get("/api/agenda?from=2026-12-01&to=2026-12-31"))
                .andExpect(jsonPath("$.todos.length()").value(1)).andExpect(jsonPath("$.events").isEmpty());
        as(a, get("/api/agenda?from=2027-01-01&to=2027-01-31"))
                .andExpect(jsonPath("$.events.length()").value(1)).andExpect(jsonPath("$.events[0].id").value(id))
                .andExpect(jsonPath("$.events[0].startTime").value("00:00")).andExpect(jsonPath("$.todos").isEmpty());
        as(a, delete("/api/events/" + id + "?baseVersion=2")).andExpect(status().isNoContent());
        as(a, get("/api/agenda")).andExpect(jsonPath("$.events").isEmpty()).andExpect(jsonPath("$.todos.length()").value(2));
    }

    @Test
    void batchOnlyAffectsNamedOwnedRowsAndRollsBackOnFailure() throws Exception {
        String other = create(b, "/api/todos", "{\"title\":\"Other account\"}");
        UUID first = UUID.randomUUID(), second = UUID.randomUUID(), series = UUID.randomUUID();
        as(a, post("/api/todos/batch").content("""
                {"created":[{"id":"%s","title":"First","seriesId":"%s"},{"id":"%s","title":"Second"}]}
                """.formatted(first, series, second))).andExpect(status().isNoContent());
        String unseen = create(a, "/api/todos", "{\"title\":\"Different device\"}");
        as(a, post("/api/todos/batch").content("""
                {"updated":[{"id":"%s","title":"Changed","completed":true,"baseVersion":1}],"order":["%s","%s"]}
                """.formatted(second, second, first))).andExpect(status().isNoContent());
        as(a, get("/api/agenda")).andExpect(jsonPath("$.todos[0].id").value(unseen))
                .andExpect(jsonPath("$.todos[1].title").value("Changed"))
                .andExpect(jsonPath("$.todos[2].seriesId").value(series.toString()));
        as(a, post("/api/todos/batch").content("""
                {"updated":[{"id":"%s","title":"Rollback","baseVersion":2}],"deleted":["%s"],"deleteVersions":{"%s":1}}
                """.formatted(second, other, other))).andExpect(status().isNotFound());
        as(a, get("/api/agenda")).andExpect(jsonPath("$.todos[1].title").value("Changed"));
        as(b, get("/api/agenda")).andExpect(jsonPath("$.todos[0].id").value(other));
    }

    @Test
    void sharedEditsFollowCurrentMembershipAndDeletionCascades() throws Exception {
        UUID calendar = sharedCalendar();
        String body = """
                {"title":"Shared","date":"2026-12-16","calendarId":"%s","startTime":"14:00"}
                """.formatted(calendar);
        String id = create(a, "/api/events", body);
        as(b, get("/api/agenda")).andExpect(jsonPath("$.events").isEmpty());
        as(b, post("/api/events").content(body)).andExpect(status().isForbidden());
        fixture.admin().update("INSERT INTO calendar_member(calendar_id,user_id,role) VALUES (?,?,'VIEWER')", calendar, b);
        as(b, get("/api/agenda")).andExpect(jsonPath("$.events[0].id").value(id));
        as(b, put("/api/events/" + id).content(body)).andExpect(status().isForbidden());
        as(b, delete("/api/events/" + id)).andExpect(status().isForbidden());
        fixture.admin().update("UPDATE calendar_member SET role='EDITOR' WHERE calendar_id=? AND user_id=?", calendar, b);
        as(b, put("/api/events/" + id).content("""
                {"title":"Shared","date":"2026-12-16","calendarId":"%s","startTime":"15:00","baseVersion":1}
                """.formatted(calendar))).andExpect(status().isOk());
        as(a, get("/api/agenda")).andExpect(jsonPath("$.events[0].startTime").value("15:00"));
        as(a, get("/api/events/" + id + "/revisions"))
                .andExpect(jsonPath("$[0].editorId").value(b.toString()))
                .andExpect(jsonPath("$[0].editorName").value("B"))
                .andExpect(jsonPath("$[0].startTime").value("15:00"))
                .andExpect(jsonPath("$[1].startTime").value("14:00"));
        as(b, put("/api/events/" + id).content("{\"title\":\"Mine\",\"date\":\"2026-12-16\",\"baseVersion\":2}"))
                .andExpect(status().isForbidden());
        fixture.admin().update("DELETE FROM calendar_member WHERE calendar_id=? AND user_id=?", calendar, b);
        as(b, get("/api/agenda")).andExpect(jsonPath("$.events").isEmpty());
        as(b, get("/api/events/" + id + "/revisions")).andExpect(status().isNotFound());
        as(b, delete("/api/events/" + id)).andExpect(status().isNotFound());
        fixture.admin().update("DELETE FROM shared_calendar WHERE id=?", calendar);
        assertThat(fixture.admin().queryForObject("SELECT count(*) FROM calendar_event WHERE id=?", Integer.class,
                UUID.fromString(id))).isZero();
        assertThat(fixture.admin().queryForObject("SELECT count(*) FROM event_revision WHERE event_id=?", Integer.class,
                UUID.fromString(id))).isZero();
    }

    @Test
    void upgradingExistingEventsPreservesContentAndAddsAnUnattributedBaseline(@Autowired CalendarEventService events) {
        UUID id = UUID.randomUUID();
        fixture.upgradeLegacy("v4_upgrade_test", admin -> admin.update("""
                INSERT INTO calendar_event (id,owner_id,title,event_date,start_time,description)
                VALUES (?,?,'Before upgrade',DATE '2026-12-31',TIME '11:40','Original notes')
                """, id, a), "V4__event_revisions.sql");
        fixture.readLegacy(jdbc, "v4_upgrade_test", () -> {
            assertThat(events.list(a, null, null)).singleElement().satisfies(event -> {
                assertThat(event.id()).isEqualTo(id);
                assertThat(event.version()).isEqualTo(1);
            });
            assertThat(events.revisions(a, id)).singleElement().satisfies(revision -> {
                assertThat(revision.action()).isEqualTo("BASELINE");
                assertThat(revision.editorId()).isNull();
                assertThat(revision.title()).isEqualTo("Before upgrade");
                assertThat(revision.description()).isEqualTo("Original notes");
                assertThat(revision.startTime()).isEqualTo("11:40");
            });
        });
    }

    @Test
    void versionsAreRequiredAndDeletedRowsAreHiddenButStillRejectStaleWrites() throws Exception {
        String url = "/api/events/" + create(a, "/api/events", """
                {"title":"Meeting","date":"2026-12-31","version":99,"deletedAt":"2026-01-01T00:00:00Z"}
                """);
        as(a, put(url).content("""
                {"title":"Invalid","date":"2026-12-31","version":1}
                """)).andExpect(status().isBadRequest());
        as(a, put(url).content("""
                {"title":"Invalid","date":"2026-12-31","baseVersion":0}
                """)).andExpect(status().isBadRequest());
        as(a, put(url).content("""
                {"title":"Invalid","date":"2026-12-31","baseVersion":1.5}
                """)).andExpect(status().isBadRequest());
        as(a, delete(url)).andExpect(status().isBadRequest());
        as(a, delete(url + "?baseVersion=-1")).andExpect(status().isBadRequest());
        as(a, delete(url + "?baseVersion=2")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.current.version").value(1))
                .andExpect(jsonPath("$.current.deletedAt").doesNotExist());
        as(a, delete(url + "?baseVersion=1")).andExpect(status().isNoContent());
        as(a, get("/api/agenda")).andExpect(jsonPath("$.events").isEmpty());
        as(a, put(url).content("""
                {"title":"Stale","date":"2026-12-31","baseVersion":1}
                """)).andExpect(status().isConflict()).andExpect(jsonPath("$.message").isNotEmpty())
                .andExpect(jsonPath("$.current.title").value("Meeting"))
                .andExpect(jsonPath("$.current.version").value(2))
                .andExpect(jsonPath("$.current.deletedAt").isNotEmpty());
        as(a, delete(url + "?baseVersion=2")).andExpect(status().isConflict());
        as(b, delete(url + "?baseVersion=1")).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.current").doesNotExist());
        as(a, get(url + "/revisions")).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].action").value("DELETE"))
                .andExpect(jsonPath("$[0].changedAt").isNotEmpty())
                .andExpect(jsonPath("$[1].action").value("CREATE"));
    }

    @Test
    void sharedHistoryHidesEarlierPrivateContentAndStaleWritesCheckPermissionsFirst() throws Exception {
        UUID calendar = sharedCalendar();
        fixture.admin().update("INSERT INTO calendar_member(calendar_id,user_id,role) VALUES (?,?,'VIEWER')", calendar, b);
        String url = "/api/events/" + create(a, "/api/events", """
                {"title":"Private","date":"2026-12-31","description":"Just for me"}
                """);
        String body = """
                {"title":"Public","date":"2026-12-31","calendarId":"%s","baseVersion":1}
                """.formatted(calendar);
        as(a, put(url).content(body)).andExpect(status().isOk());
        as(a, put(url).content("""
                {"title":"Stale personal","date":"2026-12-31","baseVersion":1}
                """)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.current.calendarId").value(calendar.toString()))
                .andExpect(jsonPath("$.current.version").value(2));
        as(b, get(url + "/revisions")).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].title").value("Public"))
                .andExpect(jsonPath("$[0].description").doesNotExist())
                .andExpect(jsonPath("$[0].version").value(2));
        as(b, put(url).content(body)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.current").doesNotExist());
        as(b, delete(url + "?baseVersion=1")).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.current").doesNotExist());
        as(a, delete(url + "?baseVersion=2")).andExpect(status().isNoContent());
        as(b, get(url + "/revisions")).andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].action").value("DELETE"));
        fixture.admin().update("DELETE FROM calendar_member WHERE calendar_id=? AND user_id=?", calendar, b);
        as(b, get(url + "/revisions")).andExpect(status().isNotFound());
    }

    @Test
    void concurrentEditorsProduceOneUpdateAndOneConflictContainingTheWinningSnapshot() throws Exception {
        UUID calendar = sharedCalendar();
        fixture.admin().update("INSERT INTO calendar_member(calendar_id,user_id,role) VALUES (?,?,'EDITOR')", calendar, b);
        String url = "/api/events/" + create(a, "/api/events", """
                {"title":"Original","date":"2026-12-31","calendarId":"%s"}
                """.formatted(calendar));
        var start = new CyclicBarrier(2);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(() -> editSimultaneously(start, a, calendar, url, "First"));
            var second = pool.submit(() -> editSimultaneously(start, b, calendar, url, "Second"));
            var left = first.get(15, TimeUnit.SECONDS);
            var right = second.get(15, TimeUnit.SECONDS);
            assertThat(List.of(left.getStatus(), right.getStatus())).containsExactlyInAnyOrder(200, 409);
            var saved = left.getStatus() == 200 ? left : right;
            var conflict = left.getStatus() == 409 ? left : right;
            String winner = JsonPath.read(saved.getContentAsString(), "$.title");
            String latest = JsonPath.read(conflict.getContentAsString(), "$.current.title");
            assertThat(latest).isEqualTo(winner);
            as(a, get(url + "/revisions")).andExpect(jsonPath("$.length()").value(2))
                    .andExpect(jsonPath("$[0].version").value(2))
                    .andExpect(jsonPath("$[0].action").value("UPDATE"))
                    .andExpect(jsonPath("$[0].title").value(winner))
                    .andExpect(jsonPath("$[1].action").value("CREATE"));
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void failingRevisionInsertRollsBackEventVersionAndContent(@Autowired CalendarEventService events) throws Exception {
        UUID id = UUID.fromString(create(a, "/api/events", """
                {"title":"Original","date":"2026-12-31"}
                """));
        // Reserve the next revision key to inject a real database failure after the event UPDATE.
        fixture.admin().update("""
                INSERT INTO event_revision (event_id,version,action,title,event_date)
                VALUES (?,2,'UPDATE','Fixture',DATE '2026-12-31')
                """, id);
        var input = new CalendarEvent.Input(null, null, "Changed", LocalDate.of(2026, 12, 31),
                null, null, null, null, 1);
        try {
            assertThatThrownBy(() -> events.update(a, id, input)).isInstanceOf(DuplicateKeyException.class);
        } finally {
            fixture.admin().update("DELETE FROM event_revision WHERE event_id=? AND version=2", id);
        }
        as(a, get("/api/agenda")).andExpect(jsonPath("$.events[0].version").value(1))
                .andExpect(jsonPath("$.events[0].title").value("Original"));
        as(a, get("/api/events/" + id + "/revisions")).andExpect(jsonPath("$.length()").value(1));
    }

    @Test
    void invalidInputDoesNotCreateRows() throws Exception {
        as(a, post("/api/todos").content("{\"title\":\"  \"}")).andExpect(status().isBadRequest());
        as(a, post("/api/todos").content("{\"title\":\"T\",\"dueTime\":\"27:00\"}")).andExpect(status().isBadRequest());
        as(a, post("/api/events").content("""
                {"title":"E","date":"2026-12-31","startTime":"10:30","endTime":"10:00"}
                """)).andExpect(status().isBadRequest());
        as(a, get("/api/agenda?from=2027-01-01&to=2026-12-31")).andExpect(status().isBadRequest());
        as(a, get("/api/agenda")).andExpect(jsonPath("$.todos").isEmpty()).andExpect(jsonPath("$.events").isEmpty());
    }

    private UUID sharedCalendar() {
        UUID calendar = UUID.randomUUID();
        fixture.admin().update("""
                WITH created AS (INSERT INTO shared_calendar (id, name) VALUES (?, 'Group') RETURNING id)
                INSERT INTO calendar_member (calendar_id, user_id, role) SELECT id, ?, 'OWNER' FROM created
                """, calendar, a);
        return calendar;
    }

    private MockHttpServletResponse editSimultaneously(CyclicBarrier start, UUID user, UUID calendar,
                                                       String url, String title) throws Exception {
        var request = put(url).content("""
                {"title":"%s","date":"2026-12-31","calendarId":"%s","baseVersion":1}
                """.formatted(title, calendar));
        start.await(10, TimeUnit.SECONDS);
        return as(user, request).andReturn().getResponse();
    }

    private ResultActions as(UUID user, MockHttpServletRequestBuilder request) throws Exception {
        var token = UsernamePasswordAuthenticationToken.authenticated(user, null, List.of());
        return mvc.perform(request.contentType(MediaType.APPLICATION_JSON).with(authentication(token)).with(csrf()));
    }

    private String create(UUID user, String path, String body) throws Exception {
        var response = as(user, post(path).content(body)).andExpect(status().isCreated()).andReturn().getResponse();
        return JsonPath.read(response.getContentAsString(), "$.id");
    }
}
