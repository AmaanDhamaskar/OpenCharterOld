-- The disposable T163 runner applies migration 05600 before this fixture.
begin;

create function pg_temp.expect_start_projection_denial(
  company_id uuid, origin text, key_generation bigint, flow_id uuid
)
returns void
language plpgsql
as $$
declare
  message text;
  detail text;
  hint text;
  constraint_id text;
begin
  perform opencharter_private.read_signing_guest_start(company_id, origin, key_generation, flow_id);
  raise exception 'Unavailable start projection unexpectedly succeeded';
exception when check_violation then
  get stacked diagnostics message = message_text, detail = pg_exception_detail,
    hint = pg_exception_hint, constraint_id = constraint_name;
  if (message, detail, hint, constraint_id) is distinct from ('Invalid signing guest start', '', '', '') then
    raise exception 'Unavailable start projection exposed unexpected diagnostics';
  end if;
end;
$$;

do $start_projection$
declare
  home constant uuid := 'd1730000-0000-4000-8000-000000000001';
  away constant uuid := 'd1730000-0000-4000-8000-000000000002';
  missing_company constant uuid := 'd1730000-0000-4000-8000-000000000003';
  shared_flow constant uuid := 'd1730000-0000-4000-8000-000000000004';
  short_flow constant uuid := 'd1730000-0000-4000-8000-000000000005';
  missing_flow constant uuid := 'd1730000-0000-4000-8000-000000000006';
  configured_origin constant text := 'https://signing.example.test';
  key_generation constant bigint := 7;
  issue_ms bigint;
  expiry_ms bigint;
  short_expiry_ms bigint;
  fixture record;
  expected jsonb;
  db_role name;
begin
  insert into public.companies (id, name)
  values (home, 'Fictional start projection signer'), (away, 'Fictional start projection viewer');

  for fixture in
    select * from (values
      (home, shared_flow, 'signer', 65, 900000),
      (away, shared_flow, 'viewer', 70, 900000),
      (away, short_flow, 'viewer', 75, 3000)
    ) as starts(company_id, flow_id, family, proof_base, live_ms)
  loop
    expiry_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint + fixture.live_ms;
    issue_ms := expiry_ms - 900000;
    expected := jsonb_build_object(
      'binding', jsonb_build_object(
        'companyId', fixture.company_id, 'origin', configured_origin, 'family', fixture.family,
        'flowId', fixture.flow_id, 'keyGeneration', key_generation, 'bindingGeneration', 1,
        'startedAt', issue_ms, 'expiresAt', expiry_ms,
        'cookieVerifier', rpad(to_hex(fixture.proof_base + 1), 43, 'A'),
        'tabVerifier', rpad(to_hex(fixture.proof_base + 2), 43, 'A')
      ),
      'current', jsonb_build_object(
        'context', jsonb_build_object(
          'stage', 'redeem', 'flowId', fixture.flow_id, 'generation', 1,
          'issuedAt', issue_ms, 'expiresAt', expiry_ms
        ),
        'redeem', rpad(to_hex(fixture.proof_base + 3), 43, 'A'),
        'continue', rpad(to_hex(fixture.proof_base + 4), 43, 'A'),
        'logout', rpad(to_hex(fixture.proof_base + 5), 43, 'A')
      )
    );
    perform opencharter_private.create_signing_guest_start(
      fixture.company_id, configured_origin, fixture.family, fixture.flow_id, key_generation, expected
    );
    if opencharter_private.read_signing_guest_start(
      fixture.company_id, configured_origin, key_generation, fixture.flow_id
    ) is distinct from expected then
      raise exception 'Signing guest start did not return the exact pending projection';
    end if;
    if fixture.flow_id = short_flow then
      short_expiry_ms := expiry_ms;
    end if;
  end loop;

  -- Unknown and crossed tenant selectors and valid but mismatched configuration.
  perform pg_temp.expect_start_projection_denial(missing_company, configured_origin, key_generation, shared_flow);
  perform pg_temp.expect_start_projection_denial(home, configured_origin, key_generation, short_flow);
  perform pg_temp.expect_start_projection_denial(home, configured_origin, key_generation, missing_flow);
  perform pg_temp.expect_start_projection_denial(home, 'https://other.example.test', key_generation, shared_flow);
  perform pg_temp.expect_start_projection_denial(home, configured_origin || ':443', key_generation, shared_flow);
  perform pg_temp.expect_start_projection_denial(home, configured_origin, key_generation + 1, shared_flow);
  perform pg_temp.expect_start_projection_denial(home, configured_origin, 4294967296, shared_flow);

  -- A missing bind value also has the fixed unavailable outcome.
  perform pg_temp.expect_start_projection_denial(null, configured_origin, key_generation, shared_flow);
  perform pg_temp.expect_start_projection_denial(home, null, key_generation, shared_flow);
  perform pg_temp.expect_start_projection_denial(home, configured_origin, null, shared_flow);
  perform pg_temp.expect_start_projection_denial(home, configured_origin, key_generation, null);

  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
    execute format('set local role %I', db_role);
    begin
      perform opencharter_private.read_signing_guest_start(home, configured_origin, key_generation, shared_flow);
      raise exception 'An application role could call the signing guest start projection';
    exception when insufficient_privilege then
      null;
    end;
    set local role none;
  end loop;

  -- The same transaction sees expiry via wall-clock time before physical retirement.
  perform pg_sleep_until(to_timestamp(short_expiry_ms::double precision / 1000) + interval '1 millisecond');
  if not exists (select 1 from opencharter_private.signing_guest_starts as s
    where (s.company_id, s.flow_id) = (away, short_flow)) then
    raise exception 'Missing retained signing guest start before retirement';
  end if;
  perform pg_temp.expect_start_projection_denial(away, configured_origin, key_generation, short_flow);
  if opencharter_private.retire_expired_signing_guest_starts(away) <> 1 then
    raise exception 'Expected to retire exactly one expired signing guest start';
  end if;
  if exists (select 1 from opencharter_private.signing_guest_starts as s
    where (s.company_id, s.flow_id) = (away, short_flow)) then
    raise exception 'The expired signing guest start remained after retirement';
  end if;
  perform pg_temp.expect_start_projection_denial(away, configured_origin, key_generation, short_flow);
end;
$start_projection$;

rollback;

begin isolation level repeatable read;
do $start_projection_isolation$
declare
  message text;
  detail text;
  hint text;
begin
  perform opencharter_private.read_signing_guest_start(null, null, null, null);
  raise exception 'Signing guest start projection accepted unsupported isolation';
exception when invalid_transaction_state then
  get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
  if (message, detail, hint) is distinct from ('Signing guest start requires Read Committed', '', '') then
    raise exception 'Signing guest start projection exposed unexpected isolation diagnostics';
  end if;
end;
$start_projection_isolation$;
rollback;
