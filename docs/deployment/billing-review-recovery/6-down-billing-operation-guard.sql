-- OPTIONAL schema rollback of 20261213094500_billing_operation_guard. Run only after 5-down-billing-review.sql. The paid_through
-- values written by the revised webhook are lost (they are the only copy of the paid boundary of legacy past_due rows).
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f 6-down-billing-operation-guard.sql
begin;
set local lock_timeout = '5s';
drop table public.billing_operations;
alter table public.subscriptions drop column paid_through;
commit;
-- if the Supabase CLI recorded the version:  delete from supabase_migrations.schema_migrations where version = '20261213094500';
