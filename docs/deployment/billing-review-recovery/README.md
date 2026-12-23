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
| `5a-down-snapshot-and-reservation.sql` | Only to remove the schema too, before file 5, when `stripe_snapshot` and `billing_reservation_confirmation` were applied | Drops what those two added. Loses every `payment_pending` value. |
| `5-down-billing-review.sql`, `6-down-billing-operation-guard.sql` | Only to remove the schema too, in this order | Drops the added tables and columns. The second loses every `paid_through` value. |

Before you start:

- If one sync applies both migrations, there is no pause between them. Run files 0, 1 and 1b first.
- Pause billing writes before file 1 and keep them paused through file 2. Run file 1b
  immediately before the migration. It compares the plan, grants and subscriptions at the
  snapshot time. It cannot detect a write after the check or recover an edit the migration
  later overwrote.
- Files 1 and 1b stop if the migration column, deletion table or after-export exists. If either
  script fails or any required count is nonzero, **stop and keep the backups**. Check the
  migration history and live schema before taking any action. Never replace the original
  snapshots once the migration has started. If it has definitely not started, reconcile
  the changes, verify the archived copies and retain the old schema under a unique name
  before repeating files 1 and 1b. If the phase is uncertain, investigate before continuing.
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
- Restrict access to every snapshot and its CSV copies. They contain account IDs and billing
  state. Follow the approved retention policy after recovery is signed off. Never commit them.

This kit is kept outside `supabase/` on purpose. The Supabase GitHub integration watches that folder,
and a merge to `main` that changes it can start a production sync with the pending migrations.

## Rehearse locally

From this directory, run `bash test/check.sh ironvane_recovery_test` with PostgreSQL tools on
the path and a **new, empty, disposable local database** of that name. The test uses the real
migration and recovery files with 17 synthetic accounts. It deliberately proceeds after
detecting drift to test the restore. Never continue past that warning in a rollout.

Of ten planned grants, the test protects three intervening edits, a changed subscription,
a later edit and two deletions. Three grants restore, seven are skipped and the second restore
changes nothing. It also verifies that both pre-migration scripts reject the migrated database.
Discard the test database afterward.
