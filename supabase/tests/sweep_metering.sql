-- The isolated database runner wraps these fictional fixtures in a rollback transaction.
create function pg_temp.sweep_budget_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'Sweep budget test failed: %', p_label; end if;
end;
$$;

create function pg_temp.sweep_budget_denied(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Sweep budget operation unexpectedly succeeded' using errcode = 'OC056';
exception when others then
  if sqlstate <> p_code then
    raise exception 'Sweep budget test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.sweep_budget_args(p_binding uuid[])
returns text language sql as $$
  select string_agg(quote_nullable(id), ', ' order by ordinal)
  from unnest(p_binding) with ordinality as args(id, ordinal);
$$;

create function pg_temp.sweep_budget_reserve(
  p_binding uuid[], p_call uuid, p_input bigint default 1, p_output bigint default 1, p_cost bigint default 1,
  p_input_limit bigint default 10, p_output_limit bigint default 10, p_run_limit bigint default 100,
  p_month_limit bigint default 100
)
returns text language sql as $$
  select format('select * from public.reserve_sweep_model_call(%s, %L, %L, %L, %L, %L, %L, %L, %L)',
    pg_temp.sweep_budget_args(p_binding), p_call, p_input, p_output, p_cost,
    p_input_limit, p_output_limit, p_run_limit, p_month_limit);
$$;

create function pg_temp.sweep_budget_settle(
  p_binding uuid[], p_call uuid, p_outcome text default 'reported',
  p_input bigint default 0, p_output bigint default 0, p_cost bigint default 0
)
returns text language sql as $$
  select format('select * from public.settle_sweep_model_call(%s, %L, %L, %L, %L, %L)',
    pg_temp.sweep_budget_args(p_binding), p_call, p_outcome, p_input, p_output, p_cost);
$$;

create function pg_temp.deny_sweep_budget_binding(p_binding uuid[], p_call uuid, p_code text, p_label text)
returns void language plpgsql as $$
begin
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_reserve(p_binding, p_call), p_code, p_label || ' reserve');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_settle(p_binding, p_call), p_code, p_label || ' settle');
end;
$$;

create function pg_temp.sweep_budget_fixture(p_scope text, p_task text)
returns table (binding uuid[], grant_row public.memberships, claims jsonb)
language plpgsql as $$
declare
  home uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  actor_session uuid := gen_random_uuid();
  fence uuid := gen_random_uuid();
  enrollment_id uuid;
  sweep record;
  claim jsonb;
  token uuid;
  owner_id uuid;
begin
  insert into public.companies (id, name) values (home, 'Fictional Sweep Budget Company');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (actor_session, actor);
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin')
  returning * into grant_row;

  claims := jsonb_build_object('role', 'authenticated', 'sub', actor, 'is_anonymous', false, 'session_id', actor_session);
  perform set_config('request.jwt.claims', claims::text, true);
  set local role authenticated;
  select s.schedule_id into strict enrollment_id from public.change_sweep_schedule(
    home, actor, grant_row.id, grant_row.updated_at, p_scope, p_task, 'enroll', 0, 10, true
  ) as s;
  reset role;

  select * into strict sweep from opencharter_private.create_sweep_run_and_job(home, enrollment_id, 1);
  set local role service_role;
  claim := public.claim_agent_job(home);
  perform pg_temp.sweep_budget_assert((claim ->> 'job_id')::uuid = sweep.job_id, 'claim the exact sweep fixture');
  token := (claim ->> 'lease_token')::uuid;
  owner_id := (public.acquire_agent_invocation(home, sweep.run_id, fence, null, sweep.job_id, token)
    ->> 'invocation_id')::uuid;
  reset role;
  perform pg_temp.sweep_budget_assert(owner_id is not null, 'acquire the exact sweep fixture');
  binding := array[home, sweep.run_id, sweep.job_id, token, owner_id, fence];
  return next;
end;
$$;

create function pg_temp.sweep_budget_interactive(p_grant public.memberships, p_claims jsonb)
returns uuid language plpgsql as $$
declare
  run uuid;
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
  set local role authenticated;
  select r.run_id into strict run from public.create_agent_run(
    p_grant.company_id, p_grant.user_id, p_grant.id, p_grant.updated_at, 'record', 'vault_read', gen_random_uuid()
  ) as r;
  reset role;
  return run;
end;
$$;

do $$
declare
  fixture record;
  other_tenant record;
  member_role text;
  workspace text;
  client uuid;
  client_session uuid;
  invalid uuid[];
  call uuid := gen_random_uuid();
  unknown_call uuid := gen_random_uuid();
  receipt record;
  interactive_run uuid;
  interactive_job uuid;
  interactive_token uuid;
  interactive_owner uuid;
  interactive_fence uuid := gen_random_uuid();
  role_name text;
  helper text;
begin
  select * into strict fixture from pg_temp.sweep_budget_fixture('equity', 'record_integrity');
  select * into strict other_tenant from pg_temp.sweep_budget_fixture('compliance', 'compliance_deadlines');
  set local role service_role;
  execute pg_temp.sweep_budget_reserve(fixture.binding, call);

  for coordinate in 1..6 loop
    invalid := fixture.binding;
    invalid[coordinate] := gen_random_uuid();
    perform pg_temp.deny_sweep_budget_binding(invalid, call, 'P0002', 'substituted coordinate ' || coordinate);
    invalid[coordinate] := null;
    perform pg_temp.deny_sweep_budget_binding(invalid, call,
      case when coordinate = 4 then '22023' else 'P0002' end, 'missing coordinate ' || coordinate);
  end loop;
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_settle(other_tenant.binding, call),
    '42501', 'the foreign owner cannot settle a reservation in another tenant');
  execute pg_temp.sweep_budget_reserve(other_tenant.binding, call) into strict receipt;
  perform pg_temp.sweep_budget_assert(receipt.created, 'the same call ID can reserve independently in another tenant');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_settle(fixture.binding, unknown_call),
    '42501', 'unknown call cannot settle');
  reset role;

  for member_role, workspace in values
    ('admin', null), ('member', 'equity'), ('counsel', 'legal'), ('finance', 'compliance'),
    ('advisor', 'fundraising'), (null, null)
  loop
    client := gen_random_uuid();
    client_session := gen_random_uuid();
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (client, client::text || '@example.test', now(), false);
    insert into auth.sessions (id, user_id) values (client_session, client);
    if member_role is not null then
      insert into public.memberships (company_id, user_id, role, workspace_scopes)
      values (fixture.binding[1], client, member_role, case when workspace is null then '{}' else array[workspace] end);
    end if;

    perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated',
      'sub', client, 'is_anonymous', false, 'session_id', client_session)::text, true);
    set local role authenticated;
    perform pg_temp.deny_sweep_budget_binding(fixture.binding, call, '42501', coalesce(member_role, 'nonmember'));
    reset role;
  end loop;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  perform pg_temp.deny_sweep_budget_binding(fixture.binding, call, '42501', 'anonymous client');
  reset role;

  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    foreach helper in array array[
      'lock_sweep_model_budget(uuid,uuid,uuid,uuid,uuid,uuid)',
      'reserve_locked_agent_model_call(opencharter_private.agent_runs,uuid,uuid,bigint,bigint,bigint,bigint,bigint,bigint,bigint)',
      'settle_locked_agent_model_call(uuid,uuid,uuid,uuid,text,bigint,bigint,bigint)'
    ] loop
      perform pg_temp.sweep_budget_assert(not has_function_privilege(role_name,
        'opencharter_private.' || helper, 'EXECUTE'), role_name || ' cannot bypass metering authority');
    end loop;
    perform pg_temp.sweep_budget_assert(not has_column_privilege(role_name, 'opencharter_private.agent_model_calls',
      'sweep_invocation_id', 'SELECT,INSERT,UPDATE,REFERENCES'), role_name || ' cannot access the saved invocation ID');
  end loop;

  interactive_run := pg_temp.sweep_budget_interactive(fixture.grant_row, fixture.claims);
  interactive_job := opencharter_private.enqueue_agent_job(fixture.binding[1], interactive_run, 'interactive');
  set local role service_role;
  interactive_token := (public.claim_agent_job(fixture.binding[1]) ->> 'lease_token')::uuid;
  interactive_owner := (public.acquire_agent_invocation(
    fixture.binding[1], interactive_run, interactive_fence, null, interactive_job, interactive_token
  ) ->> 'invocation_id')::uuid;
  perform pg_temp.sweep_budget_assert(interactive_owner is not null, 'interactive job has live T77 ownership');
  perform pg_temp.deny_sweep_budget_binding(array[fixture.binding[1], interactive_run, interactive_job,
    interactive_token, interactive_owner, interactive_fence], call, 'P0002', 'interactive job is ineligible');
  reset role;
end;
$$;

do $$
declare
  fixture record;
  home uuid;
  actor uuid;
  grant_id uuid;
  grant_version timestamptz;
  operation text;
  call uuid;
begin
  for operation in values ('pause'), ('reschedule'), ('changed grant'), ('ineligible account') loop
    select * into strict fixture from pg_temp.sweep_budget_fixture('compliance', 'compliance_deadlines');
    home := fixture.binding[1];
    actor := (fixture.grant_row).user_id;
    grant_id := (fixture.grant_row).id;
    grant_version := (fixture.grant_row).updated_at;
    call := gen_random_uuid();
    set local role service_role;
    execute pg_temp.sweep_budget_reserve(fixture.binding, call);
    reset role;

    if operation in ('pause', 'reschedule') then
      perform set_config('request.jwt.claims', fixture.claims::text, true);
      set local role authenticated;
      perform public.change_sweep_schedule(home, actor, grant_id, grant_version, 'compliance',
        'compliance_deadlines', operation, 1, case when operation = 'reschedule' then 20 end, true);
      reset role;
    elsif operation = 'changed grant' then
      update public.memberships as m set updated_at = grant_version + interval '1 microsecond'
      where m.company_id = home and m.id = grant_id;
    else
      update auth.users as u set banned_until = clock_timestamp() + interval '1 hour' where u.id = actor;
    end if;

    set local role service_role;
    perform pg_temp.deny_sweep_budget_binding(fixture.binding, call, 'P0002', operation);
    reset role;
    perform pg_temp.sweep_budget_assert(exists (
      select 1 from opencharter_private.agent_model_calls as c
      where c.company_id = home and c.call_id = call and c.state = 'reserved'
        and c.sweep_invocation_id = fixture.binding[5]
    ), 'revocation retains the full outstanding reservation');
  end loop;
end;
$$;

create temporary sequence sweep_budget_expiry_probe;

create function pg_temp.delay_sweep_budget_write()
returns trigger language plpgsql as $$
declare
  cutoff text := current_setting('opencharter.test_sweep_budget_cutoff', true);
begin
  if cutoff is not null and cutoff <> '' then
    perform nextval('pg_temp.sweep_budget_expiry_probe');
    perform pg_sleep_until(cutoff::timestamptz + interval '10 milliseconds');
  end if;
  return new;
end;
$$;

create trigger sweep_budget_expiry_probe before insert or update on opencharter_private.agent_model_calls
for each row execute function pg_temp.delay_sweep_budget_write();

do $$
declare
  fixture record;
  home uuid;
  run uuid;
  job uuid;
  binding uuid[];
  recovered uuid[];
  outstanding uuid := gen_random_uuid();
  settled uuid := gen_random_uuid();
  late_call uuid := gen_random_uuid();
  cutoff timestamptz;
  creation record;
  settlement record;
  replay record;
  claim jsonb;
begin
  select * into strict fixture from pg_temp.sweep_budget_fixture('equity', 'record_integrity');
  binding := fixture.binding;
  home := binding[1];
  run := binding[2];
  job := binding[3];
  delete from auth.sessions as s where s.id = (fixture.claims ->> 'session_id')::uuid;

  set local role service_role;
  execute pg_temp.sweep_budget_reserve(binding, outstanding) into strict creation;
  execute pg_temp.sweep_budget_reserve(binding, settled);
  execute pg_temp.sweep_budget_settle(binding, settled) into strict settlement;
  reset role;

  -- The write reaches the ledger before either deadline check, and must roll back.
  cutoff := clock_timestamp() + interval '700 milliseconds';
  update opencharter_private.agent_run_invocations as i set expires_at = cutoff
  where i.company_id = home and i.run_id = run;
  perform set_config('opencharter.test_sweep_budget_cutoff', cutoff::text, true);
  set local role service_role;
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_reserve(binding, late_call),
    'P0002', 'invocation elapsed during reservation');
  perform pg_temp.deny_sweep_budget_binding(binding, outstanding, 'P0002', 'expired invocation with a live lease');
  reset role;

  update opencharter_private.agent_run_invocations as i set expires_at = clock_timestamp() + interval '1 minute'
  where i.company_id = home and i.run_id = run;
  cutoff := clock_timestamp() + interval '700 milliseconds';
  update opencharter_private.agent_jobs as j set lease_expires_at = cutoff
  where j.company_id = home and j.id = job;
  perform set_config('opencharter.test_sweep_budget_cutoff', cutoff::text, true);
  set local role service_role;
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_settle(binding, outstanding),
    'P0002', 'lease elapsed during settlement');
  perform pg_temp.deny_sweep_budget_binding(binding, outstanding, 'P0002', 'expired lease with a live invocation row');
  reset role;
  perform set_config('opencharter.test_sweep_budget_cutoff', '', true);

  perform pg_temp.sweep_budget_assert((select last_value = 2 and is_called from pg_temp.sweep_budget_expiry_probe),
    'both deadline probes reached the accounting write');
  perform pg_temp.sweep_budget_assert(not exists (
    select 1 from opencharter_private.agent_model_calls as c where c.company_id = home and c.call_id = late_call
  ) and exists (
    select 1 from opencharter_private.agent_runs as r where r.company_id = home and r.id = run
      and r.reserved_cost_usd_micros = 1 and r.cost_usd_micros = 0
  ) and exists (
    select 1 from opencharter_private.agent_model_months as m
    where m.company_id = home and m.month_start = creation.month_start and m.accounted_usd_micros = 1
  ), 'late reserve and settlement leave accounting intact');

  update opencharter_private.agent_run_invocations as i set expires_at = cutoff
  where i.company_id = home and i.run_id = run;
  set local role service_role;
  claim := public.claim_agent_job(home);
  perform pg_temp.sweep_budget_assert(claim @> jsonb_build_object('job_id', job, 'attempt', 2),
    'the same job receives a new lease attempt');
  recovered := binding;
  recovered[4] := (claim ->> 'lease_token')::uuid;
  recovered[6] := gen_random_uuid();
  recovered[5] := (public.acquire_agent_invocation(home, run, recovered[6], null, job, recovered[4])
    ->> 'invocation_id')::uuid;
  perform pg_temp.deny_sweep_budget_binding(binding, outstanding, 'P0002', 'superseded lease and invocation');
  execute pg_temp.sweep_budget_reserve(recovered, outstanding) into strict replay;
  perform pg_temp.sweep_budget_assert(not replay.created and replay.state = 'reserved'
    and replay.reserved_at = creation.reserved_at, 'fresh owner can recover the receipt without dispatch');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_settle(recovered, outstanding), '42501',
    'fresh owner cannot release an outstanding reservation');
  execute pg_temp.sweep_budget_settle(recovered, settled) into strict replay;
  perform pg_temp.sweep_budget_assert(replay.state = 'settled' and replay.settled_at = settlement.settled_at,
    'fresh owner can recover an already committed exact settlement');
  perform public.finish_agent_invocation(home, run, recovered[5], recovered[6], 'succeeded', null, job, recovered[4]);
  perform pg_temp.deny_sweep_budget_binding(recovered, outstanding, 'P0002', 'terminal sweep cannot meter');
  reset role;
end;
$$;

do $$
declare
  fixture record;
  interactive_run uuid;
  interactive_args text;
  interactive_call uuid := gen_random_uuid();
  sweep_call uuid := gen_random_uuid();
  extra_call uuid := gen_random_uuid();
  next_sweep_call uuid := gen_random_uuid();
  reserve_sql text;
  settle_sql text;
  receipt record;
  replay record;
  budget_month date;
begin
  select * into strict fixture from pg_temp.sweep_budget_fixture('equity', 'record_integrity');
  interactive_run := pg_temp.sweep_budget_interactive(fixture.grant_row, fixture.claims);
  interactive_args := format('%L, %L, %L, %L, %L, %L, %L, %L',
    fixture.binding[1], (fixture.grant_row).user_id, (fixture.grant_row).id, (fixture.grant_row).updated_at,
    'record', 'vault_read', interactive_run, fixture.claims);
  reserve_sql := pg_temp.sweep_budget_reserve(fixture.binding, sweep_call, 6, 7, 60);
  settle_sql := pg_temp.sweep_budget_settle(fixture.binding, sweep_call, 'reported', 2, 4, 30);

  set local role service_role;
  execute reserve_sql into strict receipt;
  budget_month := receipt.month_start;
  perform pg_temp.sweep_budget_assert(receipt.created and receipt.state = 'reserved'
    and (receipt.company_id, receipt.run_id, receipt.call_id) = (fixture.binding[1], fixture.binding[2], sweep_call)
    and (receipt.reserved_input_tokens, receipt.reserved_output_tokens, receipt.reserved_cost_usd_micros) = (6, 7, 60)
    and budget_month = date_trunc('month', receipt.reserved_at at time zone 'UTC')::date,
    'first call returns the exact UTC-month receipt');
  execute reserve_sql into strict replay;
  perform pg_temp.sweep_budget_assert(not replay.created and replay.state = 'reserved'
    and replay.reserved_at = receipt.reserved_at, 'exact reserve replay does not authorize another send');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_reserve(fixture.binding, sweep_call, 6, 7, 61),
    '23505', 'duplicate call cannot change its reserve');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_reserve(fixture.binding, extra_call, 5, 1, 1),
    '22023', 'reserved input consumes the run limit');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_reserve(fixture.binding, extra_call, 1, 4, 1),
    '22023', 'reserved output consumes the run limit');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_reserve(fixture.binding, extra_call, 1, 1, 41),
    '22023', 'reserved cost consumes the run limit');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_reserve(fixture.binding, extra_call, 1, 1, 1, 11),
    '22023', 'cannot change a run limit');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_reserve(fixture.binding, extra_call, 1, 1, 1, 10, 10, 100, 101),
    '22023', 'cannot change the company monthly ceiling');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_settle(fixture.binding, sweep_call, 'reported', 2, null, 30),
    '22023', 'incomplete usage cannot release the reserve');

  perform pg_temp.sweep_budget_denied(format(
    'select * from public.reserve_agent_model_call(%s, %L, 6, 7, 60, 10, 10, 100, 100)', interactive_args, sweep_call),
    '23505', 'the same call ID cannot move from sweep to interactive in this company');
  perform pg_temp.sweep_budget_denied(format(
    'select * from public.reserve_agent_model_call(%s, %L, 1, 1, 41, 10, 10, 100, 100)',
    interactive_args, interactive_call), '22023', 'a sweep reservation consumes the interactive monthly allowance');
  execute format('select * from public.reserve_agent_model_call(%s, %L, 1, 1, 40, 10, 10, 100, 100)',
    interactive_args, interactive_call);
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_reserve(fixture.binding, extra_call),
    '22023', 'an interactive reservation consumes the sweep monthly allowance');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_settle(fixture.binding, interactive_call),
    '42501', 'sweep cannot settle an interactive call');

  execute settle_sql into strict receipt;
  perform pg_temp.sweep_budget_assert(receipt.state = 'settled' and receipt.month_start = budget_month
    and (receipt.charged_input_tokens, receipt.charged_output_tokens, receipt.charged_cost_usd_micros) = (2, 4, 30),
    'verified usage reduces the reserved totals');
  execute settle_sql into strict replay;
  perform pg_temp.sweep_budget_assert(replay.state = 'settled' and replay.settled_at = receipt.settled_at,
    'exact settlement replays without another charge');
  execute reserve_sql into strict replay;
  perform pg_temp.sweep_budget_assert(not replay.created and replay.state = 'settled',
    'reservation replay returns the committed settlement');
  perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_settle(fixture.binding, sweep_call, 'reported', 2, 4, 29),
    '23505', 'conflicting settlement cannot adjust counters');

  execute format('select * from public.settle_agent_model_call(%s, %L, ''reported'', 0, 1, 25)',
    interactive_args, interactive_call);
  execute pg_temp.sweep_budget_reserve(fixture.binding, next_sweep_call, 5, 6, 45);
  execute pg_temp.sweep_budget_settle(fixture.binding, next_sweep_call, 'uncertain', null, null, null) into strict receipt;
  perform pg_temp.sweep_budget_assert(receipt.state = 'retained'
    and (receipt.charged_input_tokens, receipt.charged_output_tokens, receipt.charged_cost_usd_micros) = (5, 6, 45),
    'ambiguous provider exchange keeps all reserved charges');
  reset role;

  perform pg_temp.sweep_budget_assert(exists (
    select 1 from opencharter_private.agent_runs as r where r.company_id = fixture.binding[1] and r.id = fixture.binding[2]
      and (r.input_tokens, r.output_tokens, r.cost_usd_micros) = (7, 10, 75)
      and (r.reserved_input_tokens, r.reserved_output_tokens, r.reserved_cost_usd_micros) = (0, 0, 0)
  ) and exists (
    select 1 from opencharter_private.agent_model_months as m
    where m.company_id = fixture.binding[1] and m.month_start = budget_month and m.accounted_usd_micros = 100
  ), 'mixed settlement reconciles the run and the shared company balance once');
end;
$$;

do $$
declare
  fixture record;
  scenario record;
  interactive_run uuid;
  interactive_args text;
  sweep_call uuid;
  other_call uuid;
  current_month date;
  original_month date;
  receipt record;
  replay record;
begin
  for scenario in select * from (values
    ('invalid', null, null, null, false),
    ('reported', 2, 1, 5, false),
    ('reported', 1, 1, 11, true)
  ) as outcomes(outcome, input_tokens, output_tokens, cost_usd_micros, after_rollover) loop
    select * into strict fixture from pg_temp.sweep_budget_fixture('compliance', 'compliance_deadlines');
    interactive_run := pg_temp.sweep_budget_interactive(fixture.grant_row, fixture.claims);
    interactive_args := format('%L, %L, %L, %L, %L, %L, %L, %L',
      fixture.binding[1], (fixture.grant_row).user_id, (fixture.grant_row).id, (fixture.grant_row).updated_at,
      'record', 'vault_read', interactive_run, fixture.claims);
    sweep_call := gen_random_uuid();
    other_call := gen_random_uuid();

    set local role service_role;
    execute pg_temp.sweep_budget_reserve(fixture.binding, sweep_call, 1, 1, 10) into strict receipt;
    reset role;
    current_month := receipt.month_start;
    original_month := current_month;
    if scenario.after_rollover then
      -- Preserve the reservation's UTC coordinates and move its matching charge to the prior month.
      original_month := (current_month - interval '1 month')::date;
      insert into opencharter_private.agent_model_months
        (company_id, month_start, ceiling_usd_micros, accounted_usd_micros)
      values (fixture.binding[1], original_month, 100, 10);
      update opencharter_private.agent_model_calls as c
      set month_start = original_month, reserved_at = original_month::timestamp at time zone 'UTC'
      where c.company_id = fixture.binding[1] and c.call_id = sweep_call;
      update opencharter_private.agent_model_months as m set accounted_usd_micros = 0
      where m.company_id = fixture.binding[1] and m.month_start = current_month;
    end if;

    set local role service_role;
    execute format('select * from public.reserve_agent_model_call(%s, %L, 1, 1, 10, 10, 10, 100, 100)',
      interactive_args, other_call);
    execute pg_temp.sweep_budget_settle(fixture.binding, sweep_call, scenario.outcome,
      scenario.input_tokens, scenario.output_tokens, scenario.cost_usd_micros) into strict receipt;
    perform pg_temp.sweep_budget_assert(receipt.state = 'halted' and receipt.month_start = original_month
      and (receipt.charged_input_tokens, receipt.charged_output_tokens, receipt.charged_cost_usd_micros) = (1, 1, 10),
      'invalid or excessive reported usage preserves all bounds and halts the original month');
    execute pg_temp.sweep_budget_reserve(fixture.binding, sweep_call, 1, 1, 10) into strict replay;
    perform pg_temp.sweep_budget_assert(not replay.created and replay.state = 'halted' and replay.month_start = original_month,
      'the original receipt remains recoverable under a halt');
    perform pg_temp.sweep_budget_denied(pg_temp.sweep_budget_reserve(fixture.binding, gen_random_uuid()),
      '42501', 'the sweep remains halted across calendar months');
    execute format('select * from public.settle_agent_model_call(%s, %L, ''reported'', 0, 1, 5)',
      interactive_args, other_call);
    if scenario.after_rollover then
      execute format('select * from public.reserve_agent_model_call(%s, %L, 1, 1, 1, 10, 10, 100, 100)',
        interactive_args, gen_random_uuid()) into strict receipt;
      perform pg_temp.sweep_budget_assert(receipt.created and receipt.month_start = current_month,
        'a prior-month overrun leaves the current month available to a different run');
    else
      perform pg_temp.sweep_budget_denied(format(
        'select * from public.reserve_agent_model_call(%s, %L, 1, 1, 1, 10, 10, 100, 100)',
        interactive_args, gen_random_uuid()), '42501', 'sweep halt blocks interactive use of the same month');
    end if;
    reset role;

    perform pg_temp.sweep_budget_assert(exists (
      select 1 from opencharter_private.agent_model_months as m
      where m.company_id = fixture.binding[1] and m.month_start = original_month and m.model_budget_halted
        and m.accounted_usd_micros = case when scenario.after_rollover then 10 else 15 end
    ), 'settlement uses the original month and preserves exact counters and halts');
  end loop;
end;
$$;
