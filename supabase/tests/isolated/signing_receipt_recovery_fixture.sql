-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Run on the same owner session that staged the T163/T184 fixtures. Only the
-- test writer may invoke these definer routines, using uncommitted ACLs.
begin;
create role oc_receipt_guest_sign login noinherit;
create role oc_receipt_guest_view login noinherit;
create schema signing_receipt_fixture;
revoke all on schema signing_receipt_fixture from public;

create table signing_receipt_fixture.cases (
  label text primary key,
  company_id uuid not null references public.companies (id),
  guest_login name not null,
  purpose text not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  assignment_id uuid not null,
  challenge_id uuid not null,
  operation_id uuid not null,
  foreign key (company_id, envelope_id, review_revision_id, assignment_id)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id),
  foreign key (company_id, challenge_id)
    references opencharter_private.signing_guest_challenges (company_id, id)
);
alter table signing_receipt_fixture.cases enable row level security;
alter table signing_receipt_fixture.cases force row level security;
revoke all on signing_receipt_fixture.cases from public, anon, authenticated, service_role, authenticator;
create policy cases_read on signing_receipt_fixture.cases for select using (false);
create policy cases_insert on signing_receipt_fixture.cases for insert with check (false);
create policy cases_update on signing_receipt_fixture.cases for update using (false) with check (false);
create policy cases_delete on signing_receipt_fixture.cases for delete using (false);

create function signing_receipt_fixture.pin(p_case text)
returns void language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $pin$
declare
  f record;
  admitted jsonb;
  scope jsonb;
  n integer;
begin
  select * into strict f from pg_temp.code_verify_fixture where name = p_case;
  scope := f.hint #> '{current,context,challenge,scope}';

  if p_case = 'recovery-viewer' then
    for n in 1..4 loop
      update opencharter_private.signing_guest_challenges set failed_attempts = failed_attempts + 1
        where (company_id, id) = ((scope->>'companyId')::uuid, (f.args->>'challenge')::uuid);
      if not found or opencharter_private.meter_signing_guest_limit(
        (scope->>'companyId')::uuid, (scope->>'envelopeId')::uuid, (scope->>'reviewRevisionId')::uuid,
        (scope->>'assignmentId')::uuid, 'record_failure', gen_random_uuid()
      ) is distinct from 'allowed' then
        raise exception 'Recovery fixture must meter its exact challenge';
      end if;
    end loop;
  end if;

  admitted := pg_temp.verification_admission_finish(f.args, f.hint, gen_random_uuid());
  insert into signing_receipt_fixture.cases values (
    p_case, (scope->>'companyId')::uuid, session_user, scope->>'purpose',
    (scope->>'envelopeId')::uuid, (scope->>'reviewRevisionId')::uuid, (scope->>'assignmentId')::uuid,
    (admitted->>'challengeId')::uuid, (admitted->>'operationId')::uuid
  );
end;
$pin$;

create function signing_receipt_fixture.finish_input(p_case text)
returns table (args jsonb, hint jsonb, claim jsonb)
language sql stable set search_path = pg_catalog, pg_temp as $input$
  select
    jsonb_build_object('company', f.company_id, 'origin', f.origin, 'flow', f.flow_id,
      'proofKeyGeneration', f.key_generation, 'keyVersion', v.key_version,
      'principal', w.service_principal_id, 'purpose', v.purpose, 'challenge', h.id),
    jsonb_build_object(
      'binding', jsonb_build_object(
        'companyId', f.company_id, 'origin', f.origin, 'family', f.family, 'flowId', f.flow_id,
        'keyGeneration', f.key_generation, 'bindingGeneration', f.binding_generation,
        'startedAt', f.started_at_ms, 'expiresAt', f.expires_at_ms,
        'cookieVerifier', f.cookie_verifier, 'tabVerifier', f.tab_verifier
      ),
      'current', jsonb_build_object(
        'context', jsonb_build_object(
          'stage', 'code', 'flowId', f.flow_id, 'generation', a.generation,
          'issuedAt', floor(extract(epoch from h.issued_at) * 1000)::bigint,
          'expiresAt', f.bundle_expires_at_ms,
          'challenge', jsonb_build_object(
            'scope', jsonb_build_object(
              'companyId', v.company_id, 'envelopeId', v.envelope_id, 'reviewRevisionId', v.review_revision_id,
              'assignmentId', v.assignment_id, 'purpose', v.purpose, 'attemptId', v.attempt_id
            ),
            'invitationId', v.issuance_id, 'invitationVerifier', v.verifier,
            'invitationExpiresAt', floor(extract(epoch from v.expires_at) * 1000)::bigint,
            'challengeId', h.id, 'issuedAt', floor(extract(epoch from h.issued_at) * 1000)::bigint,
            'expiresAt', floor(extract(epoch from h.expires_at) * 1000)::bigint
          )
        ),
        'verify', f.verify_verifier, 'resend', f.resend_verifier,
        'continue', f.continue_verifier, 'logout', f.logout_verifier
      ),
      'retained', null,
      'correlation', jsonb_build_object(
        'operationId', w.operation_id, 'issuanceCommandId', w.issuance_command_id, 'credentialKeyVersion', v.key_version
      )
    ),
    jsonb_build_object(
      'companyId', a.company_id, 'origin', f.origin, 'flowId', a.flow_id,
      'challengeId', a.challenge_id, 'generation', a.generation, 'operationId', a.operation_id, 'expiresAt', a.expires_at_ms
    )
  from opencharter_private.signing_code_verification_admissions as a
  join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id, challenge_id)
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.id, h.initial_code_operation_id) = (w.company_id, w.challenge_id, w.operation_id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.verifier, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id) =
      (h.company_id, h.invitation_verifier, w.issuance_id, w.intent_operation_id, w.closure_command_id)
  join signing_receipt_fixture.cases as fixture on (fixture.company_id, fixture.challenge_id, fixture.operation_id) =
    (a.company_id, a.challenge_id, a.operation_id)
  where fixture.label = p_case and a.login_role = session_user and a.generation = 2;
$input$;

create function signing_receipt_fixture.finish(p_case text)
returns void language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $fixture_finish$
declare
  f record;
  prepared jsonb;
  comparison jsonb;
  reply jsonb;
  phase text := 'projection';
begin
  select * into strict f from signing_receipt_fixture.finish_input(p_case);
  if (f.claim->>'expiresAt')::bigint <= floor(extract(epoch from clock_timestamp()) * 1000)::bigint then
    raise exception 'Fixture admission expired';
  end if;
  phase := 'prepare';
  prepared := opencharter_private.prepare_signing_code_verification(
    (f.args->>'company')::uuid, f.args->>'origin', (f.args->>'proofKeyGeneration')::bigint,
    (f.args->>'flow')::uuid, (f.args->>'keyVersion')::bigint, (f.args->>'principal')::uuid,
    f.args->>'purpose', (f.args->>'challenge')::uuid, 9007199254740991, f.hint,
    (f.claim->>'operationId')::uuid, (f.claim->>'generation')::bigint, (f.claim->>'expiresAt')::bigint
  );
  if p_case = 'recovery-viewer' then
    comparison := '{"verdict":"unequal","rotation":null}'::jsonb;
  else
    comparison := jsonb_build_object('verdict', 'equal', 'session', jsonb_build_object(
      'id', gen_random_uuid(), 'keyVersion', prepared #> '{code,credentialKeyVersion}',
      'verifier', rpad('t213-' || p_case || '-session', 43, 'A'),
      'expiresAt', (prepared->>'checkedAt')::bigint + 60000
    ), 'durable', jsonb_build_object(
      'generation', (prepared #>> '{claim,generation}')::bigint + 1,
      'verifiedAt', prepared->'checkedAt', 'tabVerifier', rpad('t213-' || p_case || '-tab', 43, 'A'),
      'open-notice', rpad('t213-' || p_case || '-notice', 43, 'A'),
      'logout', rpad('t213-' || p_case || '-logout', 43, 'A')
    ));
  end if;
  phase := 'finish';
  reply := opencharter_private.finish_signing_code_verification(
    (f.args->>'company')::uuid, (prepared->>'continuationId')::uuid,
    prepared->'transaction', f.hint, comparison
  );
  if reply #>> '{receipt,outcome}' is distinct from
    (case p_case when 'recovery-viewer' then 'metered_denial' else 'session_created' end)
  then
    raise exception 'Recovery fixture requires the real paired finish';
  end if;
exception when others then
  raise exception 'Receipt fixture writer % SQLSTATE %', phase, sqlstate;
end;
$fixture_finish$;

create function signing_receipt_fixture.frame(p_label text)
returns bytea language sql stable set search_path = pg_catalog, pg_temp
as $frame$
  select uuid_send(envelope_id) || uuid_send(review_revision_id) || uuid_send(assignment_id)
    || uuid_send(challenge_id) || uuid_send(operation_id)
  from signing_receipt_fixture.cases where label = p_label;
$frame$;

revoke all on all functions in schema signing_receipt_fixture from public, anon, authenticated, service_role, authenticator;
grant usage on schema signing_receipt_fixture to oc_receipt_guest_sign, oc_receipt_guest_view;
grant execute on function signing_receipt_fixture.pin(text) to oc_receipt_guest_sign, oc_receipt_guest_view;
set local session authorization oc_receipt_guest_sign;
select signing_receipt_fixture.pin('recovery-signing');
reset session authorization;
set local session authorization oc_receipt_guest_view;
select signing_receipt_fixture.pin('recovery-viewer');
select signing_receipt_fixture.pin('recovery-rollback');
reset session authorization;
revoke execute on function signing_receipt_fixture.pin(text) from oc_receipt_guest_sign, oc_receipt_guest_view;
revoke usage on schema signing_receipt_fixture from oc_receipt_guest_sign, oc_receipt_guest_view;
commit;
