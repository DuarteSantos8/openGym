-- 2. EXPORT AFTER: immediately after billing_review is applied, before the revised functions are deployed.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f 2-export-after.sql
begin isolation level repeatable read;

-- billing_review adds subscriptions.cancel_at and updates the grants in ONE transaction.
-- Match the row version to that DDL here, while both xmin values are fresh. A later webhook
-- gets a different xmin even if it writes the same expiry or also cuts the grant to now().
-- entitlements_touch uses the same transaction's now() as the migration. Save that timestamp
-- only for a proven write. Never compare transaction IDs across a dump/restore or keep them as IDs.
create table ops_backup.entitlements_post_billing_review as
select now() as captured_at, e.*,
       case when e.xmin = (select a.xmin from pg_catalog.pg_attribute a
                            where a.attrelid = 'public.subscriptions'::regclass
                              and a.attname = 'cancel_at' and not a.attisdropped)
                 and e.updated_at between pre.captured_at and now()
                 and e.expires_at = case when p.planned_to_now then e.updated_at else p.planned_expires_at end
                 and e.expires_at < coalesce(pre.expires_at, 'infinity'::timestamptz)
            then e.updated_at end as migration_at
  from public.entitlements e
  left join ops_backup.entitlements_pre_billing_review pre using (user_id, feature, source)
  left join ops_backup.entitlements_plan_billing_review p using (user_id, feature, source);
alter table ops_backup.entitlements_post_billing_review add primary key (user_id, feature, source);
alter table ops_backup.entitlements_post_billing_review enable row level security;

-- Receipt. Investigate any nonzero "must be 0" count before proceeding.
select (select count(*)
          from ops_backup.entitlements_pre_billing_review pre
          join ops_backup.entitlements_post_billing_review post using (user_id, feature, source)
         where (post.expires_at, post.updated_at) is distinct from (pre.expires_at, pre.updated_at))        as rows_changed,
       (select count(*) from ops_backup.entitlements_plan_billing_review)                                    as rows_planned,
       (select count(*)
          from ops_backup.entitlements_pre_billing_review pre
          join ops_backup.entitlements_post_billing_review post using (user_id, feature, source)
         where (post.expires_at, post.updated_at) is distinct from (pre.expires_at, pre.updated_at)
           and not exists (select 1 from ops_backup.entitlements_plan_billing_review p
                            where (p.user_id, p.feature, p.source) = (pre.user_id, pre.feature, pre.source))) as changed_but_not_planned_must_be_0,
       (select count(*)
          from ops_backup.entitlements_plan_billing_review p
          left join ops_backup.entitlements_post_billing_review post using (user_id, feature, source)
         where post.migration_at is null)                                                                   as planned_but_unverified_must_be_0,
       (select count(*) from ops_backup.entitlements_pre_billing_review pre
         where not exists (select 1 from ops_backup.entitlements_post_billing_review post
                            where (post.user_id, post.feature, post.source) = (pre.user_id, pre.feature, pre.source))) as rows_lost_must_be_0,
       (select count(*) from ops_backup.entitlements_post_billing_review post
         where not exists (select 1 from ops_backup.entitlements_pre_billing_review pre
                            where (post.user_id, post.feature, post.source) = (pre.user_id, pre.feature, pre.source))) as rows_added_must_be_0;
commit;

-- \copy (select * from ops_backup.entitlements_post_billing_review order by user_id, feature, source) to 'entitlements_post_billing_review.csv' with (format csv, header true)
