ALTER TABLE public.todo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.todo FORCE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_event FORCE ROW LEVEL SECURITY;
ALTER TABLE public.event_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_revision FORCE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_change ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_change FORCE ROW LEVEL SECURITY;

-- The identity sequence generates sort_rank on insert. Only personal reordering may change it.
GRANT SELECT, DELETE ON public.todo TO sync_app;
GRANT INSERT (id, owner_id, calendar_id, title, completed, priority, due_date, due_time,
              memo, routine_id, series_id, version),
      UPDATE (owner_id, calendar_id, title, completed, priority, due_date, due_time,
              memo, routine_id, series_id, version, sort_rank)
    ON public.todo TO sync_app;

CREATE POLICY todo_read ON public.todo FOR SELECT TO sync_app
    USING (owner_id = (SELECT public.sync_actor()) OR public.sync_calendar_role(calendar_id) IS NOT NULL);
CREATE POLICY todo_create ON public.todo FOR INSERT TO sync_app
    WITH CHECK (version = 1 AND (
        (calendar_id IS NULL AND owner_id = (SELECT public.sync_actor())) OR
        (owner_id IS NULL AND routine_id IS NULL AND public.sync_calendar_role(calendar_id) IN ('OWNER', 'EDITOR'))
    ));
-- SELECT FOR UPDATE also checks the UPDATE policy. A viewer may read but cannot lock a row.
CREATE POLICY todo_edit ON public.todo FOR UPDATE TO sync_app
    USING (owner_id = (SELECT public.sync_actor()) OR public.sync_calendar_role(calendar_id) IN ('OWNER', 'EDITOR'))
    WITH CHECK (
        (calendar_id IS NULL AND owner_id = (SELECT public.sync_actor())) OR
        (owner_id IS NULL AND routine_id IS NULL AND public.sync_calendar_role(calendar_id) IN ('OWNER', 'EDITOR'))
    );
CREATE POLICY todo_delete ON public.todo FOR DELETE TO sync_app
    USING (owner_id = (SELECT public.sync_actor()) OR public.sync_calendar_role(calendar_id) IN ('OWNER', 'EDITOR'));

-- Tombstones remain readable for version conflicts and history. Only a calendar cascade
-- can physically remove a shared event and its history through the application.
GRANT SELECT ON public.calendar_event TO sync_app;
GRANT INSERT (id, owner_id, calendar_id, title, event_date, start_time, end_time, description, color),
      UPDATE (owner_id, calendar_id, title, event_date, start_time, end_time, description, color, version, deleted_at)
    ON public.calendar_event TO sync_app;

CREATE POLICY event_read ON public.calendar_event FOR SELECT TO sync_app
    USING (owner_id = (SELECT public.sync_actor()) OR public.sync_calendar_role(calendar_id) IS NOT NULL);
CREATE POLICY event_create ON public.calendar_event FOR INSERT TO sync_app
    WITH CHECK (version = 1 AND deleted_at IS NULL AND (
        (calendar_id IS NULL AND owner_id = (SELECT public.sync_actor())) OR
        (owner_id IS NULL AND public.sync_calendar_role(calendar_id) IN ('OWNER', 'EDITOR'))
    ));
CREATE POLICY event_edit ON public.calendar_event FOR UPDATE TO sync_app
    USING (deleted_at IS NULL AND (
        owner_id = (SELECT public.sync_actor()) OR public.sync_calendar_role(calendar_id) IN ('OWNER', 'EDITOR')
    ))
    WITH CHECK (
        (calendar_id IS NULL AND owner_id = (SELECT public.sync_actor())) OR
        (owner_id IS NULL AND public.sync_calendar_role(calendar_id) IN ('OWNER', 'EDITOR'))
    );

-- RLS checks OLD and NEW separately. Even an editor on two calendars cannot move
-- a shared row to another calendar, or take it private by setting their own owner_id.
CREATE FUNCTION public.sync_guard_agenda_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF OLD.calendar_id IS NOT NULL AND
       (NEW.calendar_id IS DISTINCT FROM OLD.calendar_id OR NEW.owner_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Shared items cannot change calendars' USING ERRCODE = '42501';
    END IF;
    IF TG_TABLE_NAME = 'todo' THEN
        IF OLD.routine_id IS NOT NULL AND NEW.routine_id IS DISTINCT FROM OLD.routine_id THEN
            RAISE EXCEPTION 'A routine cannot be detached' USING ERRCODE = '42501';
        END IF;
        IF NEW.calendar_id IS NOT NULL AND NEW.sort_rank IS DISTINCT FROM OLD.sort_rank THEN
            RAISE EXCEPTION 'Shared items cannot be reordered' USING ERRCODE = '42501';
        END IF;
        -- A rank-only update leaves the version used by open edit forms unchanged.
        IF (NEW.owner_id, NEW.calendar_id, NEW.title, NEW.completed, NEW.priority, NEW.due_date,
            NEW.due_time, NEW.memo, NEW.routine_id, NEW.series_id, NEW.version) IS NOT DISTINCT FROM
           (OLD.owner_id, OLD.calendar_id, OLD.title, OLD.completed, OLD.priority, OLD.due_date,
            OLD.due_time, OLD.memo, OLD.routine_id, OLD.series_id, OLD.version) THEN
            RETURN NEW;
        END IF;
    END IF;
    NEW.version := OLD.version + 1;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_guard_agenda_update() FROM PUBLIC;
CREATE TRIGGER todo_guard BEFORE UPDATE ON public.todo
    FOR EACH ROW EXECUTE FUNCTION public.sync_guard_agenda_update();
CREATE TRIGGER event_guard BEFORE UPDATE ON public.calendar_event
    FOR EACH ROW EXECUTE FUNCTION public.sync_guard_agenda_update();

GRANT SELECT ON public.event_revision TO sync_app;
-- The parent row is itself subject to event_read. Match the scope recorded at
-- write time so a move to a shared calendar cannot disclose older private drafts.
CREATE POLICY revision_read ON public.event_revision FOR SELECT TO sync_app
    USING (EXISTS (
        SELECT 1 FROM public.calendar_event e
        WHERE e.id = event_revision.event_id
          AND e.calendar_id IS NOT DISTINCT FROM event_revision.calendar_id
    ));

-- FORCE RLS also covers a non-superuser migration owner. Its editor-name helper
-- checks the caller's visibility before returning a display name.
CREATE POLICY event_owner_read ON public.calendar_event FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY revision_owner_read ON public.event_revision FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY revision_owner_append ON public.event_revision FOR INSERT TO CURRENT_USER WITH CHECK (true);

-- No application INSERT, UPDATE or DELETE grant on history. The database records
-- precisely the accepted row, including writes that did not pass through Java.
CREATE FUNCTION public.sync_record_event_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    actor uuid := public.sync_actor();
BEGIN
    IF actor IS NULL OR TG_RELID <> 'public.calendar_event'::regclass THEN
        RAISE EXCEPTION 'Missing event actor or invalid trigger source' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.event_revision (
        event_id, version, action, editor_id, changed_at, calendar_id,
        title, event_date, start_time, end_time, description, color
    ) VALUES (
        NEW.id, NEW.version,
        CASE WHEN TG_OP = 'INSERT' THEN 'CREATE' WHEN NEW.deleted_at IS NOT NULL THEN 'DELETE' ELSE 'UPDATE' END,
        actor, COALESCE(NEW.deleted_at, clock_timestamp()), NEW.calendar_id,
        NEW.title, NEW.event_date, NEW.start_time, NEW.end_time, NEW.description, NEW.color
    );
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_record_event_revision() FROM PUBLIC;
CREATE TRIGGER record_event_revision AFTER INSERT OR UPDATE ON public.calendar_event
    FOR EACH ROW EXECUTE FUNCTION public.sync_record_event_revision();

-- Replay receipts are private to a single actor and immutable once committed.
GRANT SELECT, INSERT (user_id, change_id, kind, request_hash) ON public.agenda_change TO sync_app;
CREATE POLICY change_read ON public.agenda_change FOR SELECT TO sync_app
    USING (user_id = (SELECT public.sync_actor()));
CREATE POLICY change_create ON public.agenda_change FOR INSERT TO sync_app
    WITH CHECK (user_id = (SELECT public.sync_actor()));
