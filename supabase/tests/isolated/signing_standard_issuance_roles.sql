-- Disposable roles mirror the issuer and provider effect lanes. Only their
-- execute-only logins can reach the corresponding fixed commands.
create role oc_standard_issuer_login login noinherit nosuperuser nobypassrls;
create role oc_standard_issuer_executor nologin noinherit nosuperuser nobypassrls;
alter role oc_standard_issuer_login set log_min_error_statement = panic;
alter role oc_standard_issuer_login set log_error_verbosity = terse;
alter role oc_standard_issuer_login set log_parameter_max_length = 0;
alter role oc_standard_issuer_login set log_parameter_max_length_on_error = 0;
grant usage on schema signing_standard_freeze_fixture to oc_standard_issuer_login, oc_standard_issuer_executor;
grant usage on schema opencharter_private, public, auth to oc_standard_issuer_executor;
grant execute on function signing_standard_freeze_fixture.in_scope(uuid) to oc_standard_issuer_executor;

grant select (id, is_anonymous, deleted_at, banned_until), update (id)
  on auth.users to oc_standard_issuer_executor;
grant select (id), update (id) on public.companies to oc_standard_issuer_executor;
alter policy standard_freeze_fixture_read on public.companies
  to oc_standard_freeze_executor, oc_standard_issuer_executor;
alter policy standard_freeze_fixture_lock on public.companies
  to oc_standard_freeze_executor, oc_standard_issuer_executor;

-- Both lane executors need the same scoped, read-only T254 rechecks.
do $fixture$
declare
  target regclass;
begin
  foreach target in array array[
    'public.memberships',
    'public.roles_held',
    'opencharter_private.governance_consent_approval_revisions',
    'opencharter_private.governance_consent_requirements',
    'opencharter_private.governance_consent_review_links',
    'opencharter_private.governance_consent_sources',
    'opencharter_private.signing_address_evidence',
    'opencharter_private.signing_delivery_decisions',
    'opencharter_private.signing_director_contact_revisions',
    'opencharter_private.signing_draft_transitions',
    'opencharter_private.signing_electronic_consents',
    'opencharter_private.signing_envelope_documents',
    'opencharter_private.signing_envelope_recipients',
    'opencharter_private.signing_envelope_reviews',
    'opencharter_private.signing_envelopes',
    'opencharter_private.signing_events',
    'opencharter_private.signing_guest_code_flows',
    'opencharter_private.signing_initial_code_work',
    'opencharter_private.signing_invitation_intents',
    'opencharter_private.signing_review_terms',
    'opencharter_private.signing_reviewed_pdfs',
    'opencharter_private.signing_standard_entered_fields',
    'opencharter_private.signing_standard_freezes',
    'opencharter_private.signing_standard_signature_receipts',
    'opencharter_private.signing_verified_guest_flows'
  ]::regclass[] loop
    execute format('grant select on %s to oc_standard_issuer_executor', target);
    execute format('alter policy standard_freeze_fixture_read on %s
      to oc_standard_freeze_executor, oc_standard_issuer_executor', target);
  end loop;

  foreach target in array array[
    'public.memberships',
    'public.roles_held',
    'opencharter_private.signing_envelope_recipients',
    'opencharter_private.signing_envelope_reviews',
    'opencharter_private.signing_envelopes'
  ]::regclass[] loop
    execute format('grant update (company_id) on %s to oc_standard_issuer_executor', target);
    execute format('alter policy standard_freeze_fixture_lock on %s
      to oc_standard_freeze_executor, oc_standard_issuer_executor', target);
  end loop;

  foreach target in array array[
    'opencharter_private.signing_standard_seal_scopes',
    'opencharter_private.signing_standard_seal_observations',
    'opencharter_private.signing_standard_seal_decisions',
    'opencharter_private.signing_standard_seal_slots'
  ]::regclass[] loop
    execute format('grant select on %s to oc_standard_issuer_executor', target);
    execute format('alter policy seal_fixture_read on %s
      to oc_standard_freeze_executor, oc_standard_issuer_executor', target);
  end loop;

  foreach target in array array[
    'opencharter_private.signing_standard_seal_scopes',
    'opencharter_private.signing_standard_freezes'
  ]::regclass[] loop
    execute format('grant update (company_id) on %s to oc_standard_issuer_executor', target);
    execute format('alter policy seal_fixture_lock on %s
      to oc_standard_freeze_executor, oc_standard_issuer_executor', target);
  end loop;
end;
$fixture$;

grant execute on function
  opencharter_private.assert_signing_guest_transaction_open(),
  opencharter_private.current_signing_review_terms(uuid, uuid, uuid, integer, timestamptz),
  opencharter_private.current_governance_consent_review_link(uuid, uuid, uuid, uuid, uuid, uuid),
  opencharter_private.current_governance_consent_declaration(uuid, uuid, uuid, integer, uuid),
  opencharter_private.current_governance_consent_sources(uuid, uuid, uuid, integer, uuid),
  opencharter_private.lock_signing_standard_freeze_inputs(uuid, uuid, uuid, integer, bytea),
  opencharter_private.locked_signing_standard_director_term(uuid, uuid, uuid, text),
  opencharter_private.signing_standard_director_deadline_ms(daterange, text),
  opencharter_private.require_signing_member_session(uuid, uuid, uuid, timestamptz, timestamptz),
  opencharter_private.require_signing_auth_generation(uuid, bigint, bytea, text, bytea, bytea, bytea, bytea),
  opencharter_private.append_signing_event(uuid, uuid, uuid, text, text, uuid, bytea, uuid)
to oc_standard_issuer_executor;

grant update (company_id) on opencharter_private.signing_standard_seal_decisions,
  opencharter_private.signing_standard_seal_slots to oc_standard_freeze_executor, oc_standard_issuer_executor;

create policy issuance_fixture_decision_lock on opencharter_private.signing_standard_seal_decisions
  for update to oc_standard_freeze_executor, oc_standard_issuer_executor
  using (signing_standard_freeze_fixture.in_scope(company_id)) with check (false);
create policy issuance_fixture_slot_lock on opencharter_private.signing_standard_seal_slots
  for update to oc_standard_freeze_executor, oc_standard_issuer_executor
  using (signing_standard_freeze_fixture.in_scope(company_id)) with check (false);

create policy issuance_fixture_proof on opencharter_private.signing_standard_issuance_proofs
  for select to oc_standard_freeze_executor, oc_standard_issuer_executor using (
    signing_standard_freeze_fixture.in_scope(company_id) and
    (backend_pid, transaction_id, login_role, execution_role) =
      (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user, current_user)
  );
grant select on opencharter_private.signing_standard_issuance_proofs to oc_standard_freeze_executor, oc_standard_issuer_executor;

create role oc_standard_issuance_verifier login noinherit nosuperuser nobypassrls;
alter role oc_standard_issuance_verifier set log_min_error_statement = panic;
alter role oc_standard_issuance_verifier set log_error_verbosity = terse;
grant usage on schema opencharter_private to oc_standard_issuance_verifier;
grant insert (company_id, decision_id, backend_pid, transaction_id, login_role, execution_role,
  workload, statement_digest, request_digest, admission_id, permit_id)
  on opencharter_private.signing_standard_issuance_proofs to oc_standard_issuance_verifier;
create policy issuance_fixture_verifier on opencharter_private.signing_standard_issuance_proofs
  for insert to oc_standard_issuance_verifier with check (company_id::text like '00000253-%');

grant select, insert on opencharter_private.signing_standard_issuance_steps
  to oc_standard_freeze_executor, oc_standard_issuer_executor;
create policy issuance_fixture_read on opencharter_private.signing_standard_issuance_steps
  for select to oc_standard_freeze_executor, oc_standard_issuer_executor
  using (signing_standard_freeze_fixture.in_scope(company_id));
create policy issuance_fixture_insert on opencharter_private.signing_standard_issuance_steps
  for insert to oc_standard_freeze_executor, oc_standard_issuer_executor
  with check (signing_standard_freeze_fixture.in_scope(company_id));

grant select on opencharter_private.signing_standard_issuance_receipts
  to oc_standard_freeze_executor, oc_standard_issuer_executor;
create policy issuance_fixture_read on opencharter_private.signing_standard_issuance_receipts
  for select to oc_standard_freeze_executor, oc_standard_issuer_executor
  using (signing_standard_freeze_fixture.in_scope(company_id));

grant select on opencharter_private.signing_standard_issuance_staged to oc_standard_freeze_executor;
create policy issuance_fixture_read on opencharter_private.signing_standard_issuance_staged
  for select to oc_standard_freeze_executor using (signing_standard_freeze_fixture.in_scope(company_id));
grant insert on opencharter_private.signing_standard_issuance_receipts,
  opencharter_private.signing_standard_issuance_staged to oc_standard_issuer_executor;
create policy issuance_fixture_insert on opencharter_private.signing_standard_issuance_receipts
  for insert to oc_standard_issuer_executor with check (signing_standard_freeze_fixture.in_scope(company_id));
create policy issuance_fixture_insert on opencharter_private.signing_standard_issuance_staged
  for insert to oc_standard_issuer_executor with check (signing_standard_freeze_fixture.in_scope(company_id));

grant execute on function
  opencharter_private.exchange_signing_standard_issuance(bytea),
  opencharter_private.lock_signing_standard_issuance_authority(
    opencharter_private.signing_standard_seal_decisions, jsonb, bigint, bigint, bigint)
to oc_standard_freeze_executor, oc_standard_issuer_executor;

create function signing_standard_freeze_fixture.issuance(request bytea)
returns jsonb language sql volatile security definer
set search_path = pg_catalog, pg_temp
return opencharter_private.exchange_signing_standard_issuance(request);
alter function signing_standard_freeze_fixture.issuance(bytea) owner to oc_standard_issuer_executor;
revoke all on function signing_standard_freeze_fixture.issuance(bytea) from public;
grant execute on function signing_standard_freeze_fixture.issuance(bytea) to oc_standard_issuer_login;

create function signing_standard_freeze_fixture.assembly(request bytea)
returns jsonb language sql volatile security definer
set search_path = pg_catalog, pg_temp
return opencharter_private.exchange_signing_standard_issuance(request);
alter function signing_standard_freeze_fixture.assembly(bytea) owner to oc_standard_freeze_executor;
revoke all on function signing_standard_freeze_fixture.assembly(bytea) from public;
grant execute on function signing_standard_freeze_fixture.assembly(bytea) to oc_standard_freeze_login;
