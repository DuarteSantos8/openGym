-- LOCAL REHEARSAL ONLY: eight made-up accounts, as many as production had on 2026-12-22.
insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  select gen_random_uuid(), 'person' || n || '@example.com', md5(n::text), case when n <= 6 then now() - interval '20 days' end, '{}', now() - interval '20 days', now() - interval '10 days'
  from generate_series(1, 8) n;
insert into auth.identities (user_id, provider, identity_data, created_at, updated_at)
  select id, 'email', jsonb_build_object('email', email), created_at, updated_at from auth.users;
insert into auth.oauth_clients values (gen_random_uuid(), 'IronVane', 'https://app.example/api/oidc/callback', now() - interval '20 days', now() - interval '20 days');
insert into auth.oauth_consents (user_id, client_id, scopes, granted_at)
  select u.id, c.id, 'openid email', now() - interval '9 days' from auth.users u, auth.oauth_clients c where u.email_confirmed_at is not null;
