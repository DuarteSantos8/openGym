-- 4. Only if the ops_backup tables are gone (database restored, schema dropped): recreate them empty, load the three entitlement CSV files
-- and the subscriptions CSV, then run 3-restore.sql unchanged. The column lists below match the CSV headers written by the \copy lines in 1- and 2-.
--   \copy ops_backup.entitlements_pre_billing_review  (captured_at, user_id, feature, source, expires_at, updated_at) from 'entitlements_pre_billing_review.csv'  with (format csv, header true)
--   \copy ops_backup.entitlements_post_billing_review (captured_at, user_id, feature, source, expires_at, updated_at, migration_at) from 'entitlements_post_billing_review.csv' with (format csv, header true)
--   \copy ops_backup.entitlements_plan_billing_review (user_id, feature, source, old_expires_at, old_updated_at, planned_expires_at, planned_to_now) from 'entitlements_plan_billing_review.csv' with (format csv, header true)
--   \copy ops_backup.subscriptions_pre_billing_review (captured_at, id, user_id, status, price_id, current_period_end, cancel_at_period_end, source, updated_at, paid_through) from 'subscriptions_pre_billing_review.csv' with (format csv, header true)
-- If 1-export-before.sql ran before the operation guard existed, that CSV has no paid_through column: leave it out of the list.
create schema if not exists ops_backup;
revoke all on schema ops_backup from public, anon, authenticated;
create table ops_backup.entitlements_pre_billing_review  (captured_at timestamptz not null, user_id uuid not null, feature text not null, source text not null, expires_at timestamptz, updated_at timestamptz not null, primary key (user_id, feature, source));
create table ops_backup.entitlements_post_billing_review (captured_at timestamptz not null, user_id uuid not null, feature text not null, source text not null, expires_at timestamptz, updated_at timestamptz not null, migration_at timestamptz, primary key (user_id, feature, source));
create table ops_backup.entitlements_plan_billing_review (user_id uuid not null, feature text not null, source text not null, old_expires_at timestamptz, old_updated_at timestamptz not null, planned_expires_at timestamptz, planned_to_now boolean not null, primary key (user_id, feature, source));
create table ops_backup.subscriptions_pre_billing_review (captured_at timestamptz not null, id text primary key, user_id uuid not null, status text not null, price_id text, current_period_end timestamptz, cancel_at_period_end boolean not null, source text not null, updated_at timestamptz not null, paid_through timestamptz);
alter table ops_backup.entitlements_pre_billing_review  enable row level security;
alter table ops_backup.entitlements_post_billing_review enable row level security;
alter table ops_backup.entitlements_plan_billing_review enable row level security;
alter table ops_backup.subscriptions_pre_billing_review enable row level security;
