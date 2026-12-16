ALTER TABLE todo
    ALTER COLUMN owner_id DROP NOT NULL,
    ADD COLUMN calendar_id UUID REFERENCES shared_calendar(id) ON DELETE CASCADE,
    ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    ADD CONSTRAINT todo_one_owner CHECK ((owner_id IS NULL) <> (calendar_id IS NULL));

CREATE INDEX todo_calendar_date ON todo(calendar_id, due_date) WHERE calendar_id IS NOT NULL;
