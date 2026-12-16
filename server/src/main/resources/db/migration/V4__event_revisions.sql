ALTER TABLE calendar_event
    ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    ADD COLUMN deleted_at TIMESTAMPTZ;

CREATE TABLE event_revision (
    event_id UUID NOT NULL REFERENCES calendar_event(id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version > 0),
    action TEXT NOT NULL CHECK (action IN ('BASELINE', 'CREATE', 'UPDATE', 'DELETE')),
    editor_id UUID REFERENCES user_account(id) ON DELETE SET NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    -- Preserve the original visibility of each snapshot when an event becomes shared.
    calendar_id UUID,
    title VARCHAR(500) NOT NULL,
    event_date DATE NOT NULL,
    start_time TIME,
    end_time TIME,
    description VARCHAR(10000),
    color VARCHAR(64),
    PRIMARY KEY (event_id, version)
);

-- V3 did not record who made the last edit. Record the migration time, not a fictitious edit.
INSERT INTO event_revision (
    event_id, version, action, calendar_id, title, event_date, start_time, end_time, description, color
)
SELECT id, version, 'BASELINE', calendar_id, title, event_date, start_time, end_time, description, color
FROM calendar_event;
