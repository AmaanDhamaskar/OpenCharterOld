-- Disposable role profile. The same split executor holds T254/T259 authority.
grant update (company_id) on opencharter_private.signing_standard_seal_decisions,
  opencharter_private.signing_standard_seal_slots to oc_standard_freeze_executor;

create policy issuance_fixture_decision_lock on opencharter_private.signing_standard_seal_decisions
  for update to oc_standard_freeze_executor using (signing_standard_freeze_fixture.in_scope(company_id)) with check (false);
create policy issuance_fixture_slot_lock on opencharter_private.signing_standard_seal_slots
  for update to oc_standard_freeze_executor using (signing_standard_freeze_fixture.in_scope(company_id)) with check (false);

create policy issuance_fixture_proof on opencharter_private.signing_standard_issuance_proofs
  for select to oc_standard_freeze_executor using (
    signing_standard_freeze_fixture.in_scope(company_id) and
    (backend_pid, transaction_id, login_role, execution_role) =
      (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user, current_user)
  );
grant select on opencharter_private.signing_standard_issuance_proofs to oc_standard_freeze_executor;

create role oc_standard_issuance_verifier login noinherit nosuperuser nobypassrls;
alter role oc_standard_issuance_verifier set log_min_error_statement = panic;
alter role oc_standard_issuance_verifier set log_error_verbosity = terse;
grant usage on schema opencharter_private to oc_standard_issuance_verifier;
grant insert (company_id, decision_id, backend_pid, transaction_id, login_role, execution_role,
  statement_digest, request_digest, admission_id, permit_id)
  on opencharter_private.signing_standard_issuance_proofs to oc_standard_issuance_verifier;
create policy issuance_fixture_verifier on opencharter_private.signing_standard_issuance_proofs
  for insert to oc_standard_issuance_verifier with check (company_id::text like '00000253-%');

do $fixture$
declare
  target regclass;
begin
  foreach target in array array[
    'opencharter_private.signing_standard_issuance_steps',
    'opencharter_private.signing_standard_issuance_receipts',
    'opencharter_private.signing_standard_issuance_staged'
  ]::regclass[] loop
    execute format('grant select, insert on %s to oc_standard_freeze_executor', target);
    execute format('create policy issuance_fixture_read on %s for select to oc_standard_freeze_executor
      using (signing_standard_freeze_fixture.in_scope(company_id))', target);
    execute format('create policy issuance_fixture_insert on %s for insert to oc_standard_freeze_executor
      with check (signing_standard_freeze_fixture.in_scope(company_id))', target);
  end loop;
end;
$fixture$;

grant execute on function
  opencharter_private.exchange_signing_standard_issuance(bytea),
  opencharter_private.lock_signing_standard_issuance_authority(
    opencharter_private.signing_standard_seal_decisions, jsonb, bigint, bigint, bigint)
to oc_standard_freeze_executor;

create function signing_standard_freeze_fixture.issuance(request bytea)
returns jsonb language sql volatile security definer
set search_path = pg_catalog, pg_temp
return opencharter_private.exchange_signing_standard_issuance(request);
alter function signing_standard_freeze_fixture.issuance(bytea) owner to oc_standard_freeze_executor;
revoke all on function signing_standard_freeze_fixture.issuance(bytea) from public;
grant execute on function signing_standard_freeze_fixture.issuance(bytea) to oc_standard_freeze_login;
