-- Recover committed share metadata without replaying a request or decision.
create function public.read_scenario_share_receipt(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz, p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  share_row opencharter_private.scenario_share_requests;
  approval opencharter_private.scenario_share_decisions;
  revocation opencharter_private.scenario_share_decisions;
  eligible_to_open boolean := false;
begin
  -- Use the same authority and company-first locking as revocation.
  actor_role := opencharter_private.lock_scenario_share_actor(
    p_company_id, actor, p_membership_id, p_membership_updated_at, false
  );
  share_row := opencharter_private.scenario_share_request(p_company_id, p_request_id);
  if actor_role <> 'admin' and (actor, p_membership_id) is distinct from (share_row.owner_id, share_row.owner_membership_id) then
    raise exception 'Scenario share unavailable' using errcode = 'P0002';
  end if;

  select * into approval from opencharter_private.scenario_share_decisions
  where company_id = p_company_id and request_id = share_row.id and decision = 'approve';
  select * into revocation from opencharter_private.scenario_share_decisions
  where company_id = p_company_id and request_id = share_row.id and decision = 'revoke';

  if approval.decision is not null and revocation.decision is null then
    begin
      perform opencharter_private.lock_scenario_grant(
        p_company_id, share_row.owner_id, share_row.owner_membership_id, share_row.owner_membership_updated_at
      );
      perform opencharter_private.lock_scenario_share_grant(
        p_company_id, share_row.recipient_id, share_row.recipient_membership_id, share_row.recipient_membership_updated_at, false
      );
      perform opencharter_private.lock_scenario_share_grant(
        p_company_id, approval.actor_id, approval.membership_id, approval.membership_updated_at, true
      );
      eligible_to_open := share_row.expires_at > clock_timestamp();
    exception when insufficient_privilege then
      -- Historic decisions remain visible after a recorded party loses authority.
      eligible_to_open := false;
    end;
  end if;

  perform opencharter_private.audit_scenario_access(
    p_company_id, actor, 'equity.scenario.share.receipt.read', 'equity_scenario_share', share_row.id
  );
  return jsonb_build_object(
    'request', jsonb_build_object(
      'company_id', share_row.company_id, 'id', share_row.id, 'scenario_id', share_row.scenario_id,
      'owner_id', share_row.owner_id, 'owner_membership_id', share_row.owner_membership_id,
      'owner_membership_updated_at', share_row.owner_membership_updated_at,
      'engine_version', share_row.engine_version, 'ledger_revision', share_row.ledger_revision::text,
      'recipient_id', share_row.recipient_id, 'recipient_membership_id', share_row.recipient_membership_id,
      'recipient_membership_updated_at', share_row.recipient_membership_updated_at,
      'expires_at', share_row.expires_at, 'created_at', share_row.created_at
    ),
    'approval', case when approval.decision is not null then jsonb_build_object(
      'actor_id', approval.actor_id, 'membership_id', approval.membership_id,
      'membership_updated_at', approval.membership_updated_at, 'decided_at', approval.decided_at
    ) end,
    'revocation', case when revocation.decision is not null then jsonb_build_object(
      'actor_id', revocation.actor_id, 'membership_id', revocation.membership_id,
      'membership_updated_at', revocation.membership_updated_at, 'decided_at', revocation.decided_at
    ) end,
    'eligible_to_open', eligible_to_open
  );
end;
$$;

revoke all on function public.read_scenario_share_receipt(uuid, uuid, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.read_scenario_share_receipt(uuid, uuid, timestamptz, uuid)
  to authenticated;
