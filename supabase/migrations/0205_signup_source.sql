-- ============================================================
-- 0205 — Where customers come from: a sign-up source, and a report on it
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database.
-- Deploy order: … → 0204 → 0205. Independent of 0186 and 0202–0204.
--
-- Every promotion gets its own link tag (?src=poster-dec, or utm_source). The
-- proxy keeps the first tag a visitor arrives with for 30 days, and the OTP
-- sign-up writes it here on the new account (lib/marketing/signup-source.ts).
-- Admin → Reports → Sources reads signup_source_report() to show, per tag,
-- how many people signed up and how many of them went on to a delivered order.
--
-- 1. profiles.signup_source — text, [a-z0-9_-], at most 40 characters.
--    Deliberately NOT granted to anon or authenticated (AGENTS.md rule 1;
--    profiles has per-column SELECT since 0198, so a new column is invisible
--    until granted). Nobody but the server needs it: the report reads it
--    through the function below.
--    A trigger keeps it write-once and server-only, so a customer updating
--    their own profile row can't relabel where they came from.
-- 2. signup_source_report(since) — service_role only, called by the admin
--    report behind requireRole("admin").
--
-- Before this is applied the app works as before: the sign-up write fails
-- quietly (missing column) and the report says the migration is pending.
--
-- Rollback:
--   drop function if exists public.signup_source_report(timestamptz);
--   drop trigger if exists profiles_guard_signup_source on public.profiles;
--   drop function if exists public.guard_signup_source();
--   alter table public.profiles drop column if exists signup_source;
-- ============================================================

begin;

alter table public.profiles
  add column if not exists signup_source text;

do $$ begin
  alter table public.profiles add constraint profiles_signup_source_shape
    check (signup_source is null or signup_source ~ '^[a-z0-9][a-z0-9_-]{0,39}$');
exception when duplicate_object then null;
end $$;

comment on column public.profiles.signup_source is
  'The promotion tag on the link that brought this customer (?src= or utm_source), set once at OTP sign-up by the server (0205). Not granted to anon/authenticated.';

create index if not exists profiles_signup_source_idx
  on public.profiles (signup_source) where signup_source is not null;

-- Write-once, server-only. Same idiom as guard_wallet_balance (0198).
create or replace function public.guard_signup_source()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if current_user in ('postgres', 'supabase_admin', 'service_role') then
    if tg_op = 'UPDATE' and old.signup_source is not null then
      new.signup_source := old.signup_source;
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.signup_source := null;
  else
    new.signup_source := old.signup_source;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_signup_source() from public, anon, authenticated;

drop trigger if exists profiles_guard_signup_source on public.profiles;
create trigger profiles_guard_signup_source
  before insert or update on public.profiles
  for each row execute function public.guard_signup_source();

-- Per tag, for customers who signed up since p_since: sign-ups, how many have a
-- delivered order, and how many delivered orders they have placed in all.
-- Untagged sign-ups are reported as one row with source null.
create or replace function public.signup_source_report(p_since timestamptz)
returns table (
  source           text,
  signups          bigint,
  ordered          bigint,
  delivered_orders bigint,
  first_signup     timestamptz,
  last_signup      timestamptz
)
language sql stable security definer set search_path = public as $$
  with customers as (
    select p.id, p.signup_source, p.created_at
      from public.profiles p
     where p.role = 'customer'
       and p.created_at >= p_since
  ),
  delivered as (
    select o.customer_id, count(*) as n
      from public.orders o
      join customers c on c.id = o.customer_id
     where o.status = 'delivered'
     group by o.customer_id
  )
  select c.signup_source,
         count(*),
         count(d.customer_id),
         coalesce(sum(d.n), 0)::bigint,
         min(c.created_at),
         max(c.created_at)
    from customers c
    left join delivered d on d.customer_id = c.id
   group by c.signup_source
   order by count(*) desc;
$$;

revoke all on function public.signup_source_report(timestamptz) from public, anon, authenticated;
grant execute on function public.signup_source_report(timestamptz) to service_role;

commit;
