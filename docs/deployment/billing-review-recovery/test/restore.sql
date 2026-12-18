-- Disposable, empty local PostgreSQL database only. Each \ir runs the real script.
\set ON_ERROR_STOP on
do $$
begin
  if to_regnamespace('auth') is not null or to_regnamespace('ops_backup') is not null
     or exists (select 1 from pg_tables where schemaname = 'public') then
    raise exception 'Use an empty disposable database for the recovery rehearsal';
  end if;
end $$;
\ir ../../../../supabase/tests/local-shim.sql
\ir ../../../../supabase/migrations/20261123013131_profiles.sql
\ir ../../../../supabase/migrations/20261123013140_billing.sql
\ir ../../../acceptance/evidence/2026-12-15/seed.sql
\ir ../../../../supabase/migrations/20261213094500_billing_operation_guard.sql
\ir ../1-export-before.sql
\ir ../1b-drift-check-readonly.sql

-- A webhook changes the subscription after the snapshot. The precheck must report it.
-- Proceed only in this disposable fixture to exercise the restore's second line of defense.
update public.subscriptions set price_id = 'test_changed' where id = 'sub_base_1';
\ir ../1b-drift-check-readonly.sql
\ir ../../../../supabase/migrations/20261213120000_billing_review.sql

-- Three intervening writes. Even the same fixed cap or a second cut to now() is a new decision.
update public.entitlements e
   set expires_at = case c.n when 2 then now() when 4 then e.expires_at else now() + interval '90 days' end
  from qa.cases c where e.user_id = c.user_id and c.n in (2, 4, 5);
-- A deletion before the export has no post row. It must still appear in the receipt.
delete from public.entitlements where user_id = (select user_id from qa.cases where n = 17);
\ir ../2-export-after.sql
do $$
declare unverified int[];
begin
  select array_agg(c.n order by c.n) into unverified
    from ops_backup.entitlements_plan_billing_review p
    join qa.cases c using (user_id)
    left join ops_backup.entitlements_post_billing_review post using (user_id, feature, source)
   where post.migration_at is null;
  if unverified is distinct from array[2, 4, 5, 17] then
    raise exception 'Unexpected unverified grants in after-export receipt: %', unverified;
  end if;
end $$;

-- A writer after the export and a deleted grant must also be respected.
update public.entitlements set expires_at = now() + interval '20 days'
 where user_id = (select user_id from qa.cases where n = 10);
delete from public.entitlements where user_id = (select user_id from qa.cases where n = 16);
create temp table expected as
select e.* from public.entitlements e join qa.cases c using (user_id) where c.n in (1, 2, 4, 5, 10)
union all
select p.user_id, p.feature, p.source, p.expires_at, p.updated_at
  from ops_backup.entitlements_pre_billing_review p join qa.cases c using (user_id)
 where c.n not in (1, 2, 4, 5, 10, 16, 17);

create function pg_temp.check_recovery() returns void language plpgsql as $$
begin
  if exists ((table public.entitlements except all table expected)
             union all (table expected except all table public.entitlements)) then
    raise exception 'Restore lost an intervening edit or failed to recover an untouched grant';
  end if;
end $$;
\ir ../3-restore.sql
select pg_temp.check_recovery();

-- Reload the four snapshots in CSV column order. A second restore must be a no-op.
alter schema ops_backup rename to exported;
\ir ../4-csv-prep.sql
insert into ops_backup.entitlements_pre_billing_review select * from exported.entitlements_pre_billing_review;
insert into ops_backup.entitlements_post_billing_review select * from exported.entitlements_post_billing_review;
insert into ops_backup.entitlements_plan_billing_review select * from exported.entitlements_plan_billing_review;
insert into ops_backup.subscriptions_pre_billing_review select * from exported.subscriptions_pre_billing_review;
\ir ../3-restore.sql
select pg_temp.check_recovery();
