-- A decision and its continuation become visible in the same transaction.
create function opencharter_private.queue_agent_action_decision()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  -- T14 already holds the obligation and evidence locks. Persist the immutable
  -- link here and leave current run and grant checks to claim and execution so
  -- this producer does not acquire the queue's earlier authority locks.
  insert into opencharter_private.agent_jobs (company_id, run_id, kind, decision_id)
  select a.company_id, a.run_id, 'action_resume', new.id
  from opencharter_private.agent_actions as a
  where a.company_id = new.company_id and a.id = new.action_id
  on conflict on constraint agent_jobs_dedupe do nothing;
  return null;
end;
$$;

create trigger agent_action_decisions_queue_job
  after insert on opencharter_private.agent_action_decisions
  for each row execute function opencharter_private.queue_agent_action_decision();

-- Discover decisions committed before this migration, including settled effects.
insert into opencharter_private.agent_jobs (company_id, run_id, kind, decision_id)
select a.company_id, a.run_id, 'action_resume', d.id
from opencharter_private.agent_action_decisions as d
join opencharter_private.agent_actions as a on a.company_id = d.company_id and a.id = d.action_id
on conflict on constraint agent_jobs_dedupe do nothing;

create function public.resolve_agent_action_job(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  job opencharter_private.agent_jobs;
  resolved jsonb;
begin
  job := opencharter_private.lock_agent_job_lease(p_company_id, p_run_id, p_job_id, p_lease_token);
  if job.kind <> 'action_resume' then
    raise exception 'Agent action continuation unavailable' using errcode = 'P0002';
  end if;

  -- The lease already locks the originating run and both exact grants and
  -- accounts. Read only the decision attached to this job and its exact review.
  select jsonb_build_object(
    'company_id', a.company_id, 'run_id', a.run_id, 'job_id', job.id,
    'action_id', a.id, 'decision_id', d.id, 'review_id', r.id, 'decided_by', d.decided_by,
    'replacement_action_id', d.replacement_action_id, 'execution_id', e.id,
    'status', case
      when d.decision = 'reject' then 'rejected'
      when d.decision = 'edit' then 'edited'
      when e.id is not null then 'executed'
      when a.expires_at <= clock_timestamp() then 'expired'
      else 'approved'
    end
  ) into resolved
  from opencharter_private.agent_action_decisions as d
  join opencharter_private.agent_actions as a on a.company_id = d.company_id and a.id = d.action_id
  join opencharter_private.agent_action_reviews as r
    on r.company_id = d.company_id and r.action_id = d.action_id and r.id = d.review_id
  left join opencharter_private.agent_action_executions as e
    on e.company_id = d.company_id and e.action_id = d.action_id
  where d.company_id = p_company_id and d.id = job.decision_id
    and a.run_id = p_run_id and a.effect = 'close_obligation'
    and r.actor_id = d.decided_by and r.reviewed_at >= a.proposed_at
    and d.decided_at >= r.reviewed_at and d.decided_at < a.expires_at;

  if not found then
    raise exception 'Agent action continuation unavailable' using errcode = 'P0002';
  end if;
  if job.lease_expires_at <= clock_timestamp() then
    raise exception 'Agent job lease unavailable' using errcode = 'P0002';
  end if;
  return resolved;
end;
$$;

create function public.execute_agent_action_job(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_action_id uuid, p_decision_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  resolved jsonb;
  receipt jsonb;
begin
  resolved := public.resolve_agent_action_job(p_company_id, p_run_id, p_job_id, p_lease_token);
  if (resolved ->> 'action_id')::uuid is distinct from p_action_id
    or (resolved ->> 'decision_id')::uuid is distinct from p_decision_id
    or (resolved ->> 'status') not in ('approved', 'executed') then
    raise exception 'Agent action continuation unavailable' using errcode = 'P0002';
  end if;

  receipt := public.execute_obligation_closure(p_company_id, p_run_id, p_action_id, p_decision_id);

  -- T15 can wait on the obligation, evidence or writes. Check the fence after
  -- it returns and raise in the same transaction to roll back any stale effect.
  perform opencharter_private.lock_agent_job_lease(p_company_id, p_run_id, p_job_id, p_lease_token);
  return receipt;
end;
$$;

revoke all on function
  opencharter_private.queue_agent_action_decision(),
  public.resolve_agent_action_job(uuid, uuid, uuid, uuid),
  public.execute_agent_action_job(uuid, uuid, uuid, uuid, uuid, uuid),
  public.execute_obligation_closure(uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

grant execute on function
  public.resolve_agent_action_job(uuid, uuid, uuid, uuid),
  public.execute_agent_action_job(uuid, uuid, uuid, uuid, uuid, uuid)
  to service_role;
