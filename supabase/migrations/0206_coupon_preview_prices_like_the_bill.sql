-- ============================================================
-- 0206 — A coupon preview prices the basket the way the bill does
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database (finance QA 2026-12-21).
-- Deploy order: after 0161 (and 0205). Independent of 0186 and 0202–0205.
--
-- What was wrong. preview_coupon(p_code, p_restaurant, p_items) from 0161 priced
-- every line at menu_items.price, the list price. The bill does not: the order-line
-- guard (guard_order_item_insert, 0146) charges the dish's discount price when it has
-- one, a chosen size's price instead of the dish's, plus any add-ons. So for a dish on
-- discount, or one with sizes or add-ons, the preview's subtotal (and a percent
-- code's discount, and the minimum-order check) was not the bill's. A dish-limited
-- code could only be previewed this way, so its discount at checkout came from the
-- wrong prices.
--
-- What changes. The same function, same signature and grants, pricing each line as
-- the guard does:
--   unit  = the chosen variant's price (when variantId is a live variant of the dish),
--           else the dish's effective price (discount price when 0 <= it < price);
--   line  = (unit + sum of the chosen, available add-ons of that dish) × qty.
-- A line may now carry "variantId" and "addonIds"; old callers that send only
-- menuItemId and qty get the effective price, which is still the bill's price for a
-- dish without sizes or add-ons.
--
-- Nothing this returns is billed: apply_coupon_to_order() still re-derives the amount
-- from the order's own lines. This only makes what the customer is shown agree.
--
-- Rollback: re-run preview_coupon(text, uuid, jsonb) from 0161_offers_eligibility_changes.sql.
-- Idempotent: safe to re-run.
-- ============================================================

begin;

create or replace function public.preview_coupon(p_code text, p_restaurant uuid, p_items jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  c          public.coupons%rowtype;
  normalized text := upper(trim(coalesce(p_code, '')));
  me         uuid := auth.uid();
  subtotal   integer;
  eligible   integer;
begin
  if me is null and coalesce(auth.jwt() ->> 'role', '') not in ('service_role', 'supabase_admin') then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if normalized = '' then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  select * into c from public.coupons where code = normalized;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  with lines as (
    select (x ->> 'menuItemId')::uuid as item,
           greatest(1, least(50, coalesce((x ->> 'qty')::integer, 1))) as qty,
           nullif(x ->> 'variantId', '')::uuid as variant_id,
           coalesce(array(select (e)::uuid
                            from jsonb_array_elements_text(
                                   case when jsonb_typeof(x -> 'addonIds') = 'array' then x -> 'addonIds' else '[]'::jsonb end) e),
                    '{}') as addon_ids
      from jsonb_array_elements(p_items) x
  ),
  priced as (
    select mi.id,
           l.qty,
           -- guard_order_item_insert (0146): a size replaces the dish's price; otherwise
           -- the effective price (effectivePrice() in src/lib/utils/cart.ts).
           coalesce(
             (select v.price from public.menu_item_variants v
               where v.id = l.variant_id and v.menu_item_id = mi.id and v.available),
             case when mi.discount_price is null or mi.discount_price < 0 or mi.discount_price >= mi.price
                  then mi.price else mi.discount_price end
           )
           + coalesce((select sum(ad.price)
                         from unnest(l.addon_ids) a(id)
                         join public.menu_item_addons ad on ad.id = a.id and ad.available
                         join public.menu_item_addon_groups gr on gr.id = ad.group_id and gr.menu_item_id = mi.id), 0)
             as unit
      from lines l
      join public.menu_items mi on mi.id = l.item and mi.restaurant_id = p_restaurant and mi.available
  )
  select coalesce(sum(p.qty * p.unit), 0),
         coalesce(sum(p.qty * p.unit) filter (where exists (
           select 1 from public.coupon_items ci where ci.code = normalized and ci.menu_item_id = p.id)), 0)
    into subtotal, eligible
    from priced p;

  return public.price_coupon(c, subtotal, p_restaurant, me, null, eligible);
end;
$$;
revoke all on function public.preview_coupon(text, uuid, jsonb) from public, anon;
grant execute on function public.preview_coupon(text, uuid, jsonb) to authenticated, service_role;

commit;
