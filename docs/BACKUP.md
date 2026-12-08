# Backing up the Deligro database

Supabase keeps its own backups, but how many depends on the plan (see
Database → Backups in the Supabase dashboard). This is your own copy, on your
own disk, that you control. Take one **every week**, and **always before
applying a migration**.

Two scripts:

- `scripts/ops/backup.sh` copies the database into `backups/`. It only reads; it
  never changes the live database.
- `scripts/ops/restore-test.sh` loads that copy into an empty database on your
  computer and checks every main table came back whole. A backup you have never
  restored is a hope, not a backup.

## 1. One-time setup

1. Install PostgreSQL 17 (it brings `pg_dump`, `psql`, `pg_restore` and a local
   database for the restore test). On Windows:
   `winget install PostgreSQL.PostgreSQL.17`. During setup, set a password for
   the `postgres` user and keep port 5432.
2. Add `C:\Program Files\PostgreSQL\17\bin` to your PATH, then open a new Git
   Bash window and check: `pg_dump --version` should say 17.

## 2. Take a backup

1. In Supabase: **Connect** → **Session pooler** → copy the connection string
   and put your database password into it.
2. In Git Bash, in the project folder: `bash scripts/ops/backup.sh`
3. Paste the connection string when asked (it isn't shown, saved or stored).

You get three files in `backups/`: the copy (`.dump`), the row counts taken just
before it (`.counts.txt`) and a checksum (`.sha256`).

## 3. Prove it restores

```bash
DELIGRO_RESTORE_URL='postgresql://postgres:YOUR_LOCAL_PASSWORD@localhost:5432/deligro_restore_test' \
  bash scripts/ops/restore-test.sh backups/deligro-<date>.dump
```

It must end with **PASS**. It refuses any Supabase address and any database that
already has tables, so it can't overwrite the live one. Some restore errors are
normal on a plain Postgres (Supabase-only parts such as the realtime
publication); they are listed so you can see that is all they are. When done,
delete the test database with the command it prints.

## 4. Keep it safe

The copy holds customer phone numbers and addresses, shop bank details and vendor
login hand-offs. Treat it like the app signing keys:

- Copy the three files to an encrypted drive or a private, encrypted cloud
  folder, off this computer. Never into the repo (`backups/` is git-ignored), never
  into a chat or email.
- Keep the last few weeks; delete older ones.

## What is and isn't in it

In: every table, function, policy and permission in `public`; accounts and
phone numbers (`auth`); the list of uploaded files (`storage`).

Not in, on purpose: sign-in sessions (everyone signs in again after a restore,
and a stolen copy can't take over anyone's session), one-time codes, rate-limit
counters and the raw monitoring events.

Not in, because they don't live in the database: the **photos and documents**
themselves (Supabase Storage) and the scheduled jobs (`cron`, set up again with
`scripts/ops/schedule-jobs.sql`). Download important buckets from the Supabase
dashboard separately if you need them.

## After a disaster

Restoring into a **new** Supabase project is a bigger job than the test above,
because the new project already has its own `auth` and `storage` setup. Do it
with a developer: create the project, restore with
`pg_restore --no-owner --dbname=<new project's URL> <file>.dump`, read every
error, then re-run `scripts/ops/schedule-jobs.sql` and point the app's
environment variables at the new project. Run a restore test first, so you know
the file is good before the day you need it.
