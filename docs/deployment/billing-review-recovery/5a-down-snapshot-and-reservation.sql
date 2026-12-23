-- OPTIONAL schema rollback of 20261218151000_billing_reservation_confirmation and 20261216130000_stripe_snapshot.
-- Run BEFORE 5-down-billing-review.sql, and only if no deployed function calls apply_stripe_snapshot or reads
-- payment_pending. The payment_pending values are lost. The service_role grants of the first file stay: on this
-- project service_role already had every one of them, and the narrowed one is on a table file 6 drops.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f 5a-down-snapshot-and-reservation.sql
begin;
set local lock_timeout = '5s';
drop trigger reject_expired_billing_extension on public.billing_operations;
drop function public.reject_expired_billing_extension();
drop function public.apply_stripe_snapshot(uuid, uuid, text, jsonb);
alter table public.subscriptions drop column payment_pending;
commit;
-- if the Supabase CLI recorded the versions:  delete from supabase_migrations.schema_migrations where version in ('20261216130000', '20261218151000');
