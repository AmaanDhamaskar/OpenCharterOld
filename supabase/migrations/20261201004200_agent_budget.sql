-- Established run counters record settled charges and never decrease. Track
-- outstanding reservations separately so settlement can release unused capacity.
alter table opencharter_private.agent_runs
  add column reserved_input_tokens bigint not null default 0 check (reserved_input_tokens >= 0),
  add column reserved_output_tokens bigint not null default 0 check (reserved_output_tokens >= 0),
  add column reserved_cost_usd_micros bigint not null default 0 check (reserved_cost_usd_micros >= 0),
  add column input_token_limit bigint check (input_token_limit between 1 and 1000000000),
  add column output_token_limit bigint check (output_token_limit between 1 and 1000000000),
  add column cost_limit_usd_micros bigint check (cost_limit_usd_micros between 1 and 1000000000000),
  add column model_budget_halted boolean not null default false,
  add constraint agent_runs_model_budget_bounds check (
    num_nonnulls(input_token_limit, output_token_limit, cost_limit_usd_micros) in (0, 3)
    and input_tokens + reserved_input_tokens <= coalesce(input_token_limit, 1000000000)
    and output_tokens + reserved_output_tokens <= coalesce(output_token_limit, 1000000000)
    and cost_usd_micros + reserved_cost_usd_micros <= coalesce(cost_limit_usd_micros, 1000000000000)
  );

create table opencharter_private.agent_model_months (
  company_id uuid not null references public.companies (id),
  month_start date not null check (isfinite(month_start) and extract(day from month_start) = 1),
  ceiling_usd_micros bigint not null check (ceiling_usd_micros between 1 and 1000000000000),
  accounted_usd_micros bigint not null default 0 check (accounted_usd_micros between 0 and ceiling_usd_micros),
  model_budget_halted boolean not null default false,
  primary key (company_id, month_start)
);

create table opencharter_private.agent_model_calls (
  company_id uuid not null,
  run_id uuid not null,
  call_id uuid not null,
  month_start date not null,
  reserved_at timestamptz not null check (isfinite(reserved_at)),
  reserved_input_tokens bigint not null check (reserved_input_tokens between 1 and 1000000000),
  reserved_output_tokens bigint not null check (reserved_output_tokens between 1 and 1000000000),
  reserved_cost_usd_micros bigint not null check (reserved_cost_usd_micros between 1 and 1000000000000),
  outcome text check (outcome in ('reported', 'uncertain', 'invalid')),
  reported_input_tokens bigint check (reported_input_tokens >= 0),
  reported_output_tokens bigint check (reported_output_tokens >= 0),
  reported_cost_usd_micros bigint check (reported_cost_usd_micros >= 0),
  settled_at timestamptz check (isfinite(settled_at)),
  state text generated always as (
    case
      when outcome is null then 'reserved'
      when outcome = 'uncertain' then 'retained'
      when outcome = 'invalid' or reported_input_tokens > reserved_input_tokens
        or reported_output_tokens > reserved_output_tokens
        or reported_cost_usd_micros > reserved_cost_usd_micros then 'halted'
      else 'settled'
    end
  ) stored,
  primary key (company_id, call_id),
  foreign key (company_id, run_id) references opencharter_private.agent_runs (company_id, id),
  foreign key (company_id, month_start) references opencharter_private.agent_model_months (company_id, month_start),
  check (month_start = date_trunc('month', reserved_at at time zone 'UTC')::date),
  check ((outcome is null) = (settled_at is null)),
  check (
    num_nonnulls(reported_input_tokens, reported_output_tokens, reported_cost_usd_micros) =
      case when outcome = 'reported' then 3 else 0 end
  )
);

alter table opencharter_private.agent_model_months enable row level security;
alter table opencharter_private.agent_model_calls enable row level security;
revoke all on opencharter_private.agent_model_months, opencharter_private.agent_model_calls
  from public, anon, authenticated, service_role;

create policy agent_model_months_read on opencharter_private.agent_model_months for select using (false);
create policy agent_model_months_create on opencharter_private.agent_model_months for insert with check (false);
create policy agent_model_months_change on opencharter_private.agent_model_months
  for update using (false) with check (false);
create policy agent_model_months_remove on opencharter_private.agent_model_months for delete using (false);

create policy agent_model_calls_read on opencharter_private.agent_model_calls for select using (false);
create policy agent_model_calls_create on opencharter_private.agent_model_calls for insert with check (false);
create policy agent_model_calls_change on opencharter_private.agent_model_calls
  for update using (false) with check (false);
create policy agent_model_calls_remove on opencharter_private.agent_model_calls for delete using (false);

create function opencharter_private.require_agent_budget_run(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb
)
returns opencharter_private.agent_runs
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  saved opencharter_private.agent_runs;
begin
  -- Serialize the entire company budget before taking any membership, Auth
  -- or run locks. Check the immutable binding before waiting on the company.
  perform 1 from public.companies as c
  where c.id = p_company_id and exists (
    select 1 from opencharter_private.agent_runs as r
    where r.company_id = c.id and r.id = p_run_id and r.actor_id = p_actor_id
      and r.membership_id = p_membership_id and r.membership_updated_at = p_membership_updated_at
      and r.workspace_scope = p_workspace_scope and r.run_kind = 'interactive' and r.task = p_task
  )
  for no key update of c;
  if not found then
    raise exception 'Agent budget run unavailable' using errcode = '42501';
  end if;
  perform opencharter_private.require_agent_history_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, true
  );

  select r.* into strict saved from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = p_run_id;
  return saved;
end;
$$;

create function public.reserve_agent_model_call(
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
  monthly opencharter_private.agent_model_months;
  saved opencharter_private.agent_model_calls;
  reserved_time timestamptz;
  budget_month date;
  inserted boolean := false;
begin
  run := opencharter_private.require_agent_budget_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims
  );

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
  where c.company_id = p_company_id and c.call_id = p_call_id;
  if found then
    select m.* into strict monthly from opencharter_private.agent_model_months as m
    where m.company_id = p_company_id and m.month_start = saved.month_start;
    if (saved.run_id, saved.reserved_input_tokens, saved.reserved_output_tokens, saved.reserved_cost_usd_micros,
        run.input_token_limit, run.output_token_limit, run.cost_limit_usd_micros, monthly.ceiling_usd_micros)
      is distinct from
       (p_run_id, p_input_tokens, p_output_tokens, p_cost_usd_micros,
        p_input_token_limit, p_output_token_limit, p_run_cost_limit_usd_micros, p_monthly_ceiling_usd_micros) then
      raise exception 'Conflicting agent model reservation' using errcode = '23505';
    end if;
  else
    if run.model_budget_halted then
      raise exception 'Agent model budget halted' using errcode = '42501';
    end if;
    if run.input_token_limit is not null
      and (run.input_token_limit, run.output_token_limit, run.cost_limit_usd_micros)
        is distinct from (p_input_token_limit, p_output_token_limit, p_run_cost_limit_usd_micros) then
      raise exception 'Conflicting agent run limits' using errcode = '22023';
    end if;
    if run.input_tokens + run.reserved_input_tokens + p_input_tokens > p_input_token_limit
      or run.output_tokens + run.reserved_output_tokens + p_output_tokens > p_output_token_limit
      or run.cost_usd_micros + run.reserved_cost_usd_micros + p_cost_usd_micros > p_run_cost_limit_usd_micros then
      raise exception 'Agent model run budget exhausted' using errcode = '22023';
    end if;

    reserved_time := clock_timestamp();
    budget_month := date_trunc('month', reserved_time at time zone 'UTC')::date;
    select m.* into monthly from opencharter_private.agent_model_months as m
    where m.company_id = p_company_id and m.month_start = budget_month;
    if not found then
      insert into opencharter_private.agent_model_months as m (company_id, month_start, ceiling_usd_micros)
      values (p_company_id, budget_month, p_monthly_ceiling_usd_micros)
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
    where m.company_id = p_company_id and m.month_start = budget_month;
    update opencharter_private.agent_runs as r
    set reserved_input_tokens = r.reserved_input_tokens + p_input_tokens,
        reserved_output_tokens = r.reserved_output_tokens + p_output_tokens,
        reserved_cost_usd_micros = r.reserved_cost_usd_micros + p_cost_usd_micros,
        input_token_limit = p_input_token_limit, output_token_limit = p_output_token_limit,
        cost_limit_usd_micros = p_run_cost_limit_usd_micros
    where r.company_id = p_company_id and r.id = p_run_id;
    insert into opencharter_private.agent_model_calls as c (
      company_id, run_id, call_id, month_start, reserved_at,
      reserved_input_tokens, reserved_output_tokens, reserved_cost_usd_micros
    ) values (
      p_company_id, p_run_id, p_call_id, budget_month, reserved_time,
      p_input_tokens, p_output_tokens, p_cost_usd_micros
    ) returning c.* into saved;
    inserted := true;
  end if;

  return query select saved.company_id, saved.run_id, saved.call_id, saved.month_start, saved.reserved_at,
    saved.reserved_input_tokens, saved.reserved_output_tokens, saved.reserved_cost_usd_micros,
    saved.state, inserted;
end;
$$;

create function public.settle_agent_model_call(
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
declare
  saved opencharter_private.agent_model_calls;
  charge_input bigint;
  charge_output bigint;
  charge_cost bigint;
  apply_settlement boolean;
begin
  perform opencharter_private.require_agent_budget_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims
  );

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

revoke all on function
  opencharter_private.require_agent_budget_run(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb),
  public.reserve_agent_model_call(
    uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, uuid, bigint, bigint, bigint, bigint, bigint, bigint, bigint
  ),
  public.settle_agent_model_call(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, uuid, text, bigint, bigint, bigint)
from public, anon, authenticated, service_role;

grant execute on function
  public.reserve_agent_model_call(
    uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, uuid, bigint, bigint, bigint, bigint, bigint, bigint, bigint
  ),
  public.settle_agent_model_call(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, uuid, text, bigint, bigint, bigint)
to service_role;
