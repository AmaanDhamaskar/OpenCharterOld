-- Run in the local database test transaction. Roll back these fixtures separately.
create function pg_temp.check_signing_sql_rejection(
  p_statement text, p_input jsonb, p_code text, p_constraint text, p_marker text,
  p_fixed_message text default null, p_second_marker text default null
)
returns boolean language plpgsql as $$
declare
  error_message text;
  error_detail text;
  error_hint text;
  error_context text;
  failed_constraint text;
  marker_present boolean;
begin
  execute p_statement using p_input;
  raise exception 'Expected signing SQL rejection';
exception when others then
  get stacked diagnostics error_message = message_text, error_detail = pg_exception_detail,
    error_hint = pg_exception_hint, error_context = pg_exception_context, failed_constraint = constraint_name;
  if sqlstate <> p_code or (p_constraint is not null and failed_constraint <> p_constraint) then
    raise exception 'Unexpected signing SQL rejection class or constraint';
  end if;

  -- Measure values produced by the failing statement, apart from caller SQL in the stack.
  marker_present := strpos(concat_ws(E'\n', error_message, error_detail), p_marker) > 0;
  if p_fixed_message is not null and (
    error_message <> p_fixed_message or error_detail <> '' or error_hint <> '' or marker_present
    or strpos(error_context, p_marker) > 0
    or coalesce(strpos(concat_ws(E'\n', error_message, error_context), p_second_marker) > 0, false)
  ) then
    raise exception 'Expected fixed signing SQL diagnostics';
  end if;

  -- Native probes report only a boolean. They still pass if PostgreSQL redacts the value.
  return marker_present;
end;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  grant_row public.memberships;
  envelope_id uuid := gen_random_uuid();
  review_id uuid := gen_random_uuid();
  assignment_id uuid := gen_random_uuid();
  home_doc uuid := gen_random_uuid();
  away_doc uuid := gen_random_uuid();
  doc_version uuid := gen_random_uuid();
  resource_id uuid := gen_random_uuid();
  verifier text := repeat('B', 42) || 'A';
  missing_verifier text := repeat('C', 42) || 'A';
  -- Keep marker literals out of call statements, which can appear in PL/pgSQL context.
  wrapper_marker constant text := 'synthetic-wrap-marker';
  state_marker constant text := 'synthetic-state-marker';
  event_marker constant text := 'synthetic-event-marker';
  uuid_marker constant text := 'synthetic-uuid-marker';
  missing_policy_version constant integer := 9471531;
  wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  commitment bytea := decode(repeat('ab', 32), 'hex');
  frame bytea := decode('4f43535001000102030405060708090a0b101112131415161718191a1b1c1d1e1ffbff', 'hex');
  pdf jsonb;
  terms jsonb;
  result_count integer := 0;
  stage text := 'fixture setup';
  insert_pdf constant text := $sql$
    insert into opencharter_private.signing_reviewed_pdfs (
      company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
      document_slot, purpose, mode, artifact_purpose, resource_id, ciphertext_version_id, key_version, frame, frame_sha256
    )
    select company_id, envelope_id, review_revision_id, 1, document_id, document_version_id,
      1, 'signing', 'standard', artifact_purpose, resource_id, gen_random_uuid(), 1, frame, frame_sha256
    from jsonb_populate_record(null::opencharter_private.signing_reviewed_pdfs, $1)
  $sql$;
  insert_terms constant text := $sql$
    insert into opencharter_private.signing_review_terms (
      company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode,
      reviewer_id, reviewer_membership_id, reviewer_membership_updated_at, expires_at,
      disclosure_version, access_logging_version, electronic_consent_version, private_evidence_retention_version
    )
    select company_id, envelope_id, review_revision_id, 1, 'signing', 'standard',
      reviewer_id, reviewer_membership_id, reviewer_membership_updated_at, expires_at,
      disclosure_version, 1, 1, 1
    from jsonb_populate_record(null::opencharter_private.signing_review_terms, $1)
  $sql$;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', clock_timestamp(), false);
  insert into public.companies (id, name)
  values (home, 'Fictional Signing Privacy A'), (away, 'Fictional Signing Privacy B');
  insert into public.memberships (company_id, user_id, role)
  values (home, actor, 'admin') returning * into grant_row;
  insert into public.company_keys (company_id, wrapped_key, created_by)
  values (home, wrap || '{"masterKeyVersion":1}'::jsonb, actor),
    (away, wrap || '{"masterKeyVersion":1}'::jsonb, actor);

  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values (home, envelope_id, 'signing', 'standard', 1, wrap),
    (away, envelope_id, 'signing', 'standard', 1, wrap);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, recipient_routing)
  values (home, envelope_id, review_id, 1, 'standard', commitment, 'parallel'),
    (away, envelope_id, review_id, 1, 'standard', commitment, 'parallel');
  insert into opencharter_private.signing_envelope_recipients (
    company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
    contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact
  )
  select tenant, envelope_id, review_id, 1, assignment_id, gen_random_uuid(), gen_random_uuid(),
    'signing', 'standard', 'signer', 'parallel', wrap || '{"ciphertext":"AA"}'::jsonb
  from unnest(array[home, away]) as fixtures(tenant);
  insert into opencharter_private.signing_envelope_documents (
    company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
    document_slot, page_count, purpose, mode
  )
  values (home, envelope_id, review_id, 1, home_doc, doc_version, 1, 1, 'signing', 'standard'),
    (away, envelope_id, review_id, 1, away_doc, doc_version, 1, 1, 'signing', 'standard');
  insert into opencharter_private.signing_guest_invitations (
    company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
    purpose, verifier, key_version, expires_at
  )
  values (home, envelope_id, review_id, assignment_id, 'signing', 'standard', 'signer',
    'sign', verifier, 1, date_trunc('milliseconds', clock_timestamp()) + interval '1 hour');

  stage := 'envelope wrapper check';
  result_count := result_count + pg_temp.check_signing_sql_rejection(
    $sql$insert into opencharter_private.signing_envelopes
      (company_id, purpose, mode, key_version, wrapped_envelope_key)
      values (($1 ->> 'tenant')::uuid, 'signing', 'standard', 1, $1 -> 'wrapper')$sql$,
    jsonb_build_object('tenant', home, 'wrapper', wrapper_marker),
    '23514', 'signing_envelopes_key_mode', wrapper_marker)::integer;
  stage := 'envelope state check';
  result_count := result_count + pg_temp.check_signing_sql_rejection(
    $sql$update opencharter_private.signing_envelopes set state = $1 ->> 'state'
      where (company_id, id) = (($1 ->> 'tenant')::uuid, ($1 ->> 'envelope')::uuid)$sql$,
    jsonb_build_object('tenant', home, 'envelope', envelope_id, 'state', state_marker),
    '23514', null, state_marker)::integer;
  stage := 'envelope identity trigger';
  perform pg_temp.check_signing_sql_rejection(
    $sql$update opencharter_private.signing_envelopes set wrapped_envelope_key = $1 -> 'wrapper'
      where (company_id, id) = (($1 ->> 'tenant')::uuid, ($1 ->> 'envelope')::uuid)$sql$,
    jsonb_build_object('tenant', home, 'envelope', envelope_id, 'wrapper', wrapper_marker),
    '23514', '', wrapper_marker, 'Signing envelope identity and key are immutable');

  stage := 'guest verifier keys';
  result_count := result_count + pg_temp.check_signing_sql_rejection(
    $sql$insert into opencharter_private.signing_guest_invitations (
        company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
        purpose, verifier, key_version, expires_at
      )
      select ($1 ->> 'tenant')::uuid, envelope_id, review_revision_id, assignment_id,
        envelope_purpose, mode, recipient_role, purpose, verifier, key_version, expires_at
      from opencharter_private.signing_guest_invitations where company_id = ($1 ->> 'origin')::uuid$sql$,
    jsonb_build_object('tenant', away, 'origin', home),
    '23505', 'signing_guest_invitations_verifier_key', verifier)::integer;
  result_count := result_count + pg_temp.check_signing_sql_rejection(
    $sql$insert into opencharter_private.signing_guest_challenges
      (company_id, id, invitation_verifier, verifier, expires_at)
      values (($1 ->> 'tenant')::uuid, gen_random_uuid(), $1 ->> 'parent', $1 ->> 'verifier',
        date_trunc('milliseconds', clock_timestamp()) + interval '5 minutes')$sql$,
    jsonb_build_object('tenant', home, 'parent', missing_verifier, 'verifier', verifier),
    '23503', 'signing_guest_challenges_invitation_fkey', missing_verifier)::integer;

  stage := 'journal RPC and pre-entry type conversion';
  perform pg_temp.check_signing_sql_rejection(
    $sql$select * from opencharter_private.append_signing_event(
      ($1 ->> 'tenant')::uuid, ($1 ->> 'envelope')::uuid, ($1 ->> 'review')::uuid,
      $1 ->> 'event', 'recipient', ($1 ->> 'assignment')::uuid, decode(repeat('ab', 32), 'hex'), gen_random_uuid()
    )$sql$,
    jsonb_build_object('tenant', home, 'envelope', envelope_id, 'review', review_id,
      'event', event_marker, 'assignment', assignment_id),
    '22023', '', event_marker, 'Invalid signing event');
  result_count := result_count + pg_temp.check_signing_sql_rejection(
    $sql$select * from opencharter_private.append_signing_event(
      ($1 ->> 'tenant')::uuid, null, null, null, null, null, null, null
    )$sql$,
    jsonb_build_object('tenant', uuid_marker),
    '22P02', '', uuid_marker)::integer;

  stage := 'reviewed PDF guard, crossed reference and duplicate resource';
  pdf := jsonb_build_object('company_id', home, 'envelope_id', envelope_id, 'review_revision_id', review_id,
    'document_id', home_doc, 'document_version_id', doc_version, 'artifact_purpose', 'input-pdf',
    'resource_id', resource_id, 'frame', frame, 'frame_sha256', sha256(frame));
  perform pg_temp.check_signing_sql_rejection(
    insert_pdf, pdf || jsonb_build_object('frame_sha256', commitment),
    '23514', 'signing_reviewed_pdfs_frame', encode(commitment, 'hex'),
    'Reviewed PDF row violates a storage requirement', encode(frame, 'hex'));
  result_count := result_count + pg_temp.check_signing_sql_rejection(
    insert_pdf, pdf || jsonb_build_object('document_id', away_doc),
    '23503', 'signing_reviewed_pdfs_document_fkey', away_doc::text)::integer;
  execute insert_pdf using pdf;
  result_count := result_count + pg_temp.check_signing_sql_rejection(
    insert_pdf, pdf || '{"artifact_purpose":"normalized-pdf"}'::jsonb,
    '23505', 'signing_reviewed_pdfs_resource_key', resource_id::text)::integer;

  stage := 'review terms policy keys, expiry guard and current projection';
  update opencharter_private.signing_envelopes
  set state = 'reviewed', current_review_revision_id = review_id, current_review_revision_number = 1
  where (company_id, id) = (home, envelope_id);
  insert into opencharter_private.signing_review_policy_versions
    (company_id, purpose, mode, kind, version, retention_days)
  values (home, 'signing', 'standard', 'disclosure', 1, null),
    (home, 'signing', 'standard', 'access-logging', 1, null),
    (home, 'signing', 'standard', 'electronic-consent', 1, null),
    (home, 'signing', 'standard', 'private-evidence-retention', 1, 30);
  terms := jsonb_build_object('company_id', home, 'envelope_id', envelope_id, 'review_revision_id', review_id,
    'reviewer_id', actor, 'reviewer_membership_id', grant_row.id, 'reviewer_membership_updated_at', grant_row.updated_at,
    'expires_at', clock_timestamp() + interval '1 hour', 'disclosure_version', 1);
  result_count := result_count + pg_temp.check_signing_sql_rejection(
    insert_terms, terms || jsonb_build_object('disclosure_version', missing_policy_version),
    '23503', 'signing_review_terms_disclosure_fkey', missing_policy_version::text)::integer;
  perform pg_temp.check_signing_sql_rejection(
    insert_terms, terms || jsonb_build_object('expires_at', clock_timestamp() - interval '1 hour'),
    '23514', 'signing_review_terms_current', actor::text,
    'Exact current signing review terms unavailable', review_id::text);
  execute insert_terms using terms;
  if not exists (
    select 1 from opencharter_private.current_signing_review_terms(home, envelope_id, review_id, 1, clock_timestamp())
  ) then
    raise exception 'Expected the synthetic review terms to be current';
  end if;

  raise notice 'Signing SQL privacy observed a synthetic value in % of 8 native rejection diagnostics', result_count;
  raise exception 'Roll back signing SQL privacy fixtures' using errcode = 'OC200';
exception
  when sqlstate 'OC200' then null;
  when others then raise exception 'Signing SQL privacy control failed at %', stage;
end;
$$;
