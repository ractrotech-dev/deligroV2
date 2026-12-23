-- ============================================================
-- 0211 — Big percentage codes need a cap; the shop badge tells the truth
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database (finance audit 2026-12-23).
-- Deploy order: after 0161. Independent of 0206–0210, and of the website: either can
-- go first. Before this file the website's own check already refuses an uncapped
-- 50% code; this makes the database refuse it too.
--
-- 1. _ops_offer_write (0161, the newest definition): a percent code of 50% or more
--    needs maxDiscount, for managers and admins alike. Refused as bad_request with
--    detail 'maxDiscount'. A code that already exists is not changed, and can still be
--    switched on or off (ops_offer_action). Editing its terms asks for the cap.
--    Not covered: a shop's own code written straight to `coupons` under its own login.
--    The shop pays for that one, and the shop's form and API ask for the cap.
--
-- 2. refresh_restaurant_offer (0064, the newest definition): the badge on a shop's card.
--      * A code limited to some dishes is no longer shown as the whole shop's offer.
--      * A cancelled order gives its use back, as price_coupon counts it (0161), so a
--        code that still works no longer loses its badge.
--    The list of dishes is written after the code itself, so a change to coupon_items
--    now recomputes the badge too.
--
-- Security review (docs/SECURITY_AUDIT.md): no policy, grant, column or check changes.
-- Both functions keep their owner-only execute; the new trigger function has none.
--
-- Rollback:
--   drop trigger if exists coupon_items_refresh_offer_ins on public.coupon_items;
--   drop trigger if exists coupon_items_refresh_offer_del on public.coupon_items;
--   drop function if exists public.coupon_items_refresh_offer();
--   -- then re-run _ops_offer_write() from 0161_offers_eligibility_changes.sql and
--   -- refresh_restaurant_offer() from 0064_growth_support.sql. Badges correct themselves
--   -- on the next change to a code.
--
-- Idempotent: safe to re-run.
-- ============================================================

begin;

-- 1. The write every manager and admin code goes through: 0161's body plus the cap ------
create or replace function public._ops_offer_write(p_actor uuid, p_code text, p_t jsonb, p_create boolean)
returns text
language plpgsql security definer set search_path = public as $$
declare
  role_name  text;
  v_code     constant text := upper(trim(coalesce(p_code, '')));
  v_kind     constant text := p_t ->> 'kind';
  v_value    numeric := nullif(p_t ->> 'value', '')::numeric;
  v_min      numeric := coalesce(nullif(p_t ->> 'minOrder', '')::numeric, 0);
  v_cap      numeric := nullif(p_t ->> 'maxDiscount', '')::numeric;
  v_starts   timestamptz := nullif(p_t ->> 'startsAt', '')::timestamptz;
  v_expires  timestamptz := nullif(p_t ->> 'expiresAt', '')::timestamptz;
  v_per      integer := nullif(p_t ->> 'maxPerCustomer', '')::integer;
  v_total    integer := nullif(p_t ->> 'maxRedemptions', '')::integer;
  v_funded   constant text := coalesce(p_t ->> 'fundedBy', 'platform');
  v_req      constant uuid := nullif(p_t ->> 'requestId', '')::uuid;
  vendors    uuid[];
  zones      uuid[];
  items      uuid[];
  req        record;
begin
  select p.role::text into role_name from public.profiles p where p.id = p_actor;
  select coalesce(array_agg(distinct v::uuid), '{}') into vendors from jsonb_array_elements_text(coalesce(p_t -> 'vendorIds', '[]')) v;
  select coalesce(array_agg(distinct v::uuid), '{}') into zones from jsonb_array_elements_text(coalesce(p_t -> 'zoneIds', '[]')) v;
  select coalesce(array_agg(distinct v::uuid), '{}') into items from jsonb_array_elements_text(coalesce(p_t -> 'itemIds', '[]')) v;

  if v_code !~ '^[A-Z0-9]{3,20}$' then
    raise exception 'bad_request' using errcode = '22023', detail = 'code';
  end if;
  if v_kind is null or v_kind not in ('percent', 'flat') then
    raise exception 'bad_request' using errcode = '22023', detail = 'kind';
  end if;
  if v_value is null or v_value <= 0 or (v_kind = 'percent' and v_value > 90) or v_value > 100000 then
    raise exception 'bad_request' using errcode = '22023', detail = 'value';
  end if;
  if v_min < 0 or v_min > 100000 then
    raise exception 'bad_request' using errcode = '22023', detail = 'minOrder';
  end if;
  if v_cap is not null and (v_cap <= 0 or v_cap > 100000) then
    raise exception 'bad_request' using errcode = '22023', detail = 'maxDiscount';
  end if;
  -- 0211: half price or more has no ceiling without one, and Deligro usually pays it.
  if v_kind = 'percent' and v_value >= 50 and v_cap is null then
    raise exception 'bad_request' using errcode = '22023', detail = 'maxDiscount';
  end if;
  if (role_name <> 'admin' and v_expires is null)
     or (v_expires is not null and (v_expires <= now() or v_expires > now() + interval '366 days')) then
    raise exception 'bad_request' using errcode = '22023', detail = 'expiresAt';
  end if;
  if v_starts is not null and v_expires is not null and v_starts >= v_expires then
    raise exception 'bad_request' using errcode = '22023', detail = 'startsAt';
  end if;
  if (v_per is not null and v_per < 1) then
    raise exception 'bad_request' using errcode = '22023', detail = 'maxPerCustomer';
  end if;
  if (v_total is not null and v_total < 1) then
    raise exception 'bad_request' using errcode = '22023', detail = 'maxRedemptions';
  end if;
  if v_funded not in ('platform', 'vendor') then
    raise exception 'bad_request' using errcode = '22023', detail = 'fundedBy';
  end if;
  if cardinality(items) > 0 and cardinality(vendors) = 0 then
    raise exception 'bad_request' using errcode = '22023', detail = 'vendorIds';
  end if;

  -- Scope: every shop, zone and dish must be the actor's.
  if role_name <> 'admin' then
    if cardinality(vendors) = 0 and cardinality(zones) = 0 then
      raise exception 'platform_wide_admin_only' using errcode = '42501';
    end if;
    if exists (select 1 from unnest(vendors) v
                where not exists (select 1 from public.restaurants r join public.staff_zones sz on sz.zone_id = r.zone_id
                                   where r.id = v and sz.user_id = p_actor))
       or exists (select 1 from unnest(zones) z
                   where not exists (select 1 from public.staff_zones sz where sz.zone_id = z and sz.user_id = p_actor)) then
      raise exception 'out_of_scope' using errcode = '42501';
    end if;
  end if;
  if exists (select 1 from unnest(items) i
              where not exists (select 1 from public.menu_items mi where mi.id = i and mi.restaurant_id = any (vendors))) then
    raise exception 'out_of_scope' using errcode = '42501', detail = 'itemIds';
  end if;

  -- A vendor pays for a discount only when it asked for it. Binds managers;
  -- an admin setting up a vendor-funded code in the console (as before 0161)
  -- is the platform's own agreement with the shop.
  if v_funded = 'vendor' and cardinality(vendors) <> 1 then
    raise exception 'consent_required' using errcode = '42501';
  end if;
  if v_funded = 'vendor' and role_name <> 'admin' then
    perform public._ops_offer_consent(v_req, vendors, v_code, p_t);
  end if;

  if p_create then
    if exists (select 1 from public.coupons where code = v_code) then
      raise exception 'code_taken' using errcode = '23505';
    end if;
    insert into public.coupons (code, kind, value, min_order, max_discount, active, starts_at, expires_at,
                                max_per_customer, max_redemptions, restaurant_id, funded_by, label, created_by)
    values (v_code, v_kind, v_value, v_min, v_cap, true, v_starts, v_expires, v_per, v_total,
            case when cardinality(vendors) = 1 then vendors[1] end, v_funded,
            nullif(btrim(coalesce(p_t ->> 'label', '')), ''), p_actor);
  else
    update public.coupons
       set kind = v_kind, value = v_value, min_order = v_min, max_discount = v_cap, starts_at = v_starts, expires_at = v_expires,
           max_per_customer = v_per, max_redemptions = v_total,
           restaurant_id = case when cardinality(vendors) = 1 then vendors[1] end,
           funded_by = v_funded, label = nullif(btrim(coalesce(p_t ->> 'label', '')), '')
     where code = v_code;
  end if;

  delete from public.coupon_restaurants where code = v_code and restaurant_id <> all (vendors);
  insert into public.coupon_restaurants (code, restaurant_id) select v_code, v from unnest(vendors) v on conflict do nothing;
  delete from public.coupon_zones where code = v_code and zone_id <> all (zones);
  insert into public.coupon_zones (code, zone_id) select v_code, z from unnest(zones) z on conflict do nothing;
  delete from public.coupon_items where code = v_code and menu_item_id <> all (items);
  insert into public.coupon_items (code, menu_item_id) select v_code, i from unnest(items) i on conflict do nothing;
  -- The request that backed this code is spent: it cannot back a second one.
  if v_req is not null then
    update public.marketing_requests set offer_code = v_code, updated_at = now()
     where id = v_req and offer_code is null and kind = 'discount_offer' and restaurant_id = any (vendors);
  end if;
  return v_code;
end;
$$;
revoke execute on function public._ops_offer_write(uuid, text, jsonb, boolean) from public, anon, authenticated, service_role;

-- 2. The badge: 0064's body, two rules added ---------------------------------------------
create or replace function public.refresh_restaurant_offer(rid uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  c public.coupons%rowtype;
  txt text;
begin
  if rid is null then return; end if;

  select * into c
    from public.coupons
   where restaurant_id = rid
     and active
     and (starts_at is null or starts_at <= now())
     and (expires_at is null or expires_at > now())
     and (max_redemptions is null
          or max_redemptions > (select count(*)
                                  from public.coupon_redemptions r
                                  join public.orders o on o.id = r.order_id
                                 where r.code = coupons.code and o.status <> 'cancelled'))
     and not exists (select 1 from public.coupon_items ci where ci.code = coupons.code)
   order by
     (kind = 'percent' and max_discount is null) desc,
     coalesce(max_discount, value) desc,
     created_at desc
   limit 1;

  if not found then
    update public.restaurants
       set offer = null, offer_expires_at = null
     where id = rid;
    return;
  end if;

  txt := case c.kind
    when 'percent' then
      public.promo_amount_text(c.value) || '% OFF'
      || case when c.max_discount is not null
              then ' up to ₹' || public.promo_amount_text(c.max_discount)
              else '' end
    else
      '₹' || public.promo_amount_text(c.value) || ' OFF'
  end
  || case when c.min_order > 0
          then ' over ₹' || public.promo_amount_text(c.min_order)
          else '' end;

  update public.restaurants
     set offer = txt, offer_expires_at = c.expires_at
   where id = rid;
end;
$$;

revoke all on function public.refresh_restaurant_offer(uuid) from public, anon, authenticated;

create or replace function public.coupon_items_refresh_offer()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  for r in select distinct c.restaurant_id
             from changed x join public.coupons c on c.code = x.code
            where c.restaurant_id is not null loop
    perform public.refresh_restaurant_offer(r.restaurant_id);
  end loop;
  return null;
end;
$$;
revoke all on function public.coupon_items_refresh_offer() from public, anon, authenticated;

drop trigger if exists coupon_items_refresh_offer_ins on public.coupon_items;
create trigger coupon_items_refresh_offer_ins
  after insert on public.coupon_items
  referencing new table as changed
  for each statement execute function public.coupon_items_refresh_offer();

drop trigger if exists coupon_items_refresh_offer_del on public.coupon_items;
create trigger coupon_items_refresh_offer_del
  after delete on public.coupon_items
  referencing old table as changed
  for each statement execute function public.coupon_items_refresh_offer();

-- 3. Correct the badges already on show ----------------------------------------------------
do $$
declare
  r record;
begin
  for r in select distinct restaurant_id from public.coupons where restaurant_id is not null loop
    perform public.refresh_restaurant_offer(r.restaurant_id);
  end loop;
end $$;

commit;
