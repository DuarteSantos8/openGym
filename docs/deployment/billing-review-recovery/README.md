# Recovery kit for the billing_review migration

`20261213120000_billing_review.sql` changes existing data: it shortens Stripe Pro grants for people
whose Stripe subscription is `past_due` with no verified paid period. These files show what it would
change, save the old values, and put them back. None of them runs by itself, and nothing here is a
migration.

The original kit was rehearsed on 2026-12-15 in disposable local PostgreSQL 17.12 databases.
The regression test below uses synthetic data only. No hosted project is needed.

| File | When | What it does |
|---|---|---|
| `0-preview-readonly.sql` | Any time | Counts and lists the grants the migration would change. Writes nothing. |
| `1-export-before.sql` | Before `billing_review`, with or without `billing_operation_guard` applied | Saves entitlements, subscriptions and the planned changes in the `ops_backup` schema. |
| `1b-drift-check-readonly.sql` | Immediately before `billing_review` | Compares the export with the live rows. Its three "must be 0" columns must be 0. Writes nothing. |
| `2-export-after.sql` | Right after the migration, before the functions are deployed | Saves the result and prints a receipt. Its four "must be 0" columns must be 0. |
| `3-restore.sql` | Only to undo the data change | Puts back rows that are still exactly as the migration left them. Skips accounts whose subscription rows changed since file 1. Reports the others and leaves them alone. Rolls back if its own checks fail. |
| `4-csv-prep.sql` | Only if `ops_backup` is gone | Recreates the backup tables so the CSV copies (three entitlement files and the subscriptions file) can be loaded. |
| `5-down-billing-review.sql`, `6-down-billing-operation-guard.sql` | Only to remove the schema too, in this order | Drops the added tables and columns. The second loses every `paid_through` value. |

Before you start:

- If one sync applies both migrations, there is no pause between them. Run files 0, 1 and 1b first.
- Pause billing writes before file 1 and through the migration. If an edit happens before the
  migration overwrites it, the first snapshot may be stale. Reconcile that grant manually.
- Run `1b-drift-check-readonly.sql` immediately before the migration. It proves the pause held: no
  planned grant, no planned account's subscriptions and no part of the plan changed since file 1.
  If a "must be 0" column is not 0, run `drop schema ops_backup cascade;`, then file 1 and file 1b
  again. A grant changed in that gap and then capped again by the migration looks verified to
  file 2, so only this check can catch it.
- Run file 2 on the same database immediately after the migration. It checks that the grant and
  the new `subscriptions.cancel_at` column were written by the same transaction (`xmin`), that
  the trigger timestamp falls inside the export window, and that the expiry matches the planned
  cap or the migration's own `now()`. It saves the verified timestamp as `migration_at`.
  A later write, even one repeating the same expiry, lacks that evidence. A missing marker or
  changed column metadata can also prevent verification. Investigate a nonzero
  `planned_but_unverified_must_be_0` before continuing. File 3 skips unverified grants.
- Check the exported files against their recorded hashes before using file 4. The post-export
  CSV must include `migration_at`. Older snapshots lack proof of which transaction wrote the row.
  Never fill in a missing timestamp by hand.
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

## Rehearse locally

Run `psql -X -v ON_ERROR_STOP=1 -d ironvane_recovery_test -f test/restore.sql` from this directory
against a new, empty, disposable local database. The test creates synthetic accounts and runs the
repository migrations. It expects three unverified grants, five restored grants, five skipped
grants and zero further restores after reloading the snapshots. Discard the test database afterward.
