-- Verify a single proposal from the original interactive request for the broker.
create function public.verify_agent_action_proposal(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_request_id uuid, p_run_id uuid, p_action_id uuid
)
returns table (
  action_id uuid, effect text, obligation_id uuid, obligation_revision integer,
  evidence_document_id uuid, evidence_document_version_id uuid,
  proposed_at timestamptz, expires_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  actor uuid;
  original_session_id uuid;
  checked_at timestamptz;
  proposal record;
begin
  actor := opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, 'compliance', 'compliance_close'
  );
  original_session_id := (auth.jwt() ->> 'session_id')::uuid;
  checked_at := clock_timestamp();

  -- Read the proposal and all of its mutable eligibility checks in one
  -- snapshot. The authenticated caller has no way to insert a proposal.
  select a.id, a.effect, a.obligation_id, a.obligation_revision, a.evidence_document_id,
    a.evidence_document_version_id, a.proposed_at, a.expires_at
  into proposal
    from opencharter_private.agent_actions as a
    join opencharter_private.agent_runs as r on r.company_id = a.company_id and r.id = a.run_id
    join public.obligations as o on o.company_id = a.company_id and o.id = a.obligation_id
    join public.documents as d on d.company_id = a.company_id and d.id = a.evidence_document_id
    join public.document_versions as v on v.company_id = d.company_id and v.document_id = d.id
      and v.id = a.evidence_document_version_id
    where a.company_id = p_company_id and a.id = p_action_id and a.run_id = p_run_id
      and a.actor_id = actor and a.membership_id = p_membership_id
      and a.membership_updated_at = p_membership_updated_at and a.request_id = p_request_id
      and r.actor_id = actor and r.membership_id = p_membership_id
      and r.membership_updated_at = p_membership_updated_at and r.request_id = p_request_id
      and r.run_kind = 'interactive' and r.workspace_scope = 'compliance' and r.task = 'compliance_close'
      and r.invocation_session_id = original_session_id and r.status = 'running'
      and a.effect = 'close_obligation' and a.proposed_at <= checked_at and a.expires_at > checked_at
      and o.source_type = 'manual' and o.status = 'open' and o.revision = a.obligation_revision
      and d.workspace_scope = 'compliance' and not d.privileged
      and not exists (
        select 1 from opencharter_private.agent_action_decisions as decision
        where decision.company_id = a.company_id and decision.action_id = a.id
      )
      and not exists (
        select 1 from opencharter_private.agent_action_decisions as edit
        where edit.company_id = a.company_id and edit.replacement_action_id = a.id
      );
  if not found then
    raise exception 'Agent proposal unavailable' using errcode = '42501';
  end if;

  -- Reading the proposal can outlast the original session or proposal expiry.
  perform opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, 'compliance', 'compliance_close'
  );
  if proposal.expires_at <= clock_timestamp() then
    raise exception 'Agent proposal unavailable' using errcode = '42501';
  end if;

  return query select proposal.id, proposal.effect, proposal.obligation_id, proposal.obligation_revision,
    proposal.evidence_document_id, proposal.evidence_document_version_id, proposal.proposed_at, proposal.expires_at;
end;
$$;

revoke all on function
  public.verify_agent_action_proposal(uuid, uuid, uuid, timestamptz, uuid, uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.verify_agent_action_proposal(uuid, uuid, uuid, timestamptz, uuid, uuid, uuid)
to authenticated;
