-- Record the execution against the one immutable decision for the action.
-- The obligation key also prevents a second approval from closing the same occurrence.
create table opencharter_private.agent_action_executions (
  company_id uuid not null,
  action_id uuid not null,
  id uuid not null default gen_random_uuid(),
  obligation_id uuid not null,
  executed_at timestamptz not null check (isfinite(executed_at)),
  primary key (company_id, action_id),
  unique (company_id, id),
  unique (company_id, obligation_id),
  foreign key (company_id, action_id)
    references opencharter_private.agent_action_decisions (company_id, action_id),
  foreign key (company_id, obligation_id) references public.obligations (company_id, id)
);

alter table opencharter_private.agent_action_executions enable row level security;
revoke all on opencharter_private.agent_action_executions from public, anon, authenticated, service_role;

create policy agent_action_executions_read on opencharter_private.agent_action_executions
  for select using (false);
create policy agent_action_executions_create on opencharter_private.agent_action_executions
  for insert with check (false);
create policy agent_action_executions_change on opencharter_private.agent_action_executions
  for update using (false) with check (false);
create policy agent_action_executions_remove on opencharter_private.agent_action_executions
  for delete using (false);

create trigger agent_action_executions_keep_history
  before update or delete on opencharter_private.agent_action_executions
  for each row execute function opencharter_private.reject_history_mutation();
create trigger agent_action_executions_keep_history_on_truncate
  before truncate on opencharter_private.agent_action_executions
  for each statement execute function opencharter_private.reject_history_mutation();

create or replace function opencharter_private.append_obligation_event()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  event_kind text;
  previous_state jsonb;
  evidence jsonb;
begin
  if current_setting('role', true) = 'service_role' then
    -- Use the exact execution written by the worker RPC in this transaction.
    -- Worker JWT claims supply no authority or history attribution.
    select d.decided_by into actor
    from opencharter_private.agent_action_executions as e
    join opencharter_private.agent_actions as a
      on a.company_id = e.company_id and a.id = e.action_id
    join opencharter_private.agent_action_decisions as d
      on d.company_id = e.company_id and d.action_id = e.action_id
    where tg_op = 'UPDATE' and new.status = 'completed'
      and e.company_id = new.company_id and e.obligation_id = new.id
      and a.obligation_id = new.id and a.obligation_revision = old.revision
      and new.revision = old.revision + 1 and e.executed_at = new.completed_at
      and a.evidence_document_id = new.evidence_document_id
      and a.evidence_document_version_id = new.evidence_document_version_id
      and d.decision = 'approve' and d.decided_by = new.completed_by;
  end if;
  if actor is null then
    raise exception 'Compliance workspace access required' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    event_kind := 'compliance.obligation.created';
  else
    previous_state := opencharter_private.obligation_state(old);
    event_kind := 'compliance.obligation.updated';
    if new.status = 'completed' then
      event_kind := 'compliance.obligation.completed';
      evidence := jsonb_build_object('document_id', new.evidence_document_id,
        'document_version_id', new.evidence_document_version_id);
    end if;
  end if;

  insert into public.events (company_id, kind, workspace_scope, privileged, payload, created_at, updated_at, created_by)
  values (new.company_id, event_kind, 'compliance', false,
    jsonb_build_object('record_type', 'obligation', 'record_id', new.id, 'source', evidence,
      'before', previous_state, 'after', opencharter_private.obligation_state(new)),
    new.updated_at, new.updated_at, actor);
  if not found then raise exception 'Obligation history unavailable'; end if;
  return null;
end;
$$;

create function public.execute_obligation_closure(
  p_company_id uuid, p_run_id uuid, p_action_id uuid, p_decision_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  proposal opencharter_private.agent_actions;
  approval opencharter_private.agent_action_decisions;
  reviewed opencharter_private.agent_action_reviews;
  saved opencharter_private.agent_action_executions;
  target public.obligations;
  run_status text;
  party_count integer;
  grant_count integer;
  account_count integer;
  checked_at timestamptz;
  closed_at timestamptz;
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception 'Obligation closure requires worker access' using errcode = '42501';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Obligation closure requires read committed isolation' using errcode = '25000';
  end if;

  -- The proposal, decision and review are immutable. Resolve the exact approval
  -- and its original authority before locking the mutable records.
  select a.* into proposal from opencharter_private.agent_actions as a
  where a.company_id = p_company_id and a.id = p_action_id and a.run_id = p_run_id
    and a.effect = 'close_obligation';
  select d.* into approval from opencharter_private.agent_action_decisions as d
  where d.company_id = p_company_id and d.action_id = proposal.id
    and d.id = p_decision_id and d.decision = 'approve';
  select r.* into reviewed from opencharter_private.agent_action_reviews as r
  where r.company_id = p_company_id and r.action_id = proposal.id and r.id = approval.review_id
    and r.actor_id = approval.decided_by and r.reviewed_at >= proposal.proposed_at
    and approval.decided_at >= r.reviewed_at and approval.decided_at < proposal.expires_at;
  if not found then
    raise exception 'Exact closure approval unavailable' using errcode = 'P0002';
  end if;

  -- Match the company-first order used by grant mutations and run history.
  -- Keep both exact grants and accounts stable through the effect.
  perform 1 from public.companies as c where c.id = p_company_id for key share;
  party_count := case when proposal.actor_id = reviewed.actor_id then 1 else 2 end;
  perform 1 from public.memberships as m
  where m.company_id = p_company_id and m.user_id in (proposal.actor_id, reviewed.actor_id)
    and (m.user_id <> proposal.actor_id or (
      m.id = proposal.membership_id and m.updated_at = proposal.membership_updated_at
      and m.role in ('admin', 'member', 'finance')
      and 'compliance' = any (opencharter_private.allowed_workspace_scopes(m.role))
      and (m.role = 'admin' or 'compliance' = any (m.workspace_scopes))
    ))
    and (m.user_id <> reviewed.actor_id or (
      m.id = reviewed.membership_id and m.updated_at = reviewed.membership_updated_at and m.role = 'admin'
    ))
  order by m.user_id for share of m;
  get diagnostics grant_count = row_count;

  perform 1 from auth.users as u
  where u.id in (proposal.actor_id, reviewed.actor_id) and u.email_confirmed_at is not null
    and u.is_anonymous is false and u.deleted_at is null
  order by u.id for share of u;
  get diagnostics account_count = row_count;

  -- Each execution of this action takes the same run lock. Read the receipt in
  -- a new statement after any wait, before checking the mutable prerequisites.
  select r.status into run_status from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = p_run_id and r.actor_id = proposal.actor_id
    and r.membership_id = proposal.membership_id and r.membership_updated_at = proposal.membership_updated_at
    and r.workspace_scope = 'compliance' and r.run_kind = 'interactive' and r.task = 'compliance_close'
  for no key update of r;
  if not found then
    raise exception 'Closure run unavailable' using errcode = 'P0002';
  end if;

  select e.* into saved from opencharter_private.agent_action_executions as e
  where e.company_id = p_company_id and e.action_id = proposal.id;
  if not found then
    if grant_count <> party_count or account_count <> party_count
      or run_status not in ('queued', 'running', 'succeeded') then
      raise exception 'Closure authority unavailable' using errcode = '42501';
    end if;

    target := opencharter_private.lock_open_obligation(
      p_company_id, proposal.obligation_id, proposal.obligation_revision
    );
    if target.source_type <> 'manual' then
      raise exception 'Open manual obligation unavailable' using errcode = 'P0002';
    end if;

    perform opencharter_private.require_agent_action_evidence(
      p_company_id, proposal.evidence_document_id, proposal.evidence_document_version_id
    );
    checked_at := clock_timestamp();
    closed_at := greatest(checked_at, target.updated_at + interval '1 microsecond');
    if checked_at < approval.decided_at or closed_at >= proposal.expires_at or exists (
      select 1 from auth.users as u
      where u.id in (proposal.actor_id, reviewed.actor_id) and u.banned_until > checked_at
    ) then
      raise exception 'Closure approval or account unavailable' using errcode = '42501';
    end if;

    insert into opencharter_private.agent_action_executions (company_id, action_id, obligation_id, executed_at)
    values (p_company_id, proposal.id, target.id, closed_at)
    returning * into strict saved;

    update public.obligations
    set status = 'completed', evidence_document_id = proposal.evidence_document_id,
      evidence_document_version_id = proposal.evidence_document_version_id,
      completed_by = approval.decided_by, completed_at = closed_at,
      updated_at = closed_at, revision = revision + 1
    where company_id = p_company_id and id = target.id;
    if not found then
      raise exception 'Obligation closure unavailable';
    end if;

    insert into public.audit_log (company_id, action, resource_type, resource_id, details,
      created_at, updated_at, created_by)
    values (p_company_id, 'agent.action.execute', 'agent_action', proposal.id,
      jsonb_build_object('execution_id', saved.id, 'decision_id', approval.id,
        'run_id', proposal.run_id, 'obligation_id', target.id),
      closed_at, closed_at, approval.decided_by);
    if not found then
      raise exception 'Obligation closure audit unavailable';
    end if;
  end if;

  return jsonb_build_object(
    'company_id', saved.company_id, 'execution_id', saved.id, 'action_id', saved.action_id,
    'run_id', proposal.run_id, 'decision_id', approval.id, 'obligation_id', saved.obligation_id,
    'obligation_revision', proposal.obligation_revision + 1,
    'evidence_document_id', proposal.evidence_document_id,
    'evidence_document_version_id', proposal.evidence_document_version_id,
    'completed_by', approval.decided_by, 'executed_at', saved.executed_at
  );
end;
$$;

revoke all on function public.execute_obligation_closure(uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.execute_obligation_closure(uuid, uuid, uuid, uuid) to service_role;
