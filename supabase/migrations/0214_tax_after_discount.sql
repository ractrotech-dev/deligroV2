-- ============================================================
-- 0214 — Tax is worked out on the food after the discount
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database.
-- Deploy order: … → 0213 → 0214. Needs 0181 and 0201 (the latest versions of the two
-- functions). DEPLOY THE WEBSITE FIRST, then run this: the new website reads the
-- switch below and keeps the old rule until it exists, so the bill on the page and the bill
-- in the database change together. An old website after this migration would show the tax
-- before the discount and the database would charge the lower one.
--
-- The rule (rule book, decided 2026-12-23): ₹1,000 of food with ₹300 off at 5% tax is
-- ₹35 tax, not ₹50. The free-delivery line and the smallest order still look at the food
-- before the discount. Orders already placed keep the tax written on them.
--
-- What changes
--   * platform_settings.tax_after_discount, on. It is how the website, the apps and these
--     functions know they are on the same rule. No screen edits it.
--   * recompute_order_total(): taxes the food less the order's discount.
--   * apply_coupon_to_order(): a code on an order the server placed lowers its tax too.
-- The arithmetic is computeChargesWith() in src/lib/pricing.ts and computeCharges() in
-- apps/customer/lib/core/pricing.dart; scripts/qa/sql/migration-0214.mjs compares them.
--
-- Security review (docs/SECURITY_AUDIT.md): no new function, policy or write access. The
-- column is readable like the other fees, and only an admin can change the row, as before.
--
-- Rollback: update public.platform_settings set tax_after_discount = false;
--   Both functions and the website then follow the old rule.
--
-- Idempotent: a second run changes nothing, and does not turn a switched-off rule on again.
-- ============================================================

begin;

alter table public.platform_settings
  add column if not exists tax_after_discount boolean not null default true;
comment on column public.platform_settings.tax_after_discount is
  'Tax on the food after the discount (0214). False = the rule before 0214.';
grant select (tax_after_discount) on public.platform_settings to anon, authenticated, service_role;

create or replace function public.recompute_order_total(oid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  trusted   boolean := public.is_admin()
                       or coalesce(auth.jwt() ->> 'role', '') in ('service_role', 'supabase_admin');
  ord       record;
  s         record;
  taxable   integer;
  subtotal  integer;
  fee       integer;
  tax       integer;
begin
  if not (
    trusted
    or exists (
      select 1 from public.orders
       where id = oid and customer_id = auth.uid() and status = 'placed'
    )
  ) then
    raise exception 'recompute_order_total: not allowed for this order';
  end if;

  select coalesce(sum(oi.qty * oi.price), 0)::integer into subtotal
    from public.order_items oi where oi.order_id = oid;

  if not trusted then
    -- 0181: an order started before a pause cannot be completed during it.
    if exists (select 1 from public.platform_settings where accepting_orders = false) then
      raise exception 'orders_paused';
    end if;

    select o2.restaurant_id, o2.payment_method, o2.discount into ord from public.orders o2 where o2.id = oid;

    -- No settings row: the same defaults the app falls back to (settings-defaults.ts).
    select coalesce(max(ps.delivery_fee), 29)            as delivery_fee,
           coalesce(max(ps.tax_rate), 0.05)              as tax_rate,
           coalesce(max(ps.free_delivery_threshold), 0)  as free_threshold,
           coalesce(max(ps.min_order), 0)                as min_order,
           coalesce(bool_or(ps.tax_after_discount), true) as tax_after_discount
      into s
      from public.platform_settings ps;

    if s.min_order > 0 and subtotal < s.min_order then
      raise exception 'orders: below the minimum order';
    end if;

    if ord.payment_method = 'cod' and exists (
      select 1 from public.restaurants r where r.id = ord.restaurant_id and r.accept_cod = false
    ) then
      raise exception 'orders: this shop does not take cash';
    end if;

    -- computeChargesWith(), src/lib/pricing.ts.
    fee := case
      when subtotal > 0 and not (s.free_threshold > 0 and subtotal >= s.free_threshold)
        then s.delivery_fee
      else 0
    end;
    -- 0214: tax is on the food after the discount.
    taxable := case when s.tax_after_discount
      then greatest(0, subtotal - coalesce(ord.discount, 0)) else subtotal end;
    tax := floor(taxable::float8 * s.tax_rate::float8 + 0.5)::integer;

    update public.orders
       set delivery_fee = fee, tax_amount = tax
     where id = oid;
  end if;

  update public.orders o
     set total = greatest(0, subtotal + o.delivery_fee + o.tax_amount + o.tip - o.discount)
   where o.id = oid;
end;
$function$;

create or replace function public.apply_coupon_to_order(oid uuid, coupon text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o          public.orders%rowtype;
  c          public.coupons%rowtype;
  normalized text := upper(trim(coalesce(coupon, '')));
  subtotal   integer;
  eligible   integer;
  priced     jsonb;
  amount     integer;
  new_tax    integer;
begin
  if normalized = '' then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;

  select * into o from public.orders where id = oid;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  if o.customer_id is distinct from auth.uid()
     and coalesce(auth.jwt() ->> 'role', '') not in ('service_role', 'supabase_admin')
     and not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  -- 0201: Admin → App features. True for the service role and for an admin.
  if not public.customer_feature_on('customer.promo_codes') then
    return jsonb_build_object('ok', false, 'error', 'feature_off');
  end if;

  if o.status <> 'placed' then
    return jsonb_build_object('ok', false, 'error', 'order_not_open');
  end if;
  if o.coupon_code is not null then
    return jsonb_build_object('ok', false, 'error', 'already_applied');
  end if;

  select * into c from public.coupons where code = normalized;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  -- 0056: serialise redemptions of one code (count-then-insert).
  perform pg_advisory_xact_lock(hashtextextended('coupon:' || normalized, 0));

  select coalesce(sum(oi.qty * oi.price), 0) into subtotal from public.order_items oi where oi.order_id = oid;
  select coalesce(sum(oi.qty * oi.price), 0) into eligible
    from public.order_items oi
    join public.coupon_items ci on ci.menu_item_id = oi.menu_item_id and ci.code = normalized
   where oi.order_id = oid;

  priced := public.price_coupon(c, subtotal, o.restaurant_id, o.customer_id, o.zone_id, eligible);
  if not (priced ->> 'ok')::boolean then
    return priced;
  end if;
  amount := (priced ->> 'discount')::integer;

  begin
    insert into public.coupon_redemptions (code, order_id, customer_id, discount) values (normalized, oid, o.customer_id, amount);
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'already_applied');
  end;

  -- 0214: the tax follows the discount. A customer's own order is taxed again by
  -- recompute_order_total() below; one placed by the server or an admin keeps the tax it was
  -- written with there, so it is lowered here. Never raised.
  select case when coalesce(bool_or(ps.tax_after_discount), true)
              then least(o.tax_amount,
                         floor(greatest(0, subtotal - amount)::float8 * coalesce(max(ps.tax_rate), 0.05)::float8 + 0.5)::integer)
              else o.tax_amount end
    into new_tax
    from public.platform_settings ps;

  update public.orders
     set coupon_code = normalized, discount = amount, discount_funded_by = c.funded_by, tax_amount = new_tax
   where id = oid;
  perform public.recompute_order_total(oid);

  return jsonb_build_object('ok', true, 'discount', amount, 'code', normalized, 'fundedBy', c.funded_by);
end;
$function$;

-- Unchanged from 0201, said again because the function was replaced.
revoke all on function public.apply_coupon_to_order(uuid, text) from public, anon;
grant execute on function public.apply_coupon_to_order(uuid, text) to authenticated, service_role;

commit;
