-- ============================================================
-- 0208 — Privacy foundation: choices, account closing, how long things are kept
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database.
-- Deploy order: … → 0205 → 0206 → 0207 → 0208. Deploy the website after it: until
-- then the new screens say the feature isn't ready, every optional choice counts as
-- "no", and nothing else changes.
--
-- What it adds
--   * privacy_consents / privacy_consent_receipts — a person's optional choices (offers,
--     linking offer taps to orders) and every answer they ever gave. Receipts can't be
--     changed or deleted.
--   * privacy_permission_events — which explanations were shown and what was answered,
--     without any location, photo or token.
--   * account_deletion_requests — closing an account. A customer's own request runs by
--     itself after the waiting time; staff, shops and riders are handled by an admin,
--     because money and cash have to be settled first.
--   * data_retention_policies — how long each kind of information is kept, set by an
--     admin. A blank number means "not decided": nothing is erased.
--
-- What it tightens
--   * A rider's live position is erased from the delivery the moment it ends.
--   * A shop can no longer read `deliveries` directly (rider position, proof-photo path,
--     cash fields). The website already answers shops from its own server.
--   * A shop can read a customer's profile only for an open order, or one from the last
--     shop_customer_details days. It was: for ever, after a single order.
--   * The avatars bucket can no longer be listed. Pictures still open by their address.
--
-- What it reuses rather than repeats: ops_audit_log (0141) is the audit log for sensitive
-- access; rider_shifts and rider_status (0081) are the location sessions; no table of
-- position history is created, because none is kept.
--
-- Rollback:
--   drop trigger if exists zzz_clear_ended_delivery_position on public.deliveries;
--   drop function if exists public.clear_ended_delivery_position();
--   drop policy if exists "deliveries — read" on public.deliveries;
--   create policy "deliveries — read" on public.deliveries for select using (
--     driver_id = auth.uid()
--     or exists (select 1 from public.orders o where o.id = order_id and public.owns_restaurant(o.restaurant_id))
--     or public.is_admin());
--   drop policy if exists "profiles — vendor reads order customers" on public.profiles;
--   create policy "profiles — vendor reads order customers" on public.profiles for select using (
--     exists (select 1 from public.orders o where o.customer_id = profiles.id and public.owns_restaurant(o.restaurant_id)));
--   drop policy if exists "avatars_owner_read" on storage.objects;
--   create policy "avatars_public_read" on storage.objects for select using (bucket_id = 'avatars');
--   drop function if exists public.privacy_retention_sweep(), public.erase_customer_account(uuid),
--     public.account_deletion_files_removed(uuid),
--     public.request_account_deletion(uuid, text, text), public.cancel_account_deletion(uuid),
--     public.decide_account_deletion(uuid, uuid, text, text), public.set_retention_policy(uuid, text, integer, text),
--     public.set_privacy_consent(uuid, text, boolean, integer, text, text),
--     public.log_permission_event(uuid, text, text, text, integer), public.shop_may_read_customer(uuid),
--     public.retention_days(text);
--   drop table if exists public.privacy_consents, public.privacy_consent_receipts, public.privacy_permission_events,
--     public.account_deletion_requests, public.data_retention_policies;
--   drop function if exists public.refuse_receipt_change();
--   (An erased account and erased positions do not come back.)
-- ============================================================

begin;

-- 1. How long each kind of information is kept ------------------------------------
create table if not exists public.data_retention_policies (
  key           text primary key,
  label         text not null,
  -- Null: not decided. Nothing is erased and the admin screen says so.
  days          integer check (days is null or days between 0 and 3650),
  basis         text not null,
  -- What enforces it: 'job' is privacy_retention_sweep(), 'code' the website's own job,
  -- 'record' a financial or legal record that is kept whatever the number says.
  enforced_by   text not null check (enforced_by in ('job', 'code', 'record')),
  legal_review  boolean not null default false,
  updated_by    uuid references public.profiles (id) on delete set null,
  updated_at    timestamptz not null default now()
);
comment on table public.data_retention_policies is
  'How long each kind of personal information is kept (0208). Edited by an admin through set_retention_policy(); null days = not decided, nothing erased.';

-- Numbers are given only where the owner has already decided one (90 days for delivery
-- photos, 0082) or the feature itself sets it (a month of settlements, a 24-hour match).
insert into public.data_retention_policies (key, label, days, basis, enforced_by, legal_review) values
  ('delivery_step_positions', 'Positions noted at delivery steps', 90, 'Same time as delivery photos: long enough to settle a complaint about where an order went.', 'job', false),
  ('safety_positions', 'Positions sent with an SOS or a delivery problem', 90, 'Counted from when the case was closed. Open cases are never touched.', 'job', false),
  ('delivery_photos', 'Delivery photos', 90, 'Decided when delivery photos were added. The website removes them itself.', 'code', false),
  ('shop_customer_details', 'How long a shop can see who placed a finished order', 31, 'Covers a monthly settlement, when a shop may ask about an order. Phone and address are hidden as soon as the order is finished.', 'job', false),
  ('offer_taps', 'Link between an offer you tapped and your account', 30, 'The match to an order is made within 24 hours; a month covers the campaign report.', 'job', false),
  ('permission_answers', 'Record of permission explanations and answers', 365, 'Shows that people were asked properly.', 'job', true),
  ('notifications', 'Inbox messages', null, 'Not decided.', 'job', false),
  ('account_deletion_wait', 'Waiting time before an account is erased', 7, 'Time to change your mind, or to notice that someone else asked.', 'job', false),
  ('orders_and_payments', 'Orders, payments, refunds and settlements', null, 'Financial and tax records. Kept without name, phone and address once the account is erased. The time needs a legal decision.', 'record', true),
  ('staff_records', 'Rider and shop documents, salary and cash records', null, 'Employment and contract records. The time needs a legal decision.', 'record', true)
on conflict (key) do nothing;

alter table public.data_retention_policies enable row level security;
revoke all on public.data_retention_policies from anon, authenticated;
grant select, insert, update on public.data_retention_policies to service_role;

create or replace function public.retention_days(p_key text)
returns integer
language sql stable security definer set search_path = public as $$
  select days from public.data_retention_policies where key = p_key
$$;
revoke all on function public.retention_days(text) from public, anon, authenticated;
grant execute on function public.retention_days(text) to service_role;

-- 2. Choices ------------------------------------------------------------------------
create table if not exists public.privacy_consent_receipts (
  id                 bigint generated always as identity primary key,
  -- No foreign key on purpose: a receipt can't be deleted, so a link would stop the
  -- profile from ever being deleted.
  user_id            uuid not null,
  role               text not null,
  purpose            text not null check (purpose in ('marketing_messages', 'advertising_measurement')),
  granted            boolean not null,
  disclosure_version integer not null check (disclosure_version > 0),
  platform           text not null check (platform in ('web', 'android', 'ios')),
  source             text not null check (source in ('settings', 'prompt', 'account_closed')),
  created_at         timestamptz not null default now()
);
create index if not exists privacy_consent_receipts_user_idx on public.privacy_consent_receipts (user_id, created_at desc);
comment on table public.privacy_consent_receipts is
  'Every answer a person gave about an optional use of their information (0208). Append-only.';

create table if not exists public.privacy_consents (
  user_id            uuid not null references public.profiles (id) on delete cascade,
  purpose            text not null check (purpose in ('marketing_messages', 'advertising_measurement')),
  granted            boolean not null,
  disclosure_version integer not null,
  updated_at         timestamptz not null default now(),
  primary key (user_id, purpose)
);

create or replace function public.refuse_receipt_change()
returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'privacy_consent_receipts is append-only' using errcode = '42501';
end;
$$;
revoke all on function public.refuse_receipt_change() from public, anon, authenticated;
drop trigger if exists privacy_consent_receipts_immutable on public.privacy_consent_receipts;
create trigger privacy_consent_receipts_immutable before update or delete on public.privacy_consent_receipts
  for each row execute function public.refuse_receipt_change();
drop trigger if exists privacy_consent_receipts_no_truncate on public.privacy_consent_receipts;
create trigger privacy_consent_receipts_no_truncate before truncate on public.privacy_consent_receipts
  for each statement execute function public.refuse_receipt_change();

alter table public.privacy_consent_receipts enable row level security;
alter table public.privacy_consents enable row level security;
revoke all on public.privacy_consent_receipts, public.privacy_consents from anon, authenticated, service_role;
grant select on public.privacy_consent_receipts, public.privacy_consents to authenticated, service_role;
drop policy if exists "privacy_consent_receipts — read own" on public.privacy_consent_receipts;
create policy "privacy_consent_receipts — read own" on public.privacy_consent_receipts for select using (user_id = auth.uid());
drop policy if exists "privacy_consents — read own" on public.privacy_consents;
create policy "privacy_consents — read own" on public.privacy_consents for select using (user_id = auth.uid());

-- The role is read here, never taken from the caller.
create or replace function public.set_privacy_consent(
  p_user uuid, p_purpose text, p_granted boolean, p_version integer, p_platform text, p_source text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  who text;
begin
  select role::text into who from public.profiles where id = p_user;
  if who is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.privacy_consent_receipts (user_id, role, purpose, granted, disclosure_version, platform, source)
  values (p_user, who, p_purpose, p_granted, p_version, p_platform, p_source);
  insert into public.privacy_consents (user_id, purpose, granted, disclosure_version, updated_at)
  values (p_user, p_purpose, p_granted, p_version, now())
  on conflict (user_id, purpose) do update
    set granted = excluded.granted, disclosure_version = excluded.disclosure_version, updated_at = now();
  -- Taking it back also unlinks what is already stored.
  if p_purpose = 'advertising_measurement' and not p_granted then
    update public.campaign_events set customer_id = null where customer_id = p_user;
    update public.banner_events set customer_id = null where customer_id = p_user;
  end if;
end;
$$;
revoke all on function public.set_privacy_consent(uuid, text, boolean, integer, text, text) from public, anon, authenticated;
grant execute on function public.set_privacy_consent(uuid, text, boolean, integer, text, text) to service_role;

-- 3. Permission answers ---------------------------------------------------------------
create table if not exists public.privacy_permission_events (
  id                 bigint generated always as identity primary key,
  user_id            uuid not null references public.profiles (id) on delete cascade,
  role               text not null,
  permission         text not null check (permission ~ '^[a-z_]{3,40}$'),
  event              text not null check (event in ('explained', 'not_now', 'granted', 'denied', 'blocked', 'revoked')),
  platform           text not null check (platform in ('web', 'android', 'ios')),
  disclosure_version integer not null check (disclosure_version > 0),
  created_at         timestamptz not null default now()
);
create index if not exists privacy_permission_events_user_idx on public.privacy_permission_events (user_id, created_at desc);
create index if not exists privacy_permission_events_created_idx on public.privacy_permission_events (created_at);
comment on table public.privacy_permission_events is
  'Which permission explanation was shown and what was answered (0208). Never a position, photo or token.';

alter table public.privacy_permission_events enable row level security;
revoke all on public.privacy_permission_events from anon, authenticated, service_role;
grant select on public.privacy_permission_events to authenticated, service_role;
drop policy if exists "privacy_permission_events — read own" on public.privacy_permission_events;
create policy "privacy_permission_events — read own" on public.privacy_permission_events for select using (user_id = auth.uid());

create or replace function public.log_permission_event(
  p_user uuid, p_permission text, p_event text, p_platform text, p_version integer)
returns void
language plpgsql security definer set search_path = public as $$
declare
  who text;
begin
  select role::text into who from public.profiles where id = p_user;
  if who is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.privacy_permission_events (user_id, role, permission, event, platform, disclosure_version)
  values (p_user, who, p_permission, p_event, p_platform, p_version);
end;
$$;
revoke all on function public.log_permission_event(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.log_permission_event(uuid, text, text, text, integer) to service_role;

-- 4. Closing an account ------------------------------------------------------------------
create table if not exists public.account_deletion_requests (
  id           uuid primary key default gen_random_uuid(),
  -- Set null when the profile itself goes, so the record that it was done stays.
  user_id      uuid references public.profiles (id) on delete set null,
  role         text not null,
  -- scheduled: a customer's, runs by itself at due_at. in_review: an admin decides
  -- (staff, shops, riders, and a customer who still has wallet money or owns a shop).
  status       text not null check (status in ('scheduled', 'in_review', 'completed', 'cancelled', 'refused')),
  reason       text check (char_length(reason) <= 300),
  via          text not null check (via in ('web', 'android', 'ios')),
  requested_at timestamptz not null default now(),
  due_at       timestamptz,
  finished_at  timestamptz,
  -- Stored files (photo, support attachments) live outside the database, so the website
  -- deletes them after the erasure and stamps this. Null on a finished request: try again.
  files_removed_at timestamptz,
  decided_by   uuid references public.profiles (id) on delete set null,
  note         text check (char_length(note) <= 500)
);
create unique index if not exists account_deletion_requests_one_open
  on public.account_deletion_requests (user_id) where status in ('scheduled', 'in_review');
create index if not exists account_deletion_requests_due_idx
  on public.account_deletion_requests (due_at) where status = 'scheduled';

alter table public.account_deletion_requests enable row level security;
revoke all on public.account_deletion_requests from anon, authenticated, service_role;
grant select on public.account_deletion_requests to authenticated, service_role;
drop policy if exists "account_deletion_requests — read own" on public.account_deletion_requests;
create policy "account_deletion_requests — read own" on public.account_deletion_requests for select using (user_id = auth.uid());

create or replace function public.request_account_deletion(p_user uuid, p_reason text, p_via text)
returns public.account_deletion_requests
language plpgsql security definer set search_path = public as $$
declare
  who     text;
  balance numeric;
  own     boolean;
  row     public.account_deletion_requests;
begin
  -- The profile row is the lock: two taps make one request.
  select role::text, wallet_balance into who, balance from public.profiles where id = p_user for update;
  if who is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if who not in ('customer', 'restaurant', 'driver', 'manager') then
    raise exception 'admin_account' using errcode = '22023';
  end if;
  select * into row from public.account_deletion_requests
   where user_id = p_user and status in ('scheduled', 'in_review');
  if found then
    return row;
  end if;
  if who = 'customer' and exists (
       select 1 from public.orders where customer_id = p_user and status not in ('delivered', 'cancelled')) then
    raise exception 'order_in_progress' using errcode = '22023';
  end if;
  -- Erasing an account that still holds money would take that money away, and one that
  -- also owns a shop would close the shop. A person looks at those first.
  own := who = 'customer' and coalesce(balance, 0) <= 0
         and not exists (select 1 from public.restaurants where owner_id = p_user);
  insert into public.account_deletion_requests (user_id, role, status, reason, via, due_at)
  values (p_user, who,
          case when own then 'scheduled' else 'in_review' end,
          nullif(btrim(left(p_reason, 300)), ''), p_via,
          case when own then now() + make_interval(days => coalesce(public.retention_days('account_deletion_wait'), 7)) end)
  returning * into row;
  return row;
end;
$$;

create or replace function public.cancel_account_deletion(p_user uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.account_deletion_requests
     set status = 'cancelled', finished_at = now(), reason = null
   where user_id = p_user and status in ('scheduled', 'in_review');
  return found;
end;
$$;

-- Staff, shop and rider requests: an admin records that it was done (through the existing
-- remove-staff and delete-shop screens) or why it can't be. For a customer whose wallet was
-- settled, 'completed' lets the erasure run at the next sweep. Audited.
create or replace function public.decide_account_deletion(p_actor uuid, p_request uuid, p_decision text, p_note text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  r public.account_deletion_requests;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_decision not in ('completed', 'refused') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  if nullif(btrim(p_note), '') is null then
    raise exception 'note_required' using errcode = '22023';
  end if;
  select * into r from public.account_deletion_requests where id = p_request for update;
  if r.id is null or r.status <> 'in_review' then
    return false;
  end if;
  if r.role = 'customer' and p_decision = 'completed' then
    if exists (select 1 from public.profiles where id = r.user_id and wallet_balance > 0) then
      raise exception 'wallet_not_empty' using errcode = '22023';
    end if;
    if exists (select 1 from public.restaurants where owner_id = r.user_id) then
      raise exception 'owns_shop' using errcode = '22023';
    end if;
    update public.account_deletion_requests
       set status = 'scheduled', due_at = now(), decided_by = p_actor, note = btrim(left(p_note, 500))
     where id = p_request;
  else
    update public.account_deletion_requests
       set status = p_decision, finished_at = now(), decided_by = p_actor, note = btrim(left(p_note, 500))
     where id = p_request;
  end if;
  perform public._ops_log(p_actor, 'privacy.deletion_decided', 'account_deletion_request', p_request::text, null,
                          btrim(left(p_note, 500)), jsonb_build_object('status', r.status),
                          jsonb_build_object('status', p_decision, 'role', r.role), null);
  return true;
end;
$$;

-- Erases one customer whose waiting time is over. Orders, payments and the wallet ledger
-- stay as records without the person: no name, phone, address, map pin or note.
-- Returns 'erased', 'waiting' (an order is still open), or 'not_due'.
create or replace function public.erase_customer_account(p_request uuid)
returns text
language plpgsql security definer set search_path = public as $$
declare
  r public.account_deletion_requests;
begin
  if coalesce(auth.jwt() ->> 'role', '') not in ('service_role', 'supabase_admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into r from public.account_deletion_requests where id = p_request for update;
  if r.id is null or r.status <> 'scheduled' or r.due_at > now()
     or not exists (select 1 from public.profiles where id = r.user_id and role = 'customer') then
    return 'not_due';
  end if;
  -- Money or a shop that arrived during the wait: hand it to a person.
  if exists (select 1 from public.profiles where id = r.user_id and wallet_balance > 0)
     or exists (select 1 from public.restaurants where owner_id = r.user_id) then
    update public.account_deletion_requests set status = 'in_review', due_at = null where id = r.id;
    return 'waiting';
  end if;
  if exists (select 1 from public.orders where customer_id = r.user_id and status not in ('delivered', 'cancelled')) then
    return 'waiting';
  end if;

  delete from public.addresses where user_id = r.user_id;
  delete from public.favorites where user_id = r.user_id;
  delete from public.user_notifications where user_id = r.user_id;
  delete from public.privacy_permission_events where user_id = r.user_id;
  delete from public.otp_codes where phone = (select phone from public.profiles where id = r.user_id);
  update public.campaign_events set customer_id = null where customer_id = r.user_id;
  update public.banner_events set customer_id = null where customer_id = r.user_id;

  update public.delivery_events e set lat = null, lng = null
    from public.orders o where o.id = e.order_id and o.customer_id = r.user_id and (e.lat is not null or e.lng is not null);
  update public.orders
     set address = jsonb_build_object('label', 'Removed', 'line', 'Address removed, account closed'),
         delivery_instructions = null, ops_address_note = null
   where customer_id = r.user_id;

  -- A closed ticket keeps what happened and loses what identifies: the words and files.
  update public.support_messages m set body = 'Message removed, account closed', attachments = default
    from public.support_tickets t
   where t.id = m.ticket_id and t.requester_id = r.user_id and m.author_id = r.user_id;

  update public.support_tickets set lat = null, lng = null
   where requester_id = r.user_id and (lat is not null or lng is not null);

  update public.reviews set photos = default where user_id = r.user_id;

  insert into public.privacy_consent_receipts (user_id, role, purpose, granted, disclosure_version, platform, source)
  select user_id, 'customer', purpose, false, disclosure_version, 'web', 'account_closed'
    from public.privacy_consents where user_id = r.user_id and granted;
  delete from public.privacy_consents where user_id = r.user_id;

  update public.profiles
     set full_name = 'Closed account', phone = null, avatar_url = null, onesignal_id = null,
         account_status = 'suspended', status_reason = 'account_closed', status_changed_at = now()
   where id = r.user_id;

  -- The sign-in record. Its email is built from the phone number (customer-account.ts), so
  -- leaving it would sign the same person back in to the closed account instead of giving
  -- them a new one.
  delete from auth.sessions where user_id = r.user_id;
  delete from auth.identities where user_id = r.user_id;
  update auth.users
     set email = 'closed-' || r.user_id || '@closed.invalid', phone = null, encrypted_password = null,
         raw_user_meta_data = '{}'::jsonb, banned_until = now() + interval '100 years', updated_at = now()
   where id = r.user_id;

  update public.account_deletion_requests
     set status = 'completed', finished_at = now(), reason = null
   where id = r.id;
  return 'erased';
end;
$$;
create or replace function public.account_deletion_files_removed(p_request uuid)
returns void
language sql security definer set search_path = public as $$
  update public.account_deletion_requests set files_removed_at = now()
   where id = p_request and status = 'completed' and files_removed_at is null
$$;
revoke all on function public.request_account_deletion(uuid, text, text), public.cancel_account_deletion(uuid),
  public.decide_account_deletion(uuid, uuid, text, text), public.erase_customer_account(uuid),
  public.account_deletion_files_removed(uuid) from public, anon, authenticated;
grant execute on function public.request_account_deletion(uuid, text, text), public.cancel_account_deletion(uuid),
  public.decide_account_deletion(uuid, uuid, text, text), public.erase_customer_account(uuid),
  public.account_deletion_files_removed(uuid) to service_role;

create or replace function public.set_retention_policy(p_actor uuid, p_key text, p_days integer, p_reason text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  old public.data_retention_policies;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into old from public.data_retention_policies where key = p_key for update;
  if old.key is null then
    return false;
  end if;
  if old.enforced_by <> 'job' then
    raise exception 'not_adjustable' using errcode = '22023';
  end if;
  update public.data_retention_policies set days = p_days, updated_by = p_actor, updated_at = now() where key = p_key;
  perform public._ops_log(p_actor, 'privacy.retention_change', 'data_retention_policy', p_key, null, btrim(p_reason),
                          jsonb_build_object('days', old.days), jsonb_build_object('days', p_days), null);
  return true;
end;
$$;
revoke all on function public.set_retention_policy(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.set_retention_policy(uuid, text, integer, text) to service_role;

-- 5. A rider's live position ends with the delivery ------------------------------------------
-- A second update after the row is written, so the delivery's own log (log_delivery_event)
-- still notes where the last step happened. "zzz_" runs last.
create or replace function public.clear_ended_delivery_position()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.deliveries
     set driver_lat = null, driver_lng = null, driver_location_at = null, driver_location_source = 'none'
   where id = new.id;
  return null;
end;
$$;
revoke all on function public.clear_ended_delivery_position() from public, anon, authenticated;
drop trigger if exists zzz_clear_ended_delivery_position on public.deliveries;
create trigger zzz_clear_ended_delivery_position
  after insert or update on public.deliveries
  for each row
  when (new.status in ('delivered', 'failed', 'cancelled') and (new.driver_lat is not null or new.driver_lng is not null))
  execute function public.clear_ended_delivery_position();

-- Positions left behind by deliveries that already ended.
update public.deliveries
   set driver_lat = null, driver_lng = null, driver_location_at = null, driver_location_source = 'none'
 where status in ('delivered', 'failed', 'cancelled') and (driver_lat is not null or driver_lng is not null);

-- 6. What a shop can read ------------------------------------------------------------------------
drop policy if exists "deliveries — read" on public.deliveries;
create policy "deliveries — read" on public.deliveries for select
  using (driver_id = auth.uid() or public.is_admin());

create or replace function public.shop_may_read_customer(p_customer uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.orders o
     where o.customer_id = p_customer
       and public.owns_restaurant(o.restaurant_id)
       and (o.status not in ('delivered', 'cancelled')
            or o.created_at > now() - make_interval(days => coalesce(
                 (select days from public.data_retention_policies where key = 'shop_customer_details'), 0))))
$$;
revoke all on function public.shop_may_read_customer(uuid) from public, anon;
grant execute on function public.shop_may_read_customer(uuid) to authenticated, service_role;

drop policy if exists "profiles — vendor reads order customers" on public.profiles;
create policy "profiles — vendor reads order customers" on public.profiles for select
  using (public.shop_may_read_customer(id));

-- 7. Profile pictures open by address, and can't be listed ------------------------------------------
drop policy if exists "avatars_public_read" on storage.objects;
drop policy if exists "avatars_owner_read" on storage.objects;
create policy "avatars_owner_read" on storage.objects for select
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid()::text));

-- 8. The nightly tidy-up ---------------------------------------------------------------------------------
-- Called by the dispatch sweep once an hour (src/lib/data-access/privacy-retention.ts).
-- Small batches, oldest first, safe to run twice.
create or replace function public.privacy_retention_sweep()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  lim constant integer := 2000;
  d   integer;
  n   integer;
  out jsonb := '{}'::jsonb;
begin
  if coalesce(auth.jwt() ->> 'role', '') not in ('service_role', 'supabase_admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  d := public.retention_days('delivery_step_positions');
  if d is not null then
    update public.delivery_events set lat = null, lng = null where id in (
      select e.id from public.delivery_events e
       where (e.lat is not null or e.lng is not null) and e.created_at < now() - make_interval(days => d)
         -- Kept while the order is still in question, as its photo is (proof-retention.ts).
         and not exists (select 1 from public.support_tickets t where t.order_id = e.order_id and t.status not in ('resolved', 'closed'))
         and not exists (select 1 from public.delivery_exceptions x where x.order_id = e.order_id and x.status = 'pending')
       order by e.created_at limit lim);
    get diagnostics n = row_count;
    out := out || jsonb_build_object('delivery_step_positions', n);
  end if;

  d := public.retention_days('safety_positions');
  if d is not null then
    update public.support_tickets set lat = null, lng = null where id in (
      select id from public.support_tickets
       where (lat is not null or lng is not null) and status in ('resolved', 'closed')
         and coalesce(resolved_at, updated_at) < now() - make_interval(days => d)
       limit lim);
    get diagnostics n = row_count;
    out := out || jsonb_build_object('safety_positions', n);
  end if;

  d := public.retention_days('offer_taps');
  if d is not null then
    update public.campaign_events set customer_id = null where id in (
      select id from public.campaign_events where customer_id is not null and created_at < now() - make_interval(days => d) limit lim);
    get diagnostics n = row_count;
    update public.banner_events set customer_id = null where id in (
      select id from public.banner_events where customer_id is not null and created_at < now() - make_interval(days => d) limit lim);
    out := out || jsonb_build_object('offer_taps', n);
  end if;

  d := public.retention_days('permission_answers');
  if d is not null then
    delete from public.privacy_permission_events where id in (
      select id from public.privacy_permission_events where created_at < now() - make_interval(days => d) limit lim);
    get diagnostics n = row_count;
    out := out || jsonb_build_object('permission_answers', n);
  end if;

  d := public.retention_days('notifications');
  if d is not null then
    delete from public.user_notifications where id in (
      select id from public.user_notifications where created_at < now() - make_interval(days => d) limit lim);
    get diagnostics n = row_count;
    out := out || jsonb_build_object('notifications', n);
  end if;
  return out;
end;
$$;
revoke all on function public.privacy_retention_sweep() from public, anon, authenticated;
grant execute on function public.privacy_retention_sweep() to service_role;

commit;
