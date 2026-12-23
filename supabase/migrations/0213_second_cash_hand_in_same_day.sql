-- ============================================================
-- 0213 — A second cash hand-in on the same day can be confirmed
-- ------------------------------------------------------------
-- STATUS: PENDING APPROVAL — not applied to any database.
-- Deploy order: … → 0211 → 0212 → 0213. Needs 0152, 0154 and 0195. Independent of the
-- website: same function, same arguments, same answer.
--
-- A rider hands ₹2,500 to the owner at noon, who writes it down by hand. In the evening
-- the rider sends the remaining ₹445 from the app. The manager could not confirm it:
-- any cash written down by hand that day blocked every deposit of that day ("already
-- recorded by hand"), and the only way out was to dispute real cash. The rider kept
-- owing ₹445 that had been handed over.
--
-- The other way round was blocked too: after a confirmed deposit, the owner could not
-- write down a second amount from that rider the same day ("deposit_exists").
--
-- Now both are refused only when the amount is more than the rider still holds after
-- everything handed over so far. That is what counting the same cash twice looks like,
-- and it is still refused. While a deposit is waiting, writing cash down by hand is
-- refused as before: decide the deposit first.
--
-- Two functions are replaced (the 0195 versions, their latest); only those conditions
-- change.
-- No table, policy, grant or data changes.
--
-- Security review (docs/SECURITY_AUDIT.md): unchanged. Service role only; the function
-- checks the person's role and zone itself. The grants are stated again below.
--
-- Rollback: run the `create or replace function` statements of ops_decide_cash_deposit
--   and guard_manual_rider_handover from 0195_rider_cash_owner_confirms.sql again.
--
-- Idempotent: a second run replaces the functions with themselves.
-- ============================================================

begin;

create or replace function public.ops_decide_cash_deposit(
  p_actor uuid, p_deposit uuid, p_decision text, p_note text, p_zone uuid, p_client_action_id text
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  dep        public.cash_deposits%rowtype;
  zone       uuid;
  ho         uuid;
  actor_role text;
  v_note constant text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into dep from public.cash_deposits where id = p_deposit for update;
  if dep.id is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  zone := public.ops_require_staff_for_rider(p_actor, dep.driver_id);
  if p_zone is not null then
    perform public.ops_require_staff(p_actor, p_zone);
    if not exists (select 1 from public.staff_zones where user_id = dep.driver_id and zone_id = p_zone) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    zone := p_zone;
  end if;
  if public._ops_replayed(p_actor, p_client_action_id) then
    return jsonb_build_object('deposit_id', dep.id, 'status', dep.status, 'handover_id', dep.handover_id, 'replayed', true);
  end if;
  if dep.status <> 'submitted' then
    raise exception 'already_decided' using errcode = '22023';
  end if;
  if p_decision = 'dispute' and (v_note is null or char_length(v_note) < 3 or char_length(v_note) > 500) then
    raise exception 'note_required' using errcode = '22023';
  end if;
  if p_decision not in ('confirm', 'dispute') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  select p.role::text into actor_role from public.profiles p where p.id = p_actor;

  perform public._ops_set_actor(p_actor, v_note);
  if p_decision = 'confirm' then
    -- One record per handover: a leg written by hand on the deposit's day may be this
    -- same cash. It can't be when the rider still holds at least this amount after
    -- everything handed over so far: then it is new cash, and it is accepted.
    if exists (select 1 from public.cod_handovers h
                where h.leg::text in ('rider_to_manager', 'rider_to_owner') and h.from_user = dep.driver_id
                  and h.handover_date = (dep.created_at at time zone 'Asia/Kolkata')::date
                  and not exists (select 1 from public.cash_deposits d2 where d2.handover_id = h.id))
       and dep.amount > (public.ops_rider_cash_position(
             dep.driver_id, (now() at time zone 'Asia/Kolkata')::date) ->> 'pending_deposit')::int then
      raise exception 'manual_handover_exists' using errcode = '23505';
    end if;
    -- The person confirming received the cash, so it goes on their balance: an
    -- admin is the owner, a manager is that manager. Dated the day the rider
    -- handed it over, which is the day they declared the deposit.
    perform set_config('deligro.deposit_confirm', 'on', true);
    insert into public.cod_handovers (leg, from_user, to_user, amount, handover_date, note, recorded_by, confirmed_by, confirmed_at, zone_id)
    values ((case when actor_role = 'admin' then 'rider_to_owner' else 'rider_to_manager' end)::public.cash_handover_leg,
            dep.driver_id, p_actor, dep.amount,
            (dep.created_at at time zone 'Asia/Kolkata')::date,
            coalesce(v_note, 'Deposit ' || dep.method || coalesce(' ' || dep.reference, '')), p_actor, p_actor, now(), zone)
    returning id into ho;
    perform set_config('deligro.deposit_confirm', '', true);
    update public.cash_deposits
       set status = 'confirmed', handover_id = ho, decided_by = p_actor, decided_at = now(), decision_note = v_note
     where id = p_deposit;
  else
    update public.cash_deposits
       set status = 'disputed', decided_by = p_actor, decided_at = now(), decision_note = v_note
     where id = p_deposit;
  end if;
  perform public._ops_log(
    p_actor, 'cash.deposit.' || p_decision, 'cash_deposit', p_deposit::text, zone, v_note,
    jsonb_build_object('status', dep.status, 'amount', dep.amount, 'riderId', dep.driver_id),
    jsonb_build_object('status', case when p_decision = 'confirm' then 'confirmed' else 'disputed' end, 'handoverId', ho),
    p_client_action_id);
  return jsonb_build_object('deposit_id', dep.id, 'status', case when p_decision = 'confirm' then 'confirmed' else 'disputed' end,
                            'handover_id', ho, 'replayed', false);
end;
$$;

-- The other way round: cash written down by hand after a confirmed deposit.
create or replace function public.guard_manual_rider_handover()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('deligro.deposit_confirm', true), '') = 'on' then
    return new;
  end if;
  if new.leg::text in ('rider_to_manager', 'rider_to_owner') and new.from_user is not null
     and (exists (select 1 from public.cash_deposits d
                   where d.driver_id = new.from_user
                     and d.status = 'submitted'
                     and (d.created_at at time zone 'Asia/Kolkata')::date = new.handover_date)
          -- After a confirmed deposit, more than the rider still holds is that same cash again.
          or (new.amount > (public.ops_rider_cash_position(
                 new.from_user, (now() at time zone 'Asia/Kolkata')::date) ->> 'pending_deposit')::int
              and exists (select 1 from public.cash_deposits d
                           where d.driver_id = new.from_user
                             and d.status = 'confirmed'
                             and (d.created_at at time zone 'Asia/Kolkata')::date = new.handover_date))) then
    raise exception 'deposit_exists' using errcode = '23505';
  end if;
  -- A manager and the owner each writing down the same cash: the first one stands.
  -- A manager's own row may leave from_user empty, and then whoever wrote it gave it.
  if exists (select 1 from public.cod_handovers h
              where coalesce(h.from_user, h.recorded_by) = coalesce(new.from_user, new.recorded_by)
                and h.handover_date = new.handover_date
                and h.amount = new.amount
                and h.recorded_by <> new.recorded_by
                and (h.leg::text = 'manager_to_owner') = (new.leg::text = 'manager_to_owner')) then
    raise exception 'handover_exists' using errcode = '23505';
  end if;
  return new;
end;
$$;

revoke execute on function public.ops_decide_cash_deposit(uuid, uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.ops_decide_cash_deposit(uuid, uuid, text, text, uuid, text) to service_role;

commit;
