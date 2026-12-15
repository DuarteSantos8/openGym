# Synthetic database upgrade evidence

These fixtures were run only in the disposable, network-isolated PostgreSQL 17.12 container
described by `receipt.json`. They contain no production data. The six source migrations and the
existing RLS fixtures are identified by SHA-256 in that receipt.

The fresh-database path applied `supabase/tests/local-shim.sql`, all six migrations in filename
order, and `supabase/tests/rls.sql`. The upgrade path applied the shim, the four original
migrations, the existing RLS suite, and then:

1. `seed.sql` creates 17 synthetic subscription/entitlement scenarios and captures the baseline.
2. `20261213094500_billing_operation_guard.sql` adds the operation guard.
3. `after-operation-guard.sql` checks preservation and supplies verified payment boundaries.
4. `20261213120000_billing_review.sql` applies the entitlement correction.
5. `after-billing-review.sql` checks the expected entitlement and identity outcomes.
6. `new-table-access.sql` checks permissions, constraints and deletion cascades.

Every SQL invocation used `psql -v ON_ERROR_STOP=1`. All steps exited zero, and the created
container was removed with its absence verified. These are local test fixtures; the hosted
migration, backup/restore and reconciliation gates remain in the release-readiness receipt.
