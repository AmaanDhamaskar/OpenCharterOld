-- The database test runner wraps all suites in one rollback-only transaction.
create function pg_temp.assert_signing_event(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing event assertion failed: %', p_case;
  end if;
end;
$$;

-- Project fixtures into the typed inputs and exercise each private entry point as the caller.
create function pg_temp.call_signing_event_helper(p_function text, p_event jsonb)
returns bytea language plpgsql as $$
declare
  result bytea;
begin
  execute format('select opencharter_private.%I($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', p_function)
  into result using
    (p_event ->> 'version')::integer,
    (p_event ->> 'companyId')::uuid,
    (p_event ->> 'envelopeId')::uuid,
    (p_event ->> 'reviewRevisionId')::uuid,
    (p_event ->> 'sequence')::integer,
    (p_event ->> 'occurredAt')::timestamptz,
    p_event ->> 'type',
    p_event ->> 'principalKind',
    (p_event ->> 'principalId')::uuid,
    decode(p_event ->> 'sourceCommitment', 'hex'),
    (p_event ->> 'evidenceId')::uuid,
    decode(p_event ->> 'previousDigest', 'hex');
  return result;
end;
$$;

do $$
declare
  first_vector text := $json${"version":1,"companyId":"7a000000-0000-4000-8000-000000000001","envelopeId":"7a000000-0000-4000-8000-000000000002","reviewRevisionId":"7a000000-0000-4000-8000-000000000003","sequence":1,"occurredAt":"2024-02-29T03:04:05.006Z","type":"sent","principalKind":"service","principalId":"7a000000-0000-4000-8000-000000000004","sourceCommitment":"abababababababababababababababababababababababababababababababab","evidenceId":"7a000000-0000-4000-8000-000000000005","previousDigest":"0000000000000000000000000000000000000000000000000000000000000000"}$json$;
  first_digest bytea := sha256(convert_to(first_vector, 'UTF8'));
  second_vector text := $json${"version":1,"companyId":"7a000000-0000-4000-8000-000000000001","envelopeId":"7a000000-0000-4000-8000-000000000002","reviewRevisionId":"7a000000-0000-4000-8000-000000000003","sequence":2,"occurredAt":"2024-02-29T03:04:06.070Z","type":"viewed","principalKind":"recipient","principalId":"7a000000-0000-4000-8000-000000000006","sourceCommitment":"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","evidenceId":"7a000000-0000-4000-8000-000000000007","previousDigest":"$json$
    || encode(first_digest, 'hex') || '"}';
  expected text;
  event_row jsonb;
  changed_row jsonb;
  patch jsonb;
  setting text[];
  boundary text;
  field_name text;
  value text;
  helper text;
  db_role text;
  signature regprocedure;
  helpers text[] := array['canonical_signing_event_bytes', 'signing_event_digest'];
  invalid_patches jsonb[] := array[
    '{"version":0}', '{"version":2}',
    '{"sequence":0}', '{"sequence":-1}',
    '{"occurredAt":"0001-12-31 23:59:59.999+00 BC"}',
    '{"occurredAt":"10000-01-01 00:00:00+00"}',
    '{"occurredAt":"infinity"}', '{"occurredAt":"-infinity"}',
    '{"occurredAt":"2024-02-29T03:04:05.006001Z"}',
    '{"occurredAt":"9999-12-31T23:59:59.999999Z"}',
    '{"type":"unknown"}', '{"type":"Sent"}', '{"type":"sent "}', '{"type":"sent\n"}',
    '{"principalKind":"agent"}', '{"principalKind":"Member"}', '{"principalKind":"recipient "}',
    jsonb_build_object('type', repeat('x', 10000)),
    jsonb_build_object('sourceCommitment', repeat('ab', 31)),
    jsonb_build_object('sourceCommitment', repeat('ab', 33)),
    jsonb_build_object('previousDigest', repeat('00', 31)),
    jsonb_build_object('previousDigest', repeat('00', 33))
  ];
begin
  foreach setting slice 1 in array array[
    ['UTC', 'ISO, MDY', 'hex'],
    ['Pacific/Auckland', 'SQL, DMY', 'escape'],
    ['America/Los_Angeles', 'German, DMY', 'hex']
  ] loop
    perform set_config('TimeZone', setting[1], true);
    perform set_config('DateStyle', setting[2], true);
    perform set_config('bytea_output', setting[3], true);

    foreach expected in array array[first_vector, second_vector] loop
      event_row := expected::jsonb;
      perform pg_temp.assert_signing_event(
        pg_temp.call_signing_event_helper(helpers[1], event_row) = convert_to(expected, 'UTF8'),
        'owner canonical UTF-8 vector');
      perform pg_temp.assert_signing_event(
        pg_temp.call_signing_event_helper(helpers[2], event_row) = sha256(convert_to(expected, 'UTF8')),
        'owner SHA-256 of the independent vector bytes');
    end loop;
  end loop;

  event_row := first_vector::jsonb;
  foreach boundary in array array[
    '0001-01-01T00:00:00.000Z', '1500-03-01T00:00:00.001Z',
    '2000-02-29T23:59:59.999Z', '9999-12-31T23:59:59.999Z'
  ] loop
    changed_row := event_row || jsonb_build_object('occurredAt', boundary);
    expected := replace(first_vector, event_row ->> 'occurredAt', boundary);
    perform pg_temp.assert_signing_event(
      pg_temp.call_signing_event_helper(helpers[1], changed_row) = convert_to(expected, 'UTF8')
      and pg_temp.call_signing_event_helper(helpers[2], changed_row) = sha256(convert_to(expected, 'UTF8')),
      'Gregorian AD boundary bytes and digest');
  end loop;

  foreach value in array array[
    'send_authorized', 'sent', 'delivery_accepted', 'delivered', 'delivery_failed', 'delivery_unknown',
    'verified', 'viewed', 'downloaded', 'consented', 'signed', 'candidate_viewed', 'candidate_confirmed',
    'seal_authorized', 'seal_issued', 'completed', 'exported', 'permission_changed', 'revoked', 'expired',
    'cancelled', 'failed'
  ] loop
    changed_row := event_row || jsonb_build_object('type', value);
    expected := replace(first_vector, '"type":"sent"', format('"type":"%s"', value));
    perform pg_temp.assert_signing_event(
      pg_temp.call_signing_event_helper(helpers[1], changed_row) = convert_to(expected, 'UTF8'),
      'exact bytes for each allowed event type');
  end loop;

  foreach value in array array['member', 'recipient', 'service'] loop
    changed_row := event_row || jsonb_build_object('principalKind', value);
    expected := replace(first_vector, '"principalKind":"service"', format('"principalKind":"%s"', value));
    perform pg_temp.assert_signing_event(
      pg_temp.call_signing_event_helper(helpers[1], changed_row) = convert_to(expected, 'UTF8'),
      'exact bytes for each allowed principal kind');
  end loop;

  changed_row := event_row || '{"sequence":2147483647}'::jsonb;
  expected := replace(first_vector, '"sequence":1', '"sequence":2147483647');
  perform pg_temp.assert_signing_event(
    pg_temp.call_signing_event_helper(helpers[1], changed_row) = convert_to(expected, 'UTF8'),
    'maximum sequence without padding or exponent');

  foreach patch in array array[
    '{"companyId":"7a000000-0000-4000-8000-000000000008"}',
    '{"envelopeId":"7a000000-0000-4000-8000-000000000008"}',
    '{"reviewRevisionId":"7a000000-0000-4000-8000-000000000008"}',
    '{"sequence":2}', '{"occurredAt":"2024-02-29T03:04:05.007Z"}',
    '{"type":"viewed"}', '{"principalKind":"member"}',
    '{"principalId":"7a000000-0000-4000-8000-000000000008"}',
    jsonb_build_object('sourceCommitment', repeat('01', 32)),
    '{"evidenceId":"7a000000-0000-4000-8000-000000000008"}'
  ]::jsonb[] loop
    perform pg_temp.assert_signing_event(
      pg_temp.call_signing_event_helper(helpers[2], event_row || patch) <> first_digest,
      'changed canonical field affects the event digest');
  end loop;

  changed_row := second_vector::jsonb || jsonb_build_object('previousDigest', repeat('01', 32));
  perform pg_temp.assert_signing_event(
    pg_temp.call_signing_event_helper(helpers[2], changed_row) <> sha256(convert_to(second_vector, 'UTF8')),
    'changed predecessor affects the event digest');

  for field_name in select jsonb_object_keys(event_row) loop
    invalid_patches := array_append(invalid_patches, jsonb_build_object(field_name, null::text));
  end loop;

  foreach helper in array helpers loop
    foreach patch in array invalid_patches loop
      begin
        perform pg_temp.call_signing_event_helper(helper, event_row || patch);
        raise exception 'Signing event helper accepted invalid input' using errcode = 'OC404';
      exception when invalid_parameter_value then
        perform pg_temp.assert_signing_event(sqlerrm = 'Invalid signing event', 'generic input diagnostic');
      end;
    end loop;

    signature := format(
      'opencharter_private.%I(integer,uuid,uuid,uuid,integer,timestamptz,text,text,uuid,bytea,uuid,bytea)', helper
    )::regprocedure;
    perform pg_temp.assert_signing_event(
      (select not prosecdef and proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (select 1 from aclexplode(proacl) where grantee = 0 and privilege_type = 'EXECUTE')
        from pg_catalog.pg_proc where oid = signature),
      'fixed search path, invoker rights and restricted PUBLIC ACL');
    foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      perform pg_temp.assert_signing_event(
        not has_function_privilege(db_role, signature, 'EXECUTE'), db_role || ' execute ACL');
    end loop;
  end loop;

  -- Give callers schema usage inside this subtransaction to isolate function ACL denials.
  grant usage on schema opencharter_private to anon, authenticated, service_role;
  foreach db_role in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', db_role);
    perform pg_temp.assert_signing_event(
      has_schema_privilege(current_user, 'opencharter_private', 'USAGE'), db_role || ' schema usage control');
    foreach helper in array helpers loop
      begin
        perform pg_temp.call_signing_event_helper(helper, event_row);
        raise exception 'Signing event helper allowed direct access' using errcode = 'OC404';
      exception when insufficient_privilege then
        perform pg_temp.assert_signing_event(
          sqlerrm = 'permission denied for function ' || helper, db_role || ' function execute denial');
      end;
    end loop;
    reset role;
  end loop;

  perform pg_temp.assert_signing_event(
    pg_temp.call_signing_event_helper(helpers[2], event_row) = first_digest, 'owner uses the same denied event');

  -- Restore temporary grants and session settings before the runner loads later suites.
  raise exception 'Roll back signing event fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$$;
