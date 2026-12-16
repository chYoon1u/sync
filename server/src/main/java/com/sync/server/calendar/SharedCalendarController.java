package com.sync.server.calendar;

import static org.springframework.http.HttpStatus.CREATED;
import static org.springframework.http.HttpStatus.NO_CONTENT;

import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
class SharedCalendarController {
    record NameRequest(String name) {}
    record InviteRequest(String email, String role) {}
    record RoleRequest(String role) {}

    private final SharedCalendarService calendars;
    private final MembershipService members;

    SharedCalendarController(SharedCalendarService calendars, MembershipService members) {
        this.calendars = calendars;
        this.members = members;
    }

    @GetMapping("/calendars")
    List<SharedCalendarService.Summary> list(@AuthenticationPrincipal UUID userId) {
        return calendars.list(userId);
    }

    @PostMapping("/calendars")
    @ResponseStatus(CREATED)
    SharedCalendarService.CalendarInfo create(@AuthenticationPrincipal UUID userId,
                                               @RequestBody NameRequest body) {
        return calendars.create(userId, body.name());
    }

    @PatchMapping("/calendars/{id}")
    @ResponseStatus(NO_CONTENT)
    void rename(@AuthenticationPrincipal UUID userId, @PathVariable("id") UUID id,
                @RequestBody NameRequest body) {
        calendars.rename(userId, id, body.name());
    }

    @DeleteMapping("/calendars/{id}")
    @ResponseStatus(NO_CONTENT)
    void delete(@AuthenticationPrincipal UUID userId, @PathVariable("id") UUID id) {
        calendars.delete(userId, id);
    }

    @PostMapping("/calendars/{id}/invitations")
    @ResponseStatus(NO_CONTENT)
    void invite(@AuthenticationPrincipal UUID userId, @PathVariable("id") UUID id,
                @RequestBody InviteRequest body) {
        members.invite(userId, id, body.email(), body.role());
    }

    @GetMapping("/invitations")
    List<MembershipService.Invitation> inbox(@AuthenticationPrincipal UUID userId) {
        return members.inbox(userId);
    }

    @PostMapping("/invitations/{id}/accept")
    @ResponseStatus(NO_CONTENT)
    void accept(@AuthenticationPrincipal UUID userId, @PathVariable("id") UUID id) {
        members.respond(userId, id, true);
    }

    @PostMapping("/invitations/{id}/decline")
    @ResponseStatus(NO_CONTENT)
    void decline(@AuthenticationPrincipal UUID userId, @PathVariable("id") UUID id) {
        members.respond(userId, id, false);
    }

    @PatchMapping("/calendars/{id}/members/{userId}")
    @ResponseStatus(NO_CONTENT)
    void changeRole(@AuthenticationPrincipal UUID actor, @PathVariable("id") UUID id,
                    @PathVariable("userId") UUID memberId, @RequestBody RoleRequest body) {
        members.changeRole(actor, id, memberId, body.role());
    }

    @DeleteMapping("/calendars/{id}/members/{userId}")
    @ResponseStatus(NO_CONTENT)
    void remove(@AuthenticationPrincipal UUID actor, @PathVariable("id") UUID id,
                @PathVariable("userId") UUID memberId) {
        members.remove(actor, id, memberId);
    }
}
