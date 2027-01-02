-- The isolated finalizer uses its original T259/T260 principals. The T262
-- verifier can record a proof and cannot execute publication or read a set.
create role oc_standard_completion_verifier login noinherit nosuperuser nobypassrls;
alter role oc_standard_completion_verifier set log_min_error_statement = panic;
alter role oc_standard_completion_verifier set log_error_verbosity = terse;
grant usage on schema opencharter_private to oc_standard_completion_verifier;
grant insert (company_id, decision_id, phase, backend_pid, transaction_id, login_role, execution_role,
  statement_digest, request_digest, admission_id, permit_id)
  on opencharter_private.signing_standard_completion_proofs to oc_standard_completion_verifier;
create policy completion_fixture_attest on opencharter_private.signing_standard_completion_proofs
  for insert to oc_standard_completion_verifier with check (company_id::text like '00000253-%');

grant select on opencharter_private.signing_standard_completion_proofs to oc_standard_freeze_executor;
create policy completion_fixture_proof on opencharter_private.signing_standard_completion_proofs
  for select to oc_standard_freeze_executor using (
    signing_standard_freeze_fixture.in_scope(company_id) and
    (backend_pid, transaction_id, login_role, execution_role) =
      (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user, current_user)
  );
grant select, insert on opencharter_private.signing_standard_completion_sets
  to oc_standard_freeze_executor;
grant insert on opencharter_private.signing_standard_completion_certificates
  to oc_standard_freeze_executor;

create policy completion_fixture_read on opencharter_private.signing_standard_completion_sets
  for select to oc_standard_freeze_executor using (
    signing_standard_freeze_fixture.in_scope(company_id) and
    (backend_pid, transaction_id, login_role, execution_role) =
      (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user, current_user)
  );
create policy completion_fixture_prepare on opencharter_private.signing_standard_completion_sets
  for insert to oc_standard_freeze_executor with check (signing_standard_freeze_fixture.in_scope(company_id));
create policy completion_fixture_finish on opencharter_private.signing_standard_completion_certificates
  for insert to oc_standard_freeze_executor with check (signing_standard_freeze_fixture.in_scope(company_id));

grant update (state) on opencharter_private.signing_envelopes to oc_standard_freeze_executor;
create policy completion_fixture_envelope on opencharter_private.signing_envelopes
  for update to oc_standard_freeze_executor using (signing_standard_freeze_fixture.in_scope(company_id))
  with check (signing_standard_freeze_fixture.in_scope(company_id) and state = 'completed');

grant insert (company_id, approval_id, subject_id, id, revision_number, predecessor_id, state,
  content_commitment, actor_id, actor_membership_id, actor_membership_updated_at)
  on opencharter_private.governance_consent_approval_revisions to oc_standard_freeze_executor;
create policy completion_fixture_consent on opencharter_private.governance_consent_approval_revisions
  for insert to oc_standard_freeze_executor
  with check (signing_standard_freeze_fixture.in_scope(company_id) and state = 'signed');

grant execute on function opencharter_private.require_signing_standard_completion_proof(
    opencharter_private.signing_standard_seal_decisions, text, bytea, uuid, uuid),
  opencharter_private.prepare_signing_standard_completion(bytea),
  opencharter_private.finish_signing_standard_completion(bytea)
to oc_standard_freeze_executor;

create function signing_standard_freeze_fixture.prepare_completion(request bytea)
returns jsonb language sql volatile security definer
set search_path = pg_catalog, pg_temp
return opencharter_private.prepare_signing_standard_completion(request);
create function signing_standard_freeze_fixture.finish_completion(request bytea)
returns jsonb language sql volatile security definer
set search_path = pg_catalog, pg_temp
return opencharter_private.finish_signing_standard_completion(request);
alter function signing_standard_freeze_fixture.prepare_completion(bytea) owner to oc_standard_freeze_executor;
alter function signing_standard_freeze_fixture.finish_completion(bytea) owner to oc_standard_freeze_executor;
revoke all on function signing_standard_freeze_fixture.prepare_completion(bytea),
  signing_standard_freeze_fixture.finish_completion(bytea) from public;
grant execute on function signing_standard_freeze_fixture.prepare_completion(bytea),
  signing_standard_freeze_fixture.finish_completion(bytea) to oc_standard_freeze_login;

-- Isolated diagnostics for unexpected fixture failures. Use the real
-- function for every acceptance check and discard this replay transaction.
do $fixture$
declare
  definition text := pg_get_functiondef('opencharter_private.finish_signing_standard_completion(bytea)'::regprocedure);
  exception_start integer;
begin
  definition := replace(definition, 'opencharter_private.finish_signing_standard_completion(',
    'signing_standard_freeze_fixture.diagnose_completion(');
  exception_start := strpos(definition, E'\nexception\n');
  if exception_start = 0 then
    raise check_violation;
  end if;
  execute left(definition, exception_start - 1) || $body$
exception when others then
  declare
    context text;
  begin
    get stacked diagnostics context = pg_exception_context;
    return jsonb_build_object('state', sqlstate, 'line', (regexp_match(context, 'line ([0-9]+)'))[1]);
  end;
end;
$function$
$body$;
end;
$fixture$;
alter function signing_standard_freeze_fixture.diagnose_completion(bytea) owner to oc_standard_freeze_executor;
alter function signing_standard_freeze_fixture.diagnose_completion(bytea) security definer;
revoke all on function signing_standard_freeze_fixture.diagnose_completion(bytea) from public;
grant execute on function signing_standard_freeze_fixture.diagnose_completion(bytea) to oc_standard_freeze_login;
