-- One JSON value that describes the accounts in a Supabase project: a hash per row, and hashes of the
-- structure. No email, name or password hash is in it. Run it on production and on the restored copy, save each
-- answer to a file, and compare them with api/scripts/compare-accounts.mjs. Writes nothing.
-- It leaves out sign-in sessions and one-time codes: people sign in again after a restore.
-- The columns the pending billing updates add are left out, so the same rows hash the same before and
-- after them.
with source(name, doc) as (
            select 'auth.users', to_jsonb(x) from auth.users x
  union all select 'auth.identities', to_jsonb(x) from auth.identities x
  union all select 'auth.oauth_clients', to_jsonb(x) from auth.oauth_clients x
  union all select 'auth.oauth_consents', to_jsonb(x) from auth.oauth_consents x
  union all select 'public.profiles', to_jsonb(x) from public.profiles x
  union all select 'public.customers', to_jsonb(x) from public.customers x
  union all select 'public.subscriptions', to_jsonb(x) - array['paid_through', 'cancel_at', 'payment_pending'] from public.subscriptions x
  union all select 'public.entitlements', to_jsonb(x) from public.entitlements x
  union all select 'public.webhook_events', to_jsonb(x) from public.webhook_events x
  union all select 'public.content_items', to_jsonb(x) from public.content_items x
), hashed as (
  select name,
    md5(coalesce(doc ->> 'id', (doc ->> 'user_id') || ':' || coalesce(doc ->> 'feature', '') || ':' || coalesce(doc ->> 'source', ''), doc::text)) as k,
    md5(doc::text) as h,
    greatest((doc ->> 'created_at')::timestamptz, (doc ->> 'updated_at')::timestamptz, (doc ->> 'granted_at')::timestamptz,
             (doc ->> 'revoked_at')::timestamptz, (doc ->> 'received_at')::timestamptz, (doc ->> 'processed_at')::timestamptz) as at
  from source
), names(name) as (
  values ('auth.users'), ('auth.identities'), ('auth.oauth_clients'), ('auth.oauth_consents'), ('public.profiles'),
         ('public.customers'), ('public.subscriptions'), ('public.entitlements'), ('public.webhook_events'), ('public.content_items')
)
select jsonb_build_object(
  'takenAt', now(),
  'timeZone', current_setting('TimeZone'),
  'server', current_setting('server_version'),
  'tables', (select jsonb_object_agg(n.name, (
      select coalesce(jsonb_agg(jsonb_build_array(h.k, h.h, h.at) order by h.k, h.h), '[]') from hashed h where h.name = n.name)) from names n),
  'schema', jsonb_build_object(
    'columns', (select md5(string_agg(table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, ''), ',' order by table_name, column_name))
      from information_schema.columns where table_schema = 'public'),
    'policies', (select md5(string_agg(tablename || policyname || cmd || roles::text || coalesce(qual, '') || coalesce(with_check, ''), ',' order by tablename, policyname))
      from pg_policies where schemaname = 'public'),
    'rowSecurityOff', (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity),
    'functions', (select md5(string_agg(proname || md5(prosrc) || prosecdef || coalesce(proconfig::text, ''), ',' order by proname, md5(prosrc)))
      from pg_proc where pronamespace = 'public'::regnamespace),
    'constraints', (select md5(string_agg(conrelid::regclass::text || conname || pg_get_constraintdef(oid), ',' order by conrelid::regclass::text, conname))
      from pg_constraint where connamespace = 'public'::regnamespace and contype <> 'n'),
    'triggers', (select md5(string_agg(tgrelid::regclass::text || pg_get_triggerdef(oid), ',' order by tgrelid::regclass::text, tgname))
      from pg_trigger where not tgisinternal and (tgname = 'on_auth_user_created' or tgrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace))),
    'userGrants', (select md5(string_agg(grantee || table_name || privilege_type, ',' order by grantee, table_name, privilege_type))
      from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated')))
) as fingerprint;
