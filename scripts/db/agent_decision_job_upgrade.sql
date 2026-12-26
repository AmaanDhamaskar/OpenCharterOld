-- Verify a real upgrade from the committed T16 history in the runner's rollback transaction.
create function pg_temp.verify_agent_decision_job_upgrade(p_prior_receipt jsonb)
returns void language plpgsql as $$
declare
  tenant constant uuid := md5('tenant')::uuid;
  executed_case action_race.cases;
  executed_job_id uuid;
  claim jsonb;
  lease_token uuid;
  resolved jsonb;
  replayed_receipt jsonb;
begin
  if (select count(*) from opencharter_private.agent_jobs as j where j.company_id = tenant) <> 5
    or (select count(*) from action_race.cases as c
      join opencharter_private.agent_jobs as j
        on j.company_id = c.company_id and j.run_id = c.run_id
        and j.decision_id = c.decision_id and j.kind = 'action_resume'
      where c.company_id = tenant) <> 5 then
    raise exception 'Each pre-upgrade decision must have one job for its original run';
  end if;

  select c.* into strict executed_case from action_race.cases as c
  where c.company_id = tenant and c.name = 'repeat';
  select j.id into strict executed_job_id from opencharter_private.agent_jobs as j
  where j.company_id = tenant and j.run_id = executed_case.run_id
    and j.decision_id = executed_case.decision_id and j.kind = 'action_resume';

  set local role service_role;
  -- Claims have queue order. Settle any earlier fixtures through the normal worker RPC.
  loop
    claim := public.claim_agent_job(tenant);
    if claim is null then
      raise exception 'The backfilled execution job must be claimable';
    end if;
    lease_token := (claim ->> 'lease_token')::uuid;
    exit when (claim ->> 'job_id')::uuid = executed_job_id;
    perform public.finish_agent_job(tenant, (claim ->> 'run_id')::uuid,
      (claim ->> 'job_id')::uuid, lease_token, 'complete');
  end loop;

  resolved := public.resolve_agent_action_job(tenant, executed_case.run_id, executed_job_id, lease_token);
  if (resolved @> jsonb_build_object('status', 'executed', 'company_id', tenant,
    'run_id', executed_case.run_id, 'job_id', executed_job_id, 'action_id', executed_case.action_id,
    'decision_id', executed_case.decision_id, 'review_id', executed_case.review_id,
    'execution_id', p_prior_receipt -> 'execution_id')) is distinct from true then
    raise exception 'The backfilled job must resolve the original execution';
  end if;
  replayed_receipt := public.execute_agent_action_job(tenant, executed_case.run_id, executed_job_id,
    lease_token, executed_case.action_id, executed_case.decision_id);
  reset role;

  if replayed_receipt is distinct from p_prior_receipt then
    raise exception 'The backfilled job must replay the original T15 receipt';
  end if;
  -- Check the effect inside the upgrade transaction, before the runner rolls it back.
  if (select count(*) from opencharter_private.agent_action_executions as e where e.company_id = tenant) <> 1
    or (select count(*) from public.events as e
      where e.company_id = tenant and e.kind = 'compliance.obligation.completed') <> 2
    or (select count(*) from public.audit_log as a
      where a.company_id = tenant and a.action = 'agent.action.execute') <> 1
    or not exists (
      select 1 from public.obligations as o
      where o.company_id = tenant and o.id = executed_case.obligation_id
        and o.status = 'completed' and o.revision = 2
    ) then
    raise exception 'Replaying the backfilled job must leave the committed effect unchanged';
  end if;
end;
$$;

select pg_temp.verify_agent_decision_job_upgrade(:'receipt'::jsonb);
