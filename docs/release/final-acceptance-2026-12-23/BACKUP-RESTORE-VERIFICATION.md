# Backup and restore verification, 2026-12-23

Canonical procedure and pass criteria: [restore-tests/README.md](../../deployment/restore-tests/README.md).
Status table there, "State on 2026-12-23", is current. Summary:

| Requirement | Status | Evidence |
|---|---|---|
| A. Accounts, tools | PASS (synthetic) | `test/rehearse.sh`, PostgreSQL 17.12, 8 made-up accounts |
| A. Accounts, copy of real rows | PASS (2026-12-22, deleted after) | 10 of 10 tables equal, four updates changed no row, undo worked. Not Supabase's own backup |
| A. Accounts, **current hosted backup restored to an isolated project** | **BLOCKED, owner** | Needs a paid Supabase project for a few hours. Not created: creating paid resources needs explicit approval |
| B. Training data, tools | PASS (synthetic) | 5 made-up profiles, 240 workouts; `server-ops-drill` 3 passed in today's API run |
| B. Training data, **current production `/data` copied and restore-checked** | **BLOCKED, owner** | The disk is on Render; the documented read-only copy is run from the owner's computer. No production access from this session |
| Old version opens new data and back | PASS (2026-12-23, README "Data") | A `/data` written by the `c46faeec` API opened on this version and on the old one |

## What this session verified read-only

- Production Supabase (`krpnvhygxvupniurqytj`) via the connector: 4 migrations applied, 8 profile rows, RLS on every
  table, `export-account` v4 and `delete-account` v5 present. No row was read or written.
- Render `ironvane-api`: 1 GB persistent disk at `/data`, auto-deploy off. No disk content was read.
- Nothing was restored anywhere. No backup was moved.

## Gates

G19 (hosted account-backup restore): BLOCKED. G20 (hosted training-backup restore): BLOCKED. Both are owner steps 2 and 3
in [OWNER_DECISIONS.md](../OWNER_DECISIONS.md#your-steps-in-order).
