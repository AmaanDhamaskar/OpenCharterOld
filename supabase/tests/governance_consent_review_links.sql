-- Keep this suite's fixtures and temporary ACLs inside an independent rollback.
create function pg_temp.assert_consent_review(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Consent review assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_consent_review(
  p_sql text, p_code text, p_case text, p_constraint text default null, p_message_prefix text default null,
  p_exact_message text default null
)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
  failure_detail text;
  failure_hint text;
begin
  execute p_sql;
  raise exception 'Unexpected consent review success' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text,
    failure_detail = pg_exception_detail, failure_hint = pg_exception_hint;
  if sqlstate <> p_code
    or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix))
    or (p_exact_message is not null and (
      failure_message is distinct from p_exact_message or failure_detail <> '' or failure_hint <> ''
    )) then
    raise exception 'Consent review assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.consent_review_insert(p_binding jsonb)
returns text language sql as $$
  select format('insert into opencharter_private.governance_consent_review_links (%s) values (%s)',
    string_agg(format('%I', key), ', ' order by key),
    string_agg(format('%L', value), ', ' order by key))
  from jsonb_each_text(p_binding);
$$;

create function pg_temp.consent_review_lookup(p_binding jsonb)
returns text language sql as $$
  select format('select * from opencharter_private.current_governance_consent_review_link(%L,%L,%L,%L,%L,%L)',
    p_binding ->> 'company_id', p_binding ->> 'approval_id', p_binding ->> 'subject_id',
    p_binding ->> 'approval_revision_id', p_binding ->> 'envelope_id', p_binding ->> 'review_revision_id');
$$;

create function pg_temp.consent_review_is_current(p_binding jsonb)
returns boolean language plpgsql as $$
declare
  matched boolean;
begin
  execute format('select exists (%s)', pg_temp.consent_review_lookup(p_binding)) into matched;
  return matched;
end;
$$;

create function pg_temp.consent_review_fixture(
  p_approval jsonb, p_documents uuid[], p_versions uuid[], p_routing text,
  p_envelope uuid default null, p_revision_number integer default 1, p_recipients integer default 2,
  p_purpose text default 'signing'
)
returns jsonb language plpgsql as $$
declare
  tenant uuid := (p_approval ->> 'company_id')::uuid;
  envelope uuid := coalesce(p_envelope, gen_random_uuid());
  revision uuid := gen_random_uuid();
  signing_mode text := p_approval ->> 'mode';
  assignments uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  copies uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  wrapped_value jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', 'AA', 'tag', repeat('A', 22));
begin
  if p_envelope is null then
    insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
    values (tenant, envelope, p_purpose, signing_mode,
      case when signing_mode = 'standard' then 1 end,
      case when signing_mode = 'standard' then wrapped_value || jsonb_build_object('ciphertext', repeat('A', 43)) end);
  end if;
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  values (tenant, envelope, revision, p_revision_number, signing_mode, decode(repeat('00', 32), 'hex'),
    case when signing_mode = 'sealed' then jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('0', 32)) end,
    p_routing);
  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
      contact_version_id, purpose, mode, role, routing, serial_slot, wrapped_delivery_contact)
  select tenant, envelope, revision, p_revision_number, assignments[n], gen_random_uuid(), copies[n],
    p_purpose, signing_mode, case when p_purpose = 'signing' then 'signer' else 'viewer' end,
    p_routing, case when p_routing = 'serial' then n end, wrapped_value
  from generate_series(1, p_recipients) as slots(n);
  insert into opencharter_private.signing_envelope_documents
    (company_id, envelope_id, review_revision_id, review_revision_number, document_id,
      document_version_id, document_slot, page_count, purpose, mode)
  select tenant, envelope, revision, p_revision_number, p_documents[n], p_versions[n], n, 1, p_purpose, signing_mode
  from generate_subscripts(p_documents, 1) as slots(n);

  update opencharter_private.signing_envelopes
  set state = 'reviewed', current_review_revision_id = revision, current_review_revision_number = p_revision_number
  where (company_id, id) = (tenant, envelope);

  return p_approval || jsonb_build_object('envelope_id', envelope, 'review_revision_id', revision,
    'review_revision_number', p_revision_number, 'first_assignment_id', assignments[1],
    'second_assignment_id', assignments[2], 'first_delivery_contact_version_id', copies[1],
    'second_delivery_contact_version_id', copies[2]);
end;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  home_author uuid := gen_random_uuid();
  home_reviewer uuid := gen_random_uuid();
  terms_reviewer uuid := gen_random_uuid();
  deciding_admin uuid := gen_random_uuid();
  away_admin uuid := gen_random_uuid();
  caller uuid := gen_random_uuid();
  home_grant public.memberships;
  reviewer_grant public.memberships;
  terms_reviewer_grant public.memberships;
  deciding_admin_grant public.memberships;
  away_grant public.memberships;
  authority public.memberships;
  reviewer public.memberships;
  tenant uuid;
  approval uuid;
  subject uuid;
  revision uuid;
  document_ids uuid[];
  version_ids uuid[];
  home_documents uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  home_versions uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  evidence_docs uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  evidence_versions uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  sealed_documents uuid[] := array[gen_random_uuid()];
  sealed_versions uuid[] := array[gen_random_uuid()];
  people uuid[];
  appointments uuid[];
  contact_records uuid[];
  contact_revisions uuid[];
  term_version constant timestamptz := '2026-01-05 07:08:09.123456+00';
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  payload jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', 'AA', 'tag', repeat('A', 22));
  commitment bytea := decode(repeat('ab', 32), 'hex');
  source_mode text;
  bound jsonb;
  home_approval jsonb;
  away_approval jsonb;
  serial_review jsonb;
  parallel_review jsonb;
  negative_review jsonb;
  new_review jsonb;
  viewer_review jsonb;
  access_review jsonb;
  approval_without_declaration opencharter_private.governance_consent_approval_revisions;
  serial_envelope_id uuid;
  serial_revision_id uuid;
  terminal_state text;
  home_contact_row opencharter_private.signing_director_contact_revisions;
  withdrawn_contact_id uuid := gen_random_uuid();
  restored_contact_id uuid := gen_random_uuid();
  link_table constant text := 'opencharter_private.governance_consent_review_links';
  lookup_sig constant text :=
    'opencharter_private.current_governance_consent_review_link(uuid, uuid, uuid, uuid, uuid, uuid)';
  current_binding constant text := 'consent_review_current_binding';
  probe_insert text;
  probe_lookup text;
  terms_insert text;
  terms_lookup text;
  terms_eligible boolean;
  linked_review opencharter_private.signing_envelope_reviews;
  decision_operation uuid := gen_random_uuid();
  decision_evidence uuid := gen_random_uuid();
  decision_insert text;
  claim_intents uuid[];
  claim_worker uuid := gen_random_uuid();
  first_claim_command uuid := gen_random_uuid();
  second_claim_command uuid := gen_random_uuid();
  second_claim_sql text;
  stale_grant_id uuid;
  stale_account_id uuid;
  changed_binding text;
  grant_label text;
  rls_phase boolean;
  db_role text;
  app_role text;
  affected integer;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[home_author, home_reviewer, terms_reviewer, deciding_admin, away_admin, caller]) as accounts(id);
  insert into public.companies (id, name)
  values (home, 'Fictional Serial Consent'), (away, 'Fictional Parallel Consent');
  insert into public.memberships (company_id, user_id, role) values (home, home_author, 'admin')
    returning * into home_grant;
  insert into public.memberships (company_id, user_id, role) values (home, home_reviewer, 'admin')
    returning * into reviewer_grant;
  insert into public.memberships (company_id, user_id, role) values (home, terms_reviewer, 'admin')
    returning * into terms_reviewer_grant;
  insert into public.memberships (company_id, user_id, role) values (home, deciding_admin, 'admin')
    returning * into deciding_admin_grant;
  insert into public.memberships (company_id, user_id, role) values (away, away_admin, 'admin')
    returning * into away_grant;

  foreach tenant in array array[home, away] loop
    approval := gen_random_uuid();
    subject := gen_random_uuid();
    revision := gen_random_uuid();
    people := array[gen_random_uuid(), gen_random_uuid()];
    appointments := array[gen_random_uuid(), gen_random_uuid()];
    contact_records := array[gen_random_uuid(), gen_random_uuid()];
    contact_revisions := array[gen_random_uuid(), gen_random_uuid()];
    authority := case when tenant = home then home_grant else away_grant end;
    reviewer := case when tenant = home then reviewer_grant else away_grant end;
    source_mode := case when tenant = home then 'standard' else 'sealed' end;
    document_ids := case when tenant = home then home_documents else evidence_docs end;
    version_ids := case when tenant = home then home_versions else evidence_versions end;

    insert into public.company_keys (company_id, wrapped_key, created_by)
    values (tenant, key_wrap, authority.user_id);
    insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
    select tenant, document_ids[n], 'Fictional Source', 'governance', 'governance', authority.user_id
    from generate_series(1, 2) as slots(n);
    insert into public.document_versions
      (company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by)
    select tenant, document_ids[n], version_ids[n], 1, 'application/pdf', 0, repeat('0', 64), payload || jsonb_build_object('ciphertext', ''), authority.user_id
    from generate_series(1, 2) as slots(n);

    insert into public.people (company_id, id, name, created_at, updated_at, created_by)
    select tenant, people[n], 'Fictional Director ' || n, term_version, term_version, authority.user_id
    from generate_series(1, 2) as slots(n);
    insert into public.roles_held (company_id, id, person_id, kind, title, starts_on, created_at, updated_at, created_by)
    select tenant, appointments[n], people[n], 'director', 'Fictional Director Term',
      date '2020-01-01', term_version, term_version, authority.user_id
    from generate_series(1, 2) as slots(n);
    insert into opencharter_private.signing_director_contact_revisions
      (company_id, person_id, contact_record_id, id, revision_number, actor_id, actor_membership_id,
        actor_membership_updated_at, recorded_at, evidence_version_id, state, key_version, wrapped_mailbox)
    select tenant, people[n], contact_records[n], contact_revisions[n], 1, authority.user_id, authority.id,
      authority.updated_at, clock_timestamp(), version_ids[n], 'active', 1, payload
    from generate_series(1, 2) as slots(n);

    insert into opencharter_private.governance_consent_approval_revisions
      (company_id, approval_id, subject_id, id, revision_number, state, content_commitment,
        actor_id, actor_membership_id, actor_membership_updated_at)
    values (tenant, approval, subject, revision, 1, 'pending', commitment,
      authority.user_id, authority.id, authority.updated_at);
    insert into opencharter_private.governance_consent_requirements
      (company_id, approval_id, subject_id, revision_id, revision_number,
        first_person_id, first_appointment_id, first_appointment_updated_at,
        second_person_id, second_appointment_id, second_appointment_updated_at, source_mode, source_count)
    values (tenant, approval, subject, revision, 1, people[1], appointments[1], term_version,
      people[2], appointments[2], term_version, source_mode, case when tenant = home then 2 else 1 end);

    bound := jsonb_build_object('company_id', tenant, 'approval_id', approval, 'subject_id', subject,
      'approval_revision_id', revision, 'approval_revision_number', 1, 'mode', source_mode,
      'reviewer_id', reviewer.user_id, 'reviewer_membership_id', reviewer.id,
      'reviewer_membership_updated_at', reviewer.updated_at,
      'first_person_id', people[1], 'first_contact_record_id', contact_records[1],
      'first_contact_revision_id', contact_revisions[1], 'first_evidence_version_id', version_ids[1],
      'second_person_id', people[2], 'second_contact_record_id', contact_records[2],
      'second_contact_revision_id', contact_revisions[2], 'second_evidence_version_id', version_ids[2]);
    if tenant = home then
      home_approval := bound;
    else
      away_approval := bound;
      insert into opencharter_private.governance_consent_sources
        (company_id, revision_id, source_slot, source_mode, document_id, document_version_id,
          sealed_upload_id, sealed_artifact_version_id, sealed_content_binding)
      values (away, revision, 1, 'sealed', sealed_documents[1], sealed_versions[1],
        gen_random_uuid(), gen_random_uuid(), commitment);
    end if;
  end loop;

  serial_review := pg_temp.consent_review_fixture(home_approval, home_documents, home_versions, 'serial');
  serial_envelope_id := (serial_review ->> 'envelope_id')::uuid;
  serial_revision_id := (serial_review ->> 'review_revision_id')::uuid;
  parallel_review := pg_temp.consent_review_fixture(away_approval, sealed_documents, sealed_versions, 'parallel');
  execute pg_temp.consent_review_insert(parallel_review);
  perform pg_temp.assert_consent_review(pg_temp.consent_review_is_current(parallel_review), 'sealed parallel review');
  perform pg_temp.assert_consent_review(not pg_temp.consent_review_is_current(serial_review), 'unlinked review is unavailable');

  insert into opencharter_private.governance_consent_sources
    (company_id, revision_id, source_slot, source_mode, document_id, document_version_id)
  values (home, (home_approval ->> 'approval_revision_id')::uuid, 1, 'standard', home_documents[1], home_versions[1]);
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review),
    '23514', 'incomplete approved source set', current_binding);
  insert into opencharter_private.governance_consent_sources
    (company_id, revision_id, source_slot, source_mode, document_id, document_version_id)
  values (home, (home_approval ->> 'approval_revision_id')::uuid, 2, 'standard', home_documents[2], home_versions[2]);

  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review ||
    jsonb_build_object('subject_id', away_approval ->> 'subject_id')), '23503', 'different consent subject',
    'consent_review_approval_fkey');
  insert into opencharter_private.governance_consent_approval_revisions
    (company_id, approval_id, subject_id, id, revision_number, state, content_commitment,
      actor_id, actor_membership_id, actor_membership_updated_at)
  values (home, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 1, 'pending', commitment,
    home_grant.user_id, home_grant.id, home_grant.updated_at)
  returning * into approval_without_declaration;
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review ||
    jsonb_build_object('approval_id', approval_without_declaration.approval_id,
      'subject_id', approval_without_declaration.subject_id, 'approval_revision_id', approval_without_declaration.id)),
    '23503', 'pending revision without a declaration', 'consent_review_declaration_fkey');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review ||
    jsonb_build_object('first_person_id', serial_review ->> 'second_person_id',
      'first_contact_record_id', serial_review ->> 'second_contact_record_id',
      'first_contact_revision_id', serial_review ->> 'second_contact_revision_id',
      'first_evidence_version_id', serial_review ->> 'second_evidence_version_id')),
    '23503', 'one person cannot fill both requirements', 'consent_review_declaration_fkey');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review ||
    jsonb_build_object('review_revision_id', parallel_review ->> 'review_revision_id')),
    '23503', 'real review in another tenant');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review ||
    jsonb_build_object('first_contact_record_id', serial_review ->> 'second_contact_record_id',
      'first_contact_revision_id', serial_review ->> 'second_contact_revision_id',
      'first_evidence_version_id', serial_review ->> 'second_evidence_version_id')),
    '23503', 'contact from the other required director', 'consent_review_first_contact_fkey');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review ||
    jsonb_build_object('first_evidence_version_id', serial_review ->> 'second_evidence_version_id')),
    '23503', 'wrong contact evidence', 'consent_review_first_contact_fkey');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review ||
    jsonb_build_object('first_assignment_id', serial_review ->> 'second_assignment_id')),
    '23514', 'same assignment cannot satisfy two directors', 'consent_review_distinct_assignments');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review ||
    jsonb_build_object('first_delivery_contact_version_id', serial_review ->> 'first_contact_revision_id')),
    '23514', 'authoritative and delivery contacts are separate', 'consent_review_separate_contacts');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review ||
    jsonb_build_object('first_assignment_id', parallel_review ->> 'first_assignment_id',
      'first_delivery_contact_version_id', parallel_review ->> 'first_delivery_contact_version_id')),
    '23503', 'assignment from another review and tenant', 'consent_review_first_assignment_fkey');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review ||
    jsonb_build_object('reviewer_id', home_author)), '23514', 'reviewer cannot substitute another admin grant', current_binding);

  viewer_review := pg_temp.consent_review_fixture(home_approval, home_documents, home_versions, 'parallel',
    p_purpose => 'secure-send');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(viewer_review),
    '23503', 'viewer-only review', 'consent_review_envelope_fkey');
  negative_review := pg_temp.consent_review_fixture(home_approval, home_documents, home_versions, 'serial',
    p_recipients => 1);
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(negative_review),
    '23503', 'missing signer assignment', 'consent_review_second_assignment_fkey');
  negative_review := pg_temp.consent_review_fixture(home_approval, home_documents, home_versions, 'parallel',
    p_recipients => 3);
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(negative_review),
    '23514', 'additional signer assignment', current_binding);
  negative_review := pg_temp.consent_review_fixture(home_approval, home_documents,
    array[home_versions[1], gen_random_uuid()], 'parallel');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(negative_review),
    '23514', 'reviewed source version substitution', current_binding);

  execute pg_temp.consent_review_insert(serial_review);
  perform pg_temp.assert_consent_review(pg_temp.consent_review_is_current(serial_review), 'standard serial review');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(serial_review), '23505', 'immutable review is linked once');
  negative_review := pg_temp.consent_review_fixture(home_approval, home_documents, home_versions, 'parallel');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(negative_review),
    '23514', 'a second envelope cannot overlap the exact current binding', current_binding);

  begin
    new_review := pg_temp.consent_review_fixture(home_approval, home_documents, home_versions, 'parallel',
      serial_envelope_id, 2);
    perform pg_temp.assert_consent_review(not pg_temp.consent_review_is_current(serial_review)
      and not pg_temp.consent_review_is_current(new_review), 'unlinked successor retires the old link');

    update opencharter_private.signing_envelopes
    set current_review_revision_id = serial_revision_id, current_review_revision_number = 1
    where (company_id, id) = (home, serial_envelope_id);
    perform pg_temp.assert_consent_review(not pg_temp.consent_review_is_current(serial_review)
      and exists (
        select 1 from opencharter_private.governance_consent_review_links
        where (company_id, envelope_id, review_revision_id) = (home, serial_envelope_id, serial_revision_id)
      ), 'pointer reversal leaves the old link historical');
    execute pg_temp.consent_review_insert(negative_review);
    perform pg_temp.assert_consent_review(pg_temp.consent_review_is_current(negative_review),
      'restored historical pointer allows a replacement envelope');
    raise exception 'Roll back unlinked successor' using errcode = 'OC210';
  exception when sqlstate 'OC210' then
    null;
  end;

  begin
    update opencharter_private.signing_envelopes
    set state = 'draft', current_review_revision_id = null, current_review_revision_number = null
    where (company_id, id) = (home, serial_envelope_id);
    perform pg_temp.assert_consent_review(not pg_temp.consent_review_is_current(serial_review),
      'cleared pointer retires the review');
    update opencharter_private.signing_envelopes
    set state = 'reviewed', current_review_revision_id = serial_revision_id,
      current_review_revision_number = 1, retired_consent_review_revision_number = 0
    where (company_id, id) = (home, serial_envelope_id);
    perform pg_temp.assert_consent_review(not pg_temp.consent_review_is_current(serial_review),
      'restoring the pointer or writing the retirement number cannot revive a cleared review');
    new_review := pg_temp.consent_review_fixture(home_approval, home_documents, home_versions, 'parallel',
      serial_envelope_id, 2);
    execute pg_temp.consent_review_insert(new_review);
    perform pg_temp.assert_consent_review(pg_temp.consent_review_is_current(new_review),
      'a fresh review can be linked after clearing the pointer');
    raise exception 'Roll back cleared pointer' using errcode = 'OC211';
  exception when sqlstate 'OC211' then
    null;
  end;

  foreach terminal_state in array array['declined', 'revoked', 'expired', 'completed'] loop
    begin
      update opencharter_private.signing_envelopes set state = 'sent'
      where (company_id, id) = (home, serial_envelope_id);
      perform pg_temp.assert_consent_review(pg_temp.consent_review_is_current(serial_review),
        'sending preserves the current link');
      update opencharter_private.signing_envelopes set state = terminal_state
      where (company_id, id) = (home, serial_envelope_id);
      perform pg_temp.assert_consent_review(pg_temp.consent_review_is_current(serial_review) = (terminal_state = 'completed'),
        terminal_state || ' has the expected structural eligibility');
      update opencharter_private.signing_envelopes set state = 'reviewed'
      where (company_id, id) = (home, serial_envelope_id);
      perform pg_temp.assert_consent_review(not pg_temp.consent_review_is_current(serial_review),
        terminal_state || ' cannot return to reviewed with the old link');
      raise exception 'Roll back terminal state' using errcode = 'OC212';
    exception when sqlstate 'OC212' then
      null;
    end;
  end loop;

  begin
    insert into opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
        contact_version_id, purpose, mode, role, routing, serial_slot, wrapped_delivery_contact)
    values (home, (serial_review ->> 'envelope_id')::uuid, (serial_review ->> 'review_revision_id')::uuid, 1,
      gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'signing', 'standard', 'signer', 'serial', 3, payload);
    perform pg_temp.assert_consent_review(not pg_temp.consent_review_is_current(serial_review),
      'an extra recipient added after linkage makes the whole review unavailable');
    raise exception 'Roll back the extra recipient' using errcode = 'OC207';
  exception when sqlstate 'OC207' then
    null;
  end;

  select * into home_contact_row from opencharter_private.signing_director_contact_revisions
  where (company_id, id) = (home, (home_approval ->> 'first_contact_revision_id')::uuid);
  insert into opencharter_private.signing_director_contact_revisions
    (company_id, person_id, contact_record_id, id, revision_number, predecessor_id, actor_id, actor_membership_id,
      actor_membership_updated_at, recorded_at, evidence_version_id, state)
  values (home, home_contact_row.person_id, home_contact_row.contact_record_id, withdrawn_contact_id, 2,
    home_contact_row.id, home_grant.user_id, home_grant.id, home_grant.updated_at,
    clock_timestamp(), home_contact_row.evidence_version_id, 'withdrawn');
  perform pg_temp.assert_consent_review(not pg_temp.consent_review_is_current(serial_review), 'withdrawal invalidates the link');
  new_review := pg_temp.consent_review_fixture(home_approval, home_documents, home_versions, 'parallel',
    (serial_review ->> 'envelope_id')::uuid, 2);
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(new_review ||
    jsonb_build_object('first_contact_revision_id', withdrawn_contact_id)), '23503', 'withdrawn contact is no active binding',
    'consent_review_first_contact_fkey');
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(new_review),
    '23514', 'historical active contact cannot be carried forward', current_binding);
  insert into opencharter_private.signing_director_contact_revisions
    (company_id, person_id, contact_record_id, id, revision_number, predecessor_id, actor_id, actor_membership_id,
      actor_membership_updated_at, recorded_at, evidence_version_id, state, key_version, wrapped_mailbox)
  values (home, home_contact_row.person_id, home_contact_row.contact_record_id, restored_contact_id, 3,
    withdrawn_contact_id, home_grant.user_id, home_grant.id, home_grant.updated_at,
    clock_timestamp(), home_contact_row.evidence_version_id, 'active', 1, payload);
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(new_review),
    '23514', 're-establishment with the same payload does not revive an old binding', current_binding);

  new_review := new_review || jsonb_build_object('first_contact_revision_id', restored_contact_id);
  perform pg_temp.deny_consent_review(pg_temp.consent_review_insert(new_review ||
    jsonb_build_object('first_assignment_id', serial_review ->> 'first_assignment_id',
      'first_delivery_contact_version_id', serial_review ->> 'first_delivery_contact_version_id')),
    '23503', 'prior review assignment cannot be carried forward', 'consent_review_first_assignment_fkey');
  execute pg_temp.consent_review_insert(new_review);
  perform pg_temp.assert_consent_review(pg_temp.consent_review_is_current(new_review)
    and not pg_temp.consent_review_is_current(serial_review), 're-review requires and resolves fresh bindings');
  perform pg_temp.assert_consent_review((select count(*) = 2 from opencharter_private.governance_consent_review_links
    where company_id = home and first_contact_revision_id in (home_contact_row.id, restored_contact_id)),
    'historical contact links are preserved through re-review');

  access_review := pg_temp.consent_review_fixture(new_review, home_documents, home_versions, 'parallel',
    (serial_review ->> 'envelope_id')::uuid, 3);
  probe_insert := pg_temp.consent_review_insert(access_review);
  probe_lookup := pg_temp.consent_review_lookup(access_review);
  perform pg_temp.deny_consent_review(format('update %s set approval_revision_number = 3', link_table),
    '55000', 'owner cannot update link history');
  perform pg_temp.deny_consent_review(format('delete from %s', link_table),
    '55000', 'owner cannot delete link history');
  perform pg_temp.assert_consent_review((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = link_table::regclass and not tgisinternal and tgenabled = 'A' and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and ((tgname = 'consent_review_links_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'consent_review_links_keep_history_on_truncate' and tgtype = 2 + 32))),
    'immutability trigger configuration');
  perform pg_temp.assert_consent_review((select relrowsecurity
    and not exists (select 1 from aclexplode(relacl) where grantee = 0)
    from pg_catalog.pg_class where oid = link_table::regclass), 'RLS enabled and no PUBLIC ACL');
  perform pg_temp.assert_consent_review((select array_agg(polcmd::text order by polcmd::text) = array['a','d','r','w']
    from pg_catalog.pg_policy where polrelid = link_table::regclass and polpermissive and polroles = array[0::oid]
      and case polcmd when 'a' then polqual is null else pg_get_expr(polqual, polrelid) = 'false' end
      and case when polcmd in ('a','w') then pg_get_expr(polwithcheck, polrelid) = 'false' else polwithcheck is null end),
    'four explicit denying policies');
  perform pg_temp.assert_consent_review((select count(*) filter (where company_id = home) = 2
      and count(*) filter (where company_id = away) = 1
    from opencharter_private.governance_consent_review_links), 'populated owner controls in both tenants');

  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach rls_phase in array array[false, true] loop
    if rls_phase then
      grant select, insert, update, delete on opencharter_private.governance_consent_review_links
        to anon, authenticated, authenticator;
    end if;
    for db_role in select rolname from pg_catalog.pg_roles
      where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
        and (not rls_phase or not rolbypassrls)
    loop
      if not rls_phase then
        perform pg_temp.assert_consent_review(not has_table_privilege(db_role, link_table,
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          and not has_any_column_privilege(db_role, link_table, 'SELECT, INSERT, UPDATE, REFERENCES')
          and not has_function_privilege(db_role, lookup_sig, 'EXECUTE')
          and not has_function_privilege(db_role, 'opencharter_private.check_governance_consent_review_link()', 'EXECUTE')
          and not has_function_privilege(db_role, 'opencharter_private.track_retired_consent_reviews()', 'EXECUTE'),
          db_role || ' has no private ACLs');
      end if;

      for app_role in select unnest(case when db_role = 'authenticated'
        then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
      loop
        if db_role = 'authenticated' then
          if app_role = 'nonmember' then
            delete from public.memberships where (company_id, user_id) = (home, caller);
          else
            insert into public.memberships (company_id, user_id, role) values (home, caller, app_role)
            on conflict (company_id, user_id) do update set role = excluded.role;
          end if;
        end if;
        perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', caller)::text, true);
        execute format('set local role %I', db_role);
        if db_role = 'authenticated' then
          perform pg_temp.assert_consent_review(opencharter_private.has_role(home, array[app_role]) =
            (app_role <> 'nonmember') and exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
            and not exists (select 1 from public.companies where id = away), app_role || ' membership control');
        end if;
        if rls_phase then
          perform pg_temp.assert_consent_review(not exists (
            select 1 from opencharter_private.governance_consent_review_links where company_id = home)
            and not exists (select 1 from opencharter_private.governance_consent_review_links where company_id = away),
            app_role || ' same- and other-tenant RLS reads');
          perform pg_temp.deny_consent_review(probe_insert, '42501', app_role || ' RLS insert', null,
            'new row violates row-level security policy');
          update opencharter_private.governance_consent_review_links set approval_revision_number = 3;
          get diagnostics affected = row_count;
          perform pg_temp.assert_consent_review(affected = 0, app_role || ' RLS update');
          delete from opencharter_private.governance_consent_review_links;
          get diagnostics affected = row_count;
          perform pg_temp.assert_consent_review(affected = 0, app_role || ' RLS delete');
          perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', caller)::text, true);
          perform pg_temp.assert_consent_review(not exists (
            select 1 from opencharter_private.governance_consent_review_links), app_role || ' forged worker claim');
          set local row_security = off;
          perform pg_temp.deny_consent_review(format('select * from %s', link_table),
            '42501', app_role || ' cannot disable RLS', null, 'query would be affected by row-level security policy');
        else
          perform pg_temp.deny_consent_review(format('select * from %s where company_id = %L', link_table, home),
            '42501', app_role || ' same-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_consent_review(format('select * from %s where company_id = %L', link_table, away),
            '42501', app_role || ' other-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_consent_review(probe_lookup, '42501', app_role || ' private lookup ACL', null,
            'permission denied for function');
          perform pg_temp.deny_consent_review(probe_insert, '42501', app_role || ' ACL insert', null,
            'permission denied for table');
          perform pg_temp.deny_consent_review(format('update %s set approval_revision_number = 3', link_table),
            '42501', app_role || ' ACL update', null, 'permission denied for table');
          perform pg_temp.deny_consent_review(format('delete from %s', link_table),
            '42501', app_role || ' ACL delete', null, 'permission denied for table');
        end if;
        set local row_security = on;
        reset role;
      end loop;
    end loop;
  end loop;

  -- Terms carry the exact T56 revision and preserve its independent reviewer grant.
  insert into opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version, retention_days)
  values (home, 'signing', 'standard', 'disclosure', 1, null),
    (home, 'signing', 'standard', 'access-logging', 1, null),
    (home, 'signing', 'standard', 'electronic-consent', 1, null),
    (home, 'signing', 'standard', 'private-evidence-retention', 1, 90);
  terms_insert := format('insert into opencharter_private.signing_review_terms
    (company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode,
      reviewer_id, reviewer_membership_id, reviewer_membership_updated_at, expires_at,
      disclosure_version, access_logging_version, electronic_consent_version,
      private_evidence_retention_version, consent_approval_revision_id)
    values (%L, %L, %L, %L, %L, %L, %L, %L, %L, clock_timestamp() + interval ''1 hour'', 1, 1, 1, 1, ',
    home, access_review ->> 'envelope_id', access_review ->> 'review_revision_id',
    access_review ->> 'review_revision_number', 'signing', 'standard',
    terms_reviewer_grant.user_id, terms_reviewer_grant.id, terms_reviewer_grant.updated_at);
  terms_lookup := format('select exists (
    select 1 from opencharter_private.current_signing_review_terms(%L, %L, %L, %L, clock_timestamp())
  )', home, access_review ->> 'envelope_id', access_review ->> 'review_revision_id', access_review ->> 'review_revision_number');
  begin
    execute terms_insert || 'null)';
    execute terms_lookup into terms_eligible;
    perform pg_temp.assert_consent_review(terms_eligible, 'an exact review can declare no link');
    execute probe_insert;
    execute terms_lookup into terms_eligible;
    perform pg_temp.assert_consent_review(not terms_eligible, 'adding a link invalidates terms that declare no link');
    raise exception 'Roll back late consent link' using errcode = 'OC212';
  exception when sqlstate 'OC212' then
    null;
  end;

  execute probe_insert;
  perform pg_temp.deny_consent_review(terms_insert || 'null)', '23514',
    'terms for existing link must declare it', 'signing_review_terms_current');
  perform pg_temp.deny_consent_review(terms_insert || quote_literal(gen_random_uuid()) || ')', '23503',
    'terms must bind the exact approval revision', 'signing_review_terms_consent_link_fkey');
  execute terms_insert || quote_literal(access_review ->> 'approval_revision_id') || ')';
  execute terms_lookup into terms_eligible;
  perform pg_temp.assert_consent_review(terms_eligible, 'terms compose with the live exact T56 link');
  perform pg_temp.assert_consent_review(pg_temp.consent_review_is_current(access_review),
    'owner control inserts and resolves the same complete review');
  select r.* into strict linked_review
  from opencharter_private.signing_envelope_reviews as r
  where (r.company_id, r.envelope_id, r.id) =
    (home, (access_review ->> 'envelope_id')::uuid, (access_review ->> 'review_revision_id')::uuid);
  decision_insert := format('insert into opencharter_private.signing_delivery_decisions
    (company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode, review_commitment,
      administrator_id, administrator_membership_id, administrator_membership_updated_at, action, operation_id,
      evidence_id)
    values (%L, %L, %L, %L, ''signing'', %L, %L, %L, %L, %L, ''approve_send'', %L, %L)',
    home, linked_review.envelope_id, linked_review.id, linked_review.revision_number,
    linked_review.mode, linked_review.review_commitment, deciding_admin_grant.user_id,
    deciding_admin_grant.id, deciding_admin_grant.updated_at, decision_operation, decision_evidence);

  -- Change one consent grant per subtransaction while the terms reviewer and deciding grants stay current.
  foreach stale_grant_id in array array[reviewer_grant.id, home_grant.id] loop
    grant_label := case when stale_grant_id = reviewer_grant.id then 'consent reviewer' else 'consent author' end;
    begin
      update public.memberships set workspace_scopes = workspace_scopes
        where (company_id, id) = (home, stale_grant_id);
      perform pg_temp.assert_consent_review(not pg_temp.consent_review_is_current(access_review),
        grant_label || ' requires an exact current version with the same role and scopes');
      execute terms_lookup into terms_eligible;
      perform pg_temp.assert_consent_review(not terms_eligible, grant_label || ' version is required by linked terms');
      perform pg_temp.deny_consent_review(decision_insert, '23514', 'a stale ' || grant_label || ' grant denies a send',
        p_exact_message => 'Invalid signing delivery decision');
      perform pg_temp.assert_consent_review(not exists (
        select 1 from opencharter_private.signing_delivery_decisions as d
        where (d.company_id, d.envelope_id) = (home, linked_review.envelope_id)
      ) and not exists (
        select 1 from opencharter_private.signing_events as e
        where (e.company_id, e.envelope_id) = (home, linked_review.envelope_id)
      ) and not exists (
        select 1 from opencharter_private.signing_invitation_intents as i
        where (i.company_id, i.envelope_id) = (home, linked_review.envelope_id)
      ) and exists (
        select 1 from opencharter_private.signing_envelopes as env
        where (env.company_id, env.id) = (home, linked_review.envelope_id)
          and env.journal_head_sequence is null and env.journal_head_digest is null
      ), 'a stale ' || grant_label || ' grant leaves no decision, event, journal head or intent');
      raise exception 'Roll back consent grant change' using errcode = 'OC208';
    exception when sqlstate 'OC208' then
      null;
    end;
  end loop;

  execute decision_insert;
  perform pg_temp.assert_consent_review((select count(*) = 1
    from opencharter_private.signing_delivery_decisions as d
    join opencharter_private.signing_events as e on
      (e.company_id, e.envelope_id, e.sequence, e.event_digest, e.review_revision_id, e.evidence_id,
        e.principal_id, e.source_commitment) =
      (d.company_id, d.envelope_id, d.event_sequence, d.event_digest, d.review_revision_id, d.evidence_id,
        d.administrator_membership_id, d.review_commitment)
    join opencharter_private.signing_envelopes as env on (env.company_id, env.id) = (d.company_id, d.envelope_id)
    where (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.review_commitment) =
      (home, linked_review.envelope_id, linked_review.id, linked_review.revision_number, linked_review.review_commitment)
      and (d.operation_id, d.evidence_id) = (decision_operation, decision_evidence)
      and d.administrator_membership_id = deciding_admin_grant.id and d.action = 'approve_send'
      and e.event_type = 'send_authorized' and e.principal_kind = 'member' and e.sequence = 1
      and env.state = 'reviewed'
      and (env.journal_head_sequence, env.journal_head_digest) = (e.sequence, e.event_digest)),
    'the restored linked review authorizes exactly one member event');
  perform pg_temp.assert_consent_review((select count(*) = 2 and count(distinct i.assignment_id) = 2
    from opencharter_private.signing_invitation_intents as i
    join opencharter_private.governance_consent_review_links as l
      on (i.company_id, i.envelope_id, i.review_revision_id, i.consent_approval_revision_id) =
        (l.company_id, l.envelope_id, l.review_revision_id, l.approval_revision_id)
    where (i.company_id, i.envelope_id, i.review_revision_id, i.decision_operation_id) =
      (home, linked_review.envelope_id, linked_review.id, decision_operation)
      and (i.assignment_id, i.contact_version_id) in (
        (l.first_assignment_id, l.first_delivery_contact_version_id),
        (l.second_assignment_id, l.second_delivery_contact_version_id)
      )), 'the decision preserves both exact consent delivery bindings');

  select array_agg(i.operation_id order by i.assignment_id) into claim_intents
  from opencharter_private.signing_invitation_intents as i
  where (i.company_id, i.envelope_id, i.review_revision_id, i.decision_operation_id) =
    (home, linked_review.envelope_id, linked_review.id, decision_operation);
  perform pg_temp.assert_consent_review((select count(*) = 1
    from opencharter_private.lock_initial_signing_invitation_eligibility(home, claim_intents[1]) as e
    where e.envelope_id = linked_review.envelope_id and e.review_revision_id = linked_review.id),
    'the private eligibility lookup keeps the exact linked review');
  perform opencharter_private.append_signing_invitation_claim(home, claim_intents[1], first_claim_command, claim_worker, 1);
  perform pg_temp.assert_consent_review(exists (
    select 1 from opencharter_private.signing_invitation_claims as c
    where (c.company_id, c.intent_operation_id, c.claim_command_id, c.worker_instance_id, c.fence) =
      (home, claim_intents[1], first_claim_command, claim_worker, 1)
  ), 'the linked intent can acquire its first exact claim');

  second_claim_sql := format('select opencharter_private.append_signing_invitation_claim(%L, %L, %L, %L, 1)',
    home, claim_intents[2], second_claim_command, claim_worker);
  for stale_grant_id, stale_account_id, grant_label in
    select * from (values (reviewer_grant.id, reviewer_grant.user_id, 'consent reviewer'),
      (home_grant.id, home_grant.user_id, 'consent author')) as authorities(grant_id, account_id, label)
  loop
    foreach changed_binding in array array['grant version', 'account'] loop
      begin
        if changed_binding = 'grant version' then
          update public.memberships set workspace_scopes = workspace_scopes
            where (company_id, id) = (home, stale_grant_id);
        else
          update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = stale_account_id;
        end if;
        perform pg_temp.deny_consent_review(
          format('select * from opencharter_private.lock_initial_signing_invitation_eligibility(%L, %L)',
            home, claim_intents[2]), '23514',
          'direct eligibility requires the current ' || grant_label || ' ' || changed_binding,
          p_exact_message => 'Invalid signing invitation claim');
        perform pg_temp.deny_consent_review(second_claim_sql, '23514',
          'linked claim requires the current ' || grant_label || ' ' || changed_binding,
          p_exact_message => 'Invalid signing invitation claim');
        perform pg_temp.assert_consent_review(not exists (
          select 1 from opencharter_private.signing_invitation_claims as c
          where (c.company_id, c.intent_operation_id) = (home, claim_intents[2])
            or c.claim_command_id = second_claim_command
        ), 'invalid ' || grant_label || ' ' || changed_binding || ' leaves no claim or command reservation');
        raise exception 'Restore linked claim authority' using errcode = 'OC213';
      exception when sqlstate 'OC213' then
        null;
      end;
    end loop;
  end loop;
  execute second_claim_sql;
  perform pg_temp.assert_consent_review((select count(*) = 2
    from opencharter_private.signing_invitation_claims as c
    where c.company_id = home and c.intent_operation_id = any(claim_intents)
      and c.claim_command_id in (first_claim_command, second_claim_command)
      and c.worker_instance_id = claim_worker and c.fence = 1
  ), 'restored linked authority lets both assignments retain their own first claim');

  insert into opencharter_private.governance_consent_approval_revisions
    (company_id, approval_id, subject_id, id, revision_number, predecessor_id, state,
      actor_id, actor_membership_id, actor_membership_updated_at)
  values (home, (home_approval ->> 'approval_id')::uuid, (home_approval ->> 'subject_id')::uuid,
    gen_random_uuid(), 2, (home_approval ->> 'approval_revision_id')::uuid, 'withdrawn',
    home_grant.user_id, home_grant.id, home_grant.updated_at);
  perform pg_temp.assert_consent_review(not pg_temp.consent_review_is_current(access_review)
    and pg_temp.consent_review_is_current(parallel_review), 'approval withdrawal affects only the exact tenant and revision');
  perform pg_temp.assert_consent_review((select count(*) = 4 from opencharter_private.governance_consent_review_links
    where company_id in (home, away)), 'both tenants retain all review links in history');

  raise exception 'Roll back consent review fixtures' using errcode = 'OC205';
exception when sqlstate 'OC205' then
  perform pg_temp.assert_consent_review(not exists (
    select 1 from opencharter_private.signing_delivery_decisions where company_id in (home, away)
  ) and not exists (
    select 1 from opencharter_private.signing_events where company_id in (home, away)
  ) and not exists (
    select 1 from opencharter_private.signing_invitation_intents where company_id in (home, away)
  ) and not exists (
    select 1 from opencharter_private.signing_invitation_claims where company_id in (home, away)
  ), 'fixture rollback removes linked decisions, events, intents and claims');
end;
$$;
