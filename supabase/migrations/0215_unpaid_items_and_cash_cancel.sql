-- ============================================================
-- 0215 — An item that is not available comes off an unpaid bill;
--        no cancelling after the cash was collected
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database.
-- Deploy order: … → 0214 → 0215. Needs 0214 (tax_after_discount), 0191 and 0198.
-- The website may be deployed before or after: until this is run, marking an item only
-- records it, and the website and the Manager app say which of the two happened.
--
-- 1. Marking an item unavailable on a cash order nobody has paid for used to be a note: the
--    customer still paid for food that never came. Now the item comes off the order and the
--    bill goes down: the food, the discount by the code's own terms, and the tax. The
--    delivery fee, platform charges and tip stay. The cash to collect, the shop's sale and
--    its settlement all read the order, so they follow. Points above the new bill go back.
--    The audit entry keeps the item and the bill before and after.
--      * paid, online or delivered: recorded only, as before (no refunds);
--      * the last item: refused ("last_item"), staff cancel the order instead.
-- 2. An order whose cash the rider has collected can't be cancelled by anyone
--    ("cash_collected"). A trigger, so every way of cancelling is covered.
-- Both are rule-book decisions of 2026-12-23.
--
-- Security review (docs/SECURITY_AUDIT.md): unchanged. ops_correct_order stays service role
-- only and checks the person's role and zone itself, before anything is written. The trigger
-- function can't be called from the API.
--
-- Rollback: drop trigger orders_guard_cancel_after_cash on public.orders; and run the
--   ops_correct_order statement of its previous migration again. Bills already lowered stay.
--
-- Idempotent: a second run replaces the functions and the trigger with themselves.
-- ============================================================

begin;

create or replace function public.ops_correct_order(p_actor uuid, p_order uuid, p_kind text, p_to_status text, p_item uuid, p_reason text, p_client_action_id text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o        public.orders%rowtype;
  d        public.deliveries%rowtype;
  it       public.order_items%rowtype;
  why      constant text := nullif(trim(coalesce(p_reason, '')), '');
  note     constant text := nullif(trim(coalesce(p_note, '')), '');
  closed   boolean;
  to_o     public.order_status;
  to_d     public.delivery_status;
  refund   jsonb;
  -- 0215: the new bill, when an unpaid cash order loses an item.
  cp           public.coupons%rowtype;
  left_rows    integer;
  food         integer;
  base         integer;
  new_discount integer;
  new_tax      integer;
  new_total    integer;
begin
  select * into o from public.orders where id = p_order for update;
  if o.id is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.ops_require_staff(p_actor, o.zone_id);
  if public._ops_replayed(p_actor, p_client_action_id) then
    -- A retry of a lowered bill hears the same answer as the first send.
    return public._ops_order_state(p_order, true) || coalesce(
      (select jsonb_build_object('bill_lowered', true, 'old_total', l.before -> 'total', 'new_total', l.after -> 'total')
         from public.ops_audit_log l
        where l.client_action_id = p_client_action_id and l.actor_id = p_actor and l.after ->> 'billLowered' = 'true'
        limit 1), '{}'::jsonb);
  end if;
  if why is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into d from public.deliveries where order_id = p_order for update;
  closed := o.status = 'delivered'
            and (d.cod_collected_at is not null
                 or exists (select 1 from public.vendor_settlement_orders so where so.order_id = p_order));

  if p_kind = 'status' then
    begin
      to_o := p_to_status::public.order_status;
    exception when others then
      raise exception 'invalid_transition' using errcode = '22023', detail = 'unknown status';
    end;
    if to_o = 'delivered' then
      raise exception 'use_advance' using errcode = '22023';
    end if;
    if to_o = 'cancelled' or o.status = 'cancelled' or to_o = o.status then
      raise exception 'invalid_transition' using errcode = '22023', detail = 'use cancel, or nothing to change';
    end if;
    if closed then
      raise exception 'financially_closed' using errcode = '22023';
    end if;
    perform public._ops_set_actor(p_actor, why);
    update public.orders set status = to_o where id = p_order;
    perform public._ops_log(p_actor, 'order.correct.status', 'order', p_order::text, o.zone_id, why,
                            jsonb_build_object('status', o.status), jsonb_build_object('status', to_o),
                            p_client_action_id);

  elsif p_kind = 'delivery_status' then
    if d.id is null then
      raise exception 'invalid_transition' using errcode = '22023', detail = 'no delivery';
    end if;
    begin
      to_d := p_to_status::public.delivery_status;
    exception when others then
      raise exception 'invalid_transition' using errcode = '22023', detail = 'unknown delivery status';
    end;
    if to_d = 'delivered' then
      raise exception 'use_advance' using errcode = '22023';
    end if;
    if to_d = d.status then
      raise exception 'invalid_transition' using errcode = '22023', detail = 'nothing to change';
    end if;
    if closed or d.cod_collected_at is not null then
      raise exception 'financially_closed' using errcode = '22023';
    end if;
    perform public._ops_set_actor(p_actor, why);
    update public.deliveries
       set status = to_d,
           correction_reason = public._ops_correction_stamp(d.correction_reason, why),
           failure_reason = case when to_d = 'failed' then coalesce(failure_reason, why) else failure_reason end
     where id = d.id;
    perform public._ops_log(p_actor, 'order.correct.delivery_status', 'order', p_order::text, o.zone_id, why,
                            jsonb_build_object('deliveryStatus', d.status), jsonb_build_object('deliveryStatus', to_d),
                            p_client_action_id);

  elsif p_kind = 'item_unavailable' then
    select * into it from public.order_items where id = p_item and order_id = p_order;
    if it.id is null then
      raise exception 'invalid_transition' using errcode = '22023', detail = 'item not on this order';
    end if;
    if o.status = 'cancelled' then
      raise exception 'terminal' using errcode = '22023';
    end if;

    -- 0215: nobody has paid yet, so the item comes off the bill. A paid order (cash collected,
    -- online, or all of it in points) and a delivered one keep their bill: no refunds.
    if o.payment_method::text = 'cod' and o.payment_status::text = 'pending'
       and o.status <> 'delivered' and d.cod_collected_at is null then
      select count(*), coalesce(sum(oi.qty * oi.price), 0)::integer into left_rows, food
        from public.order_items oi where oi.order_id = p_order and oi.id <> it.id;
      if left_rows = 0 then
        raise exception 'last_item' using errcode = '22023', detail = 'cancel the order instead';
      end if;

      -- The discount, by the code's own terms on the food that is left (price_coupon's
      -- arithmetic). Never more than it was; the code stays even when the food is now under
      -- its minimum, because the customer did not take the item off.
      new_discount := least(o.discount, food);
      if o.coupon_code is not null and o.discount > 0 then
        select * into cp from public.coupons where code = o.coupon_code;
        if cp.code is not null then
          base := food;
          if exists (select 1 from public.coupon_items ci where ci.code = cp.code) then
            select coalesce(sum(oi.qty * oi.price), 0)::integer into base
              from public.order_items oi
              join public.coupon_items ci on ci.menu_item_id = oi.menu_item_id and ci.code = cp.code
             where oi.order_id = p_order and oi.id <> it.id;
          end if;
          new_discount := least(new_discount, base,
            case when cp.kind = 'percent' then round(base * cp.value / 100.0) else round(cp.value) end,
            coalesce(round(cp.max_discount), new_discount))::integer;
        end if;
      end if;

      -- Tax as recompute_order_total() works it out (0214). Never more than it was. The
      -- delivery fee, the platform's charges and the tip stay as the customer agreed them.
      select least(o.tax_amount, floor(
               (case when coalesce(bool_or(ps.tax_after_discount), true) then greatest(0, food - new_discount) else food end)::float8
               * coalesce(max(ps.tax_rate), 0.05)::float8 + 0.5)::integer)
        into new_tax from public.platform_settings ps;
      new_total := greatest(0, food + o.delivery_fee + new_tax + o.tip - new_discount);

      perform public._ops_set_actor(p_actor, why);
      delete from public.order_items where id = it.id;
      -- One write: points above the new bill go back by themselves (orders_wallet_settle).
      update public.orders
         set discount = new_discount, tax_amount = new_tax, total = new_total
       where id = p_order;
      if new_discount <> o.discount then
        update public.coupon_redemptions set discount = new_discount where order_id = p_order;
      end if;
      perform public._ops_log(p_actor, 'order.correct.item_unavailable', 'order', p_order::text, o.zone_id, why,
                              jsonb_build_object('itemId', it.id, 'name', it.name, 'qty', it.qty, 'price', it.price,
                                                 'total', o.total, 'discount', o.discount, 'tax', o.tax_amount),
                              jsonb_build_object('billLowered', true, 'total', new_total, 'discount', new_discount,
                                                 'tax', new_tax, 'paid', false),
                              p_client_action_id);
      return public._ops_order_state(p_order, false)
             || jsonb_build_object('bill_lowered', true, 'old_total', o.total, 'new_total', new_total);
    end if;

    if exists (select 1 from public.ops_audit_log l
                where l.action = 'order.correct.item_unavailable' and l.entity_id = p_order::text
                  and l.before ->> 'itemId' = it.id::text) then
      raise exception 'invalid_transition' using errcode = '22023', detail = 'this item is already marked unavailable';
    end if;
    perform public._ops_set_actor(p_actor, why);
    refund := public._ops_queue_refund(p_order, it.qty * it.price, 'Item unavailable: ' || it.name || ' (' || why || ')',
                                       'manager', p_actor);
    perform public._ops_log(p_actor, 'order.correct.item_unavailable', 'order', p_order::text, o.zone_id, why,
                            jsonb_build_object('itemId', it.id, 'name', it.name, 'qty', it.qty, 'price', it.price),
                            jsonb_build_object('refundId', refund -> 'refund_id', 'amount', refund -> 'amount',
                                               'paid', refund -> 'paid'),
                            p_client_action_id);

  elsif p_kind = 'address_note' then
    if o.status in ('delivered', 'cancelled') then
      raise exception 'terminal' using errcode = '22023';
    end if;
    if note is null or char_length(note) < 3 or char_length(note) > 300 then
      raise exception 'invalid_transition' using errcode = '22023', detail = 'note must be 3 to 300 characters';
    end if;
    perform public._ops_set_actor(p_actor, why);
    update public.orders set ops_address_note = note where id = p_order;
    perform public._ops_log(p_actor, 'order.correct.address_note', 'order', p_order::text, o.zone_id, why,
                            jsonb_build_object('note', o.ops_address_note), jsonb_build_object('note', note),
                            p_client_action_id);
  else
    raise exception 'invalid_transition' using errcode = '22023', detail = 'unknown correction kind';
  end if;

  return public._ops_order_state(p_order, false);
end;
$function$;

-- Unchanged, said again because the function was replaced.
revoke all on function public.ops_correct_order(uuid, uuid, text, text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.ops_correct_order(uuid, uuid, text, text, uuid, text, text, text) to service_role;

create or replace function public.guard_cancel_after_cash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.deliveries d where d.order_id = new.id and d.cod_collected_at is not null) then
    raise exception 'cash_collected' using errcode = '22023', detail = 'the rider has collected the cash for this order';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_cancel_after_cash() from public, anon, authenticated;

drop trigger if exists orders_guard_cancel_after_cash on public.orders;
create trigger orders_guard_cancel_after_cash
  before update of status on public.orders
  for each row
  when (new.status = 'cancelled' and old.status is distinct from new.status)
  execute function public.guard_cancel_after_cash();

commit;
