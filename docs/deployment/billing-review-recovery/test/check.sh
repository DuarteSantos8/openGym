#!/usr/bin/env bash
# Only for a new, empty, disposable local database. Run from any directory.
set -euo pipefail
cd "$(dirname "$0")/.."
db=${1:?Pass the name of an empty local test database}
[[ "$db" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]] || exit 2
case "${PGHOST:-}" in ''|/*|localhost|127.0.0.1|::1) ;; *) echo "Use a local database" >&2; exit 2 ;; esac
unset PGHOSTADDR PGSERVICE PGSERVICEFILE
psql_test() { psql -X -Atq -v ON_ERROR_STOP=1 -d "$db" "$@"; }
receipt=$(psql_test -f test/restore.sql)
printf '%s\n' "$receipt"
# Before migration, clean and then changed subscriptions. After migration, first and repeat restores.
grep -q '^0|0|0|0|' <<< "$receipt"
grep -q '^0|1|0|0|' <<< "$receipt"
grep -q '^9|10|0|4|1|0$' <<< "$receipt"
grep -q '^3|7|3$' <<< "$receipt"
grep -q '^0|7|3$' <<< "$receipt"
grep -q '|subscriptions changed since the first export$' <<< "$receipt"
grep -q '|deleted before the second export$' <<< "$receipt"
for script in 1-export-before.sql 1b-drift-check-readonly.sql; do
  if result=$(psql_test -f "$script" 2>&1); then
    echo "$script accepted an already migrated database" >&2
    exit 1
  fi
  # A missing table or a duplicate backup is not proof that the phase guard ran.
  if [[ "$result" != *'billing_review: pre-migration only'* ]]; then
    echo "$result" >&2
    exit 1
  fi
done
echo 'Passed drift, restore, snapshot reload and wrong-phase checks'
