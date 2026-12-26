-- Retain the original owner's ID even after the ephemeral invocation is replaced.
-- Interactive reservations predate this binding and continue to store null.
alter table opencharter_private.agent_model_calls add column sweep_invocation_id uuid;

-- Both callers must acquire the company and run locks and verify authority
-- before using these private accounting routines.
create function opencharter_private.reserve_locked_agent_model_call(
  p_run opencharter_private.agent_runs, p_invocation_id uuid,
  p_call_id uuid, p_input_tokens bigint, p_output_tokens bigint, p_cost_usd_micros bigint,
  p_input_token_limit bigint, p_output_token_limit bigint, p_run_cost_limit_usd_micros bigint,
  p_monthly_ceiling_usd_micros bigint
)
returns table (
  company_id uuid, run_id uuid, call_id uuid, month_start date, reserved_at timestamptz,
  reserved_input_tokens bigint, reserved_output_tokens bigint, reserved_cost_usd_micros bigint,
  state text, created boolean
)
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  monthly opencharter_private.agent_model_months;
  saved opencharter_private.agent_model_calls;
  reserved_time timestamptz;
  budget_month date;
  inserted boolean := false;
begin
  if p_call_id is null
    or (p_input_tokens between 1 and 1000000000) is distinct from true
    or (p_output_tokens between 1 and 1000000000) is distinct from true
    or (p_cost_usd_micros between 1 and 1000000000000) is distinct from true
    or (p_input_token_limit between 1 and 1000000000) is distinct from true
    or (p_output_token_limit between 1 and 1000000000) is distinct from true
    or (p_run_cost_limit_usd_micros between 1 and 1000000000000) is distinct from true
    or (p_monthly_ceiling_usd_micros between p_run_cost_limit_usd_micros and 1000000000000)
      is distinct from true then
    raise exception 'Invalid agent budget reservation' using errcode = '22023';
  end if;

  select c.* into saved from opencharter_private.agent_model_calls as c
  where c.company_id = p_run.company_id and c.call_id = p_call_id;
  if found then
    select m.* into strict monthly from opencharter_private.agent_model_months as m
    where m.company_id = p_run.company_id and m.month_start = saved.month_start;
    if (saved.run_id, saved.reserved_input_tokens, saved.reserved_output_tokens, saved.reserved_cost_usd_micros,
        p_run.input_token_limit, p_run.output_token_limit, p_run.cost_limit_usd_micros, monthly.ceiling_usd_micros)
      is distinct from
       (p_run.id, p_input_tokens, p_output_tokens, p_cost_usd_micros,
        p_input_token_limit, p_output_token_limit, p_run_cost_limit_usd_micros, p_monthly_ceiling_usd_micros) then
      raise exception 'Conflicting agent model reservation' using errcode = '23505';
    end if;
  else
    if p_run.model_budget_halted then
      raise exception 'Agent model budget halted' using errcode = '42501';
    end if;
    if p_run.input_token_limit is not null
      and (p_run.input_token_limit, p_run.output_token_limit, p_run.cost_limit_usd_micros)
        is distinct from (p_input_token_limit, p_output_token_limit, p_run_cost_limit_usd_micros) then
      raise exception 'Conflicting agent run limits' using errcode = '22023';
    end if;
    if p_run.input_tokens + p_run.reserved_input_tokens + p_input_tokens > p_input_token_limit
      or p_run.output_tokens + p_run.reserved_output_tokens + p_output_tokens > p_output_token_limit
      or p_run.cost_usd_micros + p_run.reserved_cost_usd_micros + p_cost_usd_micros > p_run_cost_limit_usd_micros then
      raise exception 'Agent model run budget exhausted' using errcode = '22023';
    end if;

    reserved_time := clock_timestamp();
    budget_month := date_trunc('month', reserved_time at time zone 'UTC')::date;
    select m.* into monthly from opencharter_private.agent_model_months as m
    where m.company_id = p_run.company_id and m.month_start = budget_month;
    if not found then
      insert into opencharter_private.agent_model_months as m (company_id, month_start, ceiling_usd_micros)
      values (p_run.company_id, budget_month, p_monthly_ceiling_usd_micros)
      returning m.* into monthly;
    end if;
    if monthly.model_budget_halted then
      raise exception 'Agent model monthly budget halted' using errcode = '42501';
    end if;
    if monthly.ceiling_usd_micros <> p_monthly_ceiling_usd_micros then
      raise exception 'Conflicting agent company monthly ceiling' using errcode = '22023';
    end if;
    if monthly.accounted_usd_micros + p_cost_usd_micros > monthly.ceiling_usd_micros then
      raise exception 'Agent model monthly budget exhausted' using errcode = '22023';
    end if;

    update opencharter_private.agent_model_months as m
    set accounted_usd_micros = m.accounted_usd_micros + p_cost_usd_micros
    where m.company_id = p_run.company_id and m.month_start = budget_month;
    update opencharter_private.agent_runs as r
    set reserved_input_tokens = r.reserved_input_tokens + p_input_tokens,
        reserved_output_tokens = r.reserved_output_tokens + p_output_tokens,
        reserved_cost_usd_micros = r.reserved_cost_usd_micros + p_cost_usd_micros,
        input_token_limit = p_input_token_limit, output_token_limit = p_output_token_limit,
        cost_limit_usd_micros = p_run_cost_limit_usd_micros
    where r.company_id = p_run.company_id and r.id = p_run.id;
    insert into opencharter_private.agent_model_calls as c (
      company_id, run_id, call_id, month_start, reserved_at, sweep_invocation_id,
      reserved_input_tokens, reserved_output_tokens, reserved_cost_usd_micros
    ) values (
      p_run.company_id, p_run.id, p_call_id, budget_month, reserved_time, p_invocation_id,
      p_input_tokens, p_output_tokens, p_cost_usd_micros
    ) returning c.* into saved;
    inserted := true;
  end if;

  return query select saved.company_id, saved.run_id, saved.call_id, saved.month_start, saved.reserved_at,
    saved.reserved_input_tokens, saved.reserved_output_tokens, saved.reserved_cost_usd_micros,
    saved.state, inserted;
end;
$$;

create function opencharter_private.settle_locked_agent_model_call(
  p_company_id uuid, p_run_id uuid, p_invocation_id uuid,
  p_call_id uuid, p_outcome text, p_reported_input_tokens bigint, p_reported_output_tokens bigint,
  p_reported_cost_usd_micros bigint
)
returns table (
  company_id uuid, run_id uuid, call_id uuid, month_start date, settled_at timestamptz,
  charged_input_tokens bigint, charged_output_tokens bigint, charged_cost_usd_micros bigint, state text
)
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  saved opencharter_private.agent_model_calls;
  charge_input bigint;
  charge_output bigint;
  charge_cost bigint;
  apply_settlement boolean;
begin
  if p_call_id is null or p_outcome is null or p_outcome not in ('reported', 'uncertain', 'invalid')
    or num_nonnulls(p_reported_input_tokens, p_reported_output_tokens, p_reported_cost_usd_micros) <>
      (case when p_outcome = 'reported' then 3 else 0 end)
    or p_reported_input_tokens < 0 or p_reported_output_tokens < 0 or p_reported_cost_usd_micros < 0 then
    raise exception 'Invalid agent model settlement' using errcode = '22023';
  end if;

  select c.* into saved from opencharter_private.agent_model_calls as c
  where c.company_id = p_company_id and c.run_id = p_run_id and c.call_id = p_call_id;
  if not found then
    raise exception 'Agent model reservation unavailable' using errcode = '42501';
  end if;
  apply_settlement := saved.outcome is null;
  if apply_settlement then
    -- A later owner can recover receipts, but cannot reconcile an outstanding
    -- attempt after the original owner lost the provider exchange.
    if saved.sweep_invocation_id is distinct from p_invocation_id then
      raise exception 'Agent model reservation owner unavailable' using errcode = '42501';
    end if;
    update opencharter_private.agent_model_calls as c
    set outcome = p_outcome, settled_at = clock_timestamp(),
        reported_input_tokens = p_reported_input_tokens, reported_output_tokens = p_reported_output_tokens,
        reported_cost_usd_micros = p_reported_cost_usd_micros
    where c.company_id = p_company_id and c.run_id = p_run_id and c.call_id = p_call_id
    returning c.* into saved;
  elsif (saved.outcome, saved.reported_input_tokens, saved.reported_output_tokens, saved.reported_cost_usd_micros)
    is distinct from (p_outcome, p_reported_input_tokens, p_reported_output_tokens, p_reported_cost_usd_micros) then
    raise exception 'Conflicting agent model settlement' using errcode = '23505';
  end if;

  charge_input := case when saved.state = 'settled' then saved.reported_input_tokens else saved.reserved_input_tokens end;
  charge_output := case when saved.state = 'settled' then saved.reported_output_tokens else saved.reserved_output_tokens end;
  charge_cost := case when saved.state = 'settled' then saved.reported_cost_usd_micros else saved.reserved_cost_usd_micros end;
  if apply_settlement then
    update opencharter_private.agent_model_months as m
    set accounted_usd_micros = m.accounted_usd_micros - saved.reserved_cost_usd_micros + charge_cost,
        model_budget_halted = m.model_budget_halted or saved.state = 'halted'
    where m.company_id = p_company_id and m.month_start = saved.month_start;
    update opencharter_private.agent_runs as r
    set reserved_input_tokens = r.reserved_input_tokens - saved.reserved_input_tokens,
        reserved_output_tokens = r.reserved_output_tokens - saved.reserved_output_tokens,
        reserved_cost_usd_micros = r.reserved_cost_usd_micros - saved.reserved_cost_usd_micros,
        input_tokens = r.input_tokens + charge_input, output_tokens = r.output_tokens + charge_output,
        cost_usd_micros = r.cost_usd_micros + charge_cost,
        model_budget_halted = r.model_budget_halted or saved.state = 'halted'
    where r.company_id = p_company_id and r.id = p_run_id;
  end if;

  return query select saved.company_id, saved.run_id, saved.call_id, saved.month_start, saved.settled_at,
    charge_input, charge_output, charge_cost, saved.state;
end;
$$;

create or replace function public.reserve_agent_model_call(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb, p_call_id uuid,
  p_input_tokens bigint, p_output_tokens bigint, p_cost_usd_micros bigint,
  p_input_token_limit bigint, p_output_token_limit bigint, p_run_cost_limit_usd_micros bigint,
  p_monthly_ceiling_usd_micros bigint
)
returns table (
  company_id uuid, run_id uuid, call_id uuid, month_start date, reserved_at timestamptz,
  reserved_input_tokens bigint, reserved_output_tokens bigint, reserved_cost_usd_micros bigint,
  state text, created boolean
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  run opencharter_private.agent_runs;
begin
  run := opencharter_private.require_agent_budget_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims
  );
  return query select * from opencharter_private.reserve_locked_agent_model_call(
    run, null, p_call_id, p_input_tokens, p_output_tokens, p_cost_usd_micros,
    p_input_token_limit, p_output_token_limit, p_run_cost_limit_usd_micros, p_monthly_ceiling_usd_micros
  );
end;
$$;

create or replace function public.settle_agent_model_call(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb, p_call_id uuid,
  p_outcome text, p_reported_input_tokens bigint, p_reported_output_tokens bigint,
  p_reported_cost_usd_micros bigint
)
returns table (
  company_id uuid, run_id uuid, call_id uuid, month_start date, settled_at timestamptz,
  charged_input_tokens bigint, charged_output_tokens bigint, charged_cost_usd_micros bigint, state text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform opencharter_private.require_agent_budget_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims
  );
  return query select * from opencharter_private.settle_locked_agent_model_call(
    p_company_id, p_run_id, null, p_call_id, p_outcome,
    p_reported_input_tokens, p_reported_output_tokens, p_reported_cost_usd_micros
  );
end;
$$;

-- Match the immutable job binding before waiting on the shared T10 company
-- lock. The invocation lock then checks the live job and derives the grant
-- and enrollment from the run in company, membership, account, schedule,
-- run, job order. Keep all locks through the budget update.
create function opencharter_private.lock_sweep_model_budget(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_invocation_id uuid, p_fence uuid
)
returns timestamptz
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  owned opencharter_private.agent_run_invocations;
begin
  perform opencharter_private.require_agent_job_worker();
  perform 1 from public.companies as c
  where c.id = p_company_id and exists (
    select 1 from opencharter_private.agent_jobs as j
    where j.company_id = c.id and j.run_id = p_run_id and j.id = p_job_id
      and j.kind in ('record_integrity_sweep', 'compliance_sweep')
  )
  for no key update of c;
  if not found then
    raise exception 'Sweep model budget authority unavailable' using errcode = 'P0002';
  end if;

  owned := opencharter_private.lock_agent_invocation(
    p_company_id, p_run_id, p_invocation_id, p_fence, null, p_job_id, p_lease_token
  );
  return owned.expires_at;
end;
$$;

create function public.reserve_sweep_model_call(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_invocation_id uuid, p_fence uuid,
  p_call_id uuid, p_input_tokens bigint, p_output_tokens bigint, p_cost_usd_micros bigint,
  p_input_token_limit bigint, p_output_token_limit bigint, p_run_cost_limit_usd_micros bigint,
  p_monthly_ceiling_usd_micros bigint
)
returns table (
  company_id uuid, run_id uuid, call_id uuid, month_start date, reserved_at timestamptz,
  reserved_input_tokens bigint, reserved_output_tokens bigint, reserved_cost_usd_micros bigint,
  state text, created boolean
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  expires_at timestamptz;
  run opencharter_private.agent_runs;
begin
  expires_at := opencharter_private.lock_sweep_model_budget(
    p_company_id, p_run_id, p_job_id, p_lease_token, p_invocation_id, p_fence
  );
  select r.* into strict run from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = p_run_id;

  return query select * from opencharter_private.reserve_locked_agent_model_call(
    run, p_invocation_id, p_call_id, p_input_tokens, p_output_tokens, p_cost_usd_micros,
    p_input_token_limit, p_output_token_limit, p_run_cost_limit_usd_micros, p_monthly_ceiling_usd_micros
  );
  if expires_at <= clock_timestamp() then
    raise exception 'Sweep model budget authority unavailable' using errcode = 'P0002';
  end if;
end;
$$;

create function public.settle_sweep_model_call(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_invocation_id uuid, p_fence uuid,
  p_call_id uuid, p_outcome text, p_reported_input_tokens bigint, p_reported_output_tokens bigint,
  p_reported_cost_usd_micros bigint
)
returns table (
  company_id uuid, run_id uuid, call_id uuid, month_start date, settled_at timestamptz,
  charged_input_tokens bigint, charged_output_tokens bigint, charged_cost_usd_micros bigint, state text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  expires_at timestamptz;
begin
  expires_at := opencharter_private.lock_sweep_model_budget(
    p_company_id, p_run_id, p_job_id, p_lease_token, p_invocation_id, p_fence
  );
  return query select * from opencharter_private.settle_locked_agent_model_call(
    p_company_id, p_run_id, p_invocation_id, p_call_id, p_outcome,
    p_reported_input_tokens, p_reported_output_tokens, p_reported_cost_usd_micros
  );
  if expires_at <= clock_timestamp() then
    raise exception 'Sweep model budget authority unavailable' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function
  opencharter_private.lock_sweep_model_budget(uuid, uuid, uuid, uuid, uuid, uuid),
  opencharter_private.reserve_locked_agent_model_call(
    opencharter_private.agent_runs, uuid, uuid, bigint, bigint, bigint, bigint, bigint, bigint, bigint
  ),
  opencharter_private.settle_locked_agent_model_call(uuid, uuid, uuid, uuid, text, bigint, bigint, bigint),
  public.reserve_sweep_model_call(uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, bigint, bigint, bigint, bigint, bigint, bigint),
  public.settle_sweep_model_call(uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, bigint, bigint, bigint)
from public, anon, authenticated, service_role;

grant execute on function
  public.reserve_sweep_model_call(uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, bigint, bigint, bigint, bigint, bigint, bigint),
  public.settle_sweep_model_call(uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, bigint, bigint, bigint)
to service_role;
