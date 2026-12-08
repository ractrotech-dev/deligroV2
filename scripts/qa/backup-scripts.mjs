// scripts/ops/backup.sh and restore-test.sh, run against stand-in pg_dump / psql /
// pg_restore (tiny shell stubs put first on PATH), so no database is touched.
// What matters is the guards: the test restore refuses a Supabase address and a
// database that already has tables, and passes or fails on the row counts.
//
//   npm run test:backup-scripts
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const bin = mkdtempSync(join(tmpdir(), "deligro-pgstub-"));
const work = mkdtempSync(join(tmpdir(), "deligro-backup-"));

const COUNTS = "auth.users 5\npublic.orders 12\n";
const stub = (name, body) => {
  const p = join(bin, name);
  writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(p, 0o755);
};
stub("pg_dump", `for a in "$@"; do case "$a" in --file=*) echo DUMP > "\${a#--file=}";; esac; done`);
stub("pg_restore", `case "$1" in --list) exit 0;; esac; echo 'pg_restore: error: could not execute query: ERROR:  publication "supabase_realtime" does not exist' >&2; exit 1`);
stub("psql", `
all="$*"
if [ ! -t 0 ] && [ "\${all#*-c}" = "$all" ]; then cat >/dev/null; exit 0; fi
case "$all" in
  *"union all select 'public.profiles'"*) printf '${COUNTS.replace(/\n/g, "\\n")}';;
  *pg_database*) echo 1;;
  *pg_tables*) echo "\${STUB_TABLES:-0}";;
  *"from auth.users"*) echo "\${STUB_USERS:-5}";;
  *"from public.orders"*) echo "\${STUB_ORDERS:-12}";;
  *) echo 0;;
esac`);

const env = (extra = {}) => ({ ...process.env, PATH: `${bin}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}`, ...extra });
const sh = (script, args, extra) =>
  spawnSync("bash", [join(root, "scripts/ops", script), ...args], { cwd: work, env: env(extra), encoding: "utf8", input: "" });

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     ${detail}`}`);
  if (!ok) failed++;
};

// backup.sh writes into the repo's backups/, so run it with a fake repo root:
// copy the script into work/scripts/ops so `cd "$(dirname "$0")/../.."` lands in work.
mkdirSync(join(work, "scripts/ops"), { recursive: true });
writeFileSync(join(work, "scripts/ops/backup.sh"), readFileSync(join(root, "scripts/ops/backup.sh")));
const backup = (extra) =>
  spawnSync("bash", [join(work, "scripts/ops/backup.sh")], { cwd: work, env: env(extra), encoding: "utf8", input: "" });

let r = backup({ DELIGRO_DB_URL: "not a url" });
check("backup refuses something that isn't a connection string", r.status === 2, r.stderr);

r = backup({ DELIGRO_DB_URL: "postgresql://u:p@db.example.test:5432/postgres" });
const made = existsSync(join(work, "backups")) ? readdirSync(join(work, "backups")) : [];
const dump = made.find((f) => f.endsWith(".dump"));
check("backup writes the dump, the counts and nothing into git-tracked folders", r.status === 0 && !!dump && made.some((f) => f.endsWith(".counts.txt")), r.stdout + r.stderr);
const dumpPath = dump ? join(work, "backups", dump) : "";
check("counts file holds the counted rows", dump ? readFileSync(dumpPath.replace(/\.dump$/, ".counts.txt"), "utf8") === COUNTS : false);

const src = readFileSync(join(root, "scripts/ops/backup.sh"), "utf8");
check("backup leaves sessions, refresh tokens and one-time codes out", ["auth.sessions", "auth.refresh_tokens", "public.otp_codes"].every((t) => src.includes(`--exclude-table-data='${t}'`)));
check("backup never reads .env.local", !/^[^#]*\.env/m.test(src));

for (const url of ["postgresql://postgres:x@db.abcd.supabase.co:5432/postgres", "postgresql://postgres.abcd:x@aws-0-ap-south-1.pooler.supabase.com:5432/postgres"]) {
  r = sh("restore-test.sh", [dumpPath], { DELIGRO_RESTORE_URL: url });
  check(`restore test refuses a Supabase address (${url.split("@")[1].split(":")[0]})`, r.status === 3, r.stdout + r.stderr);
}

r = sh("restore-test.sh", [dumpPath], { STUB_TABLES: "40" });
check("restore test refuses a database that already has tables", r.status === 3 && /already has 40 tables/.test(r.stderr), r.stdout + r.stderr);

r = sh("restore-test.sh", [dumpPath], {});
check("restore test passes when every table is complete", r.status === 0 && /PASS/.test(r.stdout), r.stdout + r.stderr);
check("restore test lists the restore errors it saw", /reported 1 error/.test(r.stdout), r.stdout);

r = sh("restore-test.sh", [dumpPath], { STUB_ORDERS: "11" });
check("restore test fails when a table comes back short", r.status === 1 && /public\.orders\s+12\s+11\s+SHORT/.test(r.stdout), r.stdout + r.stderr);

r = sh("restore-test.sh", [join(work, "missing.dump")], {});
check("restore test needs a real file", r.status === 2);

rmSync(bin, { recursive: true, force: true });
rmSync(work, { recursive: true, force: true });
if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall backup-script checks passed");
