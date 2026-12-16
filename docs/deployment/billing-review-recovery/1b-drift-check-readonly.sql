-- 1b. DRIFT CHECK, read-only. Run it after 1-export-before.sql and immediately before billing_review is applied (right before
-- the sync), never after. It compares the export with the live rows. Every "must be 0" number must be 0. If one is not, the
-- export is stale (most often a Stripe webhook changed a planned account): run `drop schema ops_backup cascade;`, then
-- 1-export-before.sql and this file again. A grant changed in this gap may be listed instead of restored, and one the
-- migration overwrites afterwards cannot be told apart from a clean one later.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f 1b-drift-check-readonly.sql
begin read only;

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
), plan_now as (   -- the migration's plan as of this moment (same logic as 1-export-before.sql)
  select e.user_id, e.feature, e.source, e.expires_at as old_expires_at, e.updated_at as old_updated_at,
         least(e.expires_at, coalesce(c.expires_at, now())) as planned_expires_at, (c.expires_at is null) as planned_to_now
  from public.entitlements e join affected a on a.user_id = e.user_id left join coverage c on c.user_id = e.user_id
  where e.source = 'stripe' and e.feature = 'pro'
    and coalesce(c.expires_at, now()) < coalesce(e.expires_at, 'infinity'::timestamptz)
), subs_saved as (
  select user_id, jsonb_agg(jsonb_build_object('id', id, 'status', status, 'price_id', price_id, 'current_period_end', current_period_end,
           'cancel_at_period_end', cancel_at_period_end, 'source', source, 'updated_at', updated_at,
           'paid_through', (to_jsonb(s) ->> 'paid_through')::timestamptz) order by id) as subs
    from ops_backup.subscriptions_pre_billing_review s group by user_id
), subs_live as (
  select user_id, jsonb_agg(jsonb_build_object('id', id, 'status', status, 'price_id', price_id, 'current_period_end', current_period_end,
           'cancel_at_period_end', cancel_at_period_end, 'source', source, 'updated_at', updated_at,
           'paid_through', (to_jsonb(s) ->> 'paid_through')::timestamptz) order by id) as subs
    from public.subscriptions s group by user_id
)
select (select count(*) from ops_backup.entitlements_plan_billing_review p
          left join public.entitlements e using (user_id, feature, source)
         where e.user_id is null or (e.expires_at, e.updated_at) is distinct from (p.old_expires_at, p.old_updated_at)) as planned_rows_changed_must_be_0,
       (select count(distinct p.user_id) from ops_backup.entitlements_plan_billing_review p
          left join subs_saved a using (user_id) left join subs_live b using (user_id)
         where a.subs is distinct from b.subs)                                                                        as planned_users_subscriptions_changed_must_be_0,
       (select count(*) from (
          (select user_id, feature, source, old_expires_at, old_updated_at, planned_to_now,
                  case when planned_to_now then null else planned_expires_at end
             from ops_backup.entitlements_plan_billing_review
           except
           select user_id, feature, source, old_expires_at, old_updated_at, planned_to_now,
                  case when planned_to_now then null else planned_expires_at end
             from plan_now)
          union all
          (select user_id, feature, source, old_expires_at, old_updated_at, planned_to_now,
                  case when planned_to_now then null else planned_expires_at end
             from plan_now
           except
           select user_id, feature, source, old_expires_at, old_updated_at, planned_to_now,
                  case when planned_to_now then null else planned_expires_at end
             from ops_backup.entitlements_plan_billing_review)) d)                                                  as plan_differs_now_must_be_0,
       (select count(*) from (
          (select user_id, feature, source, expires_at, updated_at from ops_backup.entitlements_pre_billing_review
           except select user_id, feature, source, expires_at, updated_at from public.entitlements)
          union all
          (select user_id, feature, source, expires_at, updated_at from public.entitlements
           except select user_id, feature, source, expires_at, updated_at from ops_backup.entitlements_pre_billing_review)) d)
                                                                                                                      as other_entitlement_differences_for_information,
       now() - (select max(captured_at) from ops_backup.entitlements_pre_billing_review)                             as export_1_age;

rollback;
