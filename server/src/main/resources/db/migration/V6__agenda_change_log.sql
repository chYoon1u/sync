-- A retry needs only the fingerprint. No snapshots of personal data are stored here.
CREATE TABLE agenda_change (
    user_id UUID NOT NULL REFERENCES user_account(id) ON DELETE CASCADE,
    change_id UUID NOT NULL,
    kind TEXT NOT NULL,
    request_hash BYTEA NOT NULL CHECK (octet_length(request_hash) = 32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, change_id)
);
