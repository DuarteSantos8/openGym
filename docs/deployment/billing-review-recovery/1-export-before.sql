-- 1. EXPORT BEFORE 20261213120000_billing_review.
-- Run as the project's `postgres` role at any point BEFORE billing_review is applied: before both migrations, between them, or
-- right before a sync that applies both. It reads nothing that the new migrations add (paid_through is read through to_jsonb),
-- so it works whether or not the operation guard exists yet. One transaction, one snapshot.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f 1-export-before.sql
begin isolation level repeatable read;

-- Both pre-migration scripts stand alone. Refuse a partial rollout or a saved after-export too.
do $phase$
begin
  if exists (select 1 from pg_catalog.pg_attribute
              where attrelid = 'public.subscriptions'::regclass and attname = 'cancel_at' and not attisdropped)
     or to_regclass('public.billing_deletion_intents') is not null
     or to_regclass('ops_backup.entitlements_post_billing_review') is not null then
    raise exception 'billing_review: pre-migration only. Stop and preserve all snapshots.'
      using errcode = '55000';
  end if;
end $phase$;

create schema if not exists ops_backup;
revoke all on schema ops_backup from public, anon, authenticated;

-- Full copies of the two tables the migration reads (entitlements is the one it writes).
create table ops_backup.entitlements_pre_billing_review  as select now() as captured_at, e.* from public.entitlements e;
create table ops_backup.subscriptions_pre_billing_review as select now() as captured_at, s.* from public.subscriptions s;
alter table ops_backup.entitlements_pre_billing_review  add primary key (user_id, feature, source);
alter table ops_backup.subscriptions_pre_billing_review add primary key (id);

-- The rows the migration is going to change: its own logic, run now as a read-only plan. The restore touches only these rows.
-- planned_to_now = true means "no other verified coverage, the grant is cut to the migration's now()".
create table ops_backup.entitlements_plan_billing_review as
with subs as (
  select user_id, source, status, current_period_end,
         (to_jsonb(s) ->> 'paid_through')::timestamptz as paid_through
  from public.subscriptions s
), affected as (
  select distinct user_id from subs
  where source = 'stripe' and status = 'past_due' and paid_through is null
), coverage as (
  select s.user_id,
    case when bool_or(s.status in ('active', 'trialing') and s.current_period_end is null)
      then 'infinity'::timestamptz
      else max(case when s.status = 'past_due' then s.paid_through else s.current_period_end end)
    end as expires_at
  from subs s join affected a using (user_id)
  where s.source = 'stripe' and s.status in ('active', 'trialing', 'past_due')
  group by s.user_id
)
select e.user_id, e.feature, e.source,
       e.expires_at as old_expires_at, e.updated_at as old_updated_at,
       least(e.expires_at, coalesce(c.expires_at, now())) as planned_expires_at,
       (c.expires_at is null) as planned_to_now
from public.entitlements e
join affected a on a.user_id = e.user_id
left join coverage c on c.user_id = e.user_id
where e.source = 'stripe' and e.feature = 'pro'
  and coalesce(c.expires_at, now()) < coalesce(e.expires_at, 'infinity'::timestamptz);
alter table ops_backup.entitlements_plan_billing_review add primary key (user_id, feature, source);

-- Closed to the API roles: row level security on, no policy, no grant.
alter table ops_backup.entitlements_pre_billing_review  enable row level security;
alter table ops_backup.subscriptions_pre_billing_review enable row level security;
alter table ops_backup.entitlements_plan_billing_review enable row level security;

-- Receipt: keep these three numbers with the release record.
select (select count(*) from ops_backup.entitlements_pre_billing_review)  as entitlements_saved,
       (select count(*) from ops_backup.subscriptions_pre_billing_review) as subscriptions_saved,
       (select count(*) from ops_backup.entitlements_plan_billing_review) as rows_the_migration_will_change;
commit;

-- Out-of-database copies (psql; \copy writes on the machine running psql). Keep the files and their sha256.
-- \copy (select * from ops_backup.entitlements_pre_billing_review  order by user_id, feature, source) to 'entitlements_pre_billing_review.csv'  with (format csv, header true)
-- \copy (select * from ops_backup.subscriptions_pre_billing_review order by id)                       to 'subscriptions_pre_billing_review.csv' with (format csv, header true)
-- \copy (select * from ops_backup.entitlements_plan_billing_review order by user_id, feature, source) to 'entitlements_plan_billing_review.csv' with (format csv, header true)
