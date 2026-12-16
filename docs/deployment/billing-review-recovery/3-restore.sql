-- 3. RESTORE the entitlement values billing_review changed. Needs 1-export-before.sql and 2-export-after.sql to have run.
-- Restore only a verified migration write that still matches the live grant. Check the exported
-- evidence against both the plan and the snapshots again, including when reloaded from CSV.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f 3-restore.sql      (read the result tables; it commits by itself)
begin;
set local lock_timeout = '5s';          -- fail cleanly instead of queueing behind a long writer
set local statement_timeout = '60s';
lock table public.entitlements in share row exclusive mode;     -- no concurrent writers while we compare and update

-- A Stripe webhook sync rewrites the account's subscription rows before it writes the grant. If they differ from export 1,
-- something wrote the account after the export, possibly before the migration capped the grant again: do not restore it.
create temp table restore_subs on commit drop as
with pre as (
  select user_id, jsonb_agg(jsonb_build_object('id', id, 'status', status, 'price_id', price_id, 'current_period_end', current_period_end,
           'cancel_at_period_end', cancel_at_period_end, 'source', source, 'updated_at', updated_at,
           'paid_through', (to_jsonb(s) ->> 'paid_through')::timestamptz) order by id) as subs
    from ops_backup.subscriptions_pre_billing_review s group by user_id
), live as (
  select user_id, jsonb_agg(jsonb_build_object('id', id, 'status', status, 'price_id', price_id, 'current_period_end', current_period_end,
           'cancel_at_period_end', cancel_at_period_end, 'source', source, 'updated_at', updated_at,
           'paid_through', (to_jsonb(s) ->> 'paid_through')::timestamptz) order by id) as subs
    from public.subscriptions s
   where s.user_id in (select user_id from ops_backup.entitlements_plan_billing_review) group by user_id
)
select u.user_id, (pre.subs is not null and pre.subs is not distinct from live.subs) as unchanged
  from (select distinct user_id from ops_backup.entitlements_plan_billing_review) u
  left join pre using (user_id) left join live using (user_id);

create temp table restore_set on commit drop as
select pre.user_id, pre.feature, pre.source, pre.expires_at as pre_expires_at, pre.updated_at as pre_updated_at
  from ops_backup.entitlements_plan_billing_review plan
  join ops_backup.entitlements_pre_billing_review  pre  using (user_id, feature, source)
  join ops_backup.entitlements_post_billing_review post using (user_id, feature, source)
  join public.entitlements live using (user_id, feature, source)
  join restore_subs subs on subs.user_id = pre.user_id and subs.unchanged
 where (pre.expires_at, pre.updated_at) is not distinct from (plan.old_expires_at, plan.old_updated_at)
   and post.migration_at between pre.captured_at and post.captured_at
   and post.updated_at = post.migration_at
   and post.expires_at = case when plan.planned_to_now then post.migration_at else plan.planned_expires_at end
   and post.expires_at < coalesce(pre.expires_at, 'infinity'::timestamptz)
   and (live.expires_at, live.updated_at) is not distinct from (post.expires_at, post.updated_at);

-- Different between the two exports (or deleted) but not put back: reported, never touched.
create temp table restore_skipped on commit drop as
select pre.user_id, pre.feature, pre.source,
       case when post.user_id is null then 'deleted before the second export'
            when live.user_id is null then 'row no longer exists'
            when not exists (select 1 from ops_backup.entitlements_plan_billing_review p
                              where (p.user_id, p.feature, p.source) = (pre.user_id, pre.feature, pre.source))
              then 'changed between the exports but not in the migration plan'
            when (live.expires_at, live.updated_at) is distinct from (post.expires_at, post.updated_at)
              then 'changed after the second export'
            when exists (select 1 from restore_subs s where s.user_id = pre.user_id and not s.unchanged)
              then 'subscriptions changed since the first export'
            else 'could not verify the migration write' end as why
  from ops_backup.entitlements_pre_billing_review pre
  left join ops_backup.entitlements_post_billing_review post using (user_id, feature, source)
  left join public.entitlements live using (user_id, feature, source)
 where (post.user_id is null or (post.expires_at, post.updated_at) is distinct from (pre.expires_at, pre.updated_at))
   and not exists (select 1 from restore_set r where (r.user_id, r.feature, r.source) = (pre.user_id, pre.feature, pre.source))
   and not (live.user_id is not null and (live.expires_at, live.updated_at) is not distinct from (pre.expires_at, pre.updated_at));  -- already restored

create temp table before_restore on commit drop as select * from public.entitlements;

-- entitlements_touch stamps updated_at = now() on every update; switch it off for this one statement so the old
-- updated_at comes back too. (DDL is transactional: a rollback leaves the trigger on.)
alter table public.entitlements disable trigger entitlements_touch;
update public.entitlements e
   set expires_at = r.pre_expires_at, updated_at = r.pre_updated_at
  from restore_set r
 where (e.user_id, e.feature, e.source) = (r.user_id, r.feature, r.source);
alter table public.entitlements enable trigger entitlements_touch;

-- Self-check, row by row. Any failure raises and rolls the whole transaction back.
do $$
declare bad int;
begin
  select count(*) into bad from restore_set r join public.entitlements e using (user_id, feature, source)
   where (e.expires_at, e.updated_at) is distinct from (r.pre_expires_at, r.pre_updated_at);
  if bad > 0 then raise exception 'restore check failed: % restored rows differ from the pre-migration snapshot', bad; end if;

  select count(*) into bad from (
    (select * from before_restore b where not exists (select 1 from restore_set r where (r.user_id, r.feature, r.source) = (b.user_id, b.feature, b.source))
     except all
     select * from public.entitlements e where not exists (select 1 from restore_set r where (r.user_id, r.feature, r.source) = (e.user_id, e.feature, e.source)))
    union all
    (select * from public.entitlements e where not exists (select 1 from restore_set r where (r.user_id, r.feature, r.source) = (e.user_id, e.feature, e.source))
     except all
     select * from before_restore b where not exists (select 1 from restore_set r where (r.user_id, r.feature, r.source) = (b.user_id, b.feature, b.source)))
  ) x;
  if bad > 0 then raise exception 'restore check failed: % rows outside the restore set changed', bad; end if;

  if (select count(*) from public.entitlements) <> (select count(*) from before_restore)
    then raise exception 'restore check failed: row count changed'; end if;
  if (select tgenabled from pg_trigger where tgrelid = 'public.entitlements'::regclass and tgname = 'entitlements_touch') <> 'O'
    then raise exception 'restore check failed: entitlements_touch is not enabled again'; end if;
end $$;

select (select count(*) from restore_set)     as restored,
       (select count(*) from restore_skipped) as skipped,
       (select count(*) from ops_backup.entitlements_plan_billing_review plan
          join ops_backup.entitlements_pre_billing_review pre using (user_id, feature, source)
          join ops_backup.entitlements_post_billing_review post using (user_id, feature, source)
          join public.entitlements live using (user_id, feature, source)
         where (post.expires_at, post.updated_at) is distinct from (pre.expires_at, pre.updated_at)
           and (live.expires_at, live.updated_at) is not distinct from (pre.expires_at, pre.updated_at)) as planned_rows_now_equal_to_pre_migration;
select * from restore_skipped order by user_id, feature, source;
commit;
