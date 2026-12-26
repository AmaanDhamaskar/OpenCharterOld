-- Read the exact reviewed continuation and the proposal that owns its graph pause.
create function public.read_agent_decision_lineage(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_invocation_id uuid, p_fence uuid, p_action_id uuid, p_decision_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  authority record;
  current_action opencharter_private.agent_actions;
  ancestor opencharter_private.agent_actions;
  parent_action opencharter_private.agent_actions;
  edit opencharter_private.agent_action_decisions;
  visited uuid[] := array[]::uuid[];
  replacement opencharter_private.agent_actions;
  resolved jsonb;
  has_remaining_decision_work boolean;
begin
  if p_action_id is null or p_decision_id is null then
    raise exception 'Agent decision lineage unavailable' using errcode = 'P0002';
  end if;

  -- T55 locks T77 ownership and checks the exact T68 job, current grants and
  -- accounts. Its run lock serializes decisions, execution and job settlement.
  select * into strict authority from opencharter_private.lock_agent_job_history(
    p_company_id, p_run_id, p_job_id, p_lease_token,
    p_invocation_id, p_fence, p_action_id, p_decision_id
  );

  select a.* into current_action
  from opencharter_private.agent_actions as a
  join opencharter_private.agent_runs as r on r.company_id = a.company_id and r.id = a.run_id
  where a.company_id = p_company_id and a.run_id = p_run_id and a.id = p_action_id
    and a.actor_id = authority.actor_id and a.actor_id = r.actor_id
    and a.membership_id = r.membership_id and a.membership_updated_at = r.membership_updated_at
    and a.effect = 'close_obligation';
  if not found then
    raise exception 'Agent decision lineage unavailable' using errcode = 'P0002';
  end if;

  -- T14 links a newly inserted replacement from its parent's immutable edit
  -- decision. Resolve that incoming link by company and action at every step.
  ancestor := current_action;
  loop
    if ancestor.id = any(visited) or
      (ancestor.run_id, ancestor.actor_id, ancestor.membership_id, ancestor.membership_updated_at,
        ancestor.effect, ancestor.obligation_id, ancestor.obligation_revision)
        is distinct from
      (current_action.run_id, current_action.actor_id, current_action.membership_id,
        current_action.membership_updated_at, current_action.effect, current_action.obligation_id,
        current_action.obligation_revision) then
      raise exception 'Agent decision lineage unavailable' using errcode = 'P0002';
    end if;
    visited := array_append(visited, ancestor.id);
    perform opencharter_private.require_agent_action_evidence(
      p_company_id, ancestor.evidence_document_id, ancestor.evidence_document_version_id
    );

    select d.* into edit from opencharter_private.agent_action_decisions as d
    where d.company_id = p_company_id and d.replacement_action_id = ancestor.id;
    exit when not found;

    select a.* into parent_action
    from opencharter_private.agent_actions as a
    join opencharter_private.agent_action_reviews as r
      on r.company_id = a.company_id and r.action_id = a.id and r.id = edit.review_id
    where a.company_id = p_company_id and a.id = edit.action_id
      and edit.decision = 'edit' and edit.decided_at = ancestor.proposed_at
      and r.actor_id = edit.decided_by and r.reviewed_at >= a.proposed_at
      and edit.decided_at >= r.reviewed_at and edit.decided_at < a.expires_at
      and (a.evidence_document_id, a.evidence_document_version_id) is distinct from
        (ancestor.evidence_document_id, ancestor.evidence_document_version_id);
    if not found then
      raise exception 'Agent decision lineage unavailable' using errcode = 'P0002';
    end if;
    ancestor := parent_action;
  end loop;

  -- An edit's outcome names its immediate child even if that child has
  -- independently reached a terminal decision or expired.
  select d.* into strict edit
  from opencharter_private.agent_action_decisions as d
  where d.company_id = p_company_id and d.action_id = p_action_id and d.id = p_decision_id;
  if edit.replacement_action_id is not null then
    select a.* into replacement
    from opencharter_private.agent_actions as a
    where a.company_id = p_company_id and a.id = edit.replacement_action_id
      and edit.decision = 'edit' and a.proposed_at = edit.decided_at
      and (a.evidence_document_id, a.evidence_document_version_id) is distinct from
        (current_action.evidence_document_id, current_action.evidence_document_version_id)
      and (a.run_id, a.actor_id, a.membership_id, a.membership_updated_at,
        a.effect, a.obligation_id, a.obligation_revision) =
      (current_action.run_id, current_action.actor_id, current_action.membership_id,
        current_action.membership_updated_at, current_action.effect, current_action.obligation_id,
        current_action.obligation_revision);
    if not found then
      raise exception 'Agent decision lineage unavailable' using errcode = 'P0002';
    end if;
    perform opencharter_private.require_agent_action_evidence(
      p_company_id, replacement.evidence_document_id, replacement.evidence_document_version_id
    );
  end if;

  -- An unexpired, still-reviewable action has no job until a decision commits.
  -- A sibling queued or leased job still needs settlement even when its action
  -- was rejected, its approval expired or an execution committed.
  select exists (
    select 1 from opencharter_private.agent_jobs as j
    where j.company_id = p_company_id and j.run_id = p_run_id and j.id <> p_job_id
      and j.kind = 'action_resume' and j.status in ('queued', 'leased')
  ) or exists (
    select 1 from opencharter_private.agent_actions as a
    join public.obligations as o on o.company_id = a.company_id and o.id = a.obligation_id
    join public.documents as doc on doc.company_id = a.company_id and doc.id = a.evidence_document_id
    join public.document_versions as v on v.company_id = doc.company_id and v.document_id = doc.id
      and v.id = a.evidence_document_version_id
    where a.company_id = p_company_id and a.run_id = p_run_id and a.expires_at > clock_timestamp()
      and o.source_type = 'manual' and o.status = 'open' and o.revision = a.obligation_revision
      and doc.workspace_scope = 'compliance' and not doc.privileged
      and not exists (
        select 1 from opencharter_private.agent_action_decisions as d
        where d.company_id = a.company_id and d.action_id = a.id
      )
  ) into has_remaining_decision_work;

  resolved := public.resolve_agent_action_job(p_company_id, p_run_id, p_job_id, p_lease_token);
  if authority.expires_at <= clock_timestamp() then
    raise exception 'Agent decision lineage unavailable' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'decision', resolved,
    'actor_id', current_action.actor_id, 'membership_id', current_action.membership_id,
    'membership_updated_at', current_action.membership_updated_at, 'effect', current_action.effect,
    'obligation_id', current_action.obligation_id, 'obligation_revision', current_action.obligation_revision,
    'root', jsonb_build_object(
      'action_id', ancestor.id, 'request_id', ancestor.request_id,
      'evidence_document_id', ancestor.evidence_document_id,
      'evidence_document_version_id', ancestor.evidence_document_version_id,
      'proposed_at', ancestor.proposed_at, 'expires_at', ancestor.expires_at
    ),
    'evidence_document_id', current_action.evidence_document_id,
    'evidence_document_version_id', current_action.evidence_document_version_id,
    'has_remaining_decision_work', has_remaining_decision_work
  );
end;
$$;

revoke all on function public.read_agent_decision_lineage(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function public.read_agent_decision_lineage(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid)
to service_role;
