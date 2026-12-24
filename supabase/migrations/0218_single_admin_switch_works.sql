-- ============================================================
-- 0218 — The "one admin approves payments" switch works on the live system
-- ------------------------------------------------------------
-- STATUS: applied to the live database on 2026-12-24.
-- Deploy order: … → 0217 → 0218. Needs 0152 (the function). Safe before or after the website.
--
-- Supabase refuses an UPDATE without a WHERE when it comes through the API. The function
-- from 0152 updated the settings row without one, so Admin → Platform configuration could
-- not change the switch: "UPDATE requires a WHERE clause". The settings table holds one
-- row, whose id is always true; the update now names it. Nothing else changes.
--
-- Security review (docs/SECURITY_AUDIT.md): unchanged. Still an admin only, with a reason,
-- written to the audit log, service role only.
--
-- Rollback: run the ops_set_single_admin_payments statement of 0152 again.
--
-- Idempotent: a second run replaces the function with itself.
-- ============================================================

begin;

create or replace function public.ops_set_single_admin_payments(
  p_actor uuid, p_enabled boolean, p_reason text, p_client_action_id text
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  was      boolean;
  v_reason constant text := trim(coalesce(p_reason, ''));
begin
  perform public.ops_require_admin(p_actor);
  if public._ops_replayed(p_actor, p_client_action_id) then
    perform public._ops_replay_matches(p_client_action_id, array['settings.single_admin_payments'], null);
    return jsonb_build_object('enabled',
      (select s.allow_single_admin_payments from public.platform_settings s limit 1), 'replayed', true);
  end if;
  if p_enabled is null then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select s.allow_single_admin_payments into was from public.platform_settings s limit 1 for update;

  perform public._ops_set_actor(p_actor, v_reason);
  perform set_config('deligro.ops_settings', 'on', true);
  update public.platform_settings set allow_single_admin_payments = p_enabled where id;
  perform set_config('deligro.ops_settings', '', true);
  perform public._ops_log(
    p_actor, 'settings.single_admin_payments', 'platform_settings', 'allow_single_admin_payments', null, v_reason,
    jsonb_build_object('enabled', coalesce(was, false)), jsonb_build_object('enabled', p_enabled), p_client_action_id);
  return jsonb_build_object('enabled', p_enabled, 'replayed', false);
end;
$$;
revoke execute on function public.ops_set_single_admin_payments(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.ops_set_single_admin_payments(uuid, boolean, text, text) to service_role;

commit;
