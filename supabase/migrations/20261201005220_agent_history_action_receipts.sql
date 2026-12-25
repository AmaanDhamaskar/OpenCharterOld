-- Verify one registered closure and its committed replacement receipts for the original proposer.
create function public.read_agent_history_action_receipts(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_run_id uuid, p_request_id uuid, p_action_id uuid, p_obligation_id uuid, p_obligation_revision integer,
  p_evidence_document_id uuid, p_evidence_document_version_id uuid, p_verified_claims jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  target opencharter_private.agent_runs;
  receipts jsonb;
  complete boolean;
begin
  perform opencharter_private.require_agent_job_worker();
  target := opencharter_private.lock_agent_history_binding(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at,
    'compliance', 'compliance_close', p_run_id, p_verified_claims, false
  );
  if target.request_id is distinct from p_request_id then
    raise exception 'Agent history closure unavailable' using errcode = '42501';
  end if;

  -- Use one snapshot for the entire chain. T14 can commit a decision while
  -- the T105 run share lock is held. A fresh statement per step could mix
  -- snapshots of its edit links, independent decisions and jobs.
  with recursive lineage as (
    select a.*, 1 as depth
    from opencharter_private.agent_actions as a
    where a.company_id = target.company_id and a.run_id = target.id
      and a.id = p_action_id and a.request_id = target.request_id
      and a.actor_id = target.actor_id and a.membership_id = target.membership_id
      and a.membership_updated_at = target.membership_updated_at and a.effect = 'close_obligation'
      and a.obligation_id = p_obligation_id and a.obligation_revision = p_obligation_revision
      and a.evidence_document_id = p_evidence_document_id
      and a.evidence_document_version_id = p_evidence_document_version_id
      and not exists (
        select 1 from opencharter_private.agent_action_decisions as incoming
        where incoming.company_id = a.company_id and incoming.replacement_action_id = a.id
      )
    union all
    select child.*, parent.depth + 1
    from lineage as parent
    join opencharter_private.agent_action_decisions as edit
      on edit.company_id = parent.company_id and edit.action_id = parent.id
      and edit.decision = 'edit'
    join opencharter_private.agent_actions as child
      on child.company_id = parent.company_id and child.id = edit.replacement_action_id
      and child.proposed_at = edit.decided_at and child.request_id <> target.request_id
      and (child.run_id, child.actor_id, child.membership_id, child.membership_updated_at,
        child.effect, child.obligation_id, child.obligation_revision)
        = (parent.run_id, parent.actor_id, parent.membership_id, parent.membership_updated_at,
        parent.effect, parent.obligation_id, parent.obligation_revision)
      and (child.evidence_document_id, child.evidence_document_version_id) is distinct from
        (parent.evidence_document_id, parent.evidence_document_version_id)
    where parent.depth < 32
  ), checked as materialized (
    select clock_timestamp() as checked_at
  )
  select jsonb_agg(jsonb_build_object(
    'action_id', a.id, 'effect', a.effect, 'obligation_id', a.obligation_id,
    'obligation_revision', a.obligation_revision, 'evidence_document_id', a.evidence_document_id,
    'evidence_document_version_id', a.evidence_document_version_id,
    'proposed_at', a.proposed_at, 'expires_at', a.expires_at,
    'status', case
      when e.id is not null then 'executed'
      when d.decision = 'reject' then 'rejected'
      when d.decision = 'edit' then 'edited'
      when j.status = 'cancelled' or target.status = 'cancelled' then 'cancelled'
      when a.expires_at <= checked.checked_at then 'expired'
      when target.status not in ('queued', 'running', 'succeeded')
        or o.status <> 'open' or o.revision <> a.obligation_revision then 'unavailable'
      when d.decision = 'approve' then 'approved'
      else 'pending'
    end,
    'review_id', r.id, 'reviewed_at', r.reviewed_at, 'decision_id', d.id,
    'decision', d.decision, 'decided_at', d.decided_at, 'decided_by', d.decided_by,
    'replacement_action_id', d.replacement_action_id, 'job_id', j.id, 'job_status', j.status,
    'execution_id', e.id, 'executed_at', e.executed_at,
    'executed_obligation_revision', case when e.id is not null then o.revision end
  ) order by a.depth),
    count(*) = (select count(*) from lineage) and
      count(*) filter (where d.replacement_action_id is null) = 1
  into receipts, complete
  from lineage as a
  cross join checked
  join public.obligations as o on o.company_id = a.company_id and o.id = a.obligation_id
    and o.source_type = 'manual' and o.revision >= a.obligation_revision
  join public.documents as doc on doc.company_id = a.company_id and doc.id = a.evidence_document_id
    and doc.workspace_scope = 'compliance' and not doc.privileged
  join public.document_versions as v on v.company_id = doc.company_id and v.document_id = doc.id
    and v.id = a.evidence_document_version_id
  left join opencharter_private.agent_action_decisions as d on d.company_id = a.company_id and d.action_id = a.id
  left join opencharter_private.agent_action_reviews as r on r.company_id = d.company_id and r.action_id = d.action_id
    and r.id = d.review_id
  left join opencharter_private.agent_jobs as j on j.company_id = d.company_id and j.decision_id = d.id
    and j.run_id = a.run_id and j.kind = 'action_resume'
  left join opencharter_private.agent_action_executions as e on e.company_id = a.company_id and e.action_id = a.id
  where a.proposed_at <= checked.checked_at
    and (d.id is null or (
      j.id is not null and r.actor_id = d.decided_by and r.reviewed_at >= a.proposed_at
      and d.decided_at >= r.reviewed_at and d.decided_at < a.expires_at and d.decided_at <= checked.checked_at
    ))
    and (e.id is null or (
      d.decision = 'approve' and e.obligation_id = a.obligation_id
      and e.executed_at >= d.decided_at and e.executed_at < a.expires_at
      and o.status = 'completed' and o.revision::bigint = a.obligation_revision::bigint + 1
      and (o.evidence_document_id, o.evidence_document_version_id, o.completed_by, o.completed_at)
        = (a.evidence_document_id, a.evidence_document_version_id, d.decided_by, e.executed_at)
    ));

  -- A filtered step, absent root or edit with an unresolved child must
  -- withhold the entire receipt, including when the chain crosses the limit.
  if not complete then
    raise exception 'Agent history closure unavailable' using errcode = '42501';
  end if;

  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at,
    'compliance', 'compliance_close', p_verified_claims, false
  );
  return jsonb_build_object(
    'company_id', target.company_id, 'run_id', target.id, 'request_id', target.request_id,
    'actions', receipts
  );
end;
$$;

revoke all on function public.read_agent_history_action_receipts(
  uuid, uuid, uuid, timestamptz, uuid, uuid, uuid, uuid, integer, uuid, uuid, jsonb
) from public, anon, authenticated, service_role;

grant execute on function public.read_agent_history_action_receipts(
  uuid, uuid, uuid, timestamptz, uuid, uuid, uuid, uuid, integer, uuid, uuid, jsonb
) to service_role;
