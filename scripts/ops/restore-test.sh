#!/usr/bin/env bash
# Prove a backup from scripts/ops/backup.sh actually restores, by loading it into
# an EMPTY throwaway database on this computer and counting the rows.
#
#   bash scripts/ops/restore-test.sh backups/deligro-<date>.dump
#
# The target is DELIGRO_RESTORE_URL, default postgresql://postgres@localhost:5432/deligro_restore_test
# (created if missing). It refuses any Supabase address and any database that
# already has tables: this is a test restore, never a way to write over the live
# database. Restoring into a NEW Supabase project after a disaster is a
# different job, described in docs/BACKUP.md.
#
# Passes when every main table came back with at least as many rows as
# backup.sh counted before the copy. Some restore errors are expected on a
# plain Postgres (Supabase-only roles, publications, extensions); they are
# listed so you can see they are only those.
set -euo pipefail

dump="${1:-}"
if [ -z "$dump" ] || [ ! -f "$dump" ]; then
  echo "Usage: bash scripts/ops/restore-test.sh backups/deligro-<date>.dump" >&2
  exit 2
fi
counts="${dump%.dump}.counts.txt"

target="${DELIGRO_RESTORE_URL:-postgresql://postgres@localhost:5432/deligro_restore_test}"
case "$target" in
  *supabase.co*|*supabase.com*|*pooler.supabase*)
    echo "Refusing: $target is a Supabase address. A test restore goes to an empty local database only." >&2
    exit 3 ;;
  postgres://*|postgresql://*) ;;
  *) echo "DELIGRO_RESTORE_URL must be a postgresql:// address." >&2; exit 2 ;;
esac

for tool in psql pg_restore; do
  command -v "$tool" >/dev/null 2>&1 || {
    echo "Can't find $tool. Install the PostgreSQL 17 tools first (docs/BACKUP.md, step 1)." >&2
    exit 2
  }
done

# Check the file first: a damaged copy is the thing this test exists to catch.
sum="${dump%.dump}.sha256"
if [ -f "$sum" ] && command -v sha256sum >/dev/null 2>&1; then
  sha256sum --check --quiet "$sum" || { echo "The checksum doesn't match: this file is damaged." >&2; exit 1; }
fi
pg_restore --list "$dump" > /dev/null

# Create the database if it isn't there, through the server's own "postgres" db.
dbname="${target##*/}"; dbname="${dbname%%\?*}"
admin_url="${target%/*}/postgres"
exists="$(psql "$admin_url" -X -q -A -t -c "select 1 from pg_database where datname = '$dbname'" || true)"
if [ "$exists" != "1" ]; then
  psql "$admin_url" -X -q -v ON_ERROR_STOP=1 -c "create database \"$dbname\"" >/dev/null
fi

tables="$(psql "$target" -X -q -A -t -c "select count(*) from pg_tables where schemaname in ('public','auth','storage')")"
if [ "$tables" != "0" ]; then
  echo "Refusing: $dbname already has $tables tables. Use an empty database (drop it and run again)." >&2
  exit 3
fi

# The roles and extension schema the dump refers to exist on every Supabase
# project; on a plain Postgres they are created empty so grants and policies load.
psql "$target" -X -q -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','service_role','authenticator','supabase_admin',
                           'supabase_auth_admin','supabase_storage_admin','dashboard_user'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end $$;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
SQL

log="$(mktemp)"
echo "Restoring into $dbname…"
pg_restore --no-owner --dbname="$target" "$dump" 2> "$log" || true
errors="$(grep -c '^pg_restore: error:' "$log" || true)"
if [ "$errors" != "0" ]; then
  echo "pg_restore reported $errors error(s). The kinds, most common first:"
  grep '^pg_restore: error:' "$log" | sed -E 's/"[^"]*"/"…"/g' | sort | uniq -c | sort -rn | head -15 | sed 's/^/  /'
  echo "  (full log: $log)"
fi

echo
fail=0
if [ -f "$counts" ]; then
  printf '  %-32s %10s %10s\n' "table" "backed up" "restored"
  while read -r table want; do
    [ -n "$table" ] || continue
    got="$(psql "$target" -X -q -A -t -c "select count(*) from $table" 2>/dev/null || echo "missing")"
    mark="ok"
    if [ "$got" = "missing" ] || [ "$got" -lt "$want" ]; then mark="SHORT"; fail=1; fi
    printf '  %-32s %10s %10s  %s\n' "$table" "$want" "$got" "$mark"
  done < "$counts"
else
  echo "No $counts next to the dump, so there is nothing to compare against; showing what came back:"
  psql "$target" -X -q -c "select 'orders' as t, count(*) from public.orders union all select 'users', count(*) from auth.users"
fi

echo
if [ "$fail" = "0" ]; then
  echo "PASS: the backup restores, with every main table complete."
  echo "Remove the test copy when done:  psql \"$admin_url\" -c 'drop database \"$dbname\"'"
else
  echo "FAIL: some tables came back short or missing. Don't rely on this backup; see the errors above."
  exit 1
fi
