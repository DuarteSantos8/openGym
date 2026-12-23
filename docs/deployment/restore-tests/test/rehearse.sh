#!/usr/bin/env bash
# Rehearses the accounts restore test on a throwaway PostgreSQL with 8 made-up accounts: compare a
# restored copy, apply the four pending updates, check privacy and account deletion, undo them.
#
#   docs/deployment/restore-tests/test/rehearse.sh
#
# Needs node, psql, and initdb and pg_ctl (PostgreSQL 15 or newer; production runs 17) in PG_BIN.
# Not as root. Never connects to a hosted project.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd); root=$(cd "$here/../../.." && pwd)
kit=$root/docs/deployment/billing-review-recovery
bin=${PG_BIN:-$(dirname "$(command -v initdb || ls -d /usr/lib/postgresql/*/bin/initdb 2>/dev/null | sort -V | tail -1)")}
[ -x "$bin/initdb" ] || { echo "initdb was not found; set PG_BIN" >&2; exit 2; }
dir=$(mktemp -d)
cleanup() { "$bin/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"; }
trap cleanup EXIT
"$bin/initdb" -D "$dir/data" -U postgres -A trust --locale=C -E UTF8 >/dev/null
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGDATABASE
export PGHOST=$dir PGPORT=54331 PGUSER=postgres
"$bin/pg_ctl" -D "$dir/data" -o "-p $PGPORT -c listen_addresses='' -c timezone=UTC -k $dir" -l "$dir/log" -w start >/dev/null

q() { local db=$1; shift; psql -X -Atq -v ON_ERROR_STOP=1 -d "$db" "$@"; }
finger() { q "$1" -f "$here/accounts-fingerprint-readonly.sql" > "$dir/$2.json"; }
compare() { node "$root/api/scripts/compare-accounts.mjs" "$dir/$1.json" "$dir/$2.json" "${@:3}"; }
expect() { [ "$2" = "$3" ] || { echo "FAIL $1: expected $3, got $2" >&2; exit 1; }; echo "ok   $1"; }

createdb_() { psql -X -q -d postgres -c "create database $1 ${2:-}"; }
createdb_ production
q production -f "$root/supabase/tests/local-shim.sql"
q production -f "$here/test/accounts.sql"
for f in "$root"/supabase/migrations/202611*.sql; do q production -f "$f"; done
q production -f "$here/test/fill.sql"

createdb_ restored 'template production'
backup=$(q production -c "select to_char(clock_timestamp(), 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
finger production before; finger restored copy
compare before copy --backup-at "$backup" >/dev/null; echo "ok   a restored copy equals production"

# Changes on production after the backup are explained; the same change on the copy is not.
q production -c "update auth.users set recovery_sent_at = clock_timestamp(), updated_at = clock_timestamp() where id = (select min(id::text)::uuid from auth.users)"
finger production later
compare later copy --backup-at "$backup" >/dev/null; echo "ok   a change after the backup is explained"
createdb_ damaged 'template restored'
q damaged -c "delete from auth.users where id = (select max(id::text)::uuid from auth.users)"
finger damaged damaged
if compare before damaged --backup-at "$backup" > "$dir/out"; then echo "FAIL a missing account was accepted" >&2; exit 1; fi
grep -q 'auth.users: 1 row' "$dir/out"; echo "ok   a missing account fails the comparison"

for f in 0-preview-readonly 1-export-before 1b-drift-check-readonly; do q restored -f "$kit/$f.sql" >/dev/null; done
for f in "$root"/supabase/migrations/202612*.sql; do
  q restored -f "$f"
  [[ $f != *_billing_review.sql ]] || q restored -f "$kit/2-export-after.sql" >/dev/null
done
finger restored updated
compare copy updated --updates >/dev/null; echo "ok   all four updates leave every row as it was"

seen=$(q restored -c "select id from auth.users order by id" | while read -r id; do
  q restored -c "begin; set local role authenticated; set local request.jwt.claims = '{\"sub\":\"$id\"}';
    select count(*) filter (where id = '$id') || '/' || count(*) filter (where id <> '$id') from public.profiles; rollback;"
done | sort | uniq -c | xargs)
expect "each account sees its own profile only" "$seen" "8 1/0"
if q restored -c "set role anon; select count(*) from public.profiles" >/dev/null 2>&1; then echo "FAIL signed-out access to profiles" >&2; exit 1; fi
echo "ok   signed-out access is refused"
left=$(q restored -c "begin;
  insert into public.billing_operations select id, gen_random_uuid(), now() + interval '1 minute' from public.profiles order by id limit 1;
  insert into public.billing_deletion_intents select user_id, gen_random_uuid() from public.billing_operations;
  delete from auth.users where id = (select user_id from public.billing_operations);
  select concat_ws('/', (select count(*) from auth.users), (select count(*) from public.profiles), (select count(*) from public.billing_operations), (select count(*) from public.billing_deletion_intents));
  rollback;")
expect "deleting one account removes its rows and nothing else" "$left" "7/7/0/0"

for f in 5a-down-snapshot-and-reservation 5-down-billing-review 6-down-billing-operation-guard; do q restored -f "$kit/$f.sql"; done
finger restored undone
compare copy undone --backup-at "$backup" >/dev/null; echo "ok   the undo files bring back the original structure and rows"
echo "PASS on PostgreSQL $(q restored -c 'show server_version')"
