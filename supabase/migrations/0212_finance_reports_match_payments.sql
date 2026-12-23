-- ============================================================
-- 0212 — Finance checks a paid order against what it was paid at
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database.
-- Deploy order: … → 0209 → 0210 → 0211 → 0212. Needs 0157 and 0185. Independent of
-- the website: same function, same arguments, same fields in the answer, so either
-- can go first and the website works without it.
--
-- Finance → Reconciliation compares every delivered order with the payment that
-- covered it. It worked out what a PAID order should have come to with today's
-- commission rate and charges. So changing a shop's commission from 10% to 20%
-- marked every order already paid correctly at 10% as wrong ("paid_mismatch"), and
-- a real mistake could not be seen among them.
--
-- Now a paid order is checked against its own stored payout: vendor_net as paid,
-- less the refunds approved by today. Still flagged, as before:
--   * a bill changed after it was paid (food value no longer the stored one);
--   * a refund approved after payment and not yet taken back;
--   * a line whose stored amounts do not add up;
--   * a cash order from before 0185, stored too low.
-- Unpaid and draft orders are calculated exactly as before.
--
-- One function is replaced (the 0157 version, its latest). No table, policy, grant
-- or data changes.
--
-- Security review (docs/SECURITY_AUDIT.md): unchanged. Service role only; the routes
-- authorise and scope first. CREATE OR REPLACE keeps owner and grants; the grants are
-- stated again below so the file is complete on its own.
--
-- Rollback: run the `create or replace function public.ops_reconciliation_orders`
--   statement from 0157_manager_finance_rollups.sql again.
--
-- Idempotent: a second run replaces the function with itself.
-- ============================================================

begin;

create or replace function public.ops_reconciliation_orders(
  p_zone_ids uuid[],
  p_start timestamptz,
  p_end timestamptz,
  p_commission_default double precision,
  p_gst_pct double precision,
  p_now timestamptz,
  p_state text,
  p_after_at timestamptz,
  p_after_id uuid,
  p_limit integer
)
returns jsonb
language sql stable set search_path = public as $$
  with o as (
    select o.id, o.short_code, o.restaurant_id, o.total, o.delivery_fee, o.tax_amount, o.tip, o.discount,
           o.discount_funded_by::text as funded_by, o.payment_method::text as pm, o.payment_status::text as ps,
           coalesce(d.delivered_at, o.created_at) as delivered_at
      from public.orders o
      left join public.deliveries d on d.order_id = o.id
     where o.status::text = 'delivered'
       and o.created_at >= p_start and o.created_at < p_end
       and (p_zone_ids is null or o.zone_id = any (p_zone_ids))
       and public.ops_counts_as_order(o.payment_method::text, o.payment_status::text)
  ),
  rf as (
    select r.order_id, sum(greatest(0, public.ops_js_round(r.amount::double precision))) as amount
      from public.refunds r join o on o.id = r.order_id
     where r.status::text = 'approved'
     group by r.order_id
  ),
  c as (
    select sc.order_id,
           coalesce(sum(sc.amount) filter (where sc.status::text = 'outstanding'), 0) as outstanding,
           coalesce(sum(sc.amount) filter (where sc.status::text = 'applied'), 0) as applied,
           (array_agg(sc.id order by sc.created_at) filter (where sc.status::text = 'outstanding'))[1] as correction_id
      from public.settlement_corrections sc join o on o.id = sc.order_id
     group by sc.order_id
  ),
  x as (
    select o.id, o.short_code, o.restaurant_id, o.delivered_at,
           case
             -- Paid, and the bill is still the one it was paid on: what the shop
             -- should have got is the payout its line stored (at the rate in force
             -- when it was paid), less the refunds approved by today.
             when vs.status::text = 'paid' and l.food_gross = food.now
                  and l.food_gross - l.vendor_net
                      = l.commission + coalesce(l.commission_gst, 0) + coalesce(l.other_charges, 0) then
               case when o.pm = 'cod' or (o.pm = 'online' and o.ps in ('paid', 'refunded'))
                    then l.vendor_net - coalesce(rf.amount, 0)
                    -- Never received: only the deductions and a Deligro-paid discount
                    -- count. b.contribution holds today's deductions; swap them for the stored ones.
                    else b.contribution + b.deductions - (l.food_gross - l.vendor_net) end
             -- Not paid yet, or the bill changed after it was paid: today's calculation.
             else b.contribution
           end as expected,
           l.contribution as line_contribution, vs.status::text as line_status, vs.id as settlement_id,
           coalesce(c.outstanding, 0) as outstanding, coalesce(c.applied, 0) as applied, c.correction_id,
           case when s.settlement_cycle::text = 'monthly' then 34 else 10 end as due_days
      from o
      join public.restaurants s on s.id = o.restaurant_id
      left join rf on rf.order_id = o.id
      left join c on c.order_id = o.id
      left join public.vendor_settlement_orders l on l.order_id = o.id
      left join public.vendor_settlements vs on vs.id = l.settlement_id and vs.status::text in ('draft', 'paid')
      cross join lateral public.ops_order_breakdown(
        o.total, o.delivery_fee, o.tax_amount, o.tip, o.discount, o.funded_by,
        least(100, greatest(0, coalesce(s.commission_pct::double precision, p_commission_default))),
        p_gst_pct, coalesce(s.other_charges_per_order, 0), o.pm, o.ps, coalesce(rf.amount, 0)) b
      -- The food value of the order as it stands: with no deductions and no refund,
      -- what a shop is owed for a cash order is exactly its food.
      cross join lateral (
        select fb.contribution as now
          from public.ops_order_breakdown(
            o.total, o.delivery_fee, o.tax_amount, o.tip, o.discount, o.funded_by, 0, 0, 0, 'cod', null, 0) fb
      ) food
  ),
  classified as (
    select x.*,
           case
             when x.settlement_id is null then
               case when p_now - x.delivered_at > make_interval(days => x.due_days) then 'unsettled_due' else 'unsettled_recent' end
             when x.line_status = 'draft' then 'in_draft'
             when x.expected - (x.line_contribution - x.applied) = 0 then 'paid_matched'
             when x.outstanding > 0 and x.expected = (x.line_contribution - x.applied) - x.outstanding then 'correction_outstanding'
             else 'paid_mismatch'
           end as state,
           case
             when x.settlement_id is null then x.expected
             when x.line_status = 'draft' then x.expected - x.line_contribution
             else x.expected - (x.line_contribution - x.applied)
           end as difference
      from x
  ),
  page as (
    select * from classified
     where (p_state is null or state = p_state)
       and (p_after_at is null or (delivered_at, id) < (p_after_at, p_after_id))
     order by delivered_at desc, id desc
     limit greatest(1, least(coalesce(p_limit, 50), 200)) + 1
  )
  select jsonb_build_object(
    'summary', (select coalesce(jsonb_object_agg(s.state, s.n), '{}'::jsonb)
                  from (select state, count(*) as n from classified group by state) s),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                'orderId', p.id, 'orderCode', p.short_code, 'restaurantId', p.restaurant_id, 'deliveredAt', p.delivered_at,
                'state', p.state, 'expected', p.expected,
                'settled', case when p.settlement_id is null then null else p.line_contribution - p.applied end,
                'difference', p.difference, 'settlementId', p.settlement_id, 'correctionId', p.correction_id)
                order by p.delivered_at desc, p.id desc), '[]'::jsonb) from page p));
$$;

revoke execute on function public.ops_reconciliation_orders(uuid[], timestamptz, timestamptz, double precision, double precision, timestamptz, text, timestamptz, uuid, integer) from public, anon, authenticated;
grant execute on function public.ops_reconciliation_orders(uuid[], timestamptz, timestamptz, double precision, double precision, timestamptz, text, timestamptz, uuid, integer) to service_role;

commit;
