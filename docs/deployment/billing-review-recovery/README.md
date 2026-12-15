# Recovery kit for the billing_review migration

`20261213120000_billing_review.sql` changes existing data: it shortens Stripe Pro grants for people
whose Stripe subscription is `past_due` with no verified paid period. These files show what it would
change, save the old values, and put them back. None of them runs by itself, and nothing here is a
migration.

Rehearsed on 2026-12-15 in disposable local PostgreSQL 17.12 databases with made-up data. Not run
against any hosted project.

| File | When | What it does |
|---|---|---|
| `0-preview-readonly.sql` | Any time | Counts and lists the grants the migration would change. Writes nothing. |
| `1-export-before.sql` | Before `billing_review`, with or without `billing_operation_guard` applied | Saves entitlements, subscriptions and the planned changes in the `ops_backup` schema. |
| `2-export-after.sql` | Right after the migration, before the functions are deployed | Saves the result and prints a receipt. Its four "must be 0" columns must be 0. |
| `3-restore.sql` | Only to undo the data change | Puts back rows that are still exactly as the migration left them. Reports the others and leaves them alone. Rolls back if its own checks fail. |
| `4-csv-prep.sql` | Only if `ops_backup` is gone | Recreates the backup tables so the CSV copies can be loaded. |
| `5-down-billing-review.sql`, `6-down-billing-operation-guard.sql` | Only to remove the schema too, in this order | Drops the added tables and columns. The second loses every `paid_through` value. |

Before you start:

- If one sync applies both migrations, there is no pause between them. Run files 0 and 1 first.
- People with a legacy `past_due` row and no other coverage lose Pro at the moment the migration
  runs. If file 0 counts any, reconcile them first (ADR 0011).
- The migrations set no `lock_timeout`. A long transaction on `subscriptions` makes them wait, and
  later reads queue behind them. Run them when nothing long is open.
- `begin; \i migration.sql; rollback;` is not a dry run. Each migration has its own `commit`, so the
  change stays.
- This restores entitlement values only. It does not replace the checksummed backup in
  [HOSTED-RELEASE-OPERATIONS.md](../../next/HOSTED-RELEASE-OPERATIONS.md).
- Delete `ops_backup` and any CSV copies once the release is settled: they hold account ids and
  billing state. Never commit the CSV files.

This kit is kept outside `supabase/` on purpose. The Supabase GitHub integration watches that folder,
and a merge to `main` that changes it can start a production sync with the pending migrations.
