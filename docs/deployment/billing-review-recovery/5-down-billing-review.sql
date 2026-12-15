-- OPTIONAL schema rollback of 20261213120000_billing_review (removes only what that file added). Run AFTER 3-restore.sql
-- and only if no deployed function reads cancel_at or billing_deletion_intents. Data in cancel_at and the intents table is lost.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f 5-down-billing-review.sql
begin;
set local lock_timeout = '5s';
drop table public.billing_deletion_intents;
alter table public.subscriptions drop column cancel_at;
commit;
-- if the Supabase CLI recorded the version:  delete from supabase_migrations.schema_migrations where version = '20261213120000';
