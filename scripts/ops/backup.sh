#!/usr/bin/env bash
# Take a copy of the Deligro database that lives on your own disk.
#
#   bash scripts/ops/backup.sh
#
# It asks for the database connection string (Supabase → Connect → "Session
# pooler", with the password filled in) and never reads .env.local, so it only
# ever touches the database you paste. Set DELIGRO_DB_URL instead to skip the
# question. It only READS: pg_dump never changes the database.
#
# Writes, in backups/ (git-ignored — real customer data, never commit it):
#   deligro-<date>.dump         the copy (pg_dump custom format)
#   deligro-<date>.counts.txt   row counts of the main tables, taken just before
#   deligro-<date>.sha256       checksum, to tell a damaged file from a good one
#
# Then prove the copy restores: bash scripts/ops/restore-test.sh <file>.dump
# Steps in plain words: docs/BACKUP.md.
#
# What is in it: schemas public (every table, function, policy and grant), auth
# (accounts and phone numbers) and storage (the list of uploaded files — the
# photos themselves live in Supabase Storage, not the database). Left out, by
# design: sign-in sessions and refresh tokens (everyone signs in again after a
# restore, and a stolen backup can't take over a session), one-time codes,
# rate-limit counters, and the raw monitoring events (large and short-lived).
#
# The file still holds phone numbers, addresses, bank details and vendor login
# hand-offs. Keep it somewhere encrypted and private, like the signing keys.
set -euo pipefail

cd "$(dirname "$0")/../.."

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Can't find $1. Install the PostgreSQL 17 tools first (docs/BACKUP.md, step 1)." >&2
    exit 2
  }
}
need pg_dump
need psql

url="${DELIGRO_DB_URL:-}"
if [ -z "$url" ]; then
  read -r -s -p "Paste the database connection string (it won't show): " url
  echo
fi
case "$url" in
  postgres://*|postgresql://*) ;;
  *) echo "That doesn't look like a connection string (it starts with postgresql://)." >&2; exit 2 ;;
esac

stamp="$(date +%Y-%m-%d-%H%M)"
mkdir -p backups
base="backups/deligro-$stamp"

# The tables a restore is judged by. Counted before the dump, so a restored copy
# should have at least these many rows (orders keep arriving while it runs).
COUNT_SQL="
select 'auth.users', count(*) from auth.users
union all select 'public.profiles', count(*) from public.profiles
union all select 'public.restaurants', count(*) from public.restaurants
union all select 'public.menu_items', count(*) from public.menu_items
union all select 'public.orders', count(*) from public.orders
union all select 'public.order_items', count(*) from public.order_items
union all select 'public.deliveries', count(*) from public.deliveries
union all select 'public.payments', count(*) from public.payments
union all select 'public.wallet_transactions', count(*) from public.wallet_transactions
union all select 'public.vendor_settlements', count(*) from public.vendor_settlements
union all select 'public.reviews', count(*) from public.reviews
union all select 'storage.objects', count(*) from storage.objects
"

echo "Counting rows…"
psql "$url" -X -q -A -t -F ' ' -v ON_ERROR_STOP=1 -c "$COUNT_SQL" > "$base.counts.txt"

echo "Copying the database (this can take a few minutes)…"
pg_dump "$url" \
  --format=custom --compress=9 --no-owner \
  --schema=public --schema=auth --schema=storage \
  --exclude-table-data='auth.sessions' \
  --exclude-table-data='auth.refresh_tokens' \
  --exclude-table-data='auth.flow_state' \
  --exclude-table-data='auth.one_time_tokens' \
  --exclude-table-data='auth.mfa_challenges' \
  --exclude-table-data='auth.audit_log_entries' \
  --exclude-table-data='public.otp_codes' \
  --exclude-table-data='public.rate_limits' \
  --exclude-table-data='public.obs_events*' \
  --file="$base.dump"

# A file pg_restore can list is a whole archive, not a half-written one.
need pg_restore
pg_restore --list "$base.dump" > /dev/null

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$base.dump" > "$base.sha256"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "$base.dump" > "$base.sha256"
fi

size="$(du -h "$base.dump" | cut -f1)"
echo
echo "Done: $base.dump ($size)"
echo "Rows counted:"
sed 's/^/  /' "$base.counts.txt"
echo
echo "Next: prove it restores —  bash scripts/ops/restore-test.sh $base.dump"
echo "Then copy the three files somewhere safe and encrypted, off this computer."
