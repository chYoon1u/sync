package com.sync.server.agenda;

class EventConflict extends RuntimeException {
    private final CalendarEvent current;

    EventConflict(CalendarEvent current) {
        super(current.deletedAt() == null
                ? "다른 변경 사항이 먼저 저장되었습니다. 최신 일정을 확인해 주세요."
                : "이미 삭제된 일정입니다.");
        this.current = current;
    }

    CalendarEvent current() {
        return current;
    }
}
