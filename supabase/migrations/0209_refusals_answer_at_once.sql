-- ============================================================
-- 0209 — A refused action answers at once
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database.
-- Deploy order: … → 0206 → 0207 → 0208 → 0209. Independent of the website: every
-- caller reads the message, never the code, so either can go first.
--
-- The staff functions refuse an out-of-date change ('stale', 'amount_changed',
-- 'rebuilding', 'stale_draft', 'in_progress') with errcode 40001. That code means
-- "serialization failure, try the transaction again". Called through the Supabase API,
-- such a refusal did not come back: the call ran until the statement timeout (73 s
-- measured on ops_advance_order) and the screen got a timeout instead of "someone else
-- moved this order". The same functions' refusals with other codes answer at once.
--
-- These are decisions, not failures to retry, so they now raise P0001 (a plain raised
-- exception). Message and detail are unchanged.
--
-- How: each function of ours in `public` whose body raises 40001 is re-created from its
-- own live definition with only that code replaced. This takes the version the database
-- really has, so it cannot bring back an older body. CREATE OR REPLACE keeps the owner,
-- the grants and the comment; pg_get_functiondef carries SECURITY DEFINER, search_path,
-- volatility and defaults. Functions that belong to an extension are left alone.
-- Postgres's own 40001 (a real serialization failure) is not affected.
--
-- Security review (docs/SECURITY_AUDIT.md): no policy, grant, column or check changes.
--
-- Rollback: re-run the function definitions from 0142, 0145, 0146, 0151, 0152, 0156,
--   0160, 0161, 0162, 0190 and 0197 (the newest file that defines each function wins).
--
-- Idempotent: a second run finds nothing to change.
-- ============================================================

begin;

do $$
declare
  f record;
  wanted constant text := 'errcode\s*=\s*''40001''';
begin
  for f in
    select p.oid, p.oid::regprocedure as signature
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.prokind in ('f', 'p')
       and p.prosrc ~* wanted
       and not exists (select 1 from pg_depend d
                        where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
     order by p.oid
  loop
    execute regexp_replace(pg_get_functiondef(f.oid), wanted, 'errcode = ''P0001''', 'gi');
    raise notice '0209: % now raises P0001', f.signature;
  end loop;

  if exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p') and p.prosrc ~* wanted
       and not exists (select 1 from pg_depend d
                        where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  ) then
    raise exception '0209: a function still raises 40001';
  end if;
end;
$$;

commit;
