-- Run only in the network-free signing race database. The split command
-- owner never owns the relations and cannot bypass their fixture policies.
create role oc_guest_commit_login login noinherit nosuperuser nobypassrls;
create role oc_guest_commit_executor nologin noinherit nosuperuser nobypassrls;
alter role oc_guest_commit_login set log_error_verbosity = terse;
alter role oc_guest_commit_login set log_min_error_statement = panic;
alter role oc_guest_commit_login set log_parameter_max_length = 0;
alter role oc_guest_commit_login set log_parameter_max_length_on_error = 0;
revoke temporary on database postgres from public;
create schema signing_guest_commit_fixture;
revoke all on schema signing_guest_commit_fixture from public;
grant usage on schema signing_guest_commit_fixture to oc_guest_commit_login;
grant usage on schema opencharter_private, auth, public to oc_guest_commit_executor;
grant select (id, email_confirmed_at, is_anonymous, deleted_at, banned_until),
  update (id) on auth.users to oc_guest_commit_executor;

create function signing_guest_commit_fixture.in_scope(tenant uuid)
returns boolean language sql immutable strict security invoker
set search_path = pg_catalog, pg_temp
return tenant in ('00000000-0000-4000-8000-000000000266'::uuid,
  '00000000-0000-4000-8000-000000000267'::uuid,
  '00000000-0000-4000-8000-000000000249'::uuid,
  '00000000-0000-4000-8000-000000000250'::uuid,
  '00000000-0000-4000-8000-000000000251'::uuid);
revoke all on function signing_guest_commit_fixture.in_scope(uuid) from public;
grant usage on schema signing_guest_commit_fixture to oc_guest_commit_executor;
grant execute on function signing_guest_commit_fixture.in_scope(uuid) to oc_guest_commit_executor;

create policy guest_commit_fixture_read on public.companies for select to oc_guest_commit_executor
  using (signing_guest_commit_fixture.in_scope(id));
create policy guest_commit_fixture_lock on public.companies for update to oc_guest_commit_executor
  using (signing_guest_commit_fixture.in_scope(id)) with check (false);
grant select (id), update (id) on public.companies to oc_guest_commit_executor;

-- The execute-only test login pins its serial stage while the independent
-- fixture reader reconstructs the authenticated review and journal.
create function signing_guest_commit_fixture.lock_serial_company(tenant uuid)
returns boolean language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if (session_user, current_user) is distinct from
      ('oc_guest_commit_login'::name, 'oc_guest_commit_executor'::name)
    or signing_guest_commit_fixture.in_scope(tenant) is distinct from true
  then
    raise insufficient_privilege;
  end if;
  perform opencharter_private.assert_signing_guest_transaction_open();
  perform from public.companies as c where c.id = tenant for update of c;
  return found;
end;
$$;
alter function signing_guest_commit_fixture.lock_serial_company(uuid) owner to oc_guest_commit_executor;
revoke all on function signing_guest_commit_fixture.lock_serial_company(uuid) from public;
grant execute on function signing_guest_commit_fixture.lock_serial_company(uuid) to oc_guest_commit_login;

-- Only the independent fixture verifier can publish a frame. The execute-only
-- connection can check the exact arguments and spend it through its fixed owner.
grant select, update (arguments_checked_in_statement, used_in_statement)
  on opencharter_private.signing_serial_progress_proofs
  to oc_guest_commit_executor;
create policy guest_serial_proof_read on opencharter_private.signing_serial_progress_proofs
  for select to oc_guest_commit_executor using (
    signing_guest_commit_fixture.in_scope(company_id)
    and (backend_pid, transaction_id, login_role, execution_role) =
      (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user, current_user)
  );
create policy guest_serial_proof_spend on opencharter_private.signing_serial_progress_proofs
  for update to oc_guest_commit_executor using (
    signing_guest_commit_fixture.in_scope(company_id)
    and (backend_pid, transaction_id, login_role, execution_role) =
      (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user, current_user)
    and (used_in_statement is null or arguments_checked_in_statement = statement_timestamp())
  ) with check (
    signing_guest_commit_fixture.in_scope(company_id)
    and (backend_pid, transaction_id, login_role, execution_role) =
      (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user, current_user)
    and (arguments_checked_in_statement is null or arguments_checked_in_statement = statement_timestamp())
    and (used_in_statement is null or used_in_statement = statement_timestamp())
  );

do $$
declare
  target regclass;
  routine record;
  wrapper text;
  args text;
  ensure_complete text;
begin
  foreach target in array array[
    'opencharter_private.signing_guest_code_admissions',
    'opencharter_private.signing_code_dispatch_attempts',
    'opencharter_private.signing_invitation_closures',
    'opencharter_private.signing_invitation_dispatch_attempts',
    'opencharter_private.signing_invitation_observations',
    'public.memberships',
    'public.roles_held',
    'opencharter_private.governance_consent_approval_revisions',
    'opencharter_private.governance_consent_requirements',
    'opencharter_private.governance_consent_review_links',
    'opencharter_private.governance_consent_sources',
    'opencharter_private.signing_code_entry_current',
    'opencharter_private.signing_code_verification_admissions',
    'opencharter_private.signing_code_verification_finishes',
    'opencharter_private.signing_code_verification_preparations',
    'opencharter_private.signing_delivery_decisions',
    'opencharter_private.signing_director_contact_revisions',
    'opencharter_private.signing_document_preparations',
    'opencharter_private.signing_document_releases',
    'opencharter_private.signing_address_evidence',
    'opencharter_private.signing_draft_issuances',
    'opencharter_private.signing_draft_transitions',
    'opencharter_private.signing_standard_entered_fields',
    'opencharter_private.signing_standard_signature_receipts',
    'opencharter_private.signing_guest_limits',
    'opencharter_private.signing_guest_starts',
    'opencharter_private.signing_electronic_consents',
    'opencharter_private.signing_envelope_document_grants',
    'opencharter_private.signing_envelope_documents',
    'opencharter_private.signing_envelope_recipients',
    'opencharter_private.signing_envelope_reviews',
    'opencharter_private.signing_envelopes',
    'opencharter_private.signing_events',
    'opencharter_private.signing_guest_challenges',
    'opencharter_private.signing_guest_code_flows',
    'opencharter_private.signing_guest_code_receipts',
    'opencharter_private.signing_guest_invitations',
    'opencharter_private.signing_guest_notice_audits',
    'opencharter_private.signing_guest_sessions',
    'opencharter_private.signing_initial_code_work',
    'opencharter_private.signing_invitation_claims',
    'opencharter_private.signing_invitation_intents',
    'opencharter_private.signing_review_policy_versions',
    'opencharter_private.signing_review_terms',
    'opencharter_private.signing_reviewed_pdfs',
    'opencharter_private.signing_verified_guest_flows'
  ]::regclass[] loop
    execute format('grant select on %s to oc_guest_commit_executor', target);
    execute format('create policy guest_commit_fixture_read on %s for select to oc_guest_commit_executor
      using (signing_guest_commit_fixture.in_scope(company_id))', target);
  end loop;

  foreach target in array array[
    'public.memberships',
    'public.roles_held',
    'opencharter_private.signing_envelope_recipients',
    'opencharter_private.signing_envelope_reviews',
    'opencharter_private.signing_guest_code_flows',
    'opencharter_private.signing_guest_invitations',
    'opencharter_private.signing_guest_sessions',
    'opencharter_private.signing_guest_starts'
  ]::regclass[] loop
    execute format('grant update (company_id) on %s to oc_guest_commit_executor', target);
    execute format('create policy guest_commit_fixture_lock on %s for update to oc_guest_commit_executor
      using (signing_guest_commit_fixture.in_scope(company_id)) with check (false)', target);
  end loop;

  foreach target in array array[
    'opencharter_private.signing_code_entry_current',
    'opencharter_private.signing_code_verification_admissions',
    'opencharter_private.signing_envelopes',
    'opencharter_private.signing_guest_challenges',
    'opencharter_private.signing_guest_limits',
    'opencharter_private.signing_guest_sessions'
  ]::regclass[] loop
    execute format('grant update on %s to oc_guest_commit_executor', target);
    execute format('create policy guest_commit_fixture_update on %s for update to oc_guest_commit_executor
      using (signing_guest_commit_fixture.in_scope(company_id))
      with check (signing_guest_commit_fixture.in_scope(company_id))', target);
  end loop;

  foreach target in array array[
    'opencharter_private.signing_code_verification_admissions',
    'opencharter_private.signing_code_verification_finishes',
    'opencharter_private.signing_code_verification_preparations',
    'opencharter_private.signing_document_preparations',
    'opencharter_private.signing_document_releases',
    'opencharter_private.signing_address_evidence',
    'opencharter_private.signing_draft_issuances',
    'opencharter_private.signing_draft_transitions',
    'opencharter_private.signing_standard_entered_fields',
    'opencharter_private.signing_standard_signature_receipts',
    'opencharter_private.signing_electronic_consents',
    'opencharter_private.signing_events',
    'opencharter_private.signing_invitation_claims',
    'opencharter_private.signing_guest_code_receipts',
    'opencharter_private.signing_guest_limits',
    'opencharter_private.signing_guest_notice_audits',
    'opencharter_private.signing_guest_sessions',
    'opencharter_private.signing_verified_guest_flows'
  ]::regclass[] loop
    execute format('grant insert on %s to oc_guest_commit_executor', target);
    execute format('create policy guest_commit_fixture_insert on %s for insert to oc_guest_commit_executor
      with check (signing_guest_commit_fixture.in_scope(company_id))', target);
  end loop;

  grant delete on opencharter_private.signing_draft_issuances to oc_guest_commit_executor;
  create policy guest_commit_fixture_consume on opencharter_private.signing_draft_issuances
    for delete to oc_guest_commit_executor using (signing_guest_commit_fixture.in_scope(company_id));

  -- Invoker helpers are private to this disposable executor. Only the
  -- fixed entry points below can be used by the actual LOGIN connection.
  grant execute on all functions in schema opencharter_private to oc_guest_commit_executor;

  for routine in
    select p.proname, p.oid, p.pronargs
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'opencharter_private' and p.prorettype = 'jsonb'::regtype
      and p.proname = any (array[
        'prepare_signing_code_entry_transition',
        'finish_signing_code_entry_transition',
        'confirm_signing_code_verification_admission',
        'prepare_signing_code_verification',
        'finish_signing_code_verification',
        'prepare_verified_signing_guest_notice',
        'finish_verified_signing_guest_notice',
        'lock_disclosed_signing_guest_command',
        'prepare_signing_electronic_consent',
        'finish_signing_electronic_consent',
        'prepare_signing_document',
        'finish_signing_document_preparation',
        'accept_signing_document_release',
        'lock_signing_draft_issuance',
        'lock_signing_draft_confirmation',
        'apply_signing_draft_issuance',
        'finish_signing_standard_signature',
        'recover_signing_standard_signature'
      ])
  loop
    wrapper := format('signing_guest_commit_fixture.%I(%s)', routine.proname,
      pg_get_function_identity_arguments(routine.oid));
    select string_agg('$' || n, ', ' order by n) into args
    from generate_series(1, routine.pronargs) as n;
    ensure_complete := case routine.proname
      when 'finish_signing_code_entry_transition' then
        'set constraints opencharter_private.signing_code_entry_current_no_pending_commit immediate;'
      else ''
    end;
    execute format(
      'create function %s returns jsonb language plpgsql volatile security definer
      set search_path = pg_catalog, pg_temp
      as $entry$
      declare result jsonb;
      begin
        if (session_user, current_user) is distinct from
            (''oc_guest_commit_login''::name, ''oc_guest_commit_executor''::name)
          or signing_guest_commit_fixture.in_scope($1) is distinct from true
        then
          raise exception ''Signing guest fixture command unavailable'' using errcode = ''42501'';
        end if;
        perform opencharter_private.assert_signing_guest_transaction_open();
        %s
        result := opencharter_private.%I(%s);
        %s
        return result;
      end;
      $entry$', wrapper,
        case when routine.proname = 'apply_signing_draft_issuance'
          then 'if $10->>''action'' = ''consume'' then raise insufficient_privilege; end if;'
          else '' end,
        routine.proname, args, ensure_complete);
    execute format('alter function %s owner to oc_guest_commit_executor', wrapper);
    execute format('revoke all on function %s from public', wrapper);
    execute format('grant execute on function %s to oc_guest_commit_login', wrapper);
  end loop;
end;
$$;

create function signing_guest_commit_fixture.append_signing_invitation_claim(
  tenant uuid, intent uuid, claim uuid, worker uuid, fence bigint
)
returns void language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if (session_user, current_user) is distinct from
      ('oc_guest_commit_login'::name, 'oc_guest_commit_executor'::name)
    or signing_guest_commit_fixture.in_scope(tenant) is distinct from true
  then
    raise exception 'Signing guest fixture command unavailable' using errcode = '42501';
  end if;
  perform opencharter_private.assert_signing_guest_transaction_open();
  perform opencharter_private.append_signing_invitation_claim(tenant, intent, claim, worker, fence);
end;
$$;
alter function signing_guest_commit_fixture.append_signing_invitation_claim(uuid, uuid, uuid, uuid, bigint)
  owner to oc_guest_commit_executor;
revoke all on function signing_guest_commit_fixture.append_signing_invitation_claim(uuid, uuid, uuid, uuid, bigint)
  from public;
grant execute on function signing_guest_commit_fixture.append_signing_invitation_claim(uuid, uuid, uuid, uuid, bigint)
  to oc_guest_commit_login;

-- An intentionally enabled fixture mutation shows that the finish blocks
-- protected SQL even when called through the executor on the same backend.
create function signing_guest_commit_fixture.revoke_session(tenant uuid, guest_session uuid)
returns boolean language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if signing_guest_commit_fixture.in_scope(tenant) is distinct from true then
    raise insufficient_privilege;
  end if;
  perform opencharter_private.assert_signing_guest_transaction_open();
  update opencharter_private.signing_guest_sessions set revoked_at = clock_timestamp()
  where (company_id, id) = (tenant, guest_session);
  return found;
end;
$$;
alter function signing_guest_commit_fixture.revoke_session(uuid, uuid) owner to oc_guest_commit_executor;
revoke all on function signing_guest_commit_fixture.revoke_session(uuid, uuid) from public;
grant execute on function signing_guest_commit_fixture.revoke_session(uuid, uuid) to oc_guest_commit_login;

do $$
declare
  guest constant name := 'oc_guest_commit_login';
begin
  if pg_has_role(guest, 'oc_guest_commit_executor', 'MEMBER')
    or exists (
      select from pg_class t join pg_namespace n on n.oid = t.relnamespace
      where n.nspname in ('opencharter_private', 'public', 'auth') and t.relkind in ('r', 'p', 'v', 'm')
        and (has_table_privilege(guest, t.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
          or has_any_column_privilege(guest, t.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
    )
  then
    raise exception 'The disposable guest login has unexpected relation privileges';
  end if;
end;
$$;

begin;
do $$
declare
  target constant regclass := 'opencharter_private.signing_serial_progress_proofs';
  consume constant regprocedure := 'opencharter_private.use_signing_serial_progress(uuid,uuid,uuid,jsonb,jsonb,boolean)';
  restricted name;
  visible_count integer;
  affected integer;
  demo uuid := '00000000-0000-4000-8000-000000000251';
  outside_company uuid := '00000000-0000-4000-8000-000000000252';
begin
  if not exists (select 1 from pg_class where oid = target and relrowsecurity and relforcerowsecurity) then
    raise exception 'Serial progress requires forced row security';
  end if;
  foreach restricted in array array['anon', 'authenticated', 'service_role', 'authenticator',
    'oc_guest_commit_login']::name[]
  loop
    if has_table_privilege(restricted, target, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      or has_any_column_privilege(restricted, target, 'SELECT, INSERT, UPDATE, REFERENCES')
      or has_function_privilege(restricted, consume, 'EXECUTE')
      or has_function_privilege(restricted,
        'opencharter_private.check_signing_serial_arguments(uuid,name,jsonb,boolean)', 'EXECUTE')
    then
      raise exception 'Unqualified serial progress privilege';
    end if;
  end loop;

  if has_table_privilege('oc_guest_commit_executor', target, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
    or has_any_column_privilege('oc_guest_commit_executor', target, 'INSERT, REFERENCES')
    or has_column_privilege('oc_guest_commit_executor', target, 'projection_digest', 'UPDATE')
    or has_column_privilege('oc_guest_commit_executor', target, 'effect', 'UPDATE')
    or has_column_privilege('oc_guest_commit_executor', target, 'command_name', 'UPDATE')
    or has_column_privilege('oc_guest_commit_executor', target, 'arguments_digest', 'UPDATE')
  then
    raise exception 'Serial progress consumer can publish or alter evidence';
  end if;

  insert into opencharter_private.signing_serial_progress_proofs
    (company_id, backend_pid, transaction_id, login_role, execution_role,
      intent_operation_id, assignment_id, effect, statement_digest, command_name,
      arguments_digest, projection_digest)
  select company, pg_backend_pid(), pg_current_xact_id(), session_user, 'oc_guest_commit_executor',
    gen_random_uuid(), gen_random_uuid(), '{}', sha256(''::bytea), 'fixture', sha256(''::bytea), sha256(''::bytea)
  from unnest(array[demo, outside_company]) as fixture(company);

  set local role oc_guest_commit_executor;
  select count(*) into visible_count from opencharter_private.signing_serial_progress_proofs;
  if visible_count <> 1 then
    raise exception 'Serial progress crossed the executor tenant scope';
  end if;
  update opencharter_private.signing_serial_progress_proofs
  set arguments_checked_in_statement = statement_timestamp(), used_in_statement = statement_timestamp();
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'Serial progress precise consume failed';
  end if;
  reset role;

  foreach restricted in array array['anon', 'authenticated', 'authenticator', 'oc_guest_commit_login']::name[]
  loop
    execute format('grant usage on schema opencharter_private to %I', restricted);
    execute format('grant select, insert, update, delete on %s to %I', target, restricted);
    execute format('set local role %I', restricted);
    select count(*) into visible_count from opencharter_private.signing_serial_progress_proofs;
    if visible_count <> 0 then
      raise exception 'Unqualified serial progress read policy';
    end if;
    begin
      insert into opencharter_private.signing_serial_progress_proofs
        (company_id, backend_pid, transaction_id, login_role, execution_role,
          intent_operation_id, assignment_id, effect, statement_digest, command_name,
      arguments_digest, projection_digest)
      values (demo, pg_backend_pid(), pg_current_xact_id(), session_user, current_user,
        gen_random_uuid(), gen_random_uuid(), '{}', sha256(''::bytea), 'fixture', sha256(''::bytea), sha256(''::bytea));
      raise exception 'Unqualified serial progress insert policy';
    exception when insufficient_privilege then
      null;
    end;
    update opencharter_private.signing_serial_progress_proofs set used_in_statement = statement_timestamp();
    get diagnostics affected = row_count;
    if affected <> 0 then
      raise exception 'Unqualified serial progress update policy';
    end if;
    delete from opencharter_private.signing_serial_progress_proofs;
    get diagnostics affected = row_count;
    if affected <> 0 then
      raise exception 'Unqualified serial progress delete policy';
    end if;
    reset role;
  end loop;
end;
$$;
rollback;
