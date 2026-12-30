-- These helpers use the real committed T198 and T199 outcomes in
-- network-free PostgreSQL. Verdicts are synthetic worker results, with
-- the T189 credential and proof checks already covered by T199.
create function pg_temp.guest_logout_target(fixture text)
returns table (args jsonb, verify_operation uuid, authority_grant uuid, code_operation uuid)
language sql stable as $$
  select jsonb_build_object(
    'company', g.company_id, 'origin', f.origin, 'proofKeyGeneration', p.proof_key_generation,
    'flow', g.flow_id, 'credentialKeyVersion', p.credential_key_version, 'principal', p.service_principal_id,
    'purpose', p.purpose, 'command', 'open-notice', 'session', g.session_id, 'authority', p.authority_expires_at_ms),
    g.operation_id, i.authorizing_membership_id, w.operation_id
  from opencharter_private.signing_verified_guest_flows as g
  join opencharter_private.signing_code_verification_preparations as p using (company_id, operation_id)
  join opencharter_private.signing_guest_code_flows as f
    on (f.company_id, f.flow_id) = (g.company_id, g.flow_id)
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.operation_id) = (f.company_id, f.code_operation_id)
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.operation_id) = (w.company_id, w.intent_operation_id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.issuance_id) = (w.company_id, w.issuance_id)
  join public.companies as c on c.id = g.company_id
  where c.name = 'Fictional verify worker ' || fixture
    or (fixture = 'historical' and v.verifier = rpad('t195entry-verified-first-slot', 43, 'A'));
$$;

create function pg_temp.prepare_guest_logout(args jsonb, operation uuid)
returns jsonb language sql volatile as $$
  select opencharter_private.prepare_verified_signing_guest_session_logout(
    (args->>'company')::uuid, args->>'origin', (args->>'proofKeyGeneration')::bigint, (args->>'flow')::uuid,
    (args->>'credentialKeyVersion')::bigint, (args->>'principal')::uuid, args->>'purpose',
    (args->>'session')::uuid, (args->>'authority')::bigint, operation);
$$;

create function pg_temp.finish_guest_logout(args jsonb, operation uuid, verdict jsonb)
returns jsonb language sql volatile as $$
  select opencharter_private.finish_verified_signing_guest_session_logout(
    (args->>'company')::uuid, args->>'origin', (args->>'proofKeyGeneration')::bigint, (args->>'flow')::uuid,
    (args->>'credentialKeyVersion')::bigint, (args->>'principal')::uuid, args->>'purpose',
    (args->>'session')::uuid, (args->>'authority')::bigint, operation, verdict);
$$;

create function pg_temp.assert_guest_logout_denied(
  args jsonb, operation uuid, verdict jsonb, prepare boolean default false
)
returns void language plpgsql as $$
declare
  detail text;
  hint text;
begin
  if prepare then
    perform pg_temp.prepare_guest_logout(args, operation);
  else
    perform pg_temp.finish_guest_logout(args, operation, verdict);
  end if;
  raise exception 'An isolated guest logout denial succeeded';
exception when insufficient_privilege then
  get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
  if (sqlerrm, detail, hint) is distinct from ('Signing verified guest logout unavailable', '', '') then
    raise exception 'The isolated guest logout did not use fixed diagnostics';
  end if;
end;
$$;

create function pg_temp.assert_logout_fences(fixture text)
returns void language plpgsql as $$
declare
  target record;
  work opencharter_private.signing_initial_code_work;
  company uuid;
  flow uuid;
  admission opencharter_private.signing_code_verification_admissions;
begin
  select * into strict target from pg_temp.guest_logout_target(fixture);
  company := (target.args->>'company')::uuid;
  flow := (target.args->>'flow')::uuid;
  select a.* into strict admission
  from opencharter_private.signing_code_verification_admissions as a
  where (a.company_id, a.operation_id) = (company, target.verify_operation) and a.invalidated;
  select w.* into strict work from opencharter_private.signing_initial_code_work as w
  where (w.company_id, w.operation_id) = (company, target.code_operation);

  begin
    perform opencharter_private.read_initial_signing_code_entry(
      company, target.args->>'origin', (target.args->>'proofKeyGeneration')::bigint, flow);
    raise exception 'Pending or retained proof authority survived isolated guest logout';
  exception when check_violation then
    if sqlerrm <> 'Invalid signing initial code entry' then
      raise exception 'Pending guest logout fence returned an unexpected outcome';
    end if;
  end;

  begin
    perform opencharter_private.lock_admitted_signing_code_verification(
      company, target.args->>'origin', (target.args->>'proofKeyGeneration')::bigint, flow,
      (target.args->>'credentialKeyVersion')::bigint, (target.args->>'principal')::uuid,
      target.args->>'purpose', admission.challenge_id, (target.args->>'authority')::bigint,
      '{}'::jsonb, admission.operation_id, admission.generation, admission.expires_at_ms);
    raise exception 'The isolated guest logout left verification authority';
  exception when check_violation then
    if sqlerrm <> 'Invalid signing initial code entry' then
      raise exception 'Verification fence returned an unexpected outcome';
    end if;
  end;

  begin
    perform opencharter_private.record_initial_signing_code_dispatch(
      company, work.operation_id, work.issuance_command_id, work.challenge_id, flow,
      work.service_principal_id, work.worker_instance_id, work.custody_owner_id,
      work.fence, work.generation, work.dispatch_deadline, gen_random_uuid());
    raise exception 'The isolated guest logout authorized dispatch';
  exception when check_violation then
    if sqlerrm <> 'Invalid signing code dispatch' then
      raise exception 'Code dispatch fence returned an unexpected outcome';
    end if;
  end;

  perform signing_verify_fixture.assert_session_denied(target.args);
  perform signing_verify_fixture.assert_session_denied(target.args || '{"command":"session-logout"}');
  perform pg_temp.assert_guest_logout_denied(target.args, gen_random_uuid(), null, true);
end;
$$;

create function pg_temp.check_guest_logout(fixture text, operation uuid, prepared jsonb)
returns void language plpgsql as $$
declare
  target record;
  company uuid;
  original jsonb;
  revoked jsonb;
begin
  select * into strict target from pg_temp.guest_logout_target(fixture);
  company := (target.args->>'company')::uuid;
  original := jsonb_set(signing_verify_fixture.session_snapshot(company, target.verify_operation),
    '{4,pending}', 'null');
  if pg_temp.finish_guest_logout(target.args, operation, (prepared->'proofCheck') || '{"verified":true}')
    is distinct from '{"status":"revoked"}'::jsonb
  then
    raise exception 'Guest logout returned an unexpected private result';
  end if;
  revoked := signing_verify_fixture.session_snapshot(company, target.verify_operation);
  if revoked #>> '{0,revoked_at}' is null or original #>> '{0,revoked_at}' is not null
    or revoked is distinct from jsonb_set(jsonb_set(original, '{0,revoked_at}', revoked #> '{0,revoked_at}'),
      '{7,invalidated}', 'true')
  then
    raise exception 'Guest logout changed more than the exact session and verification admission';
  end if;
  perform pg_temp.assert_logout_fences(fixture);
end;
$$;
