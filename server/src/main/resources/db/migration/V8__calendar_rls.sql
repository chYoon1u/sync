ALTER TABLE public.shared_calendar ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_calendar FORCE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_member FORCE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_invitation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_invitation FORCE ROW LEVEL SECURITY;

-- CURRENT_USER here names the migration owner. The application never assumes this role.
-- The owner also runs the scoped functions below, including the non-recursive role lookup.
CREATE POLICY calendar_maintenance ON public.shared_calendar TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE POLICY member_maintenance ON public.calendar_member TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE POLICY invitation_maintenance ON public.calendar_invitation TO CURRENT_USER USING (true) WITH CHECK (true);

REVOKE ALL ON public.shared_calendar, public.calendar_member, public.calendar_invitation FROM PUBLIC, sync_app;
GRANT SELECT, UPDATE (name), DELETE ON public.shared_calendar TO sync_app;
GRANT SELECT, UPDATE (role), DELETE ON public.calendar_member TO sync_app;
GRANT SELECT, INSERT (id, calendar_id, inviter_id, recipient_id, role) ON public.calendar_invitation TO sync_app;

CREATE FUNCTION public.sync_calendar_role(p_calendar uuid) RETURNS text
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT m.role FROM public.calendar_member m
    WHERE m.calendar_id = p_calendar AND m.user_id = public.sync_actor()
$$;

CREATE POLICY member_read ON public.calendar_member FOR SELECT TO sync_app
    USING (user_id = public.sync_actor() OR public.sync_calendar_role(calendar_id) = 'OWNER');
CREATE POLICY member_change_role ON public.calendar_member FOR UPDATE TO sync_app
    USING (role <> 'OWNER' AND public.sync_calendar_role(calendar_id) = 'OWNER')
    WITH CHECK (role IN ('VIEWER', 'EDITOR') AND public.sync_calendar_role(calendar_id) = 'OWNER');
CREATE POLICY member_remove ON public.calendar_member FOR DELETE TO sync_app
    USING (role <> 'OWNER' AND public.sync_calendar_role(calendar_id) = 'OWNER');

CREATE POLICY invitation_read ON public.calendar_invitation FOR SELECT TO sync_app
    USING (status = 'PENDING' AND
        (recipient_id = public.sync_actor() OR public.sync_calendar_role(calendar_id) = 'OWNER'));
CREATE POLICY invitation_send ON public.calendar_invitation FOR INSERT TO sync_app
    WITH CHECK (inviter_id = public.sync_actor() AND public.sync_calendar_role(calendar_id) = 'OWNER'
        AND status = 'PENDING' AND role IN ('VIEWER', 'EDITOR')
        AND NOT EXISTS (
            SELECT 1 FROM public.calendar_member m
            WHERE m.calendar_id = calendar_invitation.calendar_id AND m.user_id = calendar_invitation.recipient_id
        ));

-- A pending invitation exposes the calendar name in the inbox, without granting a role.
CREATE POLICY calendar_read ON public.shared_calendar FOR SELECT TO sync_app
    USING (public.sync_calendar_role(id) IS NOT NULL OR EXISTS (
        SELECT 1 FROM public.calendar_invitation i
        WHERE i.calendar_id = shared_calendar.id AND i.recipient_id = public.sync_actor() AND i.status = 'PENDING'
    ));
CREATE POLICY calendar_rename ON public.shared_calendar FOR UPDATE TO sync_app
    USING (public.sync_calendar_role(id) = 'OWNER')
    WITH CHECK (public.sync_calendar_role(id) = 'OWNER');
CREATE POLICY calendar_delete ON public.shared_calendar FOR DELETE TO sync_app
    USING (public.sync_calendar_role(id) = 'OWNER');

-- Only these two functions can insert a membership on behalf of sync_app.
CREATE FUNCTION public.sync_create_calendar(p_name text) RETURNS uuid
LANGUAGE plpgsql STRICT SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    actor uuid := public.sync_actor();
    created uuid := gen_random_uuid();
BEGIN
    IF actor IS NULL THEN
        RAISE EXCEPTION 'Missing calendar owner' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.shared_calendar (id, name) VALUES (created, p_name);
    INSERT INTO public.calendar_member (calendar_id, user_id, role) VALUES (created, actor, 'OWNER');
    RETURN created;
END;
$$;

CREATE FUNCTION public.sync_answer_invitation(p_invitation uuid, p_accept boolean)
RETURNS TABLE (inviter uuid, answered boolean)
LANGUAGE plpgsql STRICT SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    actor uuid := public.sync_actor();
    offer public.calendar_invitation%ROWTYPE;
BEGIN
    -- Lock the parent first, just like owner changes and cascading deletes.
    PERFORM c.id FROM public.shared_calendar c
    JOIN public.calendar_invitation i ON i.calendar_id = c.id
    WHERE i.id = p_invitation AND i.recipient_id = actor FOR UPDATE OF c;
    IF NOT FOUND THEN RETURN; END IF;

    UPDATE public.calendar_invitation
    SET status = CASE WHEN p_accept THEN 'ACCEPTED' ELSE 'DECLINED' END
    WHERE id = p_invitation AND recipient_id = actor AND status = 'PENDING'
    RETURNING * INTO offer;
    IF NOT FOUND THEN
        RETURN QUERY SELECT NULL::uuid, false;
        RETURN;
    END IF;
    IF p_accept THEN
        INSERT INTO public.calendar_member (calendar_id, user_id, role)
        VALUES (offer.calendar_id, offer.recipient_id, offer.role);
    END IF;
    RETURN QUERY SELECT offer.inviter_id, true;
END;
$$;

-- FOR SHARE also checks UPDATE policies. Editors may lock their own membership
-- for an agenda write but may never update that membership.
CREATE FUNCTION public.sync_lock_calendar_editor(p_calendar uuid) RETURNS boolean
LANGUAGE plpgsql STRICT SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM m.role FROM public.shared_calendar c
    JOIN public.calendar_member m ON m.calendar_id = c.id
    WHERE c.id = p_calendar AND m.user_id = public.sync_actor() AND m.role IN ('OWNER', 'EDITOR')
    FOR KEY SHARE OF c FOR SHARE OF m;
    RETURN FOUND;
END;
$$;

CREATE FUNCTION public.sync_calendar_recipients(p_calendar uuid) RETURNS TABLE (user_id uuid)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT m.user_id FROM public.calendar_member m
    WHERE m.calendar_id = p_calendar AND public.sync_calendar_role(p_calendar) IN ('OWNER', 'EDITOR')
$$;

REVOKE EXECUTE ON FUNCTION public.sync_calendar_role(uuid), public.sync_create_calendar(text),
    public.sync_answer_invitation(uuid, boolean), public.sync_lock_calendar_editor(uuid),
    public.sync_calendar_recipients(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_calendar_role(uuid), public.sync_create_calendar(text),
    public.sync_answer_invitation(uuid, boolean), public.sync_lock_calendar_editor(uuid),
    public.sync_calendar_recipients(uuid) TO sync_app;
