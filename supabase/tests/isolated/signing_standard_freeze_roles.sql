-- Disposable PostgreSQL only. The finalizer and guest use separate logins.
create role oc_standard_freeze_login login noinherit nosuperuser nobypassrls;
create role oc_standard_freeze_executor nologin noinherit nosuperuser nobypassrls;
alter role oc_standard_freeze_login set log_error_verbosity = terse;
alter role oc_standard_freeze_login set log_min_error_statement = panic;
alter role oc_standard_freeze_login set log_parameter_max_length = 0;
alter role oc_standard_freeze_login set log_parameter_max_length_on_error = 0;
create schema signing_standard_freeze_fixture;
revoke all on schema signing_standard_freeze_fixture from public;
grant usage on schema signing_standard_freeze_fixture to oc_standard_freeze_login, oc_standard_freeze_executor;
grant usage on schema opencharter_private, auth, public to oc_standard_freeze_executor;
grant select (id, is_anonymous, deleted_at, banned_until), update (id)
  on auth.users to oc_standard_freeze_executor;

create function signing_standard_freeze_fixture.in_scope(tenant uuid)
returns boolean language sql immutable strict security invoker
set search_path = pg_catalog, pg_temp
return tenant::text like '00000253-%';
revoke all on function signing_standard_freeze_fixture.in_scope(uuid) from public;
grant execute on function signing_standard_freeze_fixture.in_scope(uuid) to oc_standard_freeze_executor;

grant select (id), update (id) on public.companies to oc_standard_freeze_executor;
create policy standard_freeze_fixture_read on public.companies
  for select to oc_standard_freeze_executor using (signing_standard_freeze_fixture.in_scope(id));
create policy standard_freeze_fixture_lock on public.companies
  for update to oc_standard_freeze_executor using (signing_standard_freeze_fixture.in_scope(id)) with check (false);

do $$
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
    execute format('grant select on %s to oc_standard_freeze_executor', target);
    execute format('create policy standard_freeze_fixture_read on %s for select to oc_standard_freeze_executor
      using (signing_standard_freeze_fixture.in_scope(company_id))', target);
  end loop;

  foreach target in array array[
    'public.memberships',
    'public.roles_held',
    'opencharter_private.signing_envelope_recipients',
    'opencharter_private.signing_envelope_reviews',
    'opencharter_private.signing_envelopes'
  ]::regclass[] loop
    execute format('grant update (company_id) on %s to oc_standard_freeze_executor', target);
    execute format('create policy standard_freeze_fixture_lock on %s for update to oc_standard_freeze_executor
      using (signing_standard_freeze_fixture.in_scope(company_id)) with check (false)', target);
  end loop;
end;
$$;

grant select on opencharter_private.signing_standard_freeze_proofs to oc_standard_freeze_executor;
create policy standard_freeze_fixture_read on opencharter_private.signing_standard_freeze_proofs
  for select to oc_standard_freeze_executor using (
    signing_standard_freeze_fixture.in_scope(company_id) and
      (backend_pid, transaction_id, login_role, execution_role) =
        (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user, current_user)
  );

grant insert on opencharter_private.signing_standard_freezes to oc_standard_freeze_executor;
create policy standard_freeze_fixture_insert on opencharter_private.signing_standard_freezes
  for insert to oc_standard_freeze_executor with check (
    signing_standard_freeze_fixture.in_scope(company_id) and
      (backend_pid, transaction_id, login_role, execution_role) =
        (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user, current_user)
  );

grant execute on function
  opencharter_private.assert_signing_guest_transaction_open(),
  opencharter_private.current_signing_review_terms(uuid, uuid, uuid, integer, timestamptz),
  opencharter_private.current_governance_consent_review_link(uuid, uuid, uuid, uuid, uuid, uuid),
  opencharter_private.current_governance_consent_declaration(uuid, uuid, uuid, integer, uuid),
  opencharter_private.current_governance_consent_sources(uuid, uuid, uuid, integer, uuid),
  opencharter_private.lock_signing_standard_freeze_inputs(uuid, uuid, uuid, integer, bytea),
  opencharter_private.locked_signing_standard_director_term(uuid, uuid, uuid, text),
  opencharter_private.signing_standard_director_deadline_ms(daterange, text),
  opencharter_private.freeze_signing_standard(bytea),
  opencharter_private.lock_signing_standard_freeze(uuid, uuid, uuid, uuid, uuid, integer, uuid, uuid, uuid, bigint, text)
to oc_standard_freeze_executor;

create function signing_standard_freeze_fixture.freeze(request bytea)
returns jsonb language sql volatile security definer
set search_path = pg_catalog, pg_temp
return opencharter_private.freeze_signing_standard(request);

create function signing_standard_freeze_fixture.check_fence(
  tenant uuid, envelope uuid, review uuid, attempt uuid, operation uuid, fence integer,
  deployment uuid, service uuid, service_version uuid, deadline bigint, director_time_zone text
)
returns boolean language sql volatile security definer
set search_path = pg_catalog, pg_temp
return opencharter_private.lock_signing_standard_freeze(
  tenant, envelope, review, attempt, operation, fence, deployment, service, service_version, deadline, director_time_zone);

-- On a failed positive probe, reproduce the same operation in a fresh
-- rollback-only transaction. Expose only SQLSTATE and synthetic source lines.
do $$
declare
  definition text := pg_get_functiondef('opencharter_private.freeze_signing_standard(bytea)'::regprocedure);
begin
  definition := replace(definition,
    'FUNCTION opencharter_private.freeze_signing_standard(',
    'FUNCTION signing_standard_freeze_fixture.freeze_diagnostic(');
  definition := replace(definition,
    $guard$raise exception 'Signing standard freeze unavailable' using errcode = '42501';$guard$,
    'raise;');
  execute definition;
end;
$$;

create function signing_standard_freeze_fixture.explain(p_request bytea)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  state text;
  site text;
begin
  perform signing_standard_freeze_fixture.freeze_diagnostic(p_request);
  return jsonb_build_object('state', '00000');
exception when others then
  get stacked diagnostics state = returned_sqlstate, site = pg_exception_context;
  return jsonb_build_object('state', state,
    'freezeLine', substring(site from 'freeze_diagnostic[(]bytea[)] line ([0-9]+)')::integer,
    'termLine', substring(site from 'locked_signing_standard_director_term[(][^)]*[)] line ([0-9]+)')::integer,
    'inputLine', substring(site from 'lock_signing_standard_freeze_inputs[(][^)]*[)] line ([0-9]+)')::integer);
end;
$$;
alter function signing_standard_freeze_fixture.explain(bytea) owner to oc_standard_freeze_executor;
alter function signing_standard_freeze_fixture.freeze_diagnostic(bytea) owner to oc_standard_freeze_executor;

alter function signing_standard_freeze_fixture.freeze(bytea) owner to oc_standard_freeze_executor;
alter function signing_standard_freeze_fixture.check_fence(
  uuid, uuid, uuid, uuid, uuid, integer, uuid, uuid, uuid, bigint, text) owner to oc_standard_freeze_executor;
revoke all on all functions in schema signing_standard_freeze_fixture from public;
grant execute on function signing_standard_freeze_fixture.freeze(bytea),
  signing_standard_freeze_fixture.explain(bytea),
  signing_standard_freeze_fixture.check_fence(uuid, uuid, uuid, uuid, uuid, integer, uuid, uuid, uuid, bigint, text)
to oc_standard_freeze_login;
