-- The legacy outcome and the full receipt use the same authorization and SELECT.
create function opencharter_private.read_agent_action_receipt(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_action_id uuid, p_review_id uuid, p_decision_id uuid default null
)
returns jsonb
language plpgsql
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  reviewer_session uuid := opencharter_private.require_agent_action_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at
  );
  receipt jsonb;
begin
  if p_action_id is null or p_review_id is null then
    raise exception 'Exact agent action review required' using errcode = '22023';
  end if;

  -- Read immutable proposal, review, decision and execution alongside current
  -- resource eligibility in one snapshot. The edit decision links the exact
  -- replacement independently of its validity window and any later outcome.
  -- Snapshot visibility identifies committed records. The clock only determines expiry.
  select jsonb_build_object(
    -- The proposal has the same fields and types as the original T14 review response.
    'proposal', jsonb_build_object(
      'company_id', a.company_id, 'action_id', a.id, 'run_id', a.run_id,
      'actor_id', a.actor_id, 'membership_id', a.membership_id,
      'membership_updated_at', a.membership_updated_at,
      'effect', a.effect, 'obligation_id', a.obligation_id, 'obligation_revision', a.obligation_revision,
      'evidence_document_id', a.evidence_document_id, 'evidence_document_version_id', a.evidence_document_version_id,
      'proposed_at', a.proposed_at, 'expires_at', a.expires_at,
      'review_id', r.id, 'reviewed_at', r.reviewed_at, 'reviewer_id', r.actor_id,
      'reviewer_membership_id', r.membership_id, 'reviewer_membership_updated_at', r.membership_updated_at
    ),
    'outcome', jsonb_build_object(
      'company_id', a.company_id, 'action_id', a.id, 'review_id', r.id,
      'reviewer_id', r.actor_id, 'reviewed_at', r.reviewed_at, 'expires_at', a.expires_at,
      'decision_id', d.id, 'decided_by', d.decided_by, 'decision', d.decision, 'decided_at', d.decided_at,
      'replacement_action_id', replacement.id,
      'execution_id', e.id, 'executed_at', e.executed_at,
      'status', case
        when d.decision = 'reject' then 'rejected'
        when d.decision = 'edit' then 'edited'
        when e.id is not null then 'executed'
        when a.expires_at <= clock_timestamp() then 'expired'
        when run.status not in ('queued', 'running', 'succeeded')
          or o.source_type <> 'manual' or o.status <> 'open' or o.revision <> a.obligation_revision
          then 'unavailable'
        when d.decision = 'approve' then 'approved'
        else 'pending'
      end
    ),
    'replacement', case when replacement.id is not null then jsonb_build_object(
      'company_id', a.company_id, 'action_id', replacement.id,
      'parent_action_id', a.id, 'parent_decision_id', d.id,
      'evidence_document_id', replacement.evidence_document_id,
      'evidence_document_version_id', replacement.evidence_document_version_id
    ) end
  ) into receipt
  from opencharter_private.agent_action_reviews as r
  join opencharter_private.agent_actions as a on a.company_id = r.company_id and a.id = r.action_id
  join opencharter_private.agent_runs as run on run.company_id = a.company_id and run.id = a.run_id
  join public.obligations as o on o.company_id = a.company_id and o.id = a.obligation_id
  join public.documents as document on document.company_id = a.company_id and document.id = a.evidence_document_id
  join public.document_versions as version
    on version.company_id = document.company_id and version.document_id = document.id
    and version.id = a.evidence_document_version_id
  left join opencharter_private.agent_action_decisions as d on d.company_id = a.company_id and d.action_id = a.id
  left join opencharter_private.agent_action_executions as e
    on e.company_id = d.company_id and e.action_id = d.action_id
    and d.decision = 'approve' and e.obligation_id = a.obligation_id
  left join lateral (
    select edited_action.id, edited_action.evidence_document_id, edited_action.evidence_document_version_id
    from opencharter_private.agent_actions as edited_action
    join public.documents as edited_document on edited_document.company_id = edited_action.company_id
      and edited_document.id = edited_action.evidence_document_id
    join public.document_versions as edited_version on edited_version.company_id = edited_document.company_id
      and edited_version.document_id = edited_document.id and edited_version.id = edited_action.evidence_document_version_id
    where edited_action.company_id = a.company_id and edited_action.id = d.replacement_action_id
      and edited_document.workspace_scope = 'compliance' and not edited_document.privileged
  ) as replacement on true
  where r.company_id = p_company_id and r.action_id = p_action_id and r.id = p_review_id
    and r.actor_id = p_actor_id and r.session_id = reviewer_session
    and r.membership_id = p_membership_id and r.membership_updated_at = p_membership_updated_at
    and r.reviewed_at >= a.proposed_at and r.reviewed_at < a.expires_at
    and document.workspace_scope = 'compliance' and not document.privileged
    and (p_decision_id is null or d.id = p_decision_id)
    and (d.id is null or (
      d.review_id = r.id and d.decided_by = r.actor_id
      and d.decided_at >= r.reviewed_at and d.decided_at < a.expires_at
    ));

  if not found then
    raise exception 'Exact agent action outcome unavailable' using errcode = 'P0002';
  end if;
  perform opencharter_private.require_agent_action_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at
  );
  return receipt;
end;
$$;

-- Preserve the existing signature, output shape and hidden replacement behavior.
create or replace function public.read_agent_action_outcome(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_action_id uuid, p_review_id uuid, p_decision_id uuid default null
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
  select opencharter_private.read_agent_action_receipt(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at,
    p_action_id, p_review_id, p_decision_id
  ) -> 'outcome';
$$;

create function public.read_agent_action_receipt(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_action_id uuid, p_review_id uuid, p_decision_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  receipt jsonb := opencharter_private.read_agent_action_receipt(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at,
    p_action_id, p_review_id, p_decision_id
  );
begin
  -- A complete edit receipt must prove both evidence selections.
  if receipt #>> '{outcome,decision}' = 'edit' and receipt -> 'replacement' = 'null'::jsonb then
    raise exception 'Exact agent action outcome unavailable' using errcode = 'P0002';
  end if;
  return receipt;
end;
$$;

revoke all on function
  opencharter_private.read_agent_action_receipt(uuid, uuid, uuid, timestamptz, uuid, uuid, uuid),
  public.read_agent_action_receipt(uuid, uuid, uuid, timestamptz, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

grant execute on function public.read_agent_action_receipt(uuid, uuid, uuid, timestamptz, uuid, uuid, uuid)
  to authenticated;
