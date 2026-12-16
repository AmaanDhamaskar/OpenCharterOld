-- The database test runner rolls back this suite, including its synthetic Auth fixtures.
create function pg_temp.manifest_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'Agent journal manifest test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.manifest_denied(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Agent journal manifest operation unexpectedly succeeded: %', p_label;
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent journal manifest test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.manifest_binding(p_run opencharter_private.agent_runs, p_claims jsonb)
returns text language sql as $$
  select format('%L, %L, %L, %L, %L, %L, %L, %L', p_run.company_id, p_run.actor_id,
    p_run.membership_id, p_run.membership_updated_at, p_run.workspace_scope, p_run.task, p_run.id, p_claims);
$$;

create function pg_temp.manifest_query(p_binding text, p_after integer, p_through integer, p_limit integer)
returns text language sql as $$
  select format('select * from public.read_agent_run_manifest(%s, %L, %L, %L)',
    p_binding, p_after, p_through, p_limit);
$$;

do $$
declare
  tenant uuid;
  other_tenant uuid;
  actor uuid := gen_random_uuid();
  second_actor uuid := gen_random_uuid();
  actor_session uuid := gen_random_uuid();
  second_session uuid := gen_random_uuid();
  actor_grant public.memberships;
  other_grant public.memberships;
  second_grant public.memberships;
  fixture opencharter_private.agent_runs;
  restricted_run opencharter_private.agent_runs;
  candidate opencharter_private.agent_runs;
  claims jsonb;
  second_claims jsonb;
  bad_claims jsonb;
  binding text;
  bad_binding text;
  first_query text;
  page record;
  invalid_cursor record;
  pinned integer;
  after_sequence integer;
  event_sequence integer;
  db_role text;
  run_state text;
  payloads uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  purposes text[] := array['input', 'tool-request', 'checkpoint', 'output'];
  entries jsonb[] := '{}'::jsonb[];
  envelope jsonb := '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"AA","tag":"AAAAAAAAAAAAAAAAAAAAAA"}';
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false),
    (second_actor, second_actor::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (actor_session, actor), (second_session, second_actor);
  insert into public.companies (name) values ('Fictional Manifest Company') returning id into tenant;
  insert into public.companies (name) values ('Fictional Other Manifest Company') returning id into other_tenant;
  insert into public.memberships (company_id, user_id, role)
  values (tenant, actor, 'admin') returning * into actor_grant;
  insert into public.memberships (company_id, user_id, role)
  values (other_tenant, actor, 'admin') returning * into other_grant;
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
  values (tenant, second_actor, 'counsel', array['equity']) returning * into second_grant;
  insert into opencharter_private.agent_runs (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task, request_id
  ) values (tenant, actor, actor_grant.id, actor_grant.updated_at,
    'equity', 'interactive', 'vault_read', gen_random_uuid()) returning * into fixture;
  -- Seed a historical binding with a task outside the current counsel role ceiling.
  insert into opencharter_private.agent_runs (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task, request_id
  ) values (tenant, second_actor, second_grant.id, second_grant.updated_at,
    'equity', 'interactive', 'equity_simulation', gen_random_uuid()) returning * into restricted_run;

  claims := jsonb_build_object('role', 'authenticated', 'sub', actor,
    'is_anonymous', false, 'session_id', actor_session);
  second_claims := claims || jsonb_build_object('sub', second_actor, 'session_id', second_session);
  binding := pg_temp.manifest_binding(fixture, claims);
  first_query := pg_temp.manifest_query(binding, 0, null, 2);
  perform set_config('request.jwt.claims', claims::text, true);
  foreach db_role in array array['anon', 'authenticated'] loop
    execute format('set local role %I', db_role);
    perform pg_temp.manifest_denied(first_query, '42501', 'end-user roles cannot execute the manifest');
    reset role;
  end loop;

  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  perform pg_temp.manifest_denied('select 1 from opencharter_private.agent_run_events',
    '42501', 'direct worker journal access remains denied');
  execute first_query into strict page;
  perform pg_temp.manifest_assert(page.company_id = tenant and page.run_id = fixture.id
    and page.run_status = 'queued' and page.committed_last_sequence = 0
    and page.through_sequence = 0 and page.next_after_sequence is null and page.entries = '[]',
    'an authorized empty run returns one metadata row');

  for event_sequence in 1..4 loop
    entries := array_append(entries, jsonb_build_object(
      'sequence', event_sequence, 'payload_id', payloads[event_sequence], 'purpose', purposes[event_sequence]));
  end loop;
  for event_sequence in 1..3 loop
    perform public.append_agent_run_event(tenant, actor, actor_grant.id, actor_grant.updated_at,
      fixture.workspace_scope, fixture.task, fixture.id, claims,
      event_sequence, payloads[event_sequence], purposes[event_sequence], envelope);
  end loop;
  execute first_query into strict page;
  perform pg_temp.manifest_assert(page.committed_last_sequence = 3 and page.through_sequence = 3
    and page.next_after_sequence = 2 and page.entries = jsonb_build_array(entries[1], entries[2]),
    'first page pins the snapshot head and returns only ordered metadata');
  pinned := page.through_sequence;
  after_sequence := page.next_after_sequence;

  begin
    perform public.append_agent_run_event(tenant, actor, actor_grant.id, actor_grant.updated_at,
      fixture.workspace_scope, fixture.task, fixture.id, claims, 4, payloads[4], purposes[4], envelope);
    raise sqlstate 'P0097';
  exception when sqlstate 'P0097' then
    null;
  end;
  execute pg_temp.manifest_query(binding, pinned, pinned, 1) into strict page;
  perform pg_temp.manifest_assert(page.committed_last_sequence = pinned
    and page.next_after_sequence is null and page.entries = '[]', 'rolled-back append leaves the head unchanged');

  perform public.append_agent_run_event(tenant, actor, actor_grant.id, actor_grant.updated_at,
    fixture.workspace_scope, fixture.task, fixture.id, claims, 4, payloads[4], purposes[4], envelope);
  execute pg_temp.manifest_query(binding, after_sequence, pinned, 2) into strict page;
  perform pg_temp.manifest_assert(page.committed_last_sequence = 4 and page.through_sequence = 3
    and page.next_after_sequence is null and page.entries = jsonb_build_array(entries[3]),
    'an intervening append advances the live head without enlarging the pinned page');
  execute pg_temp.manifest_query(binding, pinned, pinned, 1) into strict page;
  perform pg_temp.manifest_assert(page.committed_last_sequence = 4 and page.through_sequence = 3
    and page.next_after_sequence is null and page.entries = '[]', 'the final probe detects an append');
  execute pg_temp.manifest_query(binding, 0, 0, 1) into strict page;
  perform pg_temp.manifest_assert(page.committed_last_sequence = 4 and page.through_sequence = 0
    and page.next_after_sequence is null and page.entries = '[]', 'the original empty prefix stays empty');
  execute pg_temp.manifest_query(binding, pinned, page.committed_last_sequence, 100) into strict page;
  perform pg_temp.manifest_assert(page.committed_last_sequence = 4 and page.through_sequence = 4
    and page.next_after_sequence is null and page.entries = jsonb_build_array(entries[4]),
    'an explicit extension returns the newly visible descriptor');

  for invalid_cursor in select * from (values
    (null::integer, null::integer, 1), (-1, null, 1), (1, null, 1), (0, -1, 1),
    (3, 2, 1), (0, 5, 1), (5, 5, 1), (0, null, null), (0, null, 0), (0, null, 101)
  ) as bad(after_seq, through_seq, page_limit) loop
    perform pg_temp.manifest_denied(pg_temp.manifest_query(
      binding, invalid_cursor.after_seq, invalid_cursor.through_seq, invalid_cursor.page_limit
    ), '22023', 'malformed cursor is rejected');
  end loop;

  foreach candidate in array array[
    jsonb_populate_record(fixture, jsonb_build_object('company_id', other_tenant,
      'membership_id', other_grant.id, 'membership_updated_at', other_grant.updated_at)),
    jsonb_populate_record(fixture, jsonb_build_object('id', gen_random_uuid())),
    jsonb_populate_record(fixture, jsonb_build_object('workspace_scope', 'record')),
    jsonb_populate_record(fixture, jsonb_build_object('task', 'equity_cap_table')),
    jsonb_populate_record(fixture, jsonb_build_object('membership_id', gen_random_uuid()))
  ] loop
    bad_binding := pg_temp.manifest_binding(candidate, claims);
    perform pg_temp.manifest_denied(pg_temp.manifest_query(bad_binding, 0, null, 1),
      '42501', 'every manifest requires the exact run binding');
  end loop;

  candidate := jsonb_populate_record(fixture, jsonb_build_object('actor_id', second_actor,
    'membership_id', second_grant.id, 'membership_updated_at', second_grant.updated_at));
  perform pg_temp.manifest_denied(
    pg_temp.manifest_query(pg_temp.manifest_binding(candidate, second_claims), 0, null, 1),
    '42501', 'even a different actor with current workspace authority cannot substitute their grant');
  perform pg_temp.manifest_denied(
    pg_temp.manifest_query(pg_temp.manifest_binding(restricted_run, second_claims), 0, null, 1),
    '42501', 'the current actor role must allow the exact task');
  foreach bad_claims in array array[
    null::jsonb, claims - 'session_id', claims || '{"is_anonymous":true}',
    claims || '{"role":"service_role"}', claims || jsonb_build_object('session_id', second_session)
  ] loop
    perform pg_temp.manifest_denied(
      pg_temp.manifest_query(pg_temp.manifest_binding(fixture, bad_claims), 0, null, 1),
      '42501', 'manifest requires verified claims for this actor and session');
  end loop;
  reset role;

  foreach run_state in array array['running', 'succeeded', 'failed', 'cancelled'] loop
    update opencharter_private.agent_runs set status = run_state
    where company_id = tenant and id = fixture.id;
    set local role service_role;
    execute pg_temp.manifest_query(binding, 4, 4, 1) into strict page;
    perform pg_temp.manifest_assert(page.run_status = run_state and page.committed_last_sequence = 4
      and page.through_sequence = 4 and page.next_after_sequence is null and page.entries = '[]',
      'completed prefix check reports current run status and a matching head');
    execute pg_temp.manifest_query(binding, 3, 4, 1) into strict page;
    perform pg_temp.manifest_assert(page.entries = jsonb_build_array(entries[4]),
      'terminal history remains readable with live authority');
    reset role;
  end loop;

  update auth.sessions set not_after = clock_timestamp() - interval '1 second' where id = actor_session;
  set local role service_role;
  perform pg_temp.manifest_denied(pg_temp.manifest_query(binding, 4, 4, 1),
    '42501', 'final probe still requires an unexpired session');
  reset role;
  update auth.sessions set not_after = null where id = actor_session;

  update public.memberships set role = 'member', workspace_scopes = array['equity'] where id = actor_grant.id;
  set local role service_role;
  perform pg_temp.manifest_denied(pg_temp.manifest_query(binding, 2, 3, 2),
    '42501', 'pinned paging still requires the current membership version');
  reset role;
end;
$$;
