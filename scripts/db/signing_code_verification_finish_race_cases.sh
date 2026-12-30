# Race two complete attempts to finish one committed admission. Hold only the
# company lock until the observer sees the waiter, then start the short T196
# preparation window and finish in a single SQL statement.
finish_prepare_helpers=$(sed '/^begin;$/,$d' supabase/tests/isolated/signing_code_verification_prepare.sql)
finish_helpers=$(sed '/^create function pg_temp.verification_finish_snapshot/,$d' \
  supabase/tests/isolated/signing_code_verification_finish.sql)

finish_race_helpers=$(cat <<'SQL'
-- Reconstruct the first-slot hint from the committed synthetic T195 state.
-- The real T196 command independently locks these rows and checks the hint.
create function pg_temp.signing_finish_race_fixture()
returns table (args jsonb, hint jsonb, claim jsonb)
language sql stable as $$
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
  where v.verifier = rpad('t195entry-verified-first-slot', 43, 'A') and a.generation = 2;
$$;
SQL
)

start_writer signing_finish_winner "
$finish_prepare_helpers
$finish_helpers
$finish_race_helpers
select 1 from public.companies as c
join pg_temp.signing_finish_race_fixture() as f on c.id = (f.args->>'company')::uuid
for update of c;" 'The verification finish winner did not acquire the company lock.'

verification_finish_waiter() {
  sql signing_finish_waiter 3>&- >/dev/null 2>&1 <<SQL
$finish_prepare_helpers
$finish_helpers
$finish_race_helpers
begin;
do \$finish_waiter\$
declare
  f record;
  prepared jsonb;
  detail text;
  hint text;
begin
  select * into strict f from pg_temp.signing_finish_race_fixture();
  begin
    prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
    perform pg_temp.verification_finish_apply(prepared, f.hint, pg_temp.verification_equal_result(prepared, 't198-waiter'));
    raise exception 'The waiting verification produced another finish';
  exception when check_violation then
    get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
    if (sqlerrm, detail, hint) is distinct from ('Invalid signing code verification prepare', '', '') then
      raise exception 'The waiting verification did not fail at prepare';
    end if;
  end;
  if not exists (
    select 1 from opencharter_private.signing_code_verification_finishes as completed
    where (completed.company_id, completed.operation_id, completed.outcome) =
      ((f.args->>'company')::uuid, (f.claim->>'operationId')::uuid, 'session_created')
  ) then
    raise exception 'The waiting verification did not observe the committed finish';
  end if;
end;
\$finish_waiter\$;
rollback;
SQL
}

verification_finish_waiter &
contender_pid=$!
wait_for_blocker signing_finish_waiter signing_finish_winner 'The verification finish waiter did not contend for the same company.'

cat >&3 <<'SQL'
do $finish_winner$
declare
  f record;
  prepared jsonb;
  reply jsonb;
  candidate jsonb;
begin
  select * into strict f from pg_temp.signing_finish_race_fixture();
  prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
  -- Keep the real T36 session live when T206 checks the expired source.
  candidate := jsonb_set(pg_temp.verification_equal_result(prepared, 't198-winner'),
    '{session,expiresAt}', to_jsonb((prepared->>'checkedAt')::bigint + 120000));
  reply := pg_temp.verification_finish_apply(prepared, f.hint, candidate);
  if reply #>> '{receipt,outcome}' is distinct from 'session_created' then
    raise exception 'The first verification did not produce an exact success';
  end if;
  perform signing_verify_fixture.assert_session_denied(f.args || jsonb_build_object(
    'credentialKeyVersion', f.args->'keyVersion', 'command', 'open-notice',
    'session', candidate #> '{session,id}', 'authority', (candidate #>> '{session,expiresAt}')::bigint));
end;
$finish_winner$;
commit;
\q
SQL
exec 3>&-
wait "$writer_pid" || fail 'The isolated verification finish winner did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The isolated verification finish waiter did not reject the duplicate.'
contender_pid=''

sql signing_finish_observer >/dev/null 2>&1 <<SQL || fail 'The isolated verification finish did not preserve one committed outcome.'
$finish_race_helpers
begin;
do \$finish_observe\$
declare
  f record;
  prepared opencharter_private.signing_code_verification_preparations;
  binding opencharter_private.signing_verified_guest_flows;
  completed opencharter_private.signing_code_verification_finishes;
begin
  select * into strict f from pg_temp.signing_finish_race_fixture();
  select p.* into strict prepared from opencharter_private.signing_code_verification_preparations as p
  where (p.company_id, p.operation_id) = ((f.args->>'company')::uuid, (f.claim->>'operationId')::uuid);
  select b.* into strict binding from opencharter_private.signing_verified_guest_flows as b
  where (b.company_id, b.operation_id) = (prepared.company_id, prepared.operation_id);
  select c.* into strict completed from opencharter_private.signing_code_verification_finishes as c
  where (c.company_id, c.continuation_id) = (prepared.company_id, prepared.continuation_id);

  if (select count(*) from opencharter_private.signing_guest_code_receipts as r
    where (r.company_id, r.challenge_id, r.operation_id, r.outcome) =
      (prepared.company_id, prepared.challenge_id, prepared.operation_id, 'session_created')) <> 1
    or (select count(*) from opencharter_private.signing_guest_sessions as s
      where (s.company_id, s.challenge_id, s.id) = (binding.company_id, binding.challenge_id, binding.session_id)) <> 1
    or (select count(*) from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id, e.event_type, e.principal_id) =
        (completed.company_id, completed.envelope_id, 'verified', prepared.assignment_id)) <> 1
  then
    raise exception 'The verification race must produce one receipt session and event';
  end if;

  begin
    perform opencharter_private.finish_signing_code_verification(prepared.company_id, prepared.continuation_id,
      jsonb_build_object('backendPid', prepared.backend_pid, 'xid', prepared.transaction_id::text, 'loginRole', prepared.login_role),
      f.hint, '{"verdict":"unequal","rotation":null}'::jsonb);
    raise exception 'The original continuation crossed backends';
  exception when insufficient_privilege then
    if sqlerrm <> 'Signing code verification finish unavailable' then
      raise exception 'The crossed verification did not use fixed diagnostics';
    end if;
  end;

  update opencharter_private.signing_guest_sessions as s set revoked_at = clock_timestamp()
  where (s.company_id, s.id) = (binding.company_id, binding.session_id);
  if not exists (
    select 1 from opencharter_private.signing_code_verification_finishes as c
    join opencharter_private.signing_events as e
      on (e.company_id, e.envelope_id, e.sequence, e.evidence_id) =
        (c.company_id, c.envelope_id, c.event_sequence, c.evidence_id)
    join opencharter_private.signing_verified_guest_flows as g
      on (g.company_id, g.operation_id) = (c.company_id, c.operation_id)
    join opencharter_private.signing_guest_sessions as s
      on (s.company_id, s.id) = (g.company_id, g.session_id)
    where (c.company_id, c.continuation_id) = (completed.company_id, completed.continuation_id)
      and s.revoked_at is not null
  ) then
    raise exception 'Session revocation did not retain verification evidence';
  end if;
end;
\$finish_observe\$;
rollback;
SQL

echo 'Competing verification finishes produced one committed session and journal event with durable evidence.'
