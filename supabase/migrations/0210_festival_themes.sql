-- ============================================================
-- 0210 — Festival themes
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database.
-- Needs: 0141 (ops_audit_log, _ops_log) and 0059 (the developer role).
-- Order-independent otherwise. Safe to run twice.
--
-- Developer panel → Festival themes. One row is one festival: its days, the apps
-- it shows in, its greeting, animation and colours. It starts and ends by itself,
-- because every reader compares the dates with the clock. The website and apps
-- read it only through GET /api/festival, never from this table.
--
-- Until this is applied the panel says so, and the website and every app keep
-- their normal look.
--
-- Who can write: only save_festival_theme / stop_festival_theme /
-- delete_festival_theme, called by the server as service_role after
-- requireRole("developer"). Each checks again that the actor is a developer, and
-- writes one ops_audit_log row in the same transaction. Even the service role
-- cannot write the table directly.
--
-- Text contrast and wording are checked by the server (src/lib/festival/rules.ts)
-- before it calls these. The checks here keep the shape sound.
--
-- Rollback (the audit rows stay; they are append-only):
--   drop function if exists public.delete_festival_theme(uuid, uuid);
--   drop function if exists public.stop_festival_theme(uuid, uuid);
--   drop function if exists public.save_festival_theme(uuid, uuid, jsonb);
--   drop function if exists public._festival_actor(uuid);
--   drop table if exists public.festival_themes;
--   drop function if exists public.festival_palette_ok(jsonb);
--   notify pgrst, 'reload schema';
-- ============================================================

begin;

-- Seven colours, all #rrggbb, nothing else.
create or replace function public.festival_palette_ok(p jsonb)
returns boolean
language sql immutable set search_path = public as $$
  select case
    when jsonb_typeof(p) is distinct from 'object' then false
    else (select count(*) = 7
                 and bool_and(e.key in ('accent', 'accentSoft', 'accentInk', 'onAccent', 'bannerFrom', 'bannerTo', 'onBanner')
                              and e.value ~ '^#[0-9a-f]{6}$')
            from jsonb_each_text(p) e)
  end;
$$;
revoke execute on function public.festival_palette_ok(jsonb) from public, anon, authenticated;
grant execute on function public.festival_palette_ok(jsonb) to service_role;

create table if not exists public.festival_themes (
  id         uuid primary key default gen_random_uuid(),
  -- The ready festival it was made from (src/lib/festival/catalog.ts), or 'custom'.
  key        text not null check (key ~ '^[a-z0-9-]{2,40}$'),
  name       text not null check (char_length(name) between 1 and 40),
  title      text not null check (char_length(title) between 1 and 40),
  subtitle   text not null default '' check (char_length(subtitle) <= 80),
  motion     text not null default 'none'
             check (motion in ('none', 'sparkle', 'snow', 'petals', 'colours', 'confetti', 'rain', 'lanterns')),
  motif      text not null default 'none'
             check (motif in ('none', 'star', 'snowflake', 'flower', 'drop', 'lamp', 'leaf', 'kite', 'moon')),
  intensity  text not null default 'calm' check (intensity in ('calm', 'full')),
  light      jsonb not null check (public.festival_palette_ok(light)),
  dark       jsonb not null check (public.festival_palette_ok(dark)),
  apps       text[] not null default array['customer']
             check (cardinality(apps) >= 1 and apps <@ array['customer', 'partner', 'rider', 'manager']),
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  stopped_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint festival_themes_dates check (ends_at > starts_at and ends_at - starts_at <= interval '60 days')
);

create index if not exists festival_themes_ends_idx on public.festival_themes (ends_at desc);

comment on table public.festival_themes is
  'Festival looks for the website and apps (Developer panel). Service role reads; written only by save/stop/delete_festival_theme.';

alter table public.festival_themes enable row level security;
revoke all on public.festival_themes from public, anon, authenticated, service_role;
grant select on public.festival_themes to service_role;

-- Refuses anyone but a developer, acting through the server.
create or replace function public._festival_actor(p_actor uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') not in ('service_role', 'supabase_admin')
     or not exists (select 1 from public.profiles p where p.id = p_actor and p.role::text = 'developer') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function public._festival_actor(uuid) from public, anon, authenticated, service_role;

-- Adds an entry (p_id null) or replaces one. Saving a stopped entry puts it back
-- on for its dates.
create or replace function public.save_festival_theme(p_actor uuid, p_id uuid, p_entry jsonb)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  old_row public.festival_themes%rowtype;
  new_row public.festival_themes%rowtype;
  entry   public.festival_themes%rowtype;
begin
  perform public._festival_actor(p_actor);
  if jsonb_typeof(p_entry) is distinct from 'object' or jsonb_typeof(p_entry -> 'apps') is distinct from 'array' then
    raise exception 'invalid_entry' using errcode = '22023';
  end if;
  entry := jsonb_populate_record(null::public.festival_themes, p_entry);
  -- Each app once, in a fixed order.
  entry.apps := array(select distinct a from unnest(entry.apps) a order by a);

  if p_id is null then
    insert into public.festival_themes
      (key, name, title, subtitle, motion, motif, intensity, light, dark, apps, starts_at, ends_at, created_by, updated_by)
    values
      (entry.key, entry.name, entry.title, coalesce(entry.subtitle, ''), entry.motion, entry.motif, entry.intensity,
       entry.light, entry.dark, entry.apps, entry.starts_at, entry.ends_at, p_actor, p_actor)
    returning * into new_row;
    perform public._ops_log(p_actor, 'festival.create', 'festival_theme', new_row.id::text, null, null,
                            null, to_jsonb(new_row), null);
    return new_row.id;
  end if;

  select * into old_row from public.festival_themes where id = p_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.festival_themes
     set key = entry.key, name = entry.name, title = entry.title, subtitle = coalesce(entry.subtitle, ''),
         motion = entry.motion, motif = entry.motif, intensity = entry.intensity,
         light = entry.light, dark = entry.dark, apps = entry.apps,
         starts_at = entry.starts_at, ends_at = entry.ends_at,
         stopped_at = null, updated_by = p_actor, updated_at = now()
   where id = p_id
  returning * into new_row;
  perform public._ops_log(p_actor, 'festival.update', 'festival_theme', p_id::text, null, null,
                          to_jsonb(old_row), to_jsonb(new_row), null);
  return p_id;
end;
$$;

-- Ends an entry at once. False when it was already stopped or over: nothing to do, nothing logged.
create or replace function public.stop_festival_theme(p_actor uuid, p_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  old_row public.festival_themes%rowtype;
  new_row public.festival_themes%rowtype;
begin
  perform public._festival_actor(p_actor);
  select * into old_row from public.festival_themes where id = p_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if old_row.stopped_at is not null or old_row.ends_at < now() then
    return false;
  end if;
  update public.festival_themes
     set stopped_at = now(), updated_by = p_actor, updated_at = now()
   where id = p_id
  returning * into new_row;
  perform public._ops_log(p_actor, 'festival.stop', 'festival_theme', p_id::text, null, null,
                          to_jsonb(old_row), to_jsonb(new_row), null);
  return true;
end;
$$;

-- Removes an entry; the audit row keeps what it was. False when it was already gone.
create or replace function public.delete_festival_theme(p_actor uuid, p_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  old_row public.festival_themes%rowtype;
begin
  perform public._festival_actor(p_actor);
  delete from public.festival_themes where id = p_id returning * into old_row;
  if not found then
    return false;
  end if;
  perform public._ops_log(p_actor, 'festival.delete', 'festival_theme', p_id::text, null, null,
                          to_jsonb(old_row), null, null);
  return true;
end;
$$;

revoke execute on function public.save_festival_theme(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.stop_festival_theme(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.delete_festival_theme(uuid, uuid) from public, anon, authenticated;
grant execute on function public.save_festival_theme(uuid, uuid, jsonb) to service_role;
grant execute on function public.stop_festival_theme(uuid, uuid) to service_role;
grant execute on function public.delete_festival_theme(uuid, uuid) to service_role;

notify pgrst, 'reload schema';

commit;
