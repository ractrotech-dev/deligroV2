-- ============================================================
-- 0216 — Commission is worked out in exact numbers
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database.
-- Deploy order: … → 0215 → 0216. Needs 0157 only. Run it together with the website that
-- carries the same change (percentOf in src/lib/settlements/math.ts): on its own, either
-- side can be ₹1 away from the other on the few orders below.
--
-- ₹50 of food at 29% is ₹14.50, which rounds to ₹15. The computer's fractions made it
-- 14.499999999999998, and the shop was charged ₹14. The same on every amount that lands
-- exactly on half a rupee at some percentages. Now the percentage is whole hundredths
-- (29% = 2900) and the arithmetic has no fractions to lose. GST on commission is the same.
--
-- Payments already made keep the amounts stored on them (0212).
--
-- One new helper and the one function every dashboard, dues and reconciliation total calls
-- (ops_order_breakdown). No table, policy or data changes.
--
-- Security review (docs/SECURITY_AUDIT.md): unchanged. Both are arithmetic on their
-- arguments and read no table.
--
-- Rollback: run the ops_order_breakdown statement of its previous migration again.
--
-- Idempotent: a second run replaces the functions with themselves.
-- ============================================================

begin;

-- A percentage of whole rupees, to the nearest rupee, half up. percentOf() in
-- src/lib/settlements/math.ts.
create or replace function public.ops_pct_of(p_amount bigint, p_pct double precision)
returns bigint
language sql immutable parallel safe
as $$
  select floor((greatest(0, coalesce(p_amount, 0))::numeric * round((coalesce(p_pct, 0) * 100)::numeric) * 2 + 10000) / 20000)::bigint;
$$;

create or replace function public.ops_order_breakdown(p_total numeric, p_fee numeric, p_tax numeric, p_tip numeric, p_discount numeric, p_funded_by text, p_commission_pct double precision, p_gst_pct double precision, p_other_charges numeric, p_method text, p_payment text, p_refunds numeric)
 RETURNS TABLE(commission bigint, commission_gst bigint, other_charges bigint, deductions bigint, contribution bigint)
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  select least(d.c, d.d),
         least(d.g, greatest(0, d.d - d.c)),
         greatest(0, d.d - d.c - d.g),
         d.d,
         case when p_method = 'cod' or (p_method = 'online' and p_payment in ('paid', 'refunded'))
              then (d.food - d.d) - d.refunded
              else d.pd - d.d - d.refunded end
    from (
      select s.pd, s.food, s.c, s.g, s.refunded, least(s.food, s.c + s.g + s.o) as d
        from (
          select f.pd, f.food, f.c, f.o, f.refunded,
                 public.ops_pct_of(f.c, f.gst) as g
            from (
              select b.pd, b.food, b.gst, b.o, b.refunded,
                     public.ops_pct_of(b.food, b.pct) as c
                from (
                  select p.pd,
                         greatest(0,
                           public.ops_js_round(p_total::double precision)
                           - public.ops_js_round(p_fee::double precision)
                           - public.ops_js_round(p_tax::double precision)
                           - public.ops_js_round(p_tip::double precision)
                           + p.pd) as food,
                         least(100, greatest(0, coalesce(p_commission_pct, 0))) as pct,
                         least(100, greatest(0, coalesce(p_gst_pct, 0))) as gst,
                         greatest(0, public.ops_js_round(p_other_charges::double precision)) as o,
                         greatest(0, public.ops_js_round(p_refunds::double precision)) as refunded
                    from (
                      select case when p_funded_by = 'platform'
                                  then greatest(0, public.ops_js_round(p_discount::double precision))
                                  else 0 end as pd
                    ) p
                ) b
            ) f
        ) s
    ) d;
$function$;

commit;
