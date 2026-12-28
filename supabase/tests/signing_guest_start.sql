-- Run with migrated, isolated PostgreSQL. The fixtures and grants roll back on their own.
create function pg_temp.assert_guest_start(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing guest start assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_guest_start(p_sql text, p_code text, p_case text,
  p_message text default null, p_prefix text default null)
returns void language plpgsql as $$
declare
  failure_message text;
  failure_detail text;
  failure_hint text;
  failure_constraint text;
begin
  execute p_sql;
  raise exception 'Signing guest start unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failure_message = message_text, failure_detail = pg_exception_detail,
    failure_hint = pg_exception_hint, failure_constraint = constraint_name;
  if sqlstate <> p_code
    or (p_message is not null and (
      failure_message is distinct from p_message or failure_detail <> ''
      or failure_hint <> '' or failure_constraint <> ''
    ))
    or (p_prefix is not null and not starts_with(failure_message, p_prefix))
  then
    raise exception 'Signing guest start assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.guest_start_ms(p_at timestamptz)
returns bigint language sql immutable as $$
  select floor(extract(epoch from p_at) * 1000)::bigint;
$$;

create function pg_temp.guest_start_fixture(p_company uuid, p_flow uuid, p_family text,
  p_started bigint, p_proof_set integer, p_origin text default 'https://signing.example.test')
returns jsonb language sql immutable as $$
  with proofs as (
    select array_agg(rpad(to_hex(p_proof_set * 5 + n), 43, 'A') order by n) as v
    from generate_series(1, 5) as g(n)
  )
  select jsonb_build_object(
    'binding', jsonb_build_object(
      'companyId', p_company, 'origin', p_origin, 'family', p_family, 'flowId', p_flow,
      'keyGeneration', 7, 'bindingGeneration', 1, 'startedAt', p_started,
      'expiresAt', p_started + 900000, 'cookieVerifier', v[1], 'tabVerifier', v[2]
    ),
    'current', jsonb_build_object(
      'context', jsonb_build_object(
        'stage', 'redeem', 'flowId', p_flow, 'generation', 1, 'issuedAt', p_started,
        'expiresAt', p_started + 900000
      ),
      'redeem', v[3], 'continue', v[4], 'logout', v[5]
    )
  ) from proofs;
$$;

create function pg_temp.guest_start_call(p_company uuid, p_origin text, p_family text,
  p_flow uuid, p_generation bigint, p_durable jsonb)
returns text language sql immutable as $$
  select format('select opencharter_private.create_signing_guest_start(%L,%L,%L,%L,%L,%L)',
    p_company, p_origin, p_family, p_flow, p_generation, p_durable);
$$;

create function pg_temp.guest_start_credential_snapshot(p_company uuid)
returns jsonb language sql stable as $$
  select jsonb_build_array(
    (select jsonb_agg(to_jsonb(i) order by i.verifier)
      from opencharter_private.signing_guest_invitations as i where i.company_id = p_company),
    (select jsonb_agg(to_jsonb(c) order by c.id)
      from opencharter_private.signing_guest_challenges as c where c.company_id = p_company),
    (select jsonb_agg(to_jsonb(s) order by s.id)
      from opencharter_private.signing_guest_sessions as s where s.company_id = p_company),
    (select jsonb_agg(to_jsonb(m) order by m.assignment_id, m.budget)
      from opencharter_private.signing_guest_limits as m where m.company_id = p_company)
  );
$$;

do $signing_guest_start$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  capacity_company uuid := gen_random_uuid();
  missing_company uuid := gen_random_uuid();
  uuid_nil constant uuid := '00000000-0000-0000-0000-000000000000';
  home_flow uuid := gen_random_uuid();
  tab_flow uuid := gen_random_uuid();
  probe_flow uuid := gen_random_uuid();
  short_away_flow uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  envelope uuid := gen_random_uuid();
  review uuid := gen_random_uuid();
  assignment uuid := gen_random_uuid();
  challenge uuid := gen_random_uuid();
  started bigint;
  short_end timestamptz;
  candidate jsonb;
  home_durable jsonb;
  credential_snapshot jsonb;
  probe jsonb;
  probe_insert text;
  probe_call text;
  retire_call text;
  db_role name;
  operation text;
  affected integer;
  sample record;
  start_table constant regclass := 'opencharter_private.signing_guest_starts'::regclass;
  create_proc constant regprocedure :=
    'opencharter_private.create_signing_guest_start(uuid,text,text,uuid,bigint,jsonb)'::regprocedure;
  retire_proc constant regprocedure :=
    'opencharter_private.retire_expired_signing_guest_starts(uuid)'::regprocedure;
  guard_proc constant regprocedure := 'opencharter_private.guard_signing_guest_start()'::regprocedure;
  table_acl constant text := 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN';
  column_acl constant text := 'SELECT, INSERT, UPDATE, REFERENCES';
  origin constant text := 'https://signing.example.test';
  invalid_message constant text := 'Invalid signing guest start';
  duplicate_message constant text := 'Signing guest start identity already used';
  capacity_message constant text := 'Signing guest start capacity reached';
  wrap constant jsonb := '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","tag":"AAAAAAAAAAAAAAAAAAAAAA"}';
  invitation_verifier constant text := repeat('I', 43);
begin
  perform pg_temp.assert_guest_start((select relrowsecurity and relforcerowsecurity
    from pg_catalog.pg_class where oid = start_table), 'RLS is enabled and forced');
  perform pg_temp.assert_guest_start((
    select count(*) = 4 and array_agg(polcmd::text order by polcmd) filter (where
      polpermissive and polroles = array[0::oid]
      and pg_get_expr(polqual, polrelid) is not distinct from
        case when polcmd in ('d', 'r', 'w') then 'false' end
      and pg_get_expr(polwithcheck, polrelid) is not distinct from
        case when polcmd in ('a', 'w') then 'false' end
    ) = array['a', 'd', 'r', 'w'] from pg_catalog.pg_policy where polrelid = start_table
  ), 'all four RLS operations deny access');
  perform pg_temp.assert_guest_start(exists (
    select 1 from pg_catalog.pg_constraint as c
    where c.conrelid = start_table and c.confrelid = 'public.companies'::regclass
      and c.contype = 'f' and not c.condeferrable
      and c.conkey = array[(select attnum from pg_catalog.pg_attribute
        where attrelid = start_table and attname = 'company_id')]
      and c.confkey = array[(select attnum from pg_catalog.pg_attribute
        where attrelid = c.confrelid and attname = 'id')]
  ), 'the sole parent is the exact company');
  perform pg_temp.assert_guest_start((
    select count(*) = 3 and bool_and(not prosecdef and provolatile = 'v')
    from pg_catalog.pg_proc where oid in (create_proc, retire_proc, guard_proc)
  ), 'start commands and guard are volatile invokers');
  perform pg_temp.assert_guest_start((
    select count(*) = 4 and bool_and(tgenabled = 'A' and tgqual is null and tgnargs = 0)
    from pg_catalog.pg_trigger where tgrelid = start_table and not tgisinternal and (
      (tgname = 'signing_guest_starts_admit' and tgtype = 1 + 2 + 4 and tgfoid = guard_proc)
      or (tgname = 'signing_guest_starts_expired_only' and tgtype = 1 + 2 + 8 and tgfoid = guard_proc)
      or (tgname = 'signing_guest_starts_keep_binding' and tgtype = 1 + 2 + 16
        and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure)
      or (tgname = 'signing_guest_starts_keep_history_on_truncate' and tgtype = 2 + 32
        and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure)
    )
  ), 'unconditional admission and history trigger metadata');

  begin
    insert into public.companies (id, name)
    values (home, 'Fictional Guest Start Home'), (away, 'Fictional Guest Start Away'),
      (capacity_company, 'Fictional Guest Start Capacity');

    -- Populate all earlier credential relations to detect any write to an existing row.
    insert into public.company_keys (company_id, wrapped_key)
    values (home, wrap || jsonb_build_object('ciphertext', repeat('A', 43), 'masterKeyVersion', 1));
    insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
    values (home, envelope, 'signing', 'standard', 1, wrap || jsonb_build_object('ciphertext', repeat('A', 43)));
    insert into opencharter_private.signing_envelope_reviews
      (company_id, envelope_id, id, revision_number, mode, review_commitment, recipient_routing)
    values (home, envelope, review, 1, 'standard', decode(repeat('ab', 32), 'hex'), 'parallel');
    insert into opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
       contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
    values (home, envelope, review, 1, assignment, gen_random_uuid(), gen_random_uuid(), 'signing', 'standard',
      'signer', 'parallel', wrap || jsonb_build_object('ciphertext', repeat('A', 64)));
    insert into opencharter_private.signing_guest_invitations
      (company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
       purpose, verifier, key_version, expires_at)
    values (home, envelope, review, assignment, 'signing', 'standard', 'signer', 'sign',
      invitation_verifier, 1, date_trunc('milliseconds', clock_timestamp()) + interval '10 minutes');
    update opencharter_private.signing_guest_invitations set consumed_at = clock_timestamp()
      where company_id = home and verifier = invitation_verifier;
    insert into opencharter_private.signing_guest_challenges
      (company_id, id, invitation_verifier, verifier, expires_at)
    values (home, challenge, invitation_verifier, repeat('A', 43),
      date_trunc('milliseconds', clock_timestamp()) + interval '9 minutes');
    update opencharter_private.signing_guest_challenges set consumed_at = clock_timestamp()
      where company_id = home and id = challenge;
    insert into opencharter_private.signing_guest_sessions
      (company_id, id, challenge_id, verifier, expires_at)
    values (home, gen_random_uuid(), challenge, repeat('E', 43),
      date_trunc('milliseconds', clock_timestamp()) + interval '14 minutes');
    perform pg_temp.assert_guest_start(opencharter_private.meter_signing_guest_limit(
      home, envelope, review, assignment, 'issue', gen_random_uuid()) = 'allowed', 'meter fixture populated');
    credential_snapshot := pg_temp.guest_start_credential_snapshot(home);
    perform pg_temp.assert_guest_start(
      (select bool_and(jsonb_typeof(x) = 'array' and jsonb_array_length(x) = 1)
      from jsonb_array_elements(credential_snapshot) as v(x)), 'all four credential relations populated');

    started := pg_temp.guest_start_ms(clock_timestamp());
    home_durable := pg_temp.guest_start_fixture(home, home_flow, 'signer', started, 1);
    perform opencharter_private.create_signing_guest_start(home, origin, 'signer', home_flow, 7, home_durable);
    perform opencharter_private.create_signing_guest_start(home, origin, 'viewer', tab_flow, 7,
      pg_temp.guest_start_fixture(home, tab_flow, 'viewer', started, 2));
    perform opencharter_private.create_signing_guest_start(away, origin, 'signer', home_flow, 7,
      pg_temp.guest_start_fixture(away, home_flow, 'signer', started, 3));

    perform pg_temp.assert_guest_start((
      select jsonb_build_object(
        'binding', jsonb_build_object(
          'companyId', s.company_id, 'origin', s.origin, 'family', s.family, 'flowId', s.flow_id,
          'keyGeneration', s.key_generation, 'bindingGeneration', s.binding_generation,
          'startedAt', s.started_at_ms, 'expiresAt', s.expires_at_ms,
          'cookieVerifier', s.cookie_verifier, 'tabVerifier', s.tab_verifier
        ),
        'current', jsonb_build_object(
          'context', jsonb_build_object(
            'stage', 'redeem', 'flowId', s.flow_id, 'generation', s.command_generation,
            'issuedAt', s.started_at_ms, 'expiresAt', s.expires_at_ms
          ),
          'redeem', s.redeem_verifier, 'continue', s.continue_verifier, 'logout', s.logout_verifier
        )
      ) = home_durable
      from opencharter_private.signing_guest_starts as s where s.company_id = home and s.flow_id = home_flow
    ), 'owner reads the exact T155 durable projection');

    probe := pg_temp.guest_start_fixture(home, probe_flow, 'signer', started, 4);
    probe_call := pg_temp.guest_start_call(home, origin, 'signer', probe_flow, 7, probe);
    probe_insert := format('insert into %s values (%L,%L,%L,%L,7,1,1,%L,%L,%L,%L,%L,%L,%L)',
      start_table, home, probe_flow, origin, 'signer', started, started + 900000,
      probe #>> '{binding,cookieVerifier}', probe #>> '{binding,tabVerifier}',
      probe #>> '{current,redeem}', probe #>> '{current,continue}', probe #>> '{current,logout}');
    retire_call := format('select opencharter_private.retire_expired_signing_guest_starts(%L)', home);

    for sample in select * from (values
      ('crossed company', jsonb_set(probe, '{binding,companyId}', to_jsonb(away))),
      ('crossed origin', jsonb_set(probe, '{binding,origin}', to_jsonb('https://elsewhere.example.test'::text))),
      ('crossed family', jsonb_set(probe, '{binding,family}', to_jsonb('viewer'::text))),
      ('crossed flow', jsonb_set(probe, '{binding,flowId}', to_jsonb(tab_flow))),
      ('crossed current flow', jsonb_set(probe, '{current,context,flowId}', to_jsonb(tab_flow))),
      ('crossed key generation', jsonb_set(probe, '{binding,keyGeneration}', '6')),
      ('wrong binding generation', jsonb_set(probe, '{binding,bindingGeneration}', '2')),
      ('wrong command generation', jsonb_set(probe, '{current,context,generation}', '2')),
      ('unsupported assigned stage', jsonb_set(probe, '{current,context,stage}', to_jsonb('code'::text))),
      ('unexpected stored data', probe || jsonb_build_object('extra', 'synthetic fixture marker')),
      ('unknown challenge', jsonb_set(probe, '{current,context,challenge}', jsonb_build_object('id', challenge))),
      ('missing required proof', probe #- '{current,continue}'),
      ('overlong proof', jsonb_set(probe, '{current,redeem}', to_jsonb(repeat('A', 44)))),
      ('noncanonical padding bits', jsonb_set(probe, '{current,redeem}', to_jsonb(repeat('A', 42) || 'B'))),
      ('noncanonical alphabet', jsonb_set(probe, '{current,redeem}', to_jsonb(repeat('A', 42) || '='))),
      ('duplicated proof', jsonb_set(probe, '{current,logout}', probe #> '{binding,tabVerifier}')),
      ('shifted issue time', jsonb_set(probe, '{current,context,issuedAt}', to_jsonb(started - 1))),
      ('crossed expiry', jsonb_set(probe, '{current,context,expiresAt}', to_jsonb(started + 900001))),
      ('overlong binding', jsonb_set(jsonb_set(probe, '{binding,expiresAt}', to_jsonb(started + 900001)),
        '{current,context,expiresAt}', to_jsonb(started + 900001))),
      ('shortened binding', jsonb_set(jsonb_set(probe, '{binding,expiresAt}', to_jsonb(started + 899999)),
        '{current,context,expiresAt}', to_jsonb(started + 899999))),
      ('unsafe numeric input', jsonb_set(probe, '{binding,startedAt}', '9223372036854775808')),
      ('typed deadline', jsonb_set(probe, '{binding,startedAt}', to_jsonb(started::text))),
      ('future issue time', pg_temp.guest_start_fixture(home, probe_flow, 'signer', started + 60000, 4)),
      ('at or after exclusive expiry', pg_temp.guest_start_fixture(home, probe_flow, 'signer',
        pg_temp.guest_start_ms(clock_timestamp()) - 900000, 4))
    ) as tests(label, durable) loop
      perform pg_temp.deny_guest_start(pg_temp.guest_start_call(home, origin, 'signer', probe_flow, 7, sample.durable),
        '23514', sample.label, invalid_message);
    end loop;

    perform pg_temp.deny_guest_start(pg_temp.guest_start_call(home, 'https://a.example.test/path', 'signer', probe_flow, 7,
      pg_temp.guest_start_fixture(home, probe_flow, 'signer', started, 4, 'https://a.example.test/path')),
      '23514', 'configured origin cannot include a path', invalid_message);
    perform pg_temp.deny_guest_start(pg_temp.guest_start_call(home, origin, 'signer', probe_flow, 4294967296,
      jsonb_set(probe, '{binding,keyGeneration}', '4294967296')), '23514', 'key generation overflow', invalid_message);
    perform pg_temp.deny_guest_start(pg_temp.guest_start_call(home, origin, 'signer', uuid_nil, 7,
      pg_temp.guest_start_fixture(home, uuid_nil, 'signer', started, 4)), '23514', 'UUID version and variant', invalid_message);
    perform pg_temp.deny_guest_start(pg_temp.guest_start_call(missing_company, origin, 'signer', probe_flow, 7,
      pg_temp.guest_start_fixture(missing_company, probe_flow, 'signer', started, 4)),
      '23514', 'missing company', invalid_message);
    perform pg_temp.deny_guest_start(format('select opencharter_private.retire_expired_signing_guest_starts(%L)',
      missing_company), '23514', 'retirement requires exact company', invalid_message);
    perform pg_temp.deny_guest_start(pg_temp.guest_start_call(home, origin, 'signer', home_flow, 7, home_durable),
      '23505', 'duplicate start', duplicate_message);
    perform pg_temp.deny_guest_start(pg_temp.guest_start_call(home, origin, 'signer', home_flow, 7,
      pg_temp.guest_start_fixture(home, home_flow, 'signer', started, 4)),
      '23505', 'existing flow cannot be replaced', duplicate_message);
    perform pg_temp.deny_guest_start(pg_temp.guest_start_call(home, origin, 'signer', probe_flow, 7,
      jsonb_set(probe, '{current,redeem}', home_durable #> '{binding,cookieVerifier}')),
      '23505', 'existing proof from another tab and slot cannot be reused', duplicate_message);

    perform pg_temp.deny_guest_start(format('update %s set family = %L', start_table, 'viewer'),
      '55000', 'owner cannot change a live start');
    perform pg_temp.deny_guest_start(format('delete from %s', start_table),
      '23514', 'owner cannot delete a live start', invalid_message);
    perform pg_temp.assert_guest_start(opencharter_private.retire_expired_signing_guest_starts(home) = 0,
      'retirement preserves live starts');

    begin
      execute probe_call;
      perform pg_temp.assert_guest_start(exists (select 1 from opencharter_private.signing_guest_starts
        where company_id = home and flow_id = probe_flow), 'owner creates a start before rollback');
      raise exception 'Roll back start creation' using errcode = 'OC201';
    exception when sqlstate 'OC201' then
      null;
    end;
    perform pg_temp.assert_guest_start(not exists (select 1 from opencharter_private.signing_guest_starts
      where company_id = home and flow_id = probe_flow), 'rolled-back creation leaves no start');

    -- Two waves fill both limits without shortening any T155 binding.
    for wave in 1..2 loop
      short_end := date_trunc('milliseconds', clock_timestamp()) + interval '3 seconds';
      started := pg_temp.guest_start_ms(short_end) - 900000;

      if wave = 1 then
        perform opencharter_private.create_signing_guest_start(away, origin, 'viewer', short_away_flow, 7,
          pg_temp.guest_start_fixture(away, short_away_flow, 'viewer', started, 5));
      end if;

      for slot in 1..16 loop
        declare
          flow uuid := gen_random_uuid();
        begin
          perform opencharter_private.create_signing_guest_start(capacity_company, origin, 'signer', flow, 7,
            pg_temp.guest_start_fixture(capacity_company, flow, 'signer', started, 100 * wave + slot));
        end;
      end loop;
      if wave = 1 then
        perform pg_temp.deny_guest_start(pg_temp.guest_start_call(capacity_company, origin, 'signer', probe_flow, 7,
          pg_temp.guest_start_fixture(capacity_company, probe_flow, 'signer', started, 6)),
          'OC156', 'seventeenth live start rejected', capacity_message);
      end if;
      perform pg_sleep_until(short_end);
    end loop;

    started := pg_temp.guest_start_ms(clock_timestamp());
    candidate := pg_temp.guest_start_fixture(capacity_company, probe_flow, 'signer', started, 6);
    perform pg_temp.deny_guest_start(pg_temp.guest_start_call(capacity_company, origin, 'signer', probe_flow, 7, candidate),
      'OC156', 'retained limit rejects admission even when every prior binding expired', capacity_message);
    begin
      perform pg_temp.assert_guest_start(opencharter_private.retire_expired_signing_guest_starts(capacity_company) = 8,
        'retirement deletes one bounded batch');
      raise exception 'Roll back stale guest start retirement' using errcode = 'OC201';
    exception when sqlstate 'OC201' then
      null;
    end;
    perform pg_temp.assert_guest_start((select count(*) = 32 from opencharter_private.signing_guest_starts
      where company_id = capacity_company), 'retirement rolls back and restores all retained rows');
    perform pg_temp.assert_guest_start(opencharter_private.retire_expired_signing_guest_starts(capacity_company) = 8,
      'one batch makes capacity available');
    perform pg_temp.assert_guest_start((select count(*) = 8 from opencharter_private.signing_guest_starts
      where company_id = capacity_company and expires_at_ms < pg_temp.guest_start_ms(short_end)),
      'retirement removes the earliest expiries first');
    perform opencharter_private.create_signing_guest_start(capacity_company, origin, 'signer', probe_flow, 7, candidate);
    for batch in 1..3 loop
      perform pg_temp.assert_guest_start(opencharter_private.retire_expired_signing_guest_starts(capacity_company) = 8,
        'each explicit retirement is bounded');
    end loop;
    perform pg_temp.assert_guest_start(opencharter_private.retire_expired_signing_guest_starts(capacity_company) = 0
      and exists (select 1 from opencharter_private.signing_guest_starts
        where company_id = capacity_company and flow_id = probe_flow),
      'recovered company retains its new live start');
    perform pg_temp.assert_guest_start((select count(*) = 2 from opencharter_private.signing_guest_starts
      where company_id = away), 'retirement leaves the other tenant untouched');
    perform pg_temp.assert_guest_start(opencharter_private.retire_expired_signing_guest_starts(away) = 1,
      'another tenant retires its own expired start');
    perform pg_temp.assert_guest_start((select count(*) = 2 from opencharter_private.signing_guest_starts
      where company_id = home), 'other tenant cleanup leaves both home tabs');

    -- First exercise the table ACL, independently of schema usage or forced RLS.
    grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
      values (actor, actor::text || '@example.test', now(), false);
    insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin');

    foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      perform pg_temp.assert_guest_start(not has_table_privilege(db_role, start_table, table_acl)
        and not has_any_column_privilege(db_role, start_table, column_acl)
        and not has_function_privilege(db_role, create_proc, 'EXECUTE')
        and not has_function_privilege(db_role, retire_proc, 'EXECUTE')
        and not has_function_privilege(db_role, guard_proc, 'EXECUTE'), db_role || ' has no effective privileges');
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
      execute format('set local role %I', db_role);
      if db_role = 'authenticated' then
        perform pg_temp.assert_guest_start(
          opencharter_private.has_role(home, array['admin'])
          and exists (select 1 from public.companies where id = home)
          and not exists (select 1 from public.companies where id = away), 'authenticated home-tenant admin control');
      end if;
      set local row_security = off;
      foreach operation in array array[
        format('select * from %s where company_id = %L', start_table, home),
        format('select * from %s where company_id = %L', start_table, away),
        probe_insert, format('update %s set family = %L', start_table, 'viewer'),
        format('delete from %s', start_table), probe_call, retire_call
      ] loop
        perform pg_temp.deny_guest_start(operation, '42501', db_role || ' ACL denies the operation');
      end loop;
      set local row_security = on;
      set local role none;
    end loop;

    -- PostgreSQL applies BEFORE INSERT triggers before WITH CHECK. For the RLS
    -- probe, temporarily turn off the insertion guard so its company lock and
    -- invoker privileges cannot mask a broken policy.
    alter table opencharter_private.signing_guest_starts disable trigger signing_guest_starts_admit;
    grant select, insert, update, delete on opencharter_private.signing_guest_starts to anon, authenticated;
    foreach db_role in array array['anon', 'authenticated']::name[] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
      execute format('set local role %I', db_role);
      execute format('select count(*) from %s where company_id in (%L,%L)', start_table, home, away) into affected;
      perform pg_temp.assert_guest_start(affected = 0, db_role || ' RLS hides populated tenants');
      perform pg_temp.deny_guest_start(probe_insert, '42501', db_role || ' RLS rejects a valid insert',
        null, 'new row violates row-level security policy');
      execute format('update %s set family = %L', start_table, 'viewer');
      get diagnostics affected = row_count;
      perform pg_temp.assert_guest_start(affected = 0, db_role || ' RLS denies a constant update');
      execute format('delete from %s', start_table);
      get diagnostics affected = row_count;
      perform pg_temp.assert_guest_start(affected = 0, db_role || ' RLS denies an unconditional delete');
      perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
      execute format('select count(*) from %s', start_table) into affected;
      perform pg_temp.assert_guest_start(affected = 0, db_role || ' worker claim cannot change RLS');
      set local row_security = off;
      perform pg_temp.deny_guest_start(format('select * from %s', start_table),
        '42501', db_role || ' row_security off cannot bypass RLS');
      set local row_security = on;
      set local role none;
    end loop;

    alter table opencharter_private.signing_guest_starts enable always trigger signing_guest_starts_admit;
    execute probe_call;
    perform pg_temp.assert_guest_start((select count(*) filter (where company_id = home) = 3
      and count(*) filter (where company_id = away) = 1 from opencharter_private.signing_guest_starts
      where company_id in (home, away)), 'privileged owner fixture can create and read populated rows');
    perform pg_temp.assert_guest_start(
      pg_temp.guest_start_credential_snapshot(home) = credential_snapshot
      and pg_temp.guest_start_credential_snapshot(away) = '[null,null,null,null]'::jsonb
      and pg_temp.guest_start_credential_snapshot(capacity_company) = '[null,null,null,null]'::jsonb,
      'start creation and retirement leave invitations, challenges, sessions and limits unchanged');

    raise exception 'Roll back signing guest start fixtures' using errcode = 'OC200';
  exception when sqlstate 'OC200' then
    null;
  end;

  perform pg_temp.assert_guest_start(not exists (
    select 1 from public.companies where id in (home, away, capacity_company)
  ) and not exists (
    select 1 from opencharter_private.signing_guest_starts where company_id in (home, away, capacity_company)
  ), 'fixture records roll back');
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
    perform pg_temp.assert_guest_start(not has_table_privilege(db_role, start_table, table_acl)
      and not has_any_column_privilege(db_role, start_table, column_acl), db_role || ' fixture grants roll back');
  end loop;
end;
$signing_guest_start$;
