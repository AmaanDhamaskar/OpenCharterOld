-- The database runner wraps this suite in a rollback transaction.
create function pg_temp.agent_history_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'Agent history test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.agent_history_denied(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Agent history operation unexpectedly succeeded: %', p_label;
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent history test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.agent_history_binding(p_run opencharter_private.agent_runs, p_claims jsonb)
returns text language sql as $$
  select format('%L, %L, %L, %L, %L, %L, %L, %L', p_run.company_id, p_run.actor_id,
    p_run.membership_id, p_run.membership_updated_at, p_run.workspace_scope, p_run.task, p_run.id, p_claims);
$$;

create function pg_temp.agent_history_append(
  p_binding text, p_sequence integer, p_payload_id uuid, p_purpose text, p_envelope jsonb
)
returns text language sql as $$
  select format('select * from public.append_agent_run_event(%s, %L, %L, %L, %L)',
    p_binding, p_sequence, p_payload_id, p_purpose, p_envelope);
$$;

create function pg_temp.agent_history_read(p_binding text, p_after integer, p_limit integer)
returns text language sql as $$
  select format('select * from public.read_agent_run_events(%s, %L, %L)', p_binding, p_after, p_limit);
$$;

do $$
declare
  client record;
  fixture opencharter_private.agent_runs;
  actor_member public.memberships;
  actor_session uuid;
  actor_claims jsonb;
  binding text;
  append_sql text;
  read_sql text;
  envelope jsonb := '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"","tag":"AAAAAAAAAAAAAAAAAAAAAA"}';
  payload uuid;
  affected bigint;
  operation text;
  table_operations text[];
  exercise_rls boolean;
begin
  perform pg_temp.agent_history_assert(not exists (
    select 1 from pg_catalog.pg_class as c,
      lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) as p
    where c.oid = 'opencharter_private.agent_run_events'::regclass and p.grantee = 0
  ), 'PUBLIC has no table grants');
  perform pg_temp.agent_history_assert(exists (
    select 1 from pg_catalog.pg_trigger as t
    where t.tgrelid = 'opencharter_private.agent_run_events'::regclass
      and t.tgtype = 34 and t.tgenabled = 'O' and not t.tgisinternal
      and t.tgqual is null and t.tgnargs = 0
      and t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
  ), 'enabled unconditional before truncate guard');

  for client in select * from (values
    ('admin', 'record'), ('member', 'equity'), ('counsel', 'legal'),
    ('finance', 'compliance'), ('advisor', 'fundraising')
  ) as clients(actor_role, workspace) loop
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (gen_random_uuid(), gen_random_uuid()::text || '@example.test', now(), false)
    returning id into actor_member.user_id;
    insert into auth.sessions (id, user_id) values (gen_random_uuid(), actor_member.user_id)
    returning id into actor_session;
    insert into public.companies (name) values ('Fictional Agent History Company')
    returning id into actor_member.company_id;
    insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (actor_member.company_id, actor_member.user_id, client.actor_role,
      case when client.actor_role = 'admin' then '{}'::text[] else array[client.workspace] end)
    returning * into actor_member;
    insert into opencharter_private.agent_runs (
      company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task, request_id
    ) values (
      actor_member.company_id, actor_member.user_id, actor_member.id, actor_member.updated_at,
      client.workspace, 'interactive', 'vault_read', gen_random_uuid()
    ) returning * into fixture;

    actor_claims := jsonb_build_object('role', 'authenticated', 'sub', fixture.actor_id,
      'is_anonymous', false, 'session_id', actor_session);
    perform set_config('request.jwt.claims', actor_claims::text, true);
    binding := pg_temp.agent_history_binding(fixture, actor_claims);
    payload := gen_random_uuid();
    append_sql := pg_temp.agent_history_append(binding, 1, payload, 'input', envelope);
    read_sql := pg_temp.agent_history_read(binding, 0, 1);
    set local role authenticated;
    perform pg_temp.agent_history_denied(append_sql, '42501', client.actor_role || ' cannot append');
    perform pg_temp.agent_history_denied(read_sql, '42501', client.actor_role || ' cannot read ciphertext');
    reset role;

    -- The worker presents its own role and supplies the original actor claims independently.
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    set local role service_role;
    execute append_sql;
    execute 'select count(*) from (' || read_sql || ') as page' into strict affected;
    perform pg_temp.agent_history_assert(affected = 1, 'worker can access an exact authorized run');
    reset role;

    table_operations := array[
      format('select count(*) from opencharter_private.agent_run_events where company_id = %L', fixture.company_id),
      format('insert into opencharter_private.agent_run_events
        (company_id, run_id, sequence, payload_id, purpose, envelope) values (%L, %L, 2, %L, %L, %L)',
        fixture.company_id, fixture.id, gen_random_uuid(), 'output', envelope),
      format('update opencharter_private.agent_run_events set purpose = %L where company_id = %L',
        'checkpoint', fixture.company_id),
      format('delete from opencharter_private.agent_run_events where company_id = %L', fixture.company_id)
    ];

    set local role authenticated;
    foreach operation in array table_operations loop
      perform pg_temp.agent_history_denied(operation, '42501', 'app role cannot access the table directly');
    end loop;
    reset role;

    -- Temporary table grants let the suite exercise the policies themselves.
    begin
      grant select, insert, update, delete on opencharter_private.agent_run_events to authenticated;
      perform set_config('request.jwt.claims', actor_claims::text, true);
      set local role authenticated;
      perform pg_temp.agent_history_assert(row_security_active('opencharter_private.agent_run_events'),
        'app role uses RLS after the temporary grants');
      foreach operation in array table_operations loop
        if operation like 'insert%' then
          perform pg_temp.agent_history_denied(operation, '42501', 'RLS denies insert');
        elsif operation like 'select%' then
          execute operation into strict affected;
          perform pg_temp.agent_history_assert(affected = 0, 'RLS hides ciphertext');
        else
          execute operation;
          get diagnostics affected = row_count;
          perform pg_temp.agent_history_assert(affected = 0, 'RLS hides mutation targets');
        end if;
      end loop;
      reset role;
      raise sqlstate 'P0098';
    exception when sqlstate 'P0098' then
      null;
    end;
  end loop;

  foreach exercise_rls in array array[false, true] loop
    if exercise_rls then
      grant usage on schema opencharter_private to anon;
      grant select, insert, update, delete on opencharter_private.agent_run_events to anon;
    end if;
    set local role anon;
    perform pg_temp.agent_history_denied(append_sql, '42501', 'anonymous role cannot append');
    perform pg_temp.agent_history_denied(read_sql, '42501', 'anonymous role cannot read');
    foreach operation in array table_operations loop
      if not exercise_rls or operation like 'insert%' then
        perform pg_temp.agent_history_denied(operation, '42501', 'anonymous direct operation denied');
      elsif operation like 'select%' then
        execute operation into strict affected;
        perform pg_temp.agent_history_assert(affected = 0, 'RLS hides all rows from anonymous role');
      else
        execute operation;
        get diagnostics affected = row_count;
        perform pg_temp.agent_history_assert(affected = 0, 'RLS hides mutation targets from anonymous role');
      end if;
    end loop;
    reset role;
  end loop;
  revoke select, insert, update, delete on opencharter_private.agent_run_events from anon;
  revoke usage on schema opencharter_private from anon;

  set local role service_role;
  foreach operation in array table_operations loop
    perform pg_temp.agent_history_denied(operation, '42501', 'worker cannot access the table directly');
  end loop;
  perform pg_temp.agent_history_denied(
    'select opencharter_private.valid_agent_envelope(null)', '42501', 'worker cannot call private helpers');
  reset role;
end;
$$;

do $$
declare
  actor_member public.memberships;
  fixture opencharter_private.agent_runs;
  wrong_run opencharter_private.agent_runs;
  candidate opencharter_private.agent_runs;
  actor_session uuid;
  actor_claims jsonb;
  bad_claims jsonb;
  binding text;
  append_sql text;
  read_sql text;
  envelope jsonb := '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"","tag":"AAAAAAAAAAAAAAAAAAAAAA"}';
  bad_envelope jsonb;
  payload uuid := gen_random_uuid();
  next_payload uuid := gen_random_uuid();
  receipt record;
  retry record;
  page record;
  sequences integer[];
  state text;
  event_purpose text;
  next_sequence integer := 2;
  tenant_other uuid;
  tenant_other_grant public.memberships;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (gen_random_uuid(), gen_random_uuid()::text || '@example.test', now(), false)
  returning id into actor_member.user_id;
  insert into auth.sessions (id, user_id) values (gen_random_uuid(), actor_member.user_id)
  returning id into actor_session;
  insert into public.companies (name) values ('Fictional Journal Company') returning id into actor_member.company_id;
  insert into public.companies (name) values ('Fictional Unrelated Company') returning id into tenant_other;
  insert into public.memberships (company_id, user_id, role)
  values (actor_member.company_id, actor_member.user_id, 'admin') returning * into actor_member;
  insert into public.memberships (company_id, user_id, role)
  values (tenant_other, actor_member.user_id, 'admin') returning * into tenant_other_grant;
  insert into opencharter_private.agent_runs (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task, request_id
  ) values (
    actor_member.company_id, actor_member.user_id, actor_member.id, actor_member.updated_at,
    'equity', 'interactive', 'vault_read', gen_random_uuid()
  ) returning * into fixture;
  insert into opencharter_private.agent_runs (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task, request_id
  ) values (
    actor_member.company_id, actor_member.user_id, actor_member.id, actor_member.updated_at,
    'equity', 'interactive', 'vault_read', gen_random_uuid()
  ) returning * into wrong_run;
  actor_claims := jsonb_build_object('role', 'authenticated', 'sub', fixture.actor_id,
    'is_anonymous', false, 'session_id', actor_session);
  binding := pg_temp.agent_history_binding(fixture, actor_claims);
  append_sql := pg_temp.agent_history_append(binding, 1, payload, 'input', envelope);
  read_sql := pg_temp.agent_history_read(binding, 0, 4);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

  set local role service_role;
  execute read_sql into page;
  perform pg_temp.agent_history_assert(page.sequence is null, 'empty history is readable');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_append(binding, 2, payload, 'input', envelope),
    '22023', 'first sequence must be one');

  -- A receipt from a rolled-back transaction leaves no reserved sequence or payload.
  begin
    execute append_sql into strict receipt;
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then
    null;
  end;
  execute read_sql into page;
  perform pg_temp.agent_history_assert(page.sequence is null, 'rolled-back event is absent');
  execute append_sql into strict receipt;
  perform pg_temp.agent_history_assert(receipt.company_id = fixture.company_id and receipt.run_id = fixture.id
    and receipt.actor_id = fixture.actor_id and receipt.sequence = 1 and receipt.payload_id = payload
    and receipt.purpose = 'input' and isfinite(receipt.created_at), 'append returns bound database receipt');

  perform pg_temp.agent_history_denied(pg_temp.agent_history_append(binding, 2, payload, 'input', envelope),
    '23505', 'retry cannot change the sequence');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_append(binding, 1, payload, 'output', envelope),
    '23505', 'retry cannot change the purpose');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_append(
    binding, 1, payload, 'input', envelope || '{"ciphertext":"AA"}'), '23505', 'retry cannot change the envelope');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_append(binding, 1, next_payload, 'input', envelope),
    '22023', 'occupied sequence cannot be used with a different payload');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_append(
    pg_temp.agent_history_binding(wrong_run, actor_claims), 1, payload, 'input', envelope
  ), '23505', 'payload ID cannot be reused in another run in the company');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_append(binding, 3, next_payload, 'output', envelope),
    '22023', 'cannot skip a sequence');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_append(binding, 0, next_payload, 'output', envelope),
    '22023', 'sequence must be positive');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_append(binding, 2, null, 'output', envelope),
    '22023', 'payload ID is required');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_append(binding, 2, next_payload, 'prompt', envelope),
    '22023', 'unknown purpose');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_read(binding, 0, 5), '22023', 'page has a strict cap');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_read(binding, 0, 0), '22023', 'page limit is positive');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_read(binding, -1, 1), '22023', 'cursor is nonnegative');
  perform pg_temp.agent_history_denied(pg_temp.agent_history_read(binding, null, 1), '22023', 'cursor is required');

  foreach bad_envelope in array array[
    null::jsonb, 'null'::jsonb, '[]'::jsonb, '{}'::jsonb, envelope - 'tag',
    envelope || '{"extra":true}', envelope || '{"formatVersion":2}', envelope || '{"formatVersion":"1"}',
    envelope || '{"nonce":"AAAAAAAAAAAAAAA"}', envelope || '{"nonce":"AAAAAAAAAAAAAAA+"}',
    envelope || '{"tag":"AAAAAAAAAAAAAAAAAAAAAB"}', envelope || '{"tag":null}',
    envelope || '{"ciphertext":42}', envelope || '{"ciphertext":"A"}', envelope || '{"ciphertext":"AA="}',
    envelope || '{"ciphertext":"AB"}', envelope || '{"ciphertext":"AAB"}', envelope || '{"ciphertext":"éA"}'
  ] loop
    perform pg_temp.agent_history_denied(pg_temp.agent_history_append(
      binding, 2, next_payload, 'checkpoint', bad_envelope
    ), '22023', 'invalid envelope shape or encoding');
  end loop;
  reset role;

  perform pg_temp.agent_history_assert(opencharter_private.valid_agent_envelope(
    envelope || jsonb_build_object('ciphertext', repeat('A', 11184811))
  ), 'canonical ciphertext at 8 MiB is valid');
  perform pg_temp.agent_history_assert(not opencharter_private.valid_agent_envelope(
    envelope || jsonb_build_object('ciphertext', repeat('A', 11184812))
  ), 'ciphertext over 8 MiB is invalid');

  update opencharter_private.agent_runs set status = 'running'
  where company_id = fixture.company_id and id = fixture.id;
  set local role service_role;
  foreach event_purpose in array array['tool-request', 'tool-result', 'checkpoint', 'output'] loop
    execute pg_temp.agent_history_append(binding, next_sequence, gen_random_uuid(),
      event_purpose, envelope || '{"ciphertext":"AAA"}');
    next_sequence := next_sequence + 1;
  end loop;
  execute append_sql into strict retry;
  perform pg_temp.agent_history_assert(to_jsonb(receipt) = to_jsonb(retry),
    'exact retry returns the original receipt after later events');
  execute 'select array_agg(sequence) from (' || read_sql || ') as page' into strict sequences;
  perform pg_temp.agent_history_assert(sequences = array[1, 2, 3, 4], 'first page is in replay order');
  execute pg_temp.agent_history_read(binding, 4, 4) into strict page;
  perform pg_temp.agent_history_assert(page.sequence = 5 and page.purpose = 'output'
    and page.actor_id = receipt.actor_id and page.envelope = (envelope || '{"ciphertext":"AAA"}'),
    'exclusive cursor returns the next bound envelope');
  reset role;

  foreach state in array array['succeeded', 'failed', 'cancelled'] loop
    update opencharter_private.agent_runs set status = state
    where company_id = fixture.company_id and id = fixture.id;
    set local role service_role;
    perform pg_temp.agent_history_denied(pg_temp.agent_history_append(binding, 6, next_payload, 'input', envelope),
      '42501', 'terminal run cannot append');
    perform pg_temp.agent_history_denied(append_sql, '42501', 'terminal run cannot retry');
    execute pg_temp.agent_history_read(binding, 4, 1) into strict page;
    perform pg_temp.agent_history_assert(page.sequence = 5, 'current actor can read terminal history');
    reset role;
  end loop;
  update opencharter_private.agent_runs set status = 'running'
  where company_id = fixture.company_id and id = fixture.id;

  foreach candidate in array array[
    jsonb_populate_record(fixture, jsonb_build_object('company_id', tenant_other,
      'membership_id', tenant_other_grant.id, 'membership_updated_at', tenant_other_grant.updated_at)),
    jsonb_populate_record(fixture, jsonb_build_object('id', gen_random_uuid())),
    jsonb_populate_record(fixture, jsonb_build_object('actor_id', gen_random_uuid())),
    jsonb_populate_record(fixture, jsonb_build_object('membership_id', gen_random_uuid())),
    jsonb_populate_record(fixture, jsonb_build_object('workspace_scope', 'record')),
    jsonb_populate_record(fixture, jsonb_build_object('task', 'equity_cap_table')),
    jsonb_populate_record(fixture, jsonb_build_object('membership_updated_at',
      fixture.membership_updated_at - interval '1 microsecond'))
  ] loop
    set local role service_role;
    perform pg_temp.agent_history_denied(pg_temp.agent_history_append(
      pg_temp.agent_history_binding(candidate, actor_claims), 1, payload, 'input', envelope
    ), '42501', 'append requires the exact run binding');
    perform pg_temp.agent_history_denied(pg_temp.agent_history_read(
      pg_temp.agent_history_binding(candidate, actor_claims), 0, 1
    ), '42501', 'read requires the exact run binding');
    reset role;
  end loop;

  foreach bad_claims in array array[
    null::jsonb, '{}'::jsonb, actor_claims - 'session_id', actor_claims || '{"is_anonymous":true}',
    actor_claims || '{"role":"service_role"}',
    actor_claims || jsonb_build_object('session_id', gen_random_uuid())
  ] loop
    set local role service_role;
    perform pg_temp.agent_history_denied(pg_temp.agent_history_append(
      pg_temp.agent_history_binding(fixture, bad_claims), 1, payload, 'input', envelope
    ), '42501', 'retry requires verified actor claims and live session');
    perform pg_temp.agent_history_denied(pg_temp.agent_history_read(
      pg_temp.agent_history_binding(fixture, bad_claims), 0, 1
    ), '42501', 'read requires verified actor claims and live session');
    reset role;
  end loop;

  update auth.sessions set not_after = now() - interval '1 second' where id = actor_session;
  set local role service_role;
  perform pg_temp.agent_history_denied(append_sql, '42501', 'expired session cannot recover receipt');
  perform pg_temp.agent_history_denied(read_sql, '42501', 'expired session cannot read');
  reset role;
  update auth.sessions set not_after = null where id = actor_session;

  update auth.users set banned_until = now() + interval '1 hour' where id = fixture.actor_id;
  set local role service_role;
  perform pg_temp.agent_history_denied(append_sql, '42501', 'banned actor cannot recover receipt');
  perform pg_temp.agent_history_denied(read_sql, '42501', 'banned actor cannot read');
  reset role;
  update auth.users set banned_until = null where id = fixture.actor_id;

  update public.memberships set role = 'member', workspace_scopes = array['equity'] where id = actor_member.id;
  set local role service_role;
  perform pg_temp.agent_history_denied(append_sql, '42501', 'edited grant cannot recover receipt');
  perform pg_temp.agent_history_denied(read_sql, '42501', 'edited grant cannot read');
  reset role;
  delete from public.memberships where id = actor_member.id;
  set local role service_role;
  perform pg_temp.agent_history_denied(append_sql, '42501', 'revoked grant cannot recover receipt');
  perform pg_temp.agent_history_denied(read_sql, '42501', 'revoked grant cannot read');
  reset role;

  perform pg_temp.agent_history_denied(format(
    'insert into opencharter_private.agent_run_events
      (company_id, run_id, sequence, payload_id, purpose, envelope) values (%L, %L, 1, %L, %L, %L)',
    tenant_other, fixture.id, gen_random_uuid(), 'output', envelope
  ), '23503', 'event foreign key qualifies its run by company');
  perform pg_temp.agent_history_denied(format(
    'update opencharter_private.agent_run_events set created_at = now() where company_id = %L and run_id = %L',
    fixture.company_id, fixture.id
  ), '55000', 'owner cannot overwrite history');
  perform pg_temp.agent_history_denied(format(
    'delete from opencharter_private.agent_run_events where company_id = %L and run_id = %L',
    fixture.company_id, fixture.id
  ), '55000', 'owner cannot remove history');
  perform pg_temp.agent_history_assert((
    select count(*) = 5 from opencharter_private.agent_run_events
    where company_id = fixture.company_id and run_id = fixture.id
  ), 'history survives denial and revocation');
end;
$$;
