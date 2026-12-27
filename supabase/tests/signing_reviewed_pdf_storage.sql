-- The database runner rolls back the suite, and the fixtures roll back independently.
create function pg_temp.assert_reviewed_pdf(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Reviewed PDF assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_reviewed_pdf(
  p_sql text, p_code text, p_case text, p_constraint text default null, p_message_prefix text default null
)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
begin
  execute p_sql;
  raise exception 'Unexpected reviewed PDF success' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text;
  if sqlstate <> p_code
    or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix)) then
    raise exception 'Reviewed PDF assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.reviewed_pdf_insert(
  p_row jsonb, p_relation regclass default 'opencharter_private.signing_reviewed_pdfs'
)
returns text language sql as $$
  select format('insert into %s (%s) values (%s)', p_relation,
    string_agg(format('%I', key), ', ' order by key),
    string_agg(format('%L', value), ', ' order by key))
  from jsonb_each_text(p_row);
$$;

create function pg_temp.reviewed_pdf_row(
  p_company uuid, p_review uuid, p_slot smallint, p_purpose text, p_frame bytea
)
returns jsonb language sql as $$
  select (to_jsonb(d) - 'page_count') || jsonb_build_object(
    'artifact_purpose', p_purpose, 'resource_id', gen_random_uuid(), 'ciphertext_version_id', gen_random_uuid(),
    'key_version', e.key_version, 'sealed_upload_id', case when p_purpose = 'document' then gen_random_uuid() end,
    'frame', p_frame, 'frame_sha256', sha256(p_frame))
  from opencharter_private.signing_envelope_documents as d
  join opencharter_private.signing_envelopes as e on (e.company_id, e.id) = (d.company_id, d.envelope_id)
  where (d.company_id, d.review_revision_id, d.document_slot) = (p_company, p_review, p_slot);
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  author_id uuid := gen_random_uuid();
  reviewer_id uuid := gen_random_uuid();
  browser_id uuid := gen_random_uuid();
  home_grant public.memberships;
  author_grant public.memberships;
  reviewer_grant public.memberships;
  next_grant public.memberships;
  forged_grant public.memberships;
  home_envelope uuid := gen_random_uuid();
  away_envelope uuid := gen_random_uuid();
  home_review uuid := gen_random_uuid();
  away_review uuid := gen_random_uuid();
  next_review uuid := gen_random_uuid();
  budget_review uuid := gen_random_uuid();
  approval_id uuid := gen_random_uuid();
  subject_id uuid := gen_random_uuid();
  consent_revision uuid := gen_random_uuid();
  home_docs uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  home_versions uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  sealed_docs uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  sealed_versions uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  people uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  terms uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  records uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  contacts uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  assignments uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  deliveries uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  evidence_docs uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  evidence_versions uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  term_version constant timestamptz := '2026-01-05 07:08:09.123456+00';
  wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  payload jsonb := wrap || jsonb_build_object('ciphertext', 'AA');
  public_parameters jsonb := jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32));
  commitment bytea := decode(repeat('ab', 32), 'hex');
  standard_frame bytea := decode('4f43535001000102030405060708090a0b101112131415161718191a1b1c1d1e1ffbff', 'hex');
  sealed_frame bytea := decode('4f43534c02000102030405060708090a0bfbff101112131415161718191a1b1c1d1e1f', 'hex');
  sealed_originals jsonb[];
  home_original jsonb;
  home_second jsonb;
  sealed_rendition jsonb;
  probe jsonb;
  candidate bytea;
  rel constant text := 'opencharter_private.signing_reviewed_pdfs';
  gate_signature constant text :=
    'opencharter_private.check_signing_reviewed_pdf_set(uuid, uuid, uuid, integer, text, text, integer, uuid, public.memberships[])';
  gate_probe text;
  link_insert text;
  large_frame bytea;
  edge_frame bytea;
  short_frame bytea := substring(standard_frame for 34);
  access_probe text;
  invalid_access_probe text;
  attempted_frame bytea := substring(standard_frame for 5) || convert_to('synthetic frame payload marker', 'UTF8');
  attempted_digest bytea := convert_to('synthetic rejected digest marker', 'UTF8');
  rejection_message text;
  rejection_constraint text;
  rejection_detail text;
  rejection_hint text;
  rejection_context text;
  test_case record;
  db_role text;
  app_role text;
  affected integer;
  i integer;
begin
  perform pg_temp.assert_reviewed_pdf(encode(sha256(standard_frame), 'hex') =
    '7febfeb92ae37a9e6234b3907b649c18e93f1e3f6ec7a474924bd9ed8c60a943', 'T70 standard frame vector');
  perform pg_temp.assert_reviewed_pdf(encode(sha256(sealed_frame), 'hex') =
    'd72c118b1d9b5fdf175b748a6faad712c50c7234d7d13723a9ee20829853c2b5', 'T69 sealed frame vector');

  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[actor, author_id, reviewer_id, browser_id]) as accounts(id);
  insert into public.companies (id, name)
  values (home, 'Fictional PDF Review'), (away, 'Fictional Sealed PDF Review');
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
  values (home, actor, 'admin', array['governance']) returning * into home_grant;
  insert into public.memberships (company_id, user_id, role)
  values (away, author_id, 'admin') returning * into author_grant;
  insert into public.memberships (company_id, user_id, role)
  values (away, reviewer_id, 'admin') returning * into reviewer_grant;
  insert into public.company_keys (company_id, wrapped_key, created_by)
  values (home, wrap || '{"masterKeyVersion":1}'::jsonb, actor),
    (away, wrap || '{"masterKeyVersion":1}'::jsonb, author_id);

  insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values (home, home_envelope, 'secure-send', 'standard', 3, wrap),
    (away, away_envelope, 'signing', 'sealed', null, null);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  values (home, home_envelope, home_review, 1, 'standard', commitment, null, 'parallel'),
    (away, away_envelope, away_review, 1, 'sealed', commitment, public_parameters, 'parallel');
  insert into opencharter_private.signing_envelope_documents
    (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
      document_slot, page_count, purpose, mode)
  select home, home_envelope, home_review, 1, home_docs[n], home_versions[n], n, 3 - n, 'secure-send', 'standard'
  from generate_series(1, 2) as slots(n)
  union all
  select away, away_envelope, away_review, 1, sealed_docs[n], sealed_versions[n], n, 1, 'signing', 'sealed'
  from generate_series(1, 2) as slots(n);

  home_original := pg_temp.reviewed_pdf_row(home, home_review, 1::smallint, 'input-pdf', standard_frame);
  home_second := pg_temp.reviewed_pdf_row(home, home_review, 2::smallint, 'input-pdf', standard_frame);
  execute pg_temp.reviewed_pdf_insert(home_original);
  execute pg_temp.reviewed_pdf_insert(home_second);
  execute pg_temp.reviewed_pdf_insert(pg_temp.reviewed_pdf_row(home, home_review, 1::smallint,
    'normalized-pdf', standard_frame));
  probe := pg_temp.reviewed_pdf_row(home, home_review, 2::smallint, 'normalized-pdf', standard_frame);

  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    home, home_envelope, home_review, 1, 'secure-send', 'standard', 2, null, array[home_grant]),
    'populated review with one missing rendition fails');
  for test_case in
    select * from (values
      (jsonb_build_object('company_id', away), 'other tenant context'),
      (jsonb_build_object('envelope_id', away_envelope), 'other envelope'),
      (jsonb_build_object('review_revision_id', away_review), 'other review'),
      (jsonb_build_object('review_revision_number', 2), 'wrong numeric review version'),
      (jsonb_build_object('document_id', home_docs[1]), 'wrong document'),
      (jsonb_build_object('document_version_id', home_versions[1]), 'wrong source version'),
      (jsonb_build_object('document_id', home_docs[1],
        'document_version_id', home_versions[1]), 'wrong reviewed slot'),
      (jsonb_build_object('purpose', 'signing'), 'wrong envelope purpose'),
      (jsonb_build_object('key_version', 2), 'wrong envelope key version')
    ) as cases(patch, label)
  loop
    perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(probe || test_case.patch), '23503', test_case.label);
  end loop;

  for test_case in
    select * from (values
      (jsonb_build_object('mode', 'unknown'), 'unknown mode'),
      (jsonb_build_object('purpose', 'unknown'), 'unknown envelope purpose'),
      (jsonb_build_object('artifact_purpose', 'seal-candidate'), 'candidate purpose outside review storage'),
      (jsonb_build_object('artifact_purpose', 'document'), 'sealed original purpose in standard mode'),
      (jsonb_build_object('key_version', null), 'missing standard key version'),
      (jsonb_build_object('resource_id', probe ->> 'ciphertext_version_id'), 'same resource and ciphertext identity'),
      (jsonb_build_object('sealed_upload_id', gen_random_uuid()), 'sealed upload metadata in standard mode'),
      (jsonb_build_object('frame_sha256', commitment), 'wrong exact digest'),
      (jsonb_build_object('frame', substring(standard_frame for 33),
        'frame_sha256', sha256(substring(standard_frame for 33))), 'empty underlying ciphertext'),
      (jsonb_build_object('frame', sealed_frame, 'frame_sha256', sha256(sealed_frame)), 'sealed frame in standard mode'),
      (jsonb_build_object('frame', set_byte(standard_frame, 4, 2),
        'frame_sha256', sha256(set_byte(standard_frame, 4, 2))), 'unknown standard frame version')
    ) as cases(patch, label)
  loop
    perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(probe || test_case.patch), '23514', test_case.label);
  end loop;
  -- Bind the attempted values so the SQL statement itself carries no fixture bytes.
  for test_case in
    select * from (values
      (jsonb_build_object('frame', convert_to('%PDF-1.7 synthetic rejected frame payload', 'UTF8'),
        'frame_sha256', attempted_digest), '23514', 'signing_reviewed_pdfs_frame', 'bad frame header'),
      (jsonb_build_object('frame_sha256', attempted_digest), '23514', 'signing_reviewed_pdfs_frame', 'wrong digest'),
      (jsonb_build_object('document_slot', 0), '23514', 'signing_reviewed_pdfs_document_slot_check', 'unrelated check'),
      (jsonb_build_object('company_id', null), '23502', '', 'null key column'),
      (jsonb_build_object('document_id', null), '23502', '', 'unrelated null column'),
      (jsonb_build_object('frame', null, 'frame_sha256', attempted_digest), '23502', '', 'null frame'),
      (jsonb_build_object('frame_sha256', null), '23502', '', 'null digest')
    ) as cases(patch, code, expected_constraint, label)
  loop
    begin
      insert into opencharter_private.signing_reviewed_pdfs
      select a.* from jsonb_populate_record(null::opencharter_private.signing_reviewed_pdfs,
        probe || jsonb_build_object('frame', attempted_frame, 'frame_sha256', sha256(attempted_frame))
        || test_case.patch) as a;
      raise exception 'Invalid reviewed PDF unexpectedly accepted';
    exception when check_violation or not_null_violation then
      get stacked diagnostics rejection_message = message_text, rejection_constraint = constraint_name,
        rejection_detail = pg_exception_detail, rejection_hint = pg_exception_hint,
        rejection_context = pg_exception_context;
      perform pg_temp.assert_reviewed_pdf(sqlstate = test_case.code
        and rejection_constraint = test_case.expected_constraint
        and rejection_message = case test_case.code
          when '23502' then 'Reviewed PDF row is missing a required value'
          else 'Reviewed PDF row violates a storage requirement'
        end
        and rejection_detail = '' and rejection_hint = ''
        and strpos(rejection_context, encode(attempted_frame, 'hex')) = 0
        and strpos(rejection_context, encode(attempted_digest, 'hex')) = 0
        and strpos(rejection_context, encode(sha256(attempted_frame), 'hex')) = 0
        and strpos(rejection_context, 'synthetic rejected frame payload') = 0,
        test_case.label || ' has fixed data-free diagnostics');
    end;
  end loop;

  perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(probe ||
    jsonb_build_object('resource_id', home_original ->> 'resource_id')), '23505', 'resource cannot represent another artifact',
    'signing_reviewed_pdfs_resource_key');
  perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(probe ||
    jsonb_build_object('ciphertext_version_id', home_original ->> 'ciphertext_version_id')),
    '23505', 'ciphertext version cannot represent another artifact', 'signing_reviewed_pdfs_ciphertext_version_key');
  perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(probe ||
    jsonb_build_object('document_id', home_docs[1], 'document_version_id', home_versions[1], 'document_slot', 1)),
    '23505', 'only one rendition at an exact slot', 'signing_reviewed_pdfs_pkey');

  execute pg_temp.reviewed_pdf_insert(probe);
  perform pg_temp.assert_reviewed_pdf(opencharter_private.check_signing_reviewed_pdf_set(
    home, home_envelope, home_review, 1, 'secure-send', 'standard', 2, null, array[home_grant]),
    'complete standard secure-send review');
  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    home, home_envelope, home_review, 1, 'secure-send', 'standard', 1, null, array[home_grant]),
    'extra stored slot relative to the independently approved count');
  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    home, home_envelope, home_review, 2, 'secure-send', 'standard', 2, null, array[home_grant]),
    'wrong exact revision number at the gate');
  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    away, home_envelope, home_review, 1, 'secure-send', 'standard', 2, null, array[reviewer_grant]),
    'another tenant cannot resolve the populated home review');
  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    home, home_envelope, home_review, 1, 'secure-send', 'standard', 2, null, array[reviewer_grant]),
    'a grant belonging to the other tenant cannot pass the home gate');
  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    home, home_envelope, home_review, 1, 'secure-send', 'standard', 2, null, array[]::public.memberships[]),
    'exact grant snapshot required');
  forged_grant := home_grant;
  forged_grant.workspace_scopes := array['equity'];
  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    home, home_envelope, home_review, 1, 'secure-send', 'standard', 2, null, array[forged_grant]),
    'altered workspace scope fails even with the exact grant version');
  update public.memberships set role = 'admin' where id = home_grant.id returning * into next_grant;
  perform pg_temp.assert_reviewed_pdf(
    (next_grant.role, next_grant.workspace_scopes) = (home_grant.role, home_grant.workspace_scopes)
    and next_grant.updated_at > home_grant.updated_at
    and not opencharter_private.check_signing_reviewed_pdf_set(
      home, home_envelope, home_review, 1, 'secure-send', 'standard', 2, null, array[home_grant])
    and opencharter_private.check_signing_reviewed_pdf_set(
      home, home_envelope, home_review, 1, 'secure-send', 'standard', 2, null, array[next_grant]),
    'same-role same-scope membership write retires the previous grant version');
  home_grant := next_grant;

  -- Construct a real T56 link over two T65 sources in the other tenant.
  insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
  select away, evidence_docs[n], 'Fictional Director Evidence', 'governance', 'governance', author_id
  from generate_series(1, 2) as slots(n);
  insert into public.document_versions
    (company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  select away, evidence_docs[n], evidence_versions[n], 1, 'application/pdf', 0, repeat('0', 64),
    payload || jsonb_build_object('ciphertext', ''), author_id
  from generate_series(1, 2) as slots(n);
  insert into public.people (company_id, id, name, created_at, updated_at, created_by)
  select away, people[n], 'Fictional Director ' || n, term_version, term_version, author_id
  from generate_series(1, 2) as slots(n);
  insert into public.roles_held (company_id, id, person_id, kind, title, starts_on, created_at, updated_at, created_by)
  select away, terms[n], people[n], 'director', 'Fictional Director Term', date '2020-01-01',
    term_version, term_version, author_id
  from generate_series(1, 2) as slots(n);
  insert into opencharter_private.signing_director_contact_revisions
    (company_id, person_id, contact_record_id, id, revision_number, actor_id, actor_membership_id,
      actor_membership_updated_at, recorded_at, evidence_version_id, state, key_version, wrapped_mailbox)
  select away, people[n], records[n], contacts[n], 1, author_id, author_grant.id,
    author_grant.updated_at, clock_timestamp(), evidence_versions[n], 'active', 1, payload
  from generate_series(1, 2) as slots(n);
  insert into opencharter_private.governance_consent_approval_revisions
    (company_id, approval_id, subject_id, id, revision_number, state, content_commitment,
      actor_id, actor_membership_id, actor_membership_updated_at)
  values (away, approval_id, subject_id, consent_revision, 1, 'pending', commitment,
    author_id, author_grant.id, author_grant.updated_at);
  insert into opencharter_private.governance_consent_requirements
    (company_id, approval_id, subject_id, revision_id, revision_number,
      first_person_id, first_appointment_id, first_appointment_updated_at,
      second_person_id, second_appointment_id, second_appointment_updated_at, source_mode, source_count)
  values (away, approval_id, subject_id, consent_revision, 1,
    people[1], terms[1], term_version, people[2], terms[2], term_version, 'sealed', 2);
  sealed_originals := array[
    pg_temp.reviewed_pdf_row(away, away_review, 1::smallint, 'document', sealed_frame),
    pg_temp.reviewed_pdf_row(away, away_review, 2::smallint, 'document', set_byte(sealed_frame, 17, 42))
  ];

  -- T65 source positions have no signing order. Match the exact PDF pair.
  insert into opencharter_private.governance_consent_sources
    (company_id, revision_id, source_slot, source_mode, document_id, document_version_id,
      sealed_upload_id, sealed_artifact_version_id, sealed_content_binding)
  select away, consent_revision, 3 - n, 'sealed', sealed_docs[n], sealed_versions[n],
    (sealed_originals[n] ->> 'sealed_upload_id')::uuid, (sealed_originals[n] ->> 'ciphertext_version_id')::uuid,
    (sealed_originals[n] ->> 'frame_sha256')::bytea
  from generate_series(1, 2) as slots(n);
  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
      contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
  select away, away_envelope, away_review, 1, assignments[n], gen_random_uuid(), deliveries[n],
    'signing', 'sealed', 'signer', 'parallel', payload
  from generate_series(1, 2) as slots(n);
  update opencharter_private.signing_envelopes as e
  set state = 'reviewed', current_review_revision_id = away_review, current_review_revision_number = 1
  where (e.company_id, e.id) = (away, away_envelope);

  link_insert := pg_temp.reviewed_pdf_insert(jsonb_build_object(
    'company_id', away, 'envelope_id', away_envelope, 'review_revision_id', away_review, 'review_revision_number', 1,
    'mode', 'sealed', 'approval_id', approval_id, 'subject_id', subject_id, 'approval_revision_id', consent_revision,
    'approval_revision_number', 1, 'reviewer_id', reviewer_id, 'reviewer_membership_id', reviewer_grant.id,
    'reviewer_membership_updated_at', reviewer_grant.updated_at, 'first_person_id', people[1],
    'first_contact_record_id', records[1], 'first_contact_revision_id', contacts[1],
    'first_evidence_version_id', evidence_versions[1], 'first_assignment_id', assignments[1],
    'first_delivery_contact_version_id', deliveries[1], 'second_person_id', people[2],
    'second_contact_record_id', records[2], 'second_contact_revision_id', contacts[2],
    'second_evidence_version_id', evidence_versions[2], 'second_assignment_id', assignments[2],
    'second_delivery_contact_version_id', deliveries[2]), 'opencharter_private.governance_consent_review_links');

  sealed_rendition := pg_temp.reviewed_pdf_row(away, away_review, 1::smallint, 'normalized-pdf', sealed_frame);
  perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(sealed_rendition ||
    jsonb_build_object('frame', standard_frame, 'frame_sha256', sha256(standard_frame))),
    '23514', 'standard frame in sealed mode', 'signing_reviewed_pdfs_frame');
  perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(sealed_rendition || jsonb_build_object('key_version', 3)),
    '23514', 'sealed PDF cannot reference a server key', 'signing_reviewed_pdfs_context');
  perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(sealed_rendition || jsonb_build_object('purpose', 'secure-send')),
    '23514', 'sealed secure send is forbidden', 'signing_reviewed_pdfs_context');
  perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(sealed_originals[1] || jsonb_build_object('sealed_upload_id', null)),
    '23514', 'sealed original must retain upload identity', 'signing_reviewed_pdfs_ids');

  -- Test the sealed per-file ceiling with a compressible frame and its correct digest.
  candidate := substring(sealed_frame for 5) || convert_to(repeat('a', 16 * 1024 * 1024 + 29), 'UTF8');
  begin
    insert into opencharter_private.signing_reviewed_pdfs
      (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
        document_slot, purpose, mode, artifact_purpose, resource_id, ciphertext_version_id, frame, frame_sha256)
    values (away, away_envelope, away_review, 1, sealed_docs[1], sealed_versions[1], 1, 'signing', 'sealed',
      'normalized-pdf', gen_random_uuid(), gen_random_uuid(), candidate, sha256(candidate));
    raise exception 'Oversize sealed rendition unexpectedly accepted';
  exception when check_violation then
    get stacked diagnostics access_probe = constraint_name;
    perform pg_temp.assert_reviewed_pdf(access_probe = 'signing_reviewed_pdfs_frame', 'sealed rendition cap');
  end;
  candidate := null;

  execute pg_temp.reviewed_pdf_insert(sealed_rendition);
  execute pg_temp.reviewed_pdf_insert(pg_temp.reviewed_pdf_row(away, away_review, 2::smallint, 'normalized-pdf', sealed_frame));

  -- Each altered original has a valid frame and independent storage digest.
  -- The link can be inserted after the PDFs, so the mandatory gate checks T65 here.
  for test_case in
    select * from (values
      (jsonb_build_object('sealed_upload_id', gen_random_uuid()), 'wrong T65 upload'),
      (jsonb_build_object('ciphertext_version_id', gen_random_uuid()), 'wrong T65 ciphertext version'),
      (jsonb_build_object('frame', set_byte(sealed_frame, 17, 99),
        'frame_sha256', sha256(set_byte(sealed_frame, 17, 99))), 'wrong T65 exact frame digest')
    ) as cases(patch, label)
  loop
    begin
      execute pg_temp.reviewed_pdf_insert(sealed_originals[1] || test_case.patch);
      execute pg_temp.reviewed_pdf_insert(sealed_originals[2]);
      execute link_insert;
      perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
        away, away_envelope, away_review, 1, 'signing', 'sealed', 2, consent_revision, array[reviewer_grant, author_grant]),
        test_case.label);
      raise exception 'Roll back mismatched T65 fixture' using errcode = 'OC201';
    exception when sqlstate 'OC201' then
      null;
    end;
  end loop;

  execute pg_temp.reviewed_pdf_insert(sealed_originals[1]);
  execute pg_temp.reviewed_pdf_insert(sealed_originals[2]);
  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    away, away_envelope, away_review, 1, 'signing', 'sealed', 2, consent_revision, array[reviewer_grant, author_grant]),
    'consent operation fails until the exact link exists');
  execute link_insert;
  perform pg_temp.assert_reviewed_pdf(opencharter_private.check_signing_reviewed_pdf_set(
    away, away_envelope, away_review, 1, 'signing', 'sealed', 2, consent_revision, array[reviewer_grant, author_grant]),
    'complete sealed review matches the attached consent');
  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    away, away_envelope, away_review, 1, 'signing', 'sealed', 2, null, array[reviewer_grant, author_grant]),
    'the caller cannot skip an existing T65 binding');
  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    away, away_envelope, away_review, 1, 'signing', 'sealed', 2, consent_revision, array[reviewer_grant]),
    'the consent author grant must be present and locked');

  -- Several complete row pairs violate a set rule independently of frame size.
  for test_case in select * from (values
    (array[1, 3], array[1, 1], array[1, 2], 'gap in reviewed order'),
    (array[1, 2], array[129, 1], array[1, 2], 'per-PDF page ceiling'),
    (array[1, 2], array[100, 101], array[1, 2], 'aggregate page ceiling'),
    (array[1, 2], array[1, 1], array[1, 1], 'same source version in two slots')
  ) as cases(order_slots, pages, versions, label)
  loop
    begin
      insert into opencharter_private.signing_envelope_reviews
        (company_id, envelope_id, id, revision_number, mode, review_commitment)
      values (home, home_envelope, budget_review, 2, 'standard', commitment);
      insert into opencharter_private.signing_envelope_documents
        (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
          document_slot, page_count, purpose, mode)
      select home, home_envelope, budget_review, 2, home_docs[n], home_versions[(test_case.versions)[n]],
        (test_case.order_slots)[n], (test_case.pages)[n], 'secure-send', 'standard'
      from generate_series(1, 2) as slots(n);
      foreach i in array test_case.order_slots loop
        execute pg_temp.reviewed_pdf_insert(pg_temp.reviewed_pdf_row(home, budget_review, i::smallint, 'input-pdf', standard_frame));
        execute pg_temp.reviewed_pdf_insert(pg_temp.reviewed_pdf_row(
          home, budget_review, i::smallint, 'normalized-pdf', standard_frame));
      end loop;
      perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
        home, home_envelope, budget_review, 2, 'secure-send', 'standard', 2, null, array[home_grant]), test_case.label);
      raise exception 'Roll back invalid PDF set fixture' using errcode = 'OC202';
    exception when sqlstate 'OC202' then
      null;
    end;
  end loop;

  large_frame := substring(standard_frame for 5) || convert_to(repeat('a', 8 * 1024 * 1024 + 28), 'UTF8');
  edge_frame := substring(large_frame for octet_length(large_frame) - 1);
  for test_case in select * from (values
    ('exact independent stage budgets', false, false, true),
    ('source aggregate is one byte over', true, false, false),
    ('normalized aggregate is one byte over', false, true, false)
  ) as cases(label, source_over, rendition_over, expected)
  loop
    begin
      insert into opencharter_private.signing_envelope_reviews
        (company_id, envelope_id, id, revision_number, mode, review_commitment)
      values (home, home_envelope, budget_review, 2, 'standard', commitment);
      insert into opencharter_private.signing_envelope_documents
        (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
          document_slot, page_count, purpose, mode)
      select home, home_envelope, budget_review, 2, gen_random_uuid(), gen_random_uuid(), n, 1, 'secure-send', 'standard'
      from generate_series(1, 5) as slots(n);
      insert into opencharter_private.signing_reviewed_pdfs
        (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
          document_slot, purpose, mode, artifact_purpose, resource_id, ciphertext_version_id, key_version, frame, frame_sha256)
      select d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.document_id,
        d.document_version_id, d.document_slot, d.purpose, d.mode, kind.purpose,
        gen_random_uuid(), gen_random_uuid(), 3, chosen.frame, sha256(chosen.frame)
      from opencharter_private.signing_envelope_documents as d
      cross join (values ('input-pdf', test_case.source_over), ('normalized-pdf', test_case.rendition_over)) as kind(purpose, over_limit)
      cross join lateral (
        select case when d.document_slot = 5 then short_frame
          when d.document_slot = 4 and not kind.over_limit then edge_frame else large_frame end as frame
      ) as chosen
      where (d.company_id, d.envelope_id, d.review_revision_id) = (home, home_envelope, budget_review);
      perform pg_temp.assert_reviewed_pdf(opencharter_private.check_signing_reviewed_pdf_set(
        home, home_envelope, budget_review, 2, 'secure-send', 'standard', 5, null, array[home_grant]) = test_case.expected,
        test_case.label);
      raise exception 'Roll back byte budget fixture' using errcode = 'OC203';
    exception when sqlstate 'OC203' then
      null;
    end;
  end loop;
  large_frame := null;
  edge_frame := null;

  -- A later review may use a new version in the same slot. It must have new artifacts.
  update opencharter_private.signing_envelopes as e set
    state = 'reviewed', current_review_revision_id = home_review, current_review_revision_number = 1
  where (e.company_id, e.id) = (home, home_envelope);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment)
  values (home, home_envelope, next_review, 2, 'standard', commitment);
  insert into opencharter_private.signing_envelope_documents
    (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
      document_slot, page_count, purpose, mode)
  values (home, home_envelope, next_review, 2, home_docs[1], gen_random_uuid(), 1, 1, 'secure-send', 'standard');
  update opencharter_private.signing_envelopes as e set
    current_review_revision_id = next_review, current_review_revision_number = 2
  where (e.company_id, e.id) = (home, home_envelope);
  probe := pg_temp.reviewed_pdf_row(home, next_review, 1::smallint, 'input-pdf', standard_frame);
  perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(probe ||
    jsonb_build_object('document_version_id', home_versions[1])), '23503', 'obsolete version in successor review');
  perform pg_temp.deny_reviewed_pdf(pg_temp.reviewed_pdf_insert(probe ||
    jsonb_build_object('ciphertext_version_id', home_original ->> 'ciphertext_version_id')),
    '23505', 'old ciphertext version cannot be relabeled on re-review', 'signing_reviewed_pdfs_ciphertext_version_key');
  perform pg_temp.assert_reviewed_pdf(not opencharter_private.check_signing_reviewed_pdf_set(
    home, home_envelope, next_review, 2, 'secure-send', 'standard', 1, null, array[home_grant]),
    'successor cannot implicitly reuse historical artifacts');
  perform pg_temp.assert_reviewed_pdf(opencharter_private.check_signing_reviewed_pdf_set(
    home, home_envelope, home_review, 1, 'secure-send', 'standard', 2, null, array[home_grant]),
    'superseded immutable bindings remain intact during re-review');

  perform pg_temp.deny_reviewed_pdf(format('update %s set artifact_purpose = %L where company_id = %L',
    rel, 'normalized-pdf', home), '55000', 'owner cannot change existing artifacts');
  perform pg_temp.deny_reviewed_pdf(format('delete from %s where company_id = %L', rel, away),
    '55000', 'owner cannot delete existing artifacts');
  perform pg_temp.assert_reviewed_pdf((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = rel::regclass
      and ((tgname = 'signing_reviewed_pdfs_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_reviewed_pdfs_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'history guards are unconditional and always enabled');
  perform pg_temp.assert_reviewed_pdf(exists (select 1 from pg_catalog.pg_trigger
    where tgrelid = rel::regclass and tgname = 'signing_reviewed_pdfs_validate_insert'
      and tgtype = 1 + 2 + 4 and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.validate_signing_reviewed_pdf_insert()'::regprocedure),
    'insert validation guard is unconditional and always enabled');
  perform pg_temp.assert_reviewed_pdf((select relrowsecurity from pg_catalog.pg_class where oid = rel::regclass),
    'reviewed PDF RLS is enabled');
  perform pg_temp.assert_reviewed_pdf((select count(*) = 8 and count(*) filter (where a.company_id = home) = 4
    and count(*) filter (where a.company_id = away) = 4
    from opencharter_private.signing_reviewed_pdfs as a where a.company_id in (home, away)),
    'owner sees the populated reviews of both tenants');

  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_reviewed_pdf(not has_table_privilege(db_role, rel,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      and not has_any_column_privilege(db_role, rel, 'SELECT, INSERT, UPDATE, REFERENCES'),
      db_role || ' no artifact ACLs');
    perform pg_temp.assert_reviewed_pdf(not has_function_privilege(db_role, gate_signature, 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.lock_signing_reviewed_pdf_insert()', 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.validate_signing_reviewed_pdf_insert()', 'EXECUTE'),
      db_role || ' no gate or trigger function ACLs');
  end loop;

  grant usage on schema opencharter_private to anon;
  access_probe := pg_temp.reviewed_pdf_insert(probe);
  invalid_access_probe := pg_temp.reviewed_pdf_insert(probe || jsonb_build_object('frame', null, 'document_slot', 0));
  gate_probe := format('select opencharter_private.check_signing_reviewed_pdf_set(%L,%L,%L,2,%L,%L,1,null,null)',
    home, home_envelope, next_review, 'secure-send', 'standard');

  foreach db_role in array array['anon', 'authenticated', 'service_role'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser_id)::text, true);
    for app_role in select unnest(case when db_role = 'authenticated'
      then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
    loop
      if db_role = 'authenticated' then
        if app_role = 'nonmember' then
          delete from public.memberships where company_id = home and user_id = browser_id;
        else
          insert into public.memberships (company_id, user_id, role) values (home, browser_id, app_role)
          on conflict (company_id, user_id) do update set role = excluded.role;
        end if;
      end if;
      execute format('set local role %I', db_role);
      if db_role = 'authenticated' then
        perform pg_temp.assert_reviewed_pdf(opencharter_private.has_role(home, array[app_role]) =
          (app_role <> 'nonmember'), app_role || ' membership control');
        perform pg_temp.assert_reviewed_pdf(
          exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' company control');
      end if;
      set local row_security = off;
      perform pg_temp.deny_reviewed_pdf(format('select * from %s where company_id = %L', rel, home),
        '42501', app_role || ' same-tenant ACL read');
      perform pg_temp.deny_reviewed_pdf(format('select * from %s where company_id = %L', rel, away),
        '42501', app_role || ' cross-tenant ACL read');
      perform pg_temp.deny_reviewed_pdf(access_probe, '42501', app_role || ' ACL insert');
      perform pg_temp.deny_reviewed_pdf(invalid_access_probe, '42501', app_role || ' ACL malformed insert');
      perform pg_temp.deny_reviewed_pdf(format('update %s set frame_sha256 = null', rel), '42501', app_role || ' ACL update');
      perform pg_temp.deny_reviewed_pdf(format('delete from %s', rel), '42501', app_role || ' ACL delete');
      perform pg_temp.deny_reviewed_pdf(gate_probe, '42501', app_role || ' ACL gate');
      set local row_security = on;
      set local role none;
    end loop;
  end loop;

  -- Temporary grants isolate all four RLS policies for roles without bypass.
  grant select, insert, update, delete on opencharter_private.signing_reviewed_pdfs to anon, authenticated;
  insert into public.memberships (company_id, user_id, role) values (home, browser_id, 'admin');
  foreach db_role in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser_id)::text, true);
    execute format('set local role %I', db_role);
    if db_role = 'authenticated' then
      perform pg_temp.assert_reviewed_pdf(opencharter_private.has_role(home, array['admin']), 'RLS tenant admin control');
    end if;
    execute format('select count(*) from %s where company_id in (%L, %L)', rel, home, away) into affected;
    perform pg_temp.assert_reviewed_pdf(affected = 0, db_role || ' RLS read in both tenants');
    perform pg_temp.deny_reviewed_pdf(access_probe, '42501', db_role || ' RLS insert', null,
      'new row violates row-level security policy');
    perform pg_temp.deny_reviewed_pdf(invalid_access_probe, '42501', db_role || ' RLS malformed insert', null,
      'new row violates row-level security policy');
    -- No table columns are read, so a SELECT policy cannot mask either result.
    execute format('update %s set frame_sha256 = null', rel);
    get diagnostics affected = row_count;
    perform pg_temp.assert_reviewed_pdf(affected = 0, db_role || ' RLS constant update');
    execute format('delete from %s', rel);
    get diagnostics affected = row_count;
    perform pg_temp.assert_reviewed_pdf(affected = 0, db_role || ' RLS unconditional delete');
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', browser_id)::text, true);
    execute format('select count(*) from %s', rel) into affected;
    perform pg_temp.assert_reviewed_pdf(affected = 0, db_role || ' RLS with forged worker claim');
    set local row_security = off;
    perform pg_temp.deny_reviewed_pdf(format('select * from %s', rel),
      '42501', db_role || ' row_security off cannot bypass RLS');
    set local row_security = on;
    set local role none;
  end loop;

  execute access_probe;
  execute pg_temp.reviewed_pdf_insert(pg_temp.reviewed_pdf_row(
    home, next_review, 1::smallint, 'normalized-pdf', standard_frame));
  perform pg_temp.assert_reviewed_pdf(opencharter_private.check_signing_reviewed_pdf_set(
    home, home_envelope, next_review, 2, 'secure-send', 'standard', 1, null, array[home_grant]),
    'owner stores and checks the exact successor artifacts');
  perform pg_temp.assert_reviewed_pdf((select a.frame_sha256 = sha256(standard_frame)
    and a.document_version_id = home_versions[1]
    from opencharter_private.signing_reviewed_pdfs as a
    where (a.company_id, a.envelope_id, a.review_revision_id, a.resource_id) =
      (home, home_envelope, home_review, (home_original ->> 'resource_id')::uuid)),
    'historical exact frame and source version remain unchanged');

  raise exception 'Roll back reviewed PDF fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$$;
