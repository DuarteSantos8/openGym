-- 2. EXPORT AFTER: immediately after billing_review is applied, before the revised functions are deployed.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f 2-export-after.sql
begin isolation level repeatable read;

create table ops_backup.entitlements_post_billing_review as select now() as captured_at, e.* from public.entitlements e;
alter table ops_backup.entitlements_post_billing_review add primary key (user_id, feature, source);
alter table ops_backup.entitlements_post_billing_review enable row level security;

-- Receipt. Both "must be 0" numbers are the proof that the migration changed what the plan said and nothing else.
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
          join ops_backup.entitlements_post_billing_review post using (user_id, feature, source)
         where post.expires_at is not distinct from p.old_expires_at)                                        as planned_but_unchanged_must_be_0,
       (select count(*) from ops_backup.entitlements_pre_billing_review pre
         where not exists (select 1 from ops_backup.entitlements_post_billing_review post
                            where (post.user_id, post.feature, post.source) = (pre.user_id, pre.feature, pre.source))) as rows_lost_must_be_0,
       (select count(*) from ops_backup.entitlements_post_billing_review post
         where not exists (select 1 from ops_backup.entitlements_pre_billing_review pre
                            where (post.user_id, post.feature, post.source) = (pre.user_id, pre.feature, pre.source))) as rows_added_must_be_0;
commit;

-- \copy (select * from ops_backup.entitlements_post_billing_review order by user_id, feature, source) to 'entitlements_post_billing_review.csv' with (format csv, header true)
