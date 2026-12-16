-- The deployment provisions a non-owner login before running Flyway.
DO $$
BEGIN
    IF current_user = 'sync_app' OR NOT EXISTS (
        SELECT 1 FROM pg_roles WHERE rolname = 'sync_app' AND rolcanlogin
          AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
          AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid)
    ) THEN
        RAISE EXCEPTION 'Provision a separate, unprivileged sync_app login before migrating Sync';
    END IF;
    IF has_schema_privilege('sync_app', 'public', 'CREATE') THEN
        RAISE EXCEPTION 'sync_app must not have CREATE on schema public (see server/README.md)';
    END IF;
END
$$;

REVOKE ALL ON public.user_account, public.shared_calendar, public.calendar_member,
    public.calendar_invitation, public.todo, public.calendar_event, public.event_revision,
    public.agenda_change FROM PUBLIC, sync_app;
GRANT USAGE ON SCHEMA public TO sync_app;

-- A local GUC reads back as an empty string on a previously used pooled connection.
CREATE FUNCTION public.sync_actor() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT nullif(current_setting('sync.user_id', true), '')::uuid $$;
REVOKE ALL ON FUNCTION public.sync_actor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_actor() TO sync_app;

ALTER TABLE public.user_account ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_account FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE (display_name, email, profile_image_url) ON public.user_account TO sync_app;

CREATE POLICY account_self ON public.user_account FOR SELECT TO sync_app
    USING (id = public.sync_actor());

-- Only the login transaction knows the verified subject, before the UUID is available.
-- Restrict both sides of the sign-in upsert to that single provider identity.
CREATE POLICY verified_login ON public.user_account FOR ALL TO sync_app
    USING (public.sync_actor() IS NULL AND subject = nullif(current_setting('sync.login_subject', true), ''))
    WITH CHECK (public.sync_actor() IS NULL AND subject = nullif(current_setting('sync.login_subject', true), ''));

-- Each cross-account lookup below exposes only the fields needed for one UI action.
CREATE POLICY account_directory ON public.user_account FOR SELECT TO CURRENT_USER USING (true);

CREATE FUNCTION public.sync_invitees(target uuid, address text) RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT u.id FROM public.user_account u
    WHERE lower(u.email) = lower(address) AND EXISTS (
        SELECT FROM public.calendar_member m WHERE m.calendar_id = target
            AND m.user_id = public.sync_actor() AND m.role = 'OWNER'
    ) LIMIT 2
$$;

CREATE FUNCTION public.sync_contact(target uuid, account uuid)
RETURNS TABLE(display_name text, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT u.display_name, u.email FROM public.user_account u
    WHERE u.id = account AND EXISTS (
        SELECT FROM public.calendar_member own WHERE own.calendar_id = target
            AND own.role = 'OWNER' AND own.user_id = public.sync_actor()
    ) AND (
        EXISTS (SELECT FROM public.calendar_member m WHERE m.calendar_id = target AND m.user_id = account)
        OR EXISTS (SELECT FROM public.calendar_invitation i WHERE i.calendar_id = target
            AND i.recipient_id = account AND i.status = 'PENDING')
    )
$$;

CREATE FUNCTION public.sync_inviter_name(invitation uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT u.display_name FROM public.calendar_invitation i
    JOIN public.user_account u ON u.id = i.inviter_id
    WHERE i.id = invitation AND i.status = 'PENDING' AND i.recipient_id = public.sync_actor()
$$;

CREATE FUNCTION public.sync_editor_name(event_key uuid, revision_no integer) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT u.display_name FROM public.event_revision r
    JOIN public.calendar_event e ON r.event_id = e.id
    JOIN public.user_account u ON u.id = r.editor_id
    WHERE r.event_id = event_key AND r.version = revision_no
      AND r.calendar_id IS NOT DISTINCT FROM e.calendar_id
      AND (e.owner_id = public.sync_actor() OR EXISTS (
          SELECT FROM public.calendar_member m WHERE m.calendar_id = e.calendar_id
            AND m.user_id = public.sync_actor()
      ))
$$;

REVOKE ALL ON FUNCTION public.sync_invitees(uuid, text), public.sync_contact(uuid, uuid),
    public.sync_inviter_name(uuid), public.sync_editor_name(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_invitees(uuid, text), public.sync_contact(uuid, uuid),
    public.sync_inviter_name(uuid), public.sync_editor_name(uuid, integer) TO sync_app;
