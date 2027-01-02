-- Disposable PostgreSQL only. Use the owner for the unfiltered T135 and
-- T111 reads, retaining the non-bypass finalizer used for T254.
alter function opencharter_private.require_signing_member_session(uuid, uuid, uuid, timestamptz, timestamptz)
  security definer;
alter function opencharter_private.require_signing_auth_generation(uuid, bigint, bytea, text, bytea, bytea, bytea, bytea)
  security definer;

grant update (company_id) on opencharter_private.signing_standard_freezes to oc_standard_freeze_executor;
grant select, update (company_id) on opencharter_private.signing_standard_seal_scopes to oc_standard_freeze_executor;
grant select on opencharter_private.signing_standard_seal_observations, opencharter_private.signing_standard_seal_proofs
  to oc_standard_freeze_executor;
grant select, insert on opencharter_private.signing_standard_seal_decisions,
  opencharter_private.signing_standard_seal_slots to oc_standard_freeze_executor;
grant insert on opencharter_private.signing_events to oc_standard_freeze_executor;
-- Match the disposable T266 event appender's envelope update profile.
grant update on opencharter_private.signing_envelopes to oc_standard_freeze_executor;
grant execute on function
  opencharter_private.require_signing_member_session(uuid, uuid, uuid, timestamptz, timestamptz),
  opencharter_private.require_signing_auth_generation(uuid, bigint, bytea, text, bytea, bytea, bytea, bytea),
  opencharter_private.append_signing_event(uuid, uuid, uuid, text, text, uuid, bytea, uuid),
  opencharter_private.keep_signing_envelope_identity(),
  opencharter_private.touch_updated_at(),
  opencharter_private.track_retired_consent_reviews(),
  opencharter_private.advance_signing_journal_head(),
  opencharter_private.signing_event_digest(integer, uuid, uuid, uuid, integer, timestamptz, text, text, uuid, bytea, uuid, bytea),
  opencharter_private.canonical_signing_event_bytes(integer, uuid, uuid, uuid, integer, timestamptz, text, text, uuid, bytea, uuid, bytea),
  opencharter_private.decide_signing_standard_seal(bytea, boolean)
to oc_standard_freeze_executor;

do $fixture$
declare
  target regclass;
begin
  foreach target in array array[
    'opencharter_private.signing_standard_seal_scopes',
    'opencharter_private.signing_standard_seal_observations',
    'opencharter_private.signing_standard_seal_proofs',
    'opencharter_private.signing_standard_seal_decisions',
    'opencharter_private.signing_standard_seal_slots'
  ]::regclass[] loop
    execute format('create policy seal_fixture_read on %s for select to oc_standard_freeze_executor
      using (signing_standard_freeze_fixture.in_scope(company_id))', target);
  end loop;
  foreach target in array array[
    'opencharter_private.signing_standard_seal_scopes',
    'opencharter_private.signing_standard_freezes'
  ]::regclass[] loop
    execute format('create policy seal_fixture_lock on %s for update to oc_standard_freeze_executor
      using (signing_standard_freeze_fixture.in_scope(company_id)) with check (false)', target);
  end loop;
  foreach target in array array[
    'opencharter_private.signing_events',
    'opencharter_private.signing_standard_seal_decisions',
    'opencharter_private.signing_standard_seal_slots'
  ]::regclass[] loop
    execute format('create policy seal_fixture_insert on %s for insert to oc_standard_freeze_executor
      with check (signing_standard_freeze_fixture.in_scope(company_id))', target);
  end loop;
end;
$fixture$;

create policy seal_fixture_head_update on opencharter_private.signing_envelopes
  for update to oc_standard_freeze_executor
  using (signing_standard_freeze_fixture.in_scope(company_id))
  with check (signing_standard_freeze_fixture.in_scope(company_id));

create role oc_standard_seal_observer login noinherit nosuperuser nobypassrls;
create role oc_standard_seal_verifier login noinherit nosuperuser nobypassrls;
alter role oc_standard_seal_observer set log_min_error_statement = panic;
alter role oc_standard_seal_observer set log_error_verbosity = terse;
alter role oc_standard_seal_verifier set log_min_error_statement = panic;
alter role oc_standard_seal_verifier set log_error_verbosity = terse;
grant usage on schema opencharter_private to oc_standard_seal_observer, oc_standard_seal_verifier;

grant insert (company_id, envelope_id, review_revision_id, decision_id, body_digest)
  on opencharter_private.signing_standard_seal_observations to oc_standard_seal_observer;
create policy seal_fixture_observer on opencharter_private.signing_standard_seal_observations
  for insert to oc_standard_seal_observer with check (company_id::text like '00000253-%');

grant insert (company_id, envelope_id, review_revision_id, backend_pid, transaction_id,
  login_role, execution_role, statement_digest, request_digest, admission_id, permit_id)
  on opencharter_private.signing_standard_seal_proofs to oc_standard_seal_verifier;
create policy seal_fixture_verifier on opencharter_private.signing_standard_seal_proofs
  for insert to oc_standard_seal_verifier with check (company_id::text like '00000253-%');

create function signing_standard_freeze_fixture.seal_decision(request bytea, recover boolean)
returns jsonb language sql volatile security definer
set search_path = pg_catalog, pg_temp
return opencharter_private.decide_signing_standard_seal(request, recover);
alter function signing_standard_freeze_fixture.seal_decision(bytea, boolean) owner to oc_standard_freeze_executor;
revoke all on function signing_standard_freeze_fixture.seal_decision(bytea, boolean) from public;
grant execute on function signing_standard_freeze_fixture.seal_decision(bytea, boolean) to oc_standard_freeze_login;
