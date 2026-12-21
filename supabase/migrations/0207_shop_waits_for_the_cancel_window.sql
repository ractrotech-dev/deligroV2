-- ============================================================
-- 0207 — The shop waits out the customer's cancel window before accepting
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database.
-- Deploy order: … → 0205 → 0206 → 0207. Requires 0191 (_customer_cancel_seconds),
-- 0200 (customer switches in role_feature_flags).
--
-- Owner's rule, 2026-12-21 (docs/RULE-BOOK.md, "Cancelling"): a customer can
-- cancel within 20 seconds of placing an order, but only while it is still
-- 'placed'. A shop that accepted in three seconds took that away. So the shop
-- can't move an order from 'placed' to 'kitchen' until the window is over.
--
-- The website checks first and answers 409 accept_too_early with the seconds
-- left (src/lib/orders/accept-wait.ts, vendor-orders.ts). This is the same rule
-- in the database, because a shop's own session can update its orders directly.
--
--   * The window is the customer's own setting: platform_settings.customer_cancel_seconds
--     through _customer_cancel_seconds() (default 20).
--   * When this order's customer can't cancel (their customer.cancel switch, per
--     person then for all customers, default on, as customer_feature_on reads it
--     for them), there is nothing to wait for.
--   * Only the shop's owner is held. Admin, the service role, staff RPCs and the
--     SQL editor pass (staff decisions, dispatch jobs).
--   * Rejecting ('placed' → 'cancelled') is not held back.
--
-- Rollback:
--   drop trigger if exists orders_guard_shop_accept_wait on public.orders;
--   drop function if exists public.guard_shop_accept_wait();
-- ============================================================

begin;

create or replace function public.guard_shop_accept_wait()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  can_cancel boolean;
begin
  -- Only the shop's own owner waits. Admin, managers' RPCs, the service role and
  -- the SQL editor are not this rule's business. (current_user can't tell them
  -- apart here: in a security definer function it is always the owner.)
  if auth.uid() is null
     or public.is_admin()
     or coalesce(auth.jwt() ->> 'role', '') in ('service_role', 'supabase_admin')
     or not exists (select 1 from public.restaurants r
                     where r.id = new.restaurant_id and r.owner_id = auth.uid()) then
    return new;
  end if;

  -- customer_feature_on() reads auth.uid(), which here is the shop; read the
  -- same switch for the order's customer instead.
  select coalesce(
    (select f.enabled from public.role_feature_flags f
      where f.feature = 'customer.cancel' and f.subject_kind = 'profile'
        and f.subject_id = new.customer_id limit 1),
    (select f.enabled from public.role_feature_flags f
      where f.feature = 'customer.cancel' and f.subject_kind = 'role'
        and f.subject_id is null limit 1),
    true)
  into can_cancel;

  if can_cancel
     and now() - old.created_at < make_interval(secs => public._customer_cancel_seconds()) then
    raise exception 'accept_too_early' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_shop_accept_wait() from public, anon, authenticated;

drop trigger if exists orders_guard_shop_accept_wait on public.orders;
create trigger orders_guard_shop_accept_wait
  before update on public.orders
  for each row
  when (old.status = 'placed' and new.status = 'kitchen')
  execute function public.guard_shop_accept_wait();

commit;
