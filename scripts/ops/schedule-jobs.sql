-- ============================================================================
-- schedule-jobs.sql — put Deligro's timed jobs on a clock (Supabase pg_cron).
--
-- Not a migration: run it by hand in the Supabase SQL editor, once, after the
-- three steps below. It is safe to run again (every job is upserted by name).
--
-- Why: three routes under /api/cron and four observability functions are
-- written but nothing calls them on a schedule. Today the dispatch sweep runs
-- only while a shop or rider board is open, so at night an unanswered offer is
-- never re-offered and a slow kitchen raises no alert. See
-- docs/DEPLOYMENT_AUDIT.md §2 and the launch guide, chapter 3.
--
-- BEFORE RUNNING
--   1. Dashboard → Database → Extensions: enable `pg_cron` and `pg_net`.
--   2. The website must have CRON_SECRET set (16+ characters) — the same value
--      goes into the Vault below. Without it the routes answer 401 to all.
--   3. Dashboard → Project Settings → Vault (or the SQL below, with real
--      values) — add two secrets:
--        select vault.create_secret('https://<your site>', 'deligro_site_url');
--        select vault.create_secret('<the CRON_SECRET value>', 'deligro_cron_secret');
--      Never paste the secret into this file or into git.
--
-- AFTER RUNNING
--   select jobname, schedule, active from cron.job order by jobname;
--   select j.jobname, d.status, d.return_message, d.start_time
--     from cron.job_run_details d join cron.job j using (jobid)
--     order by d.start_time desc limit 20;
--   -- HTTP answers (200 = ran, 401 = secret mismatch):
--   select status_code, created from net._http_response order by created desc limit 20;
--
-- TO STOP ONE JOB:   select cron.unschedule('deligro-dispatch-sweep');
-- ============================================================================

-- Calls one /api/cron route with the bearer secret from the Vault. Fails
-- closed: no URL or a short secret means no request at all (AGENTS.md rule 2).
create or replace function public.deligro_call_cron(route text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  base   text;
  secret text;
begin
  if route !~ '^[a-z-]+$' then
    raise exception 'deligro_call_cron: bad route %', route;
  end if;
  select decrypted_secret into base   from vault.decrypted_secrets where name = 'deligro_site_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'deligro_cron_secret';
  if base is null or secret is null or length(secret) < 16 then
    raise warning 'deligro_call_cron: Vault secrets missing, % not called', route;
    return null;
  end if;
  return net.http_get(
    url     := rtrim(base, '/') || '/api/cron/' || route,
    headers := jsonb_build_object('Authorization', 'Bearer ' || secret),
    timeout_milliseconds := 25000
  );
end;
$$;

revoke all on function public.deligro_call_cron(text) from public, anon, authenticated;

-- The three website jobs.
select cron.schedule('deligro-dispatch-sweep',  '* * * * *',    $$select public.deligro_call_cron('dispatch-sweep')$$);
select cron.schedule('deligro-weather',         '*/15 * * * *', $$select public.deligro_call_cron('weather')$$);
-- 03:30 UTC = 09:00 in India: document expiry reminders arrive in the morning.
select cron.schedule('deligro-rider-documents', '30 3 * * *',   $$select public.deligro_call_cron('rider-documents')$$);

-- Database-only jobs from 0046 (observability) and 0057 (housekeeping),
-- scheduled only where the function exists on this database.
do $$
begin
  if to_regprocedure('public.obs_rollup(integer)') is not null then
    perform cron.schedule('obs-rollup', '* * * * *', 'select public.obs_rollup(10)');
  end if;
  if to_regprocedure('public.obs_evaluate_alerts()') is not null then
    perform cron.schedule('obs-alerts', '* * * * *', 'select public.obs_evaluate_alerts()');
  end if;
  if to_regprocedure('public.obs_maintain_partitions(integer)') is not null then
    perform cron.schedule('obs-partitions', '17 3 * * *', 'select public.obs_maintain_partitions(8)');
  end if;
  if to_regprocedure('public.obs_retention()') is not null then
    perform cron.schedule('obs-retention', '41 3 * * *', 'select public.obs_retention()');
  end if;
  if to_regprocedure('public.housekeeping()') is not null then
    perform cron.schedule('deligro-housekeeping', '23 3 * * *', 'select public.housekeeping()');
  end if;
end $$;

-- pg_net keeps every response; keep a week of them.
select cron.schedule('deligro-net-cleanup', '51 3 * * *',
  $$delete from net._http_response where created < now() - interval '7 days'$$);
