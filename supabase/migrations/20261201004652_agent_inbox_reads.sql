-- Bound the inbox to a tenant's active proposal window and stable cursor.
create index agent_actions_inbox_order
  on opencharter_private.agent_actions (company_id, proposed_at desc, id desc);

create function public.list_pending_agent_actions(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_limit integer default 25, p_before_proposed_at timestamptz default null,
  p_before_action_id uuid default null
)
returns table (
  company_id uuid, action_id uuid, run_id uuid, actor_id uuid, effect text,
  obligation_id uuid, obligation_revision integer, evidence_document_id uuid,
  evidence_document_version_id uuid, proposed_at timestamptz, expires_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  checked_at timestamptz;
begin
  perform opencharter_private.require_agent_action_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at
  );
  if p_limit is null or p_limit not between 1 and 50
    or (p_before_proposed_at is null) <> (p_before_action_id is null)
    or (p_before_proposed_at is not null and not isfinite(p_before_proposed_at)) then
    raise exception 'Invalid agent action inbox page' using errcode = '22023';
  end if;

  checked_at := clock_timestamp();
  -- Match T14's review eligibility in one snapshot without taking action locks.
  -- The 24-hour lower bound uses the immutable duration of an action for the index scan.
  return query
  select a.company_id, a.id, a.run_id, a.actor_id, a.effect, a.obligation_id,
    a.obligation_revision, a.evidence_document_id, a.evidence_document_version_id,
    a.proposed_at, a.expires_at
  from opencharter_private.agent_actions as a
  join opencharter_private.agent_runs as r on r.company_id = a.company_id and r.id = a.run_id
  join public.obligations as o on o.company_id = a.company_id and o.id = a.obligation_id
  join public.documents as d on d.company_id = a.company_id and d.id = a.evidence_document_id
  join public.document_versions as v on v.company_id = d.company_id and v.document_id = d.id
    and v.id = a.evidence_document_version_id
  where a.company_id = p_company_id
    and a.proposed_at > checked_at - interval '24 hours' and a.proposed_at <= checked_at
    and a.expires_at > checked_at
    and (p_before_proposed_at is null or (a.proposed_at, a.id) < (p_before_proposed_at, p_before_action_id))
    and r.status in ('queued', 'running', 'succeeded')
    and o.source_type = 'manual' and o.status = 'open' and o.revision = a.obligation_revision
    and d.workspace_scope = 'compliance' and not d.privileged
    and not exists (
      select 1 from opencharter_private.agent_action_decisions as decision
      where decision.company_id = a.company_id and decision.action_id = a.id
    )
  order by a.proposed_at desc, a.id desc
  limit p_limit;

  -- Account and grant locks are still held. Recheck time-bound authority before returning.
  perform opencharter_private.require_agent_action_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at
  );
end;
$$;

create function public.read_agent_action_outcome(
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
  reviewer_session uuid := opencharter_private.require_agent_action_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at
  );
  outcome jsonb;
begin
  if p_action_id is null or p_review_id is null then
    raise exception 'Exact agent action review required' using errcode = '22023';
  end if;

  -- Read the immutable review, decision and execution in the same snapshot as
  -- the current run, obligation and evidence. Snapshot visibility identifies
  -- committed records. The clock only determines whether the action has expired.
  -- The execution's foreign key binds it to the one decision for this action.
  select jsonb_build_object(
    'company_id', a.company_id, 'action_id', a.id, 'review_id', r.id,
    'reviewer_id', r.actor_id, 'reviewed_at', r.reviewed_at, 'expires_at', a.expires_at,
    'decision_id', d.id, 'decided_by', d.decided_by, 'decision', d.decision, 'decided_at', d.decided_at,
    'replacement_action_id', (
      select replacement.id from opencharter_private.agent_actions as replacement
      join public.documents as document
        on document.company_id = replacement.company_id and document.id = replacement.evidence_document_id
      join public.document_versions as version
        on version.company_id = document.company_id and version.document_id = document.id
        and version.id = replacement.evidence_document_version_id
      where replacement.company_id = a.company_id and replacement.id = d.replacement_action_id
        and document.workspace_scope = 'compliance' and not document.privileged
    ),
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
  ) into outcome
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
  return outcome;
end;
$$;

revoke all on function
  public.list_pending_agent_actions(uuid, uuid, uuid, timestamptz, integer, timestamptz, uuid),
  public.read_agent_action_outcome(uuid, uuid, uuid, timestamptz, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

grant execute on function
  public.list_pending_agent_actions(uuid, uuid, uuid, timestamptz, integer, timestamptz, uuid),
  public.read_agent_action_outcome(uuid, uuid, uuid, timestamptz, uuid, uuid, uuid)
  to authenticated;
