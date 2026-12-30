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
  pending_hint jsonb;
begin
  select * into strict target from pg_temp.guest_logout_target(fixture);
  company := (target.args->>'company')::uuid;
  flow := (target.args->>'flow')::uuid;
  select a.* into strict admission
  from opencharter_private.signing_code_verification_admissions as a
  where (a.company_id, a.operation_id) = (company, target.verify_operation) and a.invalidated;
  select w.* into strict work from opencharter_private.signing_initial_code_work as w
  where (w.company_id, w.operation_id) = (company, target.code_operation);

  -- Rebuild the exact retired hint from committed history. The invalid
  -- admission and consumed challenge must fence even this matching hint.
  select jsonb_build_object(
    'binding', jsonb_build_object(
      'companyId', f.company_id, 'origin', f.origin, 'family', f.family, 'flowId', f.flow_id,
      'keyGeneration', f.key_generation, 'bindingGeneration', f.binding_generation,
      'startedAt', f.started_at_ms, 'expiresAt', f.expires_at_ms,
      'cookieVerifier', f.cookie_verifier, 'tabVerifier', f.tab_verifier),
    'current', jsonb_build_object(
      'context', jsonb_build_object(
        'stage', 'code', 'flowId', f.flow_id, 'generation', c.generation,
        'issuedAt', g.source_issued_at_ms, 'expiresAt', coalesce(c.retry_expires_at_ms, f.bundle_expires_at_ms),
        'challenge', jsonb_build_object(
          'scope', jsonb_build_object(
            'companyId', v.company_id, 'envelopeId', v.envelope_id, 'reviewRevisionId', v.review_revision_id,
            'assignmentId', v.assignment_id, 'purpose', v.purpose, 'attemptId', v.attempt_id),
          'invitationId', v.issuance_id, 'invitationVerifier', v.verifier,
          'invitationExpiresAt', floor(extract(epoch from v.expires_at) * 1000)::bigint,
          'challengeId', h.id, 'issuedAt', floor(extract(epoch from h.issued_at) * 1000)::bigint,
          'expiresAt', floor(extract(epoch from h.expires_at) * 1000)::bigint)),
      'verify', case c.generation when 2 then f.verify_verifier else c.verify_verifier end,
      'resend', case c.generation when 2 then f.resend_verifier else c.resend_verifier end,
      'continue', case c.generation when 2 then f.continue_verifier else c.continue_verifier end,
      'logout', case c.generation when 2 then f.logout_verifier else c.logout_verifier end),
    'retained', null,
    'correlation', jsonb_build_object(
      'operationId', work.operation_id, 'issuanceCommandId', work.issuance_command_id,
      'credentialKeyVersion', v.key_version))
  into strict pending_hint
  from opencharter_private.signing_verified_guest_flows as g
  join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id, challenge_id)
  join opencharter_private.signing_code_entry_current as c
    on (c.company_id, c.flow_id) = (g.company_id, g.flow_id)
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.id) = (g.company_id, g.challenge_id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.issuance_id, v.verifier) = (work.company_id, work.issuance_id, h.invitation_verifier)
  where (g.company_id, g.flow_id) = (company, flow) and c.retired_at is not null and c.pending is null;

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
    perform opencharter_private.lock_initial_signing_code_entry(
      company, target.args->>'origin', (target.args->>'proofKeyGeneration')::bigint, flow,
      (target.args->>'credentialKeyVersion')::bigint, (target.args->>'principal')::uuid,
      target.args->>'purpose', 'continue', null, (target.args->>'authority')::bigint, pending_hint);
    raise exception 'Retained continuation survived isolated guest logout';
  exception when check_violation then
    if sqlerrm <> 'Invalid signing initial code entry' then
      raise exception 'Retained continuation fence returned an unexpected outcome';
    end if;
  end;

  begin
    perform opencharter_private.lock_admitted_signing_code_verification(
      company, target.args->>'origin', (target.args->>'proofKeyGeneration')::bigint, flow,
      (target.args->>'credentialKeyVersion')::bigint, (target.args->>'principal')::uuid,
      target.args->>'purpose', admission.challenge_id, (target.args->>'authority')::bigint,
      pending_hint, admission.operation_id, admission.generation, admission.expires_at_ms);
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

create function pg_temp.assert_logout_session_active(fixture text)
returns void language plpgsql as $$
declare
  args jsonb;
begin
  select t.args into strict args from pg_temp.guest_logout_target(fixture) as t;
  if signing_verify_fixture.lock_session(args) #>> '{state,sessionState}' is distinct from 'active' then
    raise exception 'Independent guest session did not remain active';
  end if;
end;
$$;

create function pg_temp.check_logout_then_rollback(fixture text, independent_flow text, expected jsonb)
returns void language plpgsql as $$
declare
  target record;
  other_flow record;
  operation uuid := gen_random_uuid();
  prepared jsonb;
  verdict jsonb;
  changed jsonb;
  phase text;
begin
  select * into strict target from pg_temp.guest_logout_target(fixture);
  select * into strict other_flow from pg_temp.guest_logout_target(independent_flow);
  phase := 'crossed selectors';
  perform pg_temp.assert_guest_logout_denied(target.args || jsonb_build_object('session', other_flow.args->'session'),
    operation, null, true);
  perform pg_temp.assert_guest_logout_denied(target.args, target.verify_operation, null, true);
  phase := 'prepare';
  prepared := pg_temp.prepare_guest_logout(target.args, operation);
  verdict := prepared->'proofCheck' || '{"verified":true}';
  if expected is null or prepared - 'proofCheck' - 'checkedAt' is distinct from expected then
    raise exception 'The logout preparation differs from its committed state';
  end if;

  phase := 'crossed verdicts';
  for changed in select v from (values
    ('{"verified":false}'::jsonb), ('{"verified":"true"}'), ('{"stage":"code"}'), ('{"command":"open-notice"}'),
    ('{"command":"logout"}'), ('{"unexpected":true}'),
    (jsonb_build_object('operationId', gen_random_uuid())), (jsonb_build_object('backendPid', 0)),
    (jsonb_build_object('xid', '0')), (jsonb_build_object('loginRole', 'anon')),
    (jsonb_build_object('checkedAt', 0)), (jsonb_build_object('projection', repeat('0', 64)))
  ) as wrong(v) loop
    perform pg_temp.assert_guest_logout_denied(target.args, operation, verdict || changed);
  end loop;
  perform pg_temp.assert_guest_logout_denied(target.args, gen_random_uuid(), verdict);
  perform pg_temp.assert_guest_logout_denied(other_flow.args, operation, verdict);
  perform pg_temp.assert_guest_logout_denied(target.args ||
    jsonb_build_object('authority', (target.args->>'authority')::bigint + 1), operation, verdict);

  phase := 'changed authority';
  begin
    update public.memberships as m set role = m.role
    where (m.company_id, m.id) = ((target.args->>'company')::uuid, target.authority_grant);
    if not found then
      raise exception 'The changed grant probe missed its row';
    end if;
    perform pg_temp.assert_guest_logout_denied(target.args, operation, verdict);
    raise exception using errcode = 'OC211';
  exception when sqlstate 'OC211' then
    null;
  end;

  phase := 'positive finish';
  perform pg_temp.check_guest_logout(fixture, operation, prepared);
  perform pg_temp.assert_guest_logout_denied(target.args, operation, verdict);
exception when insufficient_privilege then
  raise exception 'Isolated % guest logout denied at phase %',
    case fixture when 'signer retry' then 'signer' else 'viewer' end, phase using errcode = 'OC215';
end;
$$;
