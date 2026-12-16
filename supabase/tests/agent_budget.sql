-- The runner wraps the fixtures and temporary RLS-test grants in a rollback transaction.
create function pg_temp.agent_budget_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Agent budget test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.agent_budget_denied(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Agent budget operation unexpectedly succeeded: %', p_label;
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent budget test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.agent_budget_fixture(p_role text, p_workspace text, p_company_id uuid default null)
returns opencharter_private.agent_runs language plpgsql as $$
declare
  grant_row public.memberships;
  actor uuid := gen_random_uuid();
  company uuid := coalesce(p_company_id, gen_random_uuid());
  saved opencharter_private.agent_runs;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (gen_random_uuid(), actor);
  insert into public.companies (id, name) values (company, 'Fictional Agent Budget Company') on conflict do nothing;
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
  values (company, actor, p_role, case when p_role = 'admin' then '{}'::text[] else array[p_workspace] end)
  returning * into grant_row;
  insert into opencharter_private.agent_runs (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task, request_id
  ) values (
    company, actor, grant_row.id, grant_row.updated_at, p_workspace, 'interactive', 'vault_read', gen_random_uuid()
  ) returning * into saved;
  return saved;
end;
$$;

create function pg_temp.agent_budget_claims(p_actor uuid)
returns jsonb language sql as $$
  select jsonb_build_object('sub', p_actor, 'role', 'authenticated', 'is_anonymous', false, 'session_id', s.id)
  from auth.sessions as s where s.user_id = p_actor;
$$;

create function pg_temp.agent_budget_binding(p_run opencharter_private.agent_runs, p_claims jsonb)
returns text language sql as $$
  select format('%L, %L, %L, %L, %L, %L, %L, %L', p_run.company_id, p_run.actor_id,
    p_run.membership_id, p_run.membership_updated_at, p_run.workspace_scope, p_run.task, p_run.id, p_claims);
$$;

create function pg_temp.agent_budget_reserve(
  p_binding text, p_call uuid, p_input bigint, p_output bigint, p_cost bigint,
  p_input_limit bigint default 10, p_output_limit bigint default 10,
  p_run_limit bigint default 100, p_month_limit bigint default 100
)
returns text language sql as $$
  select format('select * from public.reserve_agent_model_call(%s, %L, %L, %L, %L, %L, %L, %L, %L)',
    p_binding, p_call, p_input, p_output, p_cost, p_input_limit, p_output_limit, p_run_limit, p_month_limit);
$$;

create function pg_temp.agent_budget_settle(
  p_binding text, p_call uuid, p_outcome text,
  p_input bigint default null, p_output bigint default null, p_cost bigint default null
)
returns text language sql as $$
  select format('select * from public.settle_agent_model_call(%s, %L, %L, %L, %L, %L)',
    p_binding, p_call, p_outcome, p_input, p_output, p_cost);
$$;

do $$
declare
  client record;
  fixture opencharter_private.agent_runs;
  claims jsonb;
  binding text;
  call uuid;
  reserve_sql text;
  settle_sql text;
  relation text;
  operation text;
  operations text[];
  affected bigint;
  receipt record;
  prior_claims text := current_setting('request.jwt.claims', true);
begin
  for client in select * from (values
    ('admin', 'record', 'authenticated'), ('member', 'equity', 'authenticated'),
    ('counsel', 'legal', 'authenticated'), ('finance', 'compliance', 'authenticated'),
    ('advisor', 'fundraising', 'authenticated'), (null, null, 'authenticated'), (null, null, 'anon')
  ) as clients(actor_role, workspace, db_role) loop
    fixture := pg_temp.agent_budget_fixture(coalesce(client.actor_role, 'admin'), coalesce(client.workspace, 'record'));
    claims := pg_temp.agent_budget_claims(fixture.actor_id);
    binding := pg_temp.agent_budget_binding(fixture, claims);
    call := gen_random_uuid();
    reserve_sql := pg_temp.agent_budget_reserve(binding, call, 1, 1, 1);
    settle_sql := pg_temp.agent_budget_settle(binding, call, 'reported', 0, 0, 0);

    -- Use a real budget row to exercise both grants and RLS policies.
    set local role service_role;
    execute reserve_sql;
    execute settle_sql into strict receipt;
    perform pg_temp.agent_budget_assert(receipt.state = 'settled'
      and (receipt.charged_input_tokens, receipt.charged_output_tokens, receipt.charged_cost_usd_micros) = (0, 0, 0),
      'verified zero usage settles successfully');
    reset role;

    perform set_config('request.jwt.claims',
      case when client.actor_role is not null then claims::text
        else jsonb_build_object('role', client.db_role, 'sub', gen_random_uuid())::text end, true);
    execute format('set local role %I', client.db_role);
    perform pg_temp.agent_budget_denied(reserve_sql, '42501', 'client cannot reserve even with exact worker arguments');
    perform pg_temp.agent_budget_denied(settle_sql, '42501', 'client cannot settle even with exact worker arguments');
    reset role;

    foreach relation in array array['agent_model_calls', 'agent_model_months'] loop
      operations := array[
        format('select count(*) from opencharter_private.%I where company_id = %L', relation, fixture.company_id),
        format('insert into opencharter_private.%I default values', relation),
        format('update opencharter_private.%I set company_id = company_id where company_id = %L',
          relation, fixture.company_id),
        format('delete from opencharter_private.%I where company_id = %L', relation, fixture.company_id)
      ];
      execute format('set local role %I', client.db_role);
      foreach operation in array operations loop
        perform pg_temp.agent_budget_denied(operation, '42501', 'client cannot access billing tables directly');
      end loop;
      reset role;

      set local role service_role;
      foreach operation in array operations loop
        perform pg_temp.agent_budget_denied(operation, '42501', 'worker cannot access billing tables directly');
      end loop;
      reset role;

      begin
        execute format('grant usage on schema opencharter_private to %I', client.db_role);
        execute format('grant select, insert, update, delete on opencharter_private.%I to %I', relation, client.db_role);
        execute format('set local role %I', client.db_role);
        perform pg_temp.agent_budget_assert(row_security_active(('opencharter_private.' || relation)::regclass),
          'billing table uses RLS');
        foreach operation in array operations loop
          if operation like 'insert%' then
            perform pg_temp.agent_budget_denied(operation, '42501', 'billing RLS rejects inserts');
          elsif operation like 'select%' then
            execute operation into strict affected;
            perform pg_temp.agent_budget_assert(affected = 0, 'billing RLS hides rows');
          else
            execute operation;
            get diagnostics affected = row_count;
            perform pg_temp.agent_budget_assert(affected = 0, 'billing RLS hides mutation targets');
          end if;
        end loop;
        reset role;
        raise sqlstate 'P0097';
      exception when sqlstate 'P0097' then
        null;
      end;
    end loop;
  end loop;
  perform set_config('request.jwt.claims', coalesce(prior_claims, ''), true);
end;
$$;

do $$
declare
  first_run opencharter_private.agent_runs := pg_temp.agent_budget_fixture('admin', 'record');
  other_run opencharter_private.agent_runs := pg_temp.agent_budget_fixture('member', 'equity', first_run.company_id);
  away_run opencharter_private.agent_runs := pg_temp.agent_budget_fixture('admin', 'record');
  claims jsonb := pg_temp.agent_budget_claims(first_run.actor_id);
  binding text := pg_temp.agent_budget_binding(first_run, claims);
  other_claims jsonb := pg_temp.agent_budget_claims(other_run.actor_id);
  other_binding text := pg_temp.agent_budget_binding(other_run, other_claims);
  away_binding text := pg_temp.agent_budget_binding(away_run, pg_temp.agent_budget_claims(away_run.actor_id));
  wrong_run opencharter_private.agent_runs := first_run;
  call uuid := gen_random_uuid();
  other_call uuid := gen_random_uuid();
  extra_call uuid := gen_random_uuid();
  reserve_sql text := pg_temp.agent_budget_reserve(binding, call, 6, 7, 80);
  settle_sql text := pg_temp.agent_budget_settle(binding, call, 'reported', 2, 4, 30);
  receipt record;
  replay record;
  start_month date;
  prior_month date;
  prior_timezone text := current_setting('TimeZone');
begin
  perform set_config('TimeZone', 'Pacific/Kiritimati', true);
  set local role service_role;
  execute reserve_sql into strict receipt;
  start_month := receipt.month_start;
  prior_month := (start_month - interval '1 month')::date;
  perform pg_temp.agent_budget_assert(receipt.created and receipt.state = 'reserved'
    and receipt.company_id = first_run.company_id and receipt.run_id = first_run.id
    and receipt.call_id = call and receipt.reserved_cost_usd_micros = 80
    and start_month = date_trunc('month', receipt.reserved_at at time zone 'UTC')::date,
    'first reservation returns one exact UTC-month receipt');
  execute reserve_sql into strict replay;
  perform pg_temp.agent_budget_assert(not replay.created and replay.reserved_at = receipt.reserved_at,
    'exact reservation retry cannot authorize a second send');

  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, call, 6, 7, 81),
    '23505', 'changed reservation charge');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, call, 6, 7, 80, 11),
    '23505', 'changed reservation limits');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(other_binding, call, 6, 7, 80),
    '23505', 'same call under a different run');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_settle(other_binding, call, 'uncertain'),
    '42501', 'different user and run cannot settle');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_settle(away_binding, call, 'uncertain'),
    '42501', 'different company cannot settle');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_settle(binding, extra_call, 'uncertain'),
    '42501', 'unknown reservation cannot settle');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_settle(binding, call, 'reported', 2, null, 30),
    '22023', 'incomplete usage cannot release a reservation');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, extra_call, -1, 1, 1),
    '22023', 'negative reservation');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, extra_call, 0, 1, 1),
    '22023', 'zero input maximum');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, extra_call, 1, 0, 1),
    '22023', 'zero output maximum');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, extra_call, 1, 1, 0),
    '22023', 'zero cost maximum');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, extra_call, 5, 1, 1),
    '22023', 'per-run input exhausted including outstanding');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, extra_call, 1, 4, 1),
    '22023', 'per-run output exhausted including outstanding');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, extra_call, 1, 1, 21),
    '22023', 'per-run cost exhausted including outstanding');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, extra_call, 1, 1, 1, 11),
    '22023', 'run limits cannot change after first reservation');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(other_binding, other_call, 1, 1, 21),
    '22023', 'monthly cost exhausted across runs');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(other_binding, other_call, 1, 1, 1, 10, 10, 100, 101),
    '22023', 'company monthly ceiling cannot change after first reservation');

  wrong_run.company_id := away_run.company_id;
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(
    pg_temp.agent_budget_binding(wrong_run, claims), extra_call, 1, 1, 1), '42501', 'forged tenant binding');
  wrong_run := first_run;
  wrong_run.task := 'compliance_obligations';
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(
    pg_temp.agent_budget_binding(wrong_run, claims), extra_call, 1, 1, 1), '42501', 'swapped task binding');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(
    pg_temp.agent_budget_binding(first_run, other_claims), extra_call, 1, 1, 1),
    '42501', 'different verified actor claims');
  reset role;

  perform pg_temp.agent_budget_assert(exists (
    select 1 from opencharter_private.agent_runs as r
    where r.company_id = first_run.company_id and r.id = first_run.id
      and (r.input_tokens, r.output_tokens, r.cost_usd_micros) = (0, 0, 0)
      and (r.reserved_input_tokens, r.reserved_output_tokens, r.reserved_cost_usd_micros) = (6, 7, 80)
  ), 'reservation persists separately from settled counters');

  -- Move the fixture to the previous month as owner without an RPC clock override.
  insert into opencharter_private.agent_model_months (company_id, month_start, ceiling_usd_micros, accounted_usd_micros)
  values (first_run.company_id, prior_month, 100, 80);
  update opencharter_private.agent_model_calls as c
  set month_start = prior_month, reserved_at = prior_month::timestamp at time zone 'UTC'
  where c.company_id = first_run.company_id and c.call_id = call;
  update opencharter_private.agent_model_months as m set accounted_usd_micros = 0
  where m.company_id = first_run.company_id and m.month_start = start_month;

  set local role service_role;
  execute pg_temp.agent_budget_reserve(other_binding, other_call, 5, 5, 90);
  execute reserve_sql into strict replay;
  perform pg_temp.agent_budget_assert(not replay.created and replay.month_start = prior_month,
    'reservation retry preserves its original month');
  begin
    execute settle_sql;
    execute pg_temp.agent_budget_reserve(binding, extra_call, 2, 1, 10);
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then
    null;
  end;
  reset role;
  perform pg_temp.agent_budget_assert(exists (
    select 1 from opencharter_private.agent_model_calls as c
    where c.company_id = first_run.company_id and c.call_id = call and c.state = 'reserved'
  ) and not exists (
    select 1 from opencharter_private.agent_model_calls as c
    where c.company_id = first_run.company_id and c.call_id = extra_call
  ) and exists (
    select 1 from opencharter_private.agent_model_months as m
    where m.company_id = first_run.company_id and m.month_start = prior_month and m.accounted_usd_micros = 80
  ), 'rollback restores both reservations and settlement');

  set local role service_role;
  execute settle_sql into strict receipt;
  execute settle_sql into strict replay;
  perform pg_temp.agent_budget_assert(receipt.month_start = prior_month and receipt.state = 'settled'
    and (receipt.charged_input_tokens, receipt.charged_output_tokens, receipt.charged_cost_usd_micros) = (2, 4, 30)
    and replay.settled_at = receipt.settled_at and replay.charged_cost_usd_micros = receipt.charged_cost_usd_micros,
    'settlement has one stable receipt across month boundaries');
  execute reserve_sql into strict replay;
  perform pg_temp.agent_budget_assert(not replay.created and replay.state = 'settled',
    'completed reservation replay cannot authorize a second send');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_settle(binding, call, 'reported', 2, 4, 31),
    '23505', 'different settlement report conflicts');

  execute pg_temp.agent_budget_reserve(binding, extra_call, 2, 1, 10);
  execute pg_temp.agent_budget_settle(binding, extra_call, 'uncertain') into strict receipt;
  perform pg_temp.agent_budget_assert(receipt.state = 'retained' and receipt.charged_cost_usd_micros = 10,
    'uncertain attempt retains the maximum');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_settle(binding, extra_call, 'reported', 0, 0, 0),
    '23505', 'stale report cannot replace retained charge');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(binding, gen_random_uuid(), 1, 1, 0),
    '22023', 'zero charge cannot bypass a fully reserved month');

  execute pg_temp.agent_budget_settle(other_binding, other_call, 'reported', 1, 1, 9223372036854775807)
    into strict receipt;
  perform pg_temp.agent_budget_assert(receipt.state = 'halted' and receipt.charged_cost_usd_micros = 90
    and receipt.charged_input_tokens = 5 and receipt.charged_output_tokens = 5,
    'overrun retains every reserved amount');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(other_binding, gen_random_uuid(), 1, 1, 1),
    '42501', 'overrun freezes further attempts on the run');

  -- The same call UUID in another company owns a separate budget.
  execute pg_temp.agent_budget_reserve(away_binding, call, 1, 1, 1);
  execute pg_temp.agent_budget_settle(away_binding, call, 'invalid') into strict receipt;
  perform pg_temp.agent_budget_assert(receipt.state = 'halted' and receipt.charged_cost_usd_micros = 1,
    'classified malformed report retains charge and halts');
  reset role;

  perform pg_temp.agent_budget_assert(exists (
    select 1 from opencharter_private.agent_runs as r
    where r.company_id = first_run.company_id and r.id = first_run.id
      and (r.input_tokens, r.output_tokens, r.cost_usd_micros) = (4, 5, 40)
      and (r.reserved_input_tokens, r.reserved_output_tokens, r.reserved_cost_usd_micros) = (0, 0, 0)
  ) and exists (
    select 1 from opencharter_private.agent_model_months as m
    where m.company_id = first_run.company_id and m.month_start = prior_month and m.accounted_usd_micros = 30
  ) and exists (
    select 1 from opencharter_private.agent_model_months as m
    where m.company_id = first_run.company_id and m.month_start = start_month and m.accounted_usd_micros = 100
  ), 'exactly-once counters and original-month settlement');

  -- Time-sensitive worker authority is checked again even for exact replays.
  update auth.sessions as s set not_after = clock_timestamp() - interval '1 second'
  where s.user_id = first_run.actor_id;
  set local role service_role;
  perform pg_temp.agent_budget_denied(reserve_sql, '42501', 'expired session cannot replay reservation');
  perform pg_temp.agent_budget_denied(settle_sql, '42501', 'expired session cannot replay settlement');
  reset role;
  update auth.sessions as s set not_after = null where s.user_id = first_run.actor_id;

  update public.memberships as m set updated_at = m.updated_at + interval '1 microsecond'
  where m.company_id = first_run.company_id and m.id = first_run.membership_id;
  set local role service_role;
  perform pg_temp.agent_budget_denied(reserve_sql, '42501', 'changed grant cannot replay reservation');
  perform pg_temp.agent_budget_denied(settle_sql, '42501', 'changed grant cannot replay settlement');
  reset role;

  update opencharter_private.agent_runs as r set status = 'succeeded'
  where r.company_id = other_run.company_id and r.id = other_run.id;
  set local role service_role;
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_reserve(other_binding, other_call, 5, 5, 90),
    '42501', 'terminal run cannot replay reservation');
  perform pg_temp.agent_budget_denied(pg_temp.agent_budget_settle(other_binding, other_call, 'uncertain'),
    '42501', 'terminal run cannot settle');
  reset role;
  perform set_config('TimeZone', prior_timezone, true);
end;
$$;

do $$
declare
  scenario record;
  first_run opencharter_private.agent_runs;
  other_run opencharter_private.agent_runs;
  away_run opencharter_private.agent_runs := pg_temp.agent_budget_fixture('admin', 'record');
  first_binding text;
  other_binding text;
  away_binding text := pg_temp.agent_budget_binding(away_run, pg_temp.agent_budget_claims(away_run.actor_id));
  first_call uuid;
  other_call uuid;
  first_reservation text;
  other_reservation text;
  new_reservation text;
  settlement text;
  receipt record;
  replay record;
  current_month date;
  original_month date;
begin
  for scenario in select * from (values
    ('reported', 1, 1, 90, false),
    ('reported', 2, 1, 5, false),
    ('invalid', null, null, null, false),
    ('reported', 1, 1, 90, true)
  ) as outcomes(outcome, input_tokens, output_tokens, cost_usd_micros, after_rollover) loop
    first_run := pg_temp.agent_budget_fixture('admin', 'record');
    other_run := pg_temp.agent_budget_fixture('member', 'equity', first_run.company_id);
    first_binding := pg_temp.agent_budget_binding(first_run, pg_temp.agent_budget_claims(first_run.actor_id));
    other_binding := pg_temp.agent_budget_binding(other_run, pg_temp.agent_budget_claims(other_run.actor_id));
    first_call := gen_random_uuid();
    other_call := gen_random_uuid();
    first_reservation := pg_temp.agent_budget_reserve(first_binding, first_call, 1, 1, 10);
    other_reservation := pg_temp.agent_budget_reserve(other_binding, other_call, 1, 1, 10);
    new_reservation := pg_temp.agent_budget_reserve(other_binding, gen_random_uuid(), 1, 1, 1);
    settlement := pg_temp.agent_budget_settle(first_binding, first_call, scenario.outcome,
      scenario.input_tokens, scenario.output_tokens, scenario.cost_usd_micros);

    set local role service_role;
    execute first_reservation into strict receipt;
    reset role;
    current_month := receipt.month_start;
    original_month := current_month;

    if scenario.after_rollover then
      -- Shift the reservation back a month while preserving its matching accounting row.
      original_month := (current_month - interval '1 month')::date;
      insert into opencharter_private.agent_model_months
        (company_id, month_start, ceiling_usd_micros, accounted_usd_micros)
      values (first_run.company_id, original_month, 100, 10);
      update opencharter_private.agent_model_calls as c
      set month_start = original_month, reserved_at = original_month::timestamp at time zone 'UTC'
      where c.company_id = first_run.company_id and c.call_id = first_call;
      update opencharter_private.agent_model_months as m set accounted_usd_micros = 0
      where m.company_id = first_run.company_id and m.month_start = current_month;
    end if;

    set local role service_role;
    execute other_reservation;
    execute settlement into strict receipt;
    perform pg_temp.agent_budget_assert(receipt.state = 'halted' and receipt.month_start = original_month
      and receipt.charged_cost_usd_micros = 10, 'halted receipt keeps the original month and reserved cost');
    execute settlement into strict replay;
    perform pg_temp.agent_budget_assert(replay.settled_at = receipt.settled_at and replay.state = 'halted',
      'exact halted settlement replay remains available');
    execute first_reservation into strict replay;
    perform pg_temp.agent_budget_assert(not replay.created and replay.state = 'halted',
      'exact reservation replay remains available on the halted run');

    execute other_reservation into strict replay;
    perform pg_temp.agent_budget_assert(not replay.created and replay.state = 'reserved',
      'another run can recover its earlier reservation');
    execute pg_temp.agent_budget_settle(other_binding, other_call, 'reported', 1, 1, 5) into strict receipt;
    perform pg_temp.agent_budget_assert(receipt.state = 'settled' and receipt.charged_cost_usd_micros = 5,
      'another run can release unused capacity through settlement');

    if scenario.after_rollover then
      execute new_reservation into strict receipt;
      perform pg_temp.agent_budget_assert(receipt.created and receipt.month_start = current_month,
        'an overrun reported after rollover leaves the current month open for another run');
      perform pg_temp.agent_budget_denied(
        pg_temp.agent_budget_reserve(first_binding, gen_random_uuid(), 1, 1, 1),
        '42501', 'the run halt persists after rollover');
    else
      perform pg_temp.agent_budget_denied(new_reservation, '42501',
        'a halted month rejects new reservations from another run despite the remaining balance');
    end if;

    execute pg_temp.agent_budget_reserve(away_binding, first_call, 1, 1, 1) into strict receipt;
    perform pg_temp.agent_budget_assert(receipt.created, 'another company can still reserve');
    reset role;

    perform pg_temp.agent_budget_assert(exists (
      select 1 from opencharter_private.agent_model_months as m
      where m.company_id = first_run.company_id and m.month_start = original_month and m.model_budget_halted
        and m.accounted_usd_micros = case when scenario.after_rollover then 10 else 15 end
    ), 'the original month stays halted with its exact conservative accounting');
  end loop;
end;
$$;
