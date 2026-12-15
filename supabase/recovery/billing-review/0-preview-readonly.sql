-- 0. READ-ONLY PREVIEW of what 20261213120000_billing_review will change. It writes and creates nothing, so it is safe in the
-- SQL editor. Same answer before the operation guard exists (paid_through is read through to_jsonb, so a missing column counts
-- as NULL and every Stripe past_due row is legacy) and after it (real paid_through values).
begin read only;

-- (a) the numbers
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
), changes as (
  select e.user_id, (c.expires_at is null) as cut_to_now
  from public.entitlements e join affected a on a.user_id = e.user_id left join coverage c on c.user_id = e.user_id
  where e.source = 'stripe' and e.feature = 'pro'
    and coalesce(c.expires_at, now()) < coalesce(e.expires_at, 'infinity'::timestamptz)
)
select (select count(*) from affected)                 as users_with_a_stripe_past_due_row,
       (select count(*) from changes)                  as entitlement_rows_the_migration_would_change,
       (select count(*) from changes where cut_to_now) as of_which_cut_to_the_migration_time;

-- (b) the rows (user ids, so keep the output private)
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
select e.user_id, e.expires_at as pro_ends_now,
       case when c.expires_at is null then 'migration time' else c.expires_at::text end as pro_would_end,
       (c.expires_at is null) as cut_to_the_migration_time
from public.entitlements e join affected a on a.user_id = e.user_id left join coverage c on c.user_id = e.user_id
where e.source = 'stripe' and e.feature = 'pro'
  and coalesce(c.expires_at, now()) < coalesce(e.expires_at, 'infinity'::timestamptz)
order by e.user_id;

rollback;
