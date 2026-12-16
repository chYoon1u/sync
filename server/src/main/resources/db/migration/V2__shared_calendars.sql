CREATE TABLE shared_calendar (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE calendar_member (
    calendar_id UUID NOT NULL REFERENCES shared_calendar(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES user_account(id),
    role TEXT NOT NULL CHECK (role IN ('OWNER', 'EDITOR', 'VIEWER')),
    PRIMARY KEY (calendar_id, user_id),
    -- Only the owner contributes a non-null ID, and only once per calendar.
    owner_of UUID GENERATED ALWAYS AS (CASE WHEN role = 'OWNER' THEN calendar_id END) STORED UNIQUE
);

-- Insert the calendar before its owner membership, but never commit an orphan.
ALTER TABLE shared_calendar ADD CONSTRAINT shared_calendar_requires_owner
    FOREIGN KEY (id) REFERENCES calendar_member(owner_of) DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX calendar_member_by_user ON calendar_member (user_id, calendar_id);
CREATE INDEX user_account_by_email ON user_account (lower(email));

CREATE TABLE calendar_invitation (
    id UUID PRIMARY KEY,
    calendar_id UUID NOT NULL REFERENCES shared_calendar(id) ON DELETE CASCADE,
    inviter_id UUID NOT NULL REFERENCES user_account(id),
    recipient_id UUID NOT NULL REFERENCES user_account(id),
    role TEXT NOT NULL CHECK (role IN ('EDITOR', 'VIEWER')),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (inviter_id <> recipient_id)
);

CREATE UNIQUE INDEX calendar_one_pending_invitation
    ON calendar_invitation (recipient_id, calendar_id) WHERE status = 'PENDING';
CREATE INDEX calendar_invitation_by_calendar ON calendar_invitation (calendar_id);
