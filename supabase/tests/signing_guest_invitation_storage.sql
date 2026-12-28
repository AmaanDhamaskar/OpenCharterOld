-- The runner rolls back the suite. The fixture block also rolls back independently.
create function pg_temp.assert_signing_invitation(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing guest invitation assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_invitation(
  p_sql text, p_code text, p_case text, p_constraint text default null, p_message text default null
)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
  failure_detail text;
  failure_hint text;
begin
  execute p_sql;
  raise exception 'Signing guest invitation unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text,
    failure_detail = pg_exception_detail, failure_hint = pg_exception_hint;
  if sqlstate <> p_code or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message is not null and (
      failure_message is distinct from p_message or failure_detail <> '' or failure_hint <> ''
    )) then
    raise exception 'Signing guest invitation assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.insert_signing_invitation(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.signing_guest_invitations
      (company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role, purpose,
       attempt_id, verifier, format_version, key_version, issued_at, expires_at, consumed_at, superseded_at, revoked_at%s)
     values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L%s)',
    case when p_row ? 'issuance_id' then ', issuance_id' else '' end,
    p_row ->> 'company_id', p_row ->> 'envelope_id', p_row ->> 'review_revision_id', p_row ->> 'assignment_id',
    p_row ->> 'envelope_purpose', p_row ->> 'mode', p_row ->> 'recipient_role', p_row ->> 'purpose',
    p_row ->> 'attempt_id', p_row ->> 'verifier', p_row ->> 'format_version', p_row ->> 'key_version',
    p_row ->> 'issued_at', p_row ->> 'expires_at', p_row ->> 'consumed_at', p_row ->> 'superseded_at', p_row ->> 'revoked_at',
    case when p_row ? 'issuance_id' then format(', %L', p_row ->> 'issuance_id') else '' end
  );
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  standard_envelope uuid := gen_random_uuid();
  other_envelope uuid := gen_random_uuid();
  sealed_envelope uuid := gen_random_uuid();
  viewer_envelope uuid := gen_random_uuid();
  sealed_viewer_envelope uuid := gen_random_uuid();
  standard_review uuid := gen_random_uuid();
  other_review uuid := gen_random_uuid();
  next_review uuid := gen_random_uuid();
  away_review uuid := gen_random_uuid();
  sealed_review uuid := gen_random_uuid();
  viewer_review uuid := gen_random_uuid();
  sealed_viewer_review uuid := gen_random_uuid();
  standard_assignment uuid := gen_random_uuid();
  other_assignment uuid := gen_random_uuid();
  next_assignment uuid := gen_random_uuid();
  away_assignment uuid := gen_random_uuid();
  sealed_assignment uuid := gen_random_uuid();
  viewer_assignment uuid := gen_random_uuid();
  sealed_viewer_assignment uuid := gen_random_uuid();
  attempt uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  contact_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('A', 64));
  sealed_parameters jsonb := jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32));
  review_commitment bytea := decode(repeat('ab', 32), 'hex');
  standard_scope jsonb;
  away_scope jsonb;
  sealed_scope jsonb;
  viewer_scope jsonb;
  confirmation_scope jsonb;
  probe jsonb;
  access_probe_sql text;
  test_case record;
  owner_filter text;
  confirmation_filter text;
  viewer_filter text;
  standard_issuance uuid;
  confirmation_issuance uuid;
  issued timestamptz;
  consumed timestamptz;
  invalidated timestamptz;
  short_expiry timestamptz;
  db_role text;
  app_role text;
  affected integer;
  invitations constant text := 'opencharter_private.signing_guest_invitations';
  invitation_guard constant regprocedure := 'opencharter_private.guard_signing_guest_invitation()'::regprocedure;
  issuance_guard constant regprocedure := 'opencharter_private.guard_signing_guest_invitation_issuance()'::regprocedure;
  immutable_message constant text := 'Signing guest invitation issuance ID is immutable';
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Invitation Company'), (away, 'Fictional Separate Invitation Company');
  insert into public.company_keys (company_id, wrapped_key)
  select id, key_wrap || '{"masterKeyVersion":1}'::jsonb from public.companies where id in (home, away);

  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values
    (home, standard_envelope, 'signing', 'standard', 1, key_wrap),
    (home, other_envelope, 'signing', 'standard', 1, key_wrap),
    (away, standard_envelope, 'signing', 'standard', 1, key_wrap),
    (home, sealed_envelope, 'signing', 'sealed', null, null),
    (home, viewer_envelope, 'secure-send', 'standard', 1, key_wrap),
    (home, sealed_viewer_envelope, 'secure-send', 'sealed', null, null);

  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  values
    (home, standard_envelope, standard_review, 1, 'standard', review_commitment, null, 'parallel'),
    (home, standard_envelope, next_review, 2, 'standard', review_commitment, null, 'parallel'),
    (home, other_envelope, other_review, 1, 'standard', review_commitment, null, 'parallel'),
    (away, standard_envelope, away_review, 1, 'standard', review_commitment, null, 'parallel'),
    (home, sealed_envelope, sealed_review, 1, 'sealed', review_commitment, sealed_parameters, 'parallel'),
    (home, viewer_envelope, viewer_review, 1, 'standard', review_commitment, null, 'parallel'),
    (home, sealed_viewer_envelope, sealed_viewer_review, 1, 'sealed', review_commitment, sealed_parameters, 'parallel');

  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
     contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
  select r.company_id, r.envelope_id, r.id, r.revision_number, fixture.assignment_id,
    gen_random_uuid(), gen_random_uuid(), e.purpose, e.mode,
    case e.purpose when 'signing' then 'signer' else 'viewer' end, r.recipient_routing, contact_wrap
  from (values
    (home, standard_review, standard_assignment),
    (home, next_review, next_assignment),
    (home, other_review, other_assignment),
    (away, away_review, away_assignment),
    (home, sealed_review, sealed_assignment),
    (home, viewer_review, viewer_assignment),
    (home, sealed_viewer_review, sealed_viewer_assignment)
  ) as fixture(company_id, review_id, assignment_id)
  join opencharter_private.signing_envelope_reviews r on r.company_id = fixture.company_id and r.id = fixture.review_id
  join opencharter_private.signing_envelopes e on e.company_id = r.company_id and e.id = r.envelope_id;

  standard_scope := jsonb_build_object('company_id', home, 'envelope_id', standard_envelope,
    'review_revision_id', standard_review, 'assignment_id', standard_assignment, 'envelope_purpose', 'signing',
    'mode', 'standard', 'recipient_role', 'signer', 'purpose', 'sign', 'verifier', repeat('A', 43),
    'format_version', 1, 'key_version', 1,
    'expires_at', date_trunc('milliseconds', clock_timestamp() + interval '10 minutes'));
  away_scope := standard_scope || jsonb_build_object('company_id', away, 'review_revision_id', away_review,
    'assignment_id', away_assignment, 'verifier', repeat('B', 42) || 'E');
  sealed_scope := standard_scope || jsonb_build_object('envelope_id', sealed_envelope,
    'review_revision_id', sealed_review, 'assignment_id', sealed_assignment, 'mode', 'sealed',
    'verifier', repeat('C', 42) || 'I', 'key_version', 9007199254740991::bigint);
  viewer_scope := standard_scope || jsonb_build_object('envelope_id', viewer_envelope, 'review_revision_id', viewer_review,
    'assignment_id', viewer_assignment, 'envelope_purpose', 'secure-send', 'recipient_role', 'viewer',
    'purpose', 'view', 'verifier', repeat('D', 42) || 'M');
  confirmation_scope := sealed_scope || jsonb_build_object('purpose', 'final-confirmation',
    'attempt_id', attempt, 'verifier', repeat('E', 42) || 'Q');

  execute pg_temp.insert_signing_invitation(standard_scope);
  execute pg_temp.insert_signing_invitation(away_scope);
  execute pg_temp.insert_signing_invitation(sealed_scope);
  execute pg_temp.insert_signing_invitation(viewer_scope);
  execute pg_temp.insert_signing_invitation(confirmation_scope);
  perform pg_temp.assert_signing_invitation((select count(*) = 5 and count(distinct issuance_id) = 5 and bool_and(
    substring(issuance_id::text, 15, 1) = '4' and issued_at <= clock_timestamp() and issued_at < expires_at
    and num_nonnulls(consumed_at, superseded_at, revoked_at) = 0)
    from opencharter_private.signing_guest_invitations where company_id in (home, away)),
    'owner issues fresh invitations with independent version 4 UUIDs for all purposes');

  select issuance_id into strict standard_issuance
  from opencharter_private.signing_guest_invitations where company_id = home and verifier = standard_scope ->> 'verifier';
  select issuance_id into strict confirmation_issuance
  from opencharter_private.signing_guest_invitations where company_id = home and verifier = confirmation_scope ->> 'verifier';

  perform pg_temp.assert_signing_invitation((select count(*) = 1
    from opencharter_private.signing_guest_invitations where company_id = home and issuance_id = standard_issuance
      and envelope_id = standard_envelope and review_revision_id = standard_review and assignment_id = standard_assignment
      and purpose = 'sign' and attempt_id is not distinct from null::uuid),
    'scoped lookup identifies the exact initial signing invitation with no attempt');
  perform pg_temp.assert_signing_invitation((select count(*) = 1
    from opencharter_private.signing_guest_invitations where company_id = home and issuance_id = confirmation_issuance
      and envelope_id = sealed_envelope and review_revision_id = sealed_review and assignment_id = sealed_assignment
      and purpose = 'final-confirmation' and attempt_id is not distinct from attempt),
    'scoped lookup identifies the exact confirmation invitation and its attempt');
  perform pg_temp.assert_signing_invitation(not exists (select 1
    from opencharter_private.signing_guest_invitations where company_id = home and issuance_id = confirmation_issuance
      and (purpose = 'sign' or attempt_id is not distinct from null::uuid)),
    'scoped lookup rejects the wrong purpose or an absent confirmation attempt');

  perform pg_temp.deny_signing_invitation(pg_temp.insert_signing_invitation(standard_scope),
    '23505', 'duplicate verifier in one tenant');
  perform pg_temp.deny_signing_invitation(pg_temp.insert_signing_invitation(
    away_scope || jsonb_build_object('verifier', standard_scope ->> 'verifier')),
    '23505', 'duplicate verifier across tenants', 'signing_guest_invitations_verifier_key');

  probe := standard_scope || jsonb_build_object('verifier', repeat('F', 42) || 'U');
  perform pg_temp.deny_signing_invitation(pg_temp.insert_signing_invitation(
    probe || jsonb_build_object('issuance_id', gen_random_uuid())), '23514', 'caller cannot supply an issuance ID',
    p_message => 'Signing guest invitation issuance ID must be generated by the database');
  for test_case in select * from (values
    (jsonb_build_object('company_id', away), 'wrong tenant'),
    (jsonb_build_object('envelope_id', other_envelope), 'wrong envelope'),
    (jsonb_build_object('review_revision_id', next_review), 'wrong review'),
    (jsonb_build_object('assignment_id', next_assignment), 'assignment from another review'),
    (jsonb_build_object('assignment_id', other_assignment), 'assignment from another envelope'),
    (jsonb_build_object('assignment_id', away_assignment), 'assignment from another tenant'),
    (jsonb_build_object('assignment_id', gen_random_uuid()), 'unknown assignment'),
    ('{"mode":"sealed"}'::jsonb, 'wrong mode'),
    ('{"envelope_purpose":"secure-send","recipient_role":"viewer","purpose":"view"}'::jsonb,
      'viewer scope for an exact signing assignment')
  ) as cases(patch, label) loop
    perform pg_temp.deny_signing_invitation(pg_temp.insert_signing_invitation(probe || test_case.patch),
      '23503', test_case.label, 'signing_guest_invitations_recipient_fkey');
  end loop;

  for test_case in select * from (values
    (probe || jsonb_build_object('attempt_id', attempt), 'initial signing with attempt'),
    (confirmation_scope || jsonb_build_object('verifier', probe ->> 'verifier', 'attempt_id', null),
      'final confirmation without attempt'),
    (probe || jsonb_build_object('purpose', 'final-confirmation', 'attempt_id', attempt),
      'standard final confirmation'),
    (probe || '{"recipient_role":"viewer"}'::jsonb, 'viewer signing'),
    (probe || '{"purpose":"view"}'::jsonb, 'signer viewer access'),
    (viewer_scope || jsonb_build_object('verifier', probe ->> 'verifier', 'attempt_id', attempt),
      'viewer access with attempt'),
    (viewer_scope || jsonb_build_object('verifier', probe ->> 'verifier', 'mode', 'sealed',
      'envelope_id', sealed_viewer_envelope, 'review_revision_id', sealed_viewer_review,
      'assignment_id', sealed_viewer_assignment), 'sealed viewer access'),
    (viewer_scope || jsonb_build_object('verifier', probe ->> 'verifier', 'purpose', 'final-confirmation',
      'attempt_id', attempt), 'viewer final confirmation'),
    (probe || '{"purpose":"room"}'::jsonb, 'unknown purpose')
  ) as cases(invitation, label) loop
    perform pg_temp.deny_signing_invitation(pg_temp.insert_signing_invitation(test_case.invitation),
      '23514', test_case.label, 'signing_guest_invitations_purpose');
  end loop;

  for test_case in select * from (values
    (jsonb_build_object('verifier', repeat('A', 42)), '23514', 'signing_guest_invitations_verifier_encoding', 'short verifier'),
    (jsonb_build_object('verifier', repeat('A', 43) || '='), '23514', 'signing_guest_invitations_verifier_encoding', 'padded verifier'),
    (jsonb_build_object('verifier', repeat('A', 42) || 'B'), '23514', 'signing_guest_invitations_verifier_encoding', 'nonzero pad bits'),
    (jsonb_build_object('verifier', '+' || repeat('A', 42)), '23514', 'signing_guest_invitations_verifier_encoding', 'standard Base64 character'),
    (jsonb_build_object('verifier', repeat('A', 43) || chr(10)), '23514', 'signing_guest_invitations_verifier_encoding', 'verifier with newline'),
    ('{"verifier":null}'::jsonb, '23502', null, 'missing verifier'),
    ('{"format_version":2}'::jsonb, '23514', null, 'unknown format'),
    ('{"format_version":null}'::jsonb, '23502', null, 'missing format'),
    ('{"key_version":0}'::jsonb, '23514', null, 'nonpositive key version'),
    ('{"key_version":9007199254740992}'::jsonb, '23514', null, 'unsafe key version'),
    ('{"key_version":null}'::jsonb, '23502', null, 'missing key version'),
    (jsonb_build_object('issued_at', clock_timestamp()), '23514', null, 'caller-controlled issuance timestamp'),
    (jsonb_build_object('consumed_at', clock_timestamp()), '23514', null, 'preconsumed invitation'),
    (jsonb_build_object('superseded_at', clock_timestamp()), '23514', null, 'presuperseded invitation'),
    (jsonb_build_object('revoked_at', clock_timestamp()), '23514', null, 'prerevoked invitation'),
    (jsonb_build_object('expires_at', date_trunc('milliseconds', clock_timestamp())),
      '23514', 'signing_guest_invitations_expiry', 'already expired'),
    ('{"expires_at":"infinity"}'::jsonb, '23514', 'signing_guest_invitations_expiry', 'infinite expiry'),
    ('{"expires_at":"290000-01-01 00:00:00+00"}'::jsonb, '23514', 'signing_guest_invitations_expiry', 'unsafe epoch expiry'),
    (jsonb_build_object('expires_at', (probe ->> 'expires_at')::timestamptz + interval '1 microsecond'),
      '23514', 'signing_guest_invitations_expiry', 'submillisecond expiry'),
    ('{"expires_at":null}'::jsonb, '23502', null, 'missing expiry')
  ) as cases(patch, code, failed_constraint, label) loop
    perform pg_temp.deny_signing_invitation(pg_temp.insert_signing_invitation(probe || test_case.patch),
      test_case.code, test_case.label, test_case.failed_constraint);
  end loop;

  owner_filter := format(' where company_id = %L and verifier = %L', home, standard_scope ->> 'verifier');
  viewer_filter := format(' where company_id = %L and verifier = %L', home, viewer_scope ->> 'verifier');
  confirmation_filter := format(' where company_id = %L and verifier = %L', home, confirmation_scope ->> 'verifier');

  for test_case in select * from (values
    (format('company_id = %L', away), 'tenant'),
    (format('envelope_id = %L', other_envelope), 'envelope'),
    (format('review_revision_id = %L', next_review), 'review'),
    (format('assignment_id = %L', next_assignment), 'assignment'),
    ('envelope_purpose = ''secure-send''', 'envelope purpose'),
    ('mode = ''sealed''', 'mode'),
    ('recipient_role = ''viewer''', 'recipient role'),
    ('purpose = ''view''', 'guest purpose'),
    (format('attempt_id = %L', attempt), 'attempt'),
    (format('verifier = %L', probe ->> 'verifier'), 'verifier'),
    ('format_version = 2', 'format version'),
    ('key_version = 2', 'key version'),
    ('issued_at = issued_at + interval ''1 millisecond''', 'issuance'),
    ('expires_at = expires_at + interval ''1 minute''', 'expiry')
  ) as cases(change, label) loop
    perform pg_temp.deny_signing_invitation(format('update %s set %s%s', invitations, test_case.change, owner_filter),
      '23514', 'immutable ' || test_case.label);
  end loop;
  perform pg_temp.deny_signing_invitation(format('update %s set attempt_id = %L%s',
    invitations, gen_random_uuid(), confirmation_filter), '23514', 'pinned confirmation attempt cannot be replaced');
  perform pg_temp.deny_signing_invitation(format('update %s set issuance_id = %L%s',
    invitations, gen_random_uuid(), owner_filter), '23514', 'issuance ID cannot be changed', p_message => immutable_message);
  perform pg_temp.deny_signing_invitation(format('update %s set issuance_id = null%s',
    invitations, owner_filter), '23514', 'issuance ID cannot be cleared', p_message => immutable_message);

  execute format('select issued_at from %s%s', invitations, owner_filter) into strict issued;
  perform pg_temp.deny_signing_invitation(format('update %s set consumed_at = %L%s',
    invitations, issued - interval '1 microsecond', owner_filter),
    '23514', 'consumption before issuance', 'signing_guest_invitations_consumption');
  perform pg_temp.deny_signing_invitation(format('update %s set consumed_at = clock_timestamp() + interval ''1 minute''%s',
    invitations, owner_filter), '23514', 'future consumption');
  perform pg_temp.deny_signing_invitation(format('update %s set revoked_at = %L%s',
    invitations, issued - interval '1 microsecond', owner_filter),
    '23514', 'revocation before issuance', 'signing_guest_invitations_invalidation');
  perform pg_temp.deny_signing_invitation(format('update %s set superseded_at = clock_timestamp() + interval ''1 minute''%s',
    invitations, owner_filter), '23514', 'future supersession');
  perform pg_temp.deny_signing_invitation(format(
    'update %s set superseded_at = clock_timestamp(), revoked_at = clock_timestamp()%s', invitations, owner_filter),
    '23514', 'two invalidation dispositions', 'signing_guest_invitations_invalidation');
  perform pg_temp.deny_signing_invitation(format(
    'update %s set consumed_at = clock_timestamp(), revoked_at = clock_timestamp()%s', invitations, owner_filter),
    '23514', 'consuming and revoking in the same transition');

  execute format('update %s set consumed_at = clock_timestamp()%s returning consumed_at', invitations, owner_filter)
    into strict consumed;
  perform pg_temp.assert_signing_invitation((select issuance_id = standard_issuance and consumed_at = consumed
    from opencharter_private.signing_guest_invitations where company_id = home and verifier = standard_scope ->> 'verifier'),
    'consumption preserves the issuance ID');
  perform pg_temp.deny_signing_invitation(format('update %s set consumed_at = null%s', invitations, owner_filter),
    '23514', 'consumption cannot be undone');
  perform pg_temp.deny_signing_invitation(format('update %s set consumed_at = %L%s',
    invitations, consumed + interval '1 microsecond', owner_filter), '23514', 'consumption cannot be repeated');
  perform pg_temp.deny_signing_invitation(format('update %s set revoked_at = %L%s',
    invitations, consumed - interval '1 microsecond', owner_filter),
    '23514', 'revocation before consumption', 'signing_guest_invitations_invalidation');
  execute format('update %s set revoked_at = clock_timestamp()%s returning revoked_at', invitations, owner_filter)
    into strict invalidated;
  perform pg_temp.deny_signing_invitation(format('update %s set revoked_at = null%s', invitations, owner_filter),
    '23514', 'revocation cannot be undone');
  perform pg_temp.deny_signing_invitation(format('update %s set revoked_at = null, superseded_at = clock_timestamp()%s',
    invitations, owner_filter), '23514', 'revocation cannot become supersession');
  perform pg_temp.assert_signing_invitation((select issuance_id = standard_issuance and consumed_at = consumed
    and revoked_at = invalidated and superseded_at is null
    from opencharter_private.signing_guest_invitations where company_id = home and verifier = standard_scope ->> 'verifier'),
    'revocation preserves the issuance ID and original consumption');

  execute format('update %s set superseded_at = clock_timestamp()%s', invitations, viewer_filter);
  perform pg_temp.deny_signing_invitation(format('update %s set consumed_at = clock_timestamp()%s', invitations, viewer_filter),
    '23514', 'superseded invitation cannot be consumed');
  perform pg_temp.deny_signing_invitation(format('update %s set superseded_at = null%s', invitations, viewer_filter),
    '23514', 'supersession cannot be undone');
  execute format('update %s set consumed_at = clock_timestamp()%s', invitations, confirmation_filter);
  execute format('update %s set superseded_at = clock_timestamp()%s', invitations, confirmation_filter);
  perform pg_temp.assert_signing_invitation((select issuance_id = confirmation_issuance
    and consumed_at is not null and superseded_at >= consumed_at and revoked_at is null and attempt_id = attempt
    from opencharter_private.signing_guest_invitations where company_id = home and verifier = confirmation_scope ->> 'verifier'),
    'supersession preserves the issuance ID, prior consumption and exact confirmation attempt');

  -- Simulate pre-migration rows and a repeated UUID with only the issuance guard
  -- temporarily disabled. This subtransaction restores the guard and all fixture rows.
  declare
    legacy_verifier text := repeat('H', 42) || 'c';
    second_legacy_verifier text := repeat('I', 42) || 'g';
    away_collision_verifier text := repeat('J', 42) || 'k';
  begin
    alter table opencharter_private.signing_guest_invitations
      disable trigger signing_guest_invitations_issuance_guard;
    execute pg_temp.insert_signing_invitation(probe || jsonb_build_object('verifier', legacy_verifier));
    execute pg_temp.insert_signing_invitation(probe || jsonb_build_object('verifier', second_legacy_verifier));
    perform pg_temp.deny_signing_invitation(pg_temp.insert_signing_invitation(
      probe || jsonb_build_object('issuance_id', standard_issuance)),
      '23505', 'issuance ID collision for a different verifier in the same company', 'signing_guest_invitations_issuance_key');
    execute pg_temp.insert_signing_invitation(away_scope || jsonb_build_object(
      'verifier', away_collision_verifier, 'issuance_id', standard_issuance));
    alter table opencharter_private.signing_guest_invitations
      enable always trigger signing_guest_invitations_issuance_guard;

    perform pg_temp.assert_signing_invitation((select count(*) = 2 and count(distinct company_id) = 2
      from opencharter_private.signing_guest_invitations where issuance_id = standard_issuance),
      'another company can use the same UUID');
    perform pg_temp.assert_signing_invitation(not exists (select 1
      from opencharter_private.signing_guest_invitations where company_id = away and issuance_id = standard_issuance
        and envelope_id = standard_envelope and review_revision_id = standard_review and assignment_id = standard_assignment
        and purpose = 'sign' and attempt_id is not distinct from null::uuid),
      'an equal UUID in another company cannot match the original assignment');

    perform pg_temp.deny_signing_invitation(format('update %s set issuance_id = %L where company_id = %L and verifier = %L',
      invitations, gen_random_uuid(), home, legacy_verifier), '23514', 'legacy invitation cannot acquire a delivery ID',
      p_message => immutable_message);
    update opencharter_private.signing_guest_invitations set consumed_at = clock_timestamp()
      where company_id = home and verifier = legacy_verifier;
    update opencharter_private.signing_guest_invitations set superseded_at = clock_timestamp()
      where company_id = home and verifier = legacy_verifier;
    perform pg_temp.assert_signing_invitation((select issuance_id is null and consumed_at is not null
      and superseded_at >= consumed_at and revoked_at is null
      from opencharter_private.signing_guest_invitations where company_id = home and verifier = legacy_verifier),
      'legacy invitation can be redeemed and retired without becoming deliverable');
    perform pg_temp.assert_signing_invitation((select count(*) = 2 and count(issuance_id) = 0
      from opencharter_private.signing_guest_invitations
      where company_id = home and verifier in (legacy_verifier, second_legacy_verifier)),
      'multiple historical rows in a company retain absent delivery IDs');

    raise exception 'Roll back invitation issuance transition fixtures' using errcode = 'OC118';
  exception when sqlstate 'OC118' then
    null;
  end;

  -- Compare against the database clock even when the proposed time predates expiry.
  short_expiry := date_trunc('milliseconds', clock_timestamp()) + interval '2 seconds';
  execute pg_temp.insert_signing_invitation(probe || jsonb_build_object('expires_at', short_expiry));
  perform pg_sleep_until(short_expiry);
  perform pg_temp.deny_signing_invitation(format('update %s set consumed_at = %L where verifier = %L',
    invitations, short_expiry - interval '1 millisecond', probe ->> 'verifier'), '23514', 'backdated redemption after expiry');
  perform pg_temp.deny_signing_invitation(format('update %s set consumed_at = %L where verifier = %L',
    invitations, short_expiry, probe ->> 'verifier'), '23514', 'redemption at exclusive expiry');
  execute format('update %s set revoked_at = clock_timestamp() where verifier = %L', invitations, probe ->> 'verifier');

  perform pg_temp.deny_signing_invitation(format('delete from %s', invitations),
    '55000', 'owner cannot delete populated history');
  perform pg_temp.assert_signing_invitation((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = invitations::regclass
      and ((tgname = 'signing_guest_invitations_keep_history' and tgtype = 1 + 2 + 8)
        or (tgname = 'signing_guest_invitations_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'O' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'retention guards are unconditional');
  perform pg_temp.assert_signing_invitation((select relrowsecurity from pg_catalog.pg_class
    where oid = invitations::regclass), 'invitation RLS is enabled');
  perform pg_temp.assert_signing_invitation((select not attnotnull and not atthasdef and not atthasmissing
    and atttypid = 'uuid'::regtype
    from pg_catalog.pg_attribute where attrelid = invitations::regclass and attname = 'issuance_id' and not attisdropped),
    'legacy rows receive no default, missing value or not-null requirement');
  perform pg_temp.assert_signing_invitation((select not tgdeferrable and not tgisinternal and tgqual is null and tgnargs = 0
    and tgtype = 1 + 2 + 4 + 16 and tgenabled = 'A' and tgfoid = issuance_guard
    from pg_catalog.pg_trigger where tgrelid = invitations::regclass and tgname = 'signing_guest_invitations_issuance_guard'),
    'issuance guard always runs on every row inserted or updated');
  perform pg_temp.assert_signing_invitation((select count(*) = 3 and bool_and(p.proowner = c.relowner and not p.prosecdef)
    from pg_catalog.pg_proc p cross join pg_catalog.pg_class c where c.oid = invitations::regclass
      and p.oid in (invitation_guard, issuance_guard, 'opencharter_private.reject_history_mutation()'::regprocedure)),
    'the invitation table owner owns its invoker trigger helpers');
  perform pg_temp.assert_signing_invitation(not exists (select 1 from pg_catalog.pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid in (invitation_guard, issuance_guard) and a.grantee = 0),
    'PUBLIC has no invitation guard ACLs');
  perform pg_temp.assert_signing_invitation(not exists (select 1 from pg_catalog.pg_class c
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    where c.oid = invitations::regclass and a.grantee = 0)
    and not exists (select 1 from pg_catalog.pg_attribute c cross join lateral aclexplode(c.attacl) a
      where c.attrelid = invitations::regclass and a.grantee = 0),
    'PUBLIC has no invitation table or column ACLs');
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_invitation(not has_table_privilege(db_role, invitations,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      and not has_any_column_privilege(db_role, invitations, 'SELECT, INSERT, UPDATE, REFERENCES'),
      db_role || ' has no invitation ACLs');
    perform pg_temp.assert_signing_invitation(not has_function_privilege(db_role, invitation_guard, 'EXECUTE')
      and not has_function_privilege(db_role, issuance_guard, 'EXECUTE'), db_role || ' has no invitation guard ACLs');
  end loop;

  -- Grant schema usage here so that the first checks exercise table ACLs.
  access_probe_sql := pg_temp.insert_signing_invitation(probe || jsonb_build_object('verifier', repeat('G', 42) || 'Y'));
  grant usage on schema opencharter_private to anon;
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);
  foreach db_role in array array['anon', 'authenticated', 'service_role'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
    for app_role in select unnest(case when db_role = 'authenticated'
      then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
    loop
      if db_role = 'authenticated' then
        if app_role = 'nonmember' then
          delete from public.memberships where company_id = home and user_id = actor;
        else
          insert into public.memberships (company_id, user_id, role) values (home, actor, app_role)
          on conflict (company_id, user_id) do update set role = excluded.role;
        end if;
      end if;
      execute format('set local role %I', db_role);
      if db_role = 'authenticated' then
        perform pg_temp.assert_signing_invitation(opencharter_private.has_role(home, array[app_role]) =
          (app_role <> 'nonmember'), app_role || ' membership control');
        perform pg_temp.assert_signing_invitation(
          exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' tenant control');
      end if;
      set local row_security = off;
      perform pg_temp.deny_signing_invitation(format('select * from %s where company_id = %L', invitations, home),
        '42501', app_role || ' same-tenant ACL read');
      perform pg_temp.deny_signing_invitation(format('select * from %s where company_id = %L', invitations, away),
        '42501', app_role || ' cross-tenant ACL read');
      perform pg_temp.deny_signing_invitation(access_probe_sql, '42501', app_role || ' ACL insert');
      perform pg_temp.deny_signing_invitation(format('update %s set assignment_id = %L', invitations, actor),
        '42501', app_role || ' ACL update');
      perform pg_temp.deny_signing_invitation(format('delete from %s', invitations), '42501', app_role || ' ACL delete');
      set local row_security = on;
      set local role none;
    end loop;
  end loop;

  -- The table grants are scoped to this fixture block and isolate RLS for non-bypass roles.
  grant select, insert, update, delete on opencharter_private.signing_guest_invitations to anon, authenticated;
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin');
  foreach db_role in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
    execute format('set local role %I', db_role);
    perform pg_temp.assert_signing_invitation(row_security_active(invitations::regclass)
      and has_column_privilege(invitations, 'issuance_id', 'SELECT')
      and has_table_privilege(invitations, 'INSERT') and has_column_privilege(invitations, 'issuance_id', 'UPDATE')
      and has_table_privilege(invitations, 'DELETE'), db_role || ' temporary grants exercise non-bypass RLS');
    if db_role = 'authenticated' then
      perform pg_temp.assert_signing_invitation(opencharter_private.has_role(home, array['admin']), 'RLS admin control');
    end if;
    execute format('select count(*) from %s where company_id in (%L,%L)', invitations, home, away) into affected;
    perform pg_temp.assert_signing_invitation(affected = 0, db_role || ' RLS read');
    perform pg_temp.deny_signing_invitation(access_probe_sql, '42501', db_role || ' RLS insert');
    -- No target columns are read, so SELECT RLS cannot hide a broken write policy.
    execute format('update %s set issuance_id = null', invitations);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_invitation(affected = 0, db_role || ' RLS update');
    execute format('delete from %s', invitations);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_invitation(affected = 0, db_role || ' RLS delete');
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
    execute format('select count(*) from %s', invitations) into affected;
    perform pg_temp.assert_signing_invitation(affected = 0, db_role || ' RLS read with forged worker claim');
    set local row_security = off;
    perform pg_temp.deny_signing_invitation(format('select * from %s', invitations),
      '42501', db_role || ' row_security off cannot bypass RLS');
    set local row_security = on;
    set local role none;
  end loop;

  execute access_probe_sql;
  perform pg_temp.assert_signing_invitation((select count(*) = 7 and count(distinct issuance_id) = 7
    and count(*) filter (where company_id = away) = 1
    from opencharter_private.signing_guest_invitations where company_id in (home, away)),
    'owner can insert the denied row and read intact, distinct issuance IDs in both tenants');

  raise exception 'Roll back signing guest invitation fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$$;
