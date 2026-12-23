-- LOCAL REHEARSAL ONLY: the parts of Supabase's own sign-in tables that the fingerprint reads.
alter table auth.users add column encrypted_password text, add column email_confirmed_at timestamptz,
  add column recovery_sent_at timestamptz, add column raw_user_meta_data jsonb,
  add column created_at timestamptz, add column updated_at timestamptz;
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
  provider text not null, identity_data jsonb not null, created_at timestamptz, updated_at timestamptz);
create table auth.oauth_clients (id uuid primary key, client_name text, redirect_uris text not null, created_at timestamptz not null, updated_at timestamptz not null, deleted_at timestamptz);
create table auth.oauth_consents (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
  client_id uuid not null references auth.oauth_clients on delete cascade, scopes text not null, granted_at timestamptz not null, revoked_at timestamptz);
