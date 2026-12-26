-- The database runner rolls back this suite and all its fixtures.
create function pg_temp.assert_signing_document(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing document storage assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_document(p_sql text, p_code text, p_case text, p_constraint text default null)
returns void language plpgsql as $$
declare
  failed_constraint text;
begin
  execute p_sql;
  raise exception 'Signing document storage unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name;
  if sqlstate <> p_code or (p_constraint is not null and failed_constraint is distinct from p_constraint) then
    raise exception 'Signing document storage assertion failed: % (expected %, got %)',
      p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.insert_signing_document(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.signing_envelope_documents
      (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
       document_slot, page_count, purpose, mode)
     values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row ->> 'company_id', p_row ->> 'envelope_id', p_row ->> 'review_revision_id',
    p_row ->> 'review_revision_number', p_row ->> 'document_id', p_row ->> 'document_version_id',
    p_row ->> 'document_slot', p_row ->> 'page_count', p_row ->> 'purpose', p_row ->> 'mode'
  );
$$;

create function pg_temp.insert_signing_document_grant(p_row jsonb, p_assignment uuid, p_access text)
returns text language sql as $$
  select format(
    'insert into opencharter_private.signing_envelope_document_grants
      (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
       assignment_id, mode, access)
     values (%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row ->> 'company_id', p_row ->> 'envelope_id', p_row ->> 'review_revision_id',
    p_row ->> 'review_revision_number', p_row ->> 'document_id', p_row ->> 'document_version_id',
    p_assignment, p_row ->> 'mode', p_access
  );
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  standard_envelope uuid := gen_random_uuid();
  other_envelope uuid := gen_random_uuid();
  sealed_envelope uuid := gen_random_uuid();
  send_envelope uuid := gen_random_uuid();
  sealed_send_envelope uuid := gen_random_uuid();
  standard_review uuid := gen_random_uuid();
  next_review uuid := gen_random_uuid();
  other_review uuid := gen_random_uuid();
  away_review uuid := gen_random_uuid();
  sealed_review uuid := gen_random_uuid();
  send_review uuid := gen_random_uuid();
  sealed_send_review uuid := gen_random_uuid();
  first_assignment uuid := gen_random_uuid();
  second_assignment uuid := gen_random_uuid();
  next_assignment uuid := gen_random_uuid();
  other_assignment uuid := gen_random_uuid();
  away_assignment uuid := gen_random_uuid();
  sealed_first_assignment uuid := gen_random_uuid();
  sealed_second_assignment uuid := gen_random_uuid();
  viewer_assignment uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  contact_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('A', 64));
  sealed_parameters jsonb := jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32));
  review_commitment bytea := decode(repeat('ab', 32), 'hex');
  first_document jsonb;
  second_document jsonb;
  next_document jsonb;
  other_document jsonb;
  away_document jsonb;
  sealed_document jsonb;
  sealed_second_document jsonb;
  send_document jsonb;
  document_probe jsonb;
  fixture jsonb;
  assignment uuid;
  test_case record;
  relation text;
  history_trigger text;
  owner_filter text;
  valid_document_insert text;
  valid_grant_insert text;
  valid_insert text;
  db_role text;
  app_role text;
  affected integer;
  anon_had_usage boolean := has_schema_privilege('anon', 'opencharter_private', 'USAGE');
  documents constant text := 'opencharter_private.signing_envelope_documents';
  grants constant text := 'opencharter_private.signing_envelope_document_grants';
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Document Company'), (away, 'Fictional Separate Document Company');
  insert into public.company_keys (company_id, wrapped_key)
  select id, key_wrap || '{"masterKeyVersion":1}'::jsonb from public.companies where id in (home, away);

  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values
    (home, standard_envelope, 'signing', 'standard', 1, key_wrap),
    (home, other_envelope, 'signing', 'standard', 1, key_wrap),
    (away, standard_envelope, 'signing', 'standard', 1, key_wrap),
    (home, sealed_envelope, 'signing', 'sealed', null, null),
    (home, send_envelope, 'secure-send', 'standard', 1, key_wrap),
    (home, sealed_send_envelope, 'secure-send', 'sealed', null, null);

  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  values
    (home, standard_envelope, standard_review, 1, 'standard', review_commitment, null, 'serial'),
    (home, standard_envelope, next_review, 2, 'standard', review_commitment, null, 'parallel'),
    (home, other_envelope, other_review, 1, 'standard', review_commitment, null, 'parallel'),
    (away, standard_envelope, away_review, 1, 'standard', review_commitment, null, 'parallel'),
    (home, sealed_envelope, sealed_review, 1, 'sealed', review_commitment, sealed_parameters, 'parallel'),
    (home, send_envelope, send_review, 1, 'standard', review_commitment, null, 'parallel'),
    (home, sealed_send_envelope, sealed_send_review, 1, 'sealed', review_commitment, sealed_parameters, 'parallel');

  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
     contact_version_id, purpose, mode, role, routing, serial_slot, wrapped_delivery_contact)
  select reviews.company_id, reviews.envelope_id, reviews.id, reviews.revision_number, recipient_input.assignment_id,
    gen_random_uuid(), gen_random_uuid(), envelope.purpose, reviews.mode,
    case envelope.purpose when 'signing' then 'signer' else 'viewer' end,
    reviews.recipient_routing, recipient_input.serial_slot, contact_wrap
  from (values
    (home, standard_envelope, standard_review, first_assignment, 1),
    (home, standard_envelope, standard_review, second_assignment, 2),
    (home, standard_envelope, next_review, next_assignment, null),
    (home, other_envelope, other_review, other_assignment, null),
    (away, standard_envelope, away_review, away_assignment, null),
    (home, sealed_envelope, sealed_review, sealed_first_assignment, null),
    (home, sealed_envelope, sealed_review, sealed_second_assignment, null),
    (home, send_envelope, send_review, viewer_assignment, null)
  ) as recipient_input(company_id, envelope_id, review_id, assignment_id, serial_slot)
  join opencharter_private.signing_envelope_reviews as reviews
    on (reviews.company_id, reviews.envelope_id, reviews.id) = (recipient_input.company_id, recipient_input.envelope_id, recipient_input.review_id)
  join opencharter_private.signing_envelopes as envelope
    on (envelope.company_id, envelope.id) = (reviews.company_id, reviews.envelope_id);

  first_document := jsonb_build_object(
    'company_id', home, 'envelope_id', standard_envelope, 'review_revision_id', standard_review,
    'review_revision_number', 1, 'document_id', gen_random_uuid(), 'document_version_id', gen_random_uuid(),
    'document_slot', 1, 'page_count', 1, 'purpose', 'signing', 'mode', 'standard');
  second_document := first_document || jsonb_build_object(
    'document_id', gen_random_uuid(), 'document_version_id', gen_random_uuid(), 'document_slot', 32, 'page_count', 10000);
  next_document := first_document || jsonb_build_object(
    'review_revision_id', next_review, 'review_revision_number', 2, 'document_version_id', gen_random_uuid());
  other_document := first_document || jsonb_build_object(
    'envelope_id', other_envelope, 'review_revision_id', other_review,
    'document_id', gen_random_uuid(), 'document_version_id', gen_random_uuid());
  away_document := first_document || jsonb_build_object(
    'company_id', away, 'review_revision_id', away_review,
    'document_id', gen_random_uuid(), 'document_version_id', gen_random_uuid());
  sealed_document := first_document || jsonb_build_object(
    'envelope_id', sealed_envelope, 'review_revision_id', sealed_review, 'mode', 'sealed',
    'document_id', gen_random_uuid(), 'document_version_id', gen_random_uuid());
  sealed_second_document := sealed_document || jsonb_build_object(
    'document_id', gen_random_uuid(), 'document_version_id', gen_random_uuid(), 'document_slot', 2);
  send_document := first_document || jsonb_build_object(
    'envelope_id', send_envelope, 'review_revision_id', send_review, 'purpose', 'secure-send',
    'document_id', gen_random_uuid(), 'document_version_id', gen_random_uuid());

  foreach fixture in array array[first_document, second_document, next_document, other_document, away_document,
    sealed_document, sealed_second_document, send_document]
  loop
    execute pg_temp.insert_signing_document(fixture);
  end loop;
  execute pg_temp.insert_signing_document_grant(first_document, first_assignment, 'preview-only');
  execute pg_temp.insert_signing_document_grant(second_document, second_assignment, 'preview-and-download');
  execute pg_temp.insert_signing_document_grant(other_document, other_assignment, 'preview-only');
  execute pg_temp.insert_signing_document_grant(away_document, away_assignment, 'preview-only');
  execute pg_temp.insert_signing_document_grant(send_document, viewer_assignment, 'preview-only');

  foreach fixture in array array[sealed_document, sealed_second_document] loop
    foreach assignment in array array[sealed_first_assignment, sealed_second_assignment] loop
      perform pg_temp.deny_signing_document(pg_temp.insert_signing_document_grant(fixture, assignment, 'preview-only'),
        '23514', 'sealed recipients need download rights on each granted document', 'signing_document_grants_sealed_access');
      execute pg_temp.insert_signing_document_grant(fixture, assignment, 'preview-and-download');
    end loop;
  end loop;

  perform pg_temp.assert_signing_document((select count(*) = 8
    from opencharter_private.signing_envelope_documents where company_id in (home, away)), 'owner reads both tenants');
  document_probe := first_document || jsonb_build_object(
    'document_id', gen_random_uuid(), 'document_version_id', gen_random_uuid(), 'document_slot', 31);
  valid_document_insert := pg_temp.insert_signing_document(document_probe);
  valid_grant_insert := pg_temp.insert_signing_document_grant(second_document, first_assignment, 'preview-only');

  for test_case in select * from (values
    (jsonb_build_object('document_id', first_document ->> 'document_id'), '23505', null, 'duplicate reviewed document ID'),
    ('{"document_slot":1}'::jsonb, '23505', 'signing_documents_slot_key', 'duplicate document slot'),
    ('{"document_slot":0}'::jsonb, '23514', null, 'document slot below range'),
    ('{"document_slot":33}'::jsonb, '23514', null, 'document slot above range'),
    ('{"page_count":0}'::jsonb, '23514', null, 'page count below range'),
    ('{"page_count":10001}'::jsonb, '23514', null, 'page count above range'),
    ('{"document_version_id":null}'::jsonb, '23502', null, 'source version is required'),
    (jsonb_build_object('company_id', away), '23503', 'signing_documents_review_fkey', 'cross-tenant review'),
    (jsonb_build_object('envelope_id', other_envelope), '23503', 'signing_documents_review_fkey', 'cross-envelope review'),
    ('{"review_revision_number":2}'::jsonb, '23503', 'signing_documents_review_fkey', 'substituted review number'),
    (jsonb_build_object('review_revision_id', next_review), '23503', 'signing_documents_review_fkey', 'substituted review GUID'),
    ('{"purpose":"secure-send"}'::jsonb, '23503', 'signing_documents_envelope_fkey', 'substituted envelope purpose'),
    ('{"mode":"sealed"}'::jsonb, '23503', 'signing_documents_envelope_fkey', 'substituted envelope mode'),
    (jsonb_build_object('envelope_id', sealed_send_envelope, 'review_revision_id', sealed_send_review,
      'purpose', 'secure-send', 'mode', 'sealed'), '23514', 'signing_documents_sealed_purpose', 'sealed secure send')
  ) as cases(patch, code, failed_constraint, label) loop
    perform pg_temp.deny_signing_document(pg_temp.insert_signing_document(document_probe || test_case.patch),
      test_case.code, test_case.label, test_case.failed_constraint);
  end loop;

  perform pg_temp.deny_signing_document(pg_temp.insert_signing_document_grant(first_document, first_assignment, 'preview-and-download'),
    '23505', 'the same recipient and document cannot grant a second access scope');
  perform pg_temp.deny_signing_document(pg_temp.insert_signing_document_grant(second_document, first_assignment, 'download-only'),
    '23514', 'unknown access type');
  perform pg_temp.deny_signing_document(pg_temp.insert_signing_document_grant(second_document, first_assignment, null),
    '23502', 'access scope is required');

  for test_case in select * from (values
    (second_document || jsonb_build_object('document_id', gen_random_uuid()), first_assignment, 'unknown document'),
    (first_document || jsonb_build_object('document_version_id', next_document ->> 'document_version_id'),
      second_assignment, 'source version from a later review'),
    (second_document || '{"review_revision_number":2}'::jsonb, first_assignment, 'wrong review number'),
    (first_document || jsonb_build_object('review_revision_id', next_review, 'review_revision_number', 2),
      next_assignment, 'document version from a historical review with the same document ID'),
    (second_document || jsonb_build_object('company_id', away, 'review_revision_id', away_review),
      away_assignment, 'cross-tenant document'),
    (second_document || jsonb_build_object('envelope_id', other_envelope, 'review_revision_id', other_review),
      other_assignment, 'cross-envelope document'),
    (second_document || '{"mode":"sealed"}'::jsonb, first_assignment, 'substituted grant mode')
  ) as cases(document_row, recipient, label) loop
    perform pg_temp.deny_signing_document(
      pg_temp.insert_signing_document_grant(test_case.document_row, test_case.recipient, 'preview-and-download'),
      '23503', test_case.label, 'signing_document_grants_document_fkey');
  end loop;

  for test_case in select * from (values
    (gen_random_uuid(), 'unknown assignment'), (next_assignment, 'assignment from another revision'),
    (other_assignment, 'assignment from another envelope'), (away_assignment, 'assignment from another tenant'),
    (viewer_assignment, 'viewer from a different envelope purpose')
  ) as cases(recipient, label) loop
    perform pg_temp.deny_signing_document(
      pg_temp.insert_signing_document_grant(second_document, test_case.recipient, 'preview-only'),
      '23503', test_case.label, 'signing_document_grants_recipient_fkey');
  end loop;

  -- Insert this pair after testing that its historical source version cannot be substituted.
  execute pg_temp.insert_signing_document_grant(next_document, next_assignment, 'preview-and-download');
  perform pg_temp.assert_signing_document((select count(*) = 10
    from opencharter_private.signing_envelope_document_grants where company_id in (home, away)),
    'owner reads narrower standard grants, full sealed grants and standard viewer access');

  -- Both relations contain home and away rows before changing roles in any security test.
  owner_filter := format(' where company_id = %L and envelope_id = %L and review_revision_id = %L and document_id = %L',
    home, standard_envelope, standard_review, first_document ->> 'document_id');
  foreach relation in array array[documents, grants] loop
    history_trigger := case when relation = documents then 'signing_documents_keep_history'
      else 'signing_document_grants_keep_history' end;
    perform pg_temp.deny_signing_document(format('update %s set document_id = %L%s', relation, actor, owner_filter),
      '55000', relation || ' owner cannot update history');
    perform pg_temp.deny_signing_document(format('delete from %s%s', relation, owner_filter),
      '55000', relation || ' owner cannot delete history');

    -- Verify the unconditional BEFORE triggers and their shared rejection function in the catalog.
    perform pg_temp.assert_signing_document((select count(*) = 2 from pg_catalog.pg_trigger
      where tgrelid = relation::regclass
        and ((tgname = history_trigger and tgtype = 1 + 2 + 8 + 16)
          or (tgname = history_trigger || '_on_truncate' and tgtype = 2 + 32))
        and tgenabled = 'O' and not tgisinternal and tgqual is null and tgnargs = 0
        and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
      relation || ' enabled row mutation and statement truncation guards');

    foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      perform pg_temp.assert_signing_document(not has_table_privilege(db_role, relation,
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'), relation || ' ' || db_role || ' table ACL');
      perform pg_temp.assert_signing_document(not has_any_column_privilege(db_role, relation,
        'SELECT, INSERT, UPDATE, REFERENCES'), relation || ' ' || db_role || ' column ACL');
    end loop;
  end loop;

  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);
  if not anon_had_usage then
    grant usage on schema opencharter_private to anon;
  end if;

  foreach db_role in array array['anon', 'service_role', 'authenticated'] loop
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
        perform pg_temp.assert_signing_document(
          exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' tenant visibility control');
        perform pg_temp.assert_signing_document(opencharter_private.has_role(home, array[app_role]) =
          (app_role <> 'nonmember'), app_role || ' membership role control');
      end if;
      set local row_security = off;
      foreach relation in array array[documents, grants] loop
        valid_insert := case when relation = documents then valid_document_insert else valid_grant_insert end;
        perform pg_temp.deny_signing_document(format('select * from %s where company_id = %L', relation, home),
          '42501', app_role || ' same-tenant ACL read');
        perform pg_temp.deny_signing_document(format('select * from %s where company_id = %L', relation, away),
          '42501', app_role || ' cross-tenant ACL read');
        perform pg_temp.deny_signing_document(valid_insert, '42501', app_role || ' ACL insert');
        perform pg_temp.deny_signing_document(format('update %s set document_id = %L', relation, actor),
          '42501', app_role || ' ACL update');
        perform pg_temp.deny_signing_document(format('delete from %s', relation), '42501', app_role || ' ACL delete');
      end loop;
      set local row_security = on;
      reset role;
    end loop;
  end loop;

  -- Temporary table grants isolate RLS from ACLs for each non-bypass role.
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin');
  grant select, insert, update, delete on opencharter_private.signing_envelope_documents,
    opencharter_private.signing_envelope_document_grants to anon, authenticated;
  foreach db_role in array array['anon', 'authenticated'] loop
    execute format('set local role %I', db_role);
    foreach relation in array array[documents, grants] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
      if db_role = 'authenticated' then
        perform pg_temp.assert_signing_document(opencharter_private.has_role(home, array['admin']),
          'admin membership control for the independent policies');
      end if;
      valid_insert := case when relation = documents then valid_document_insert else valid_grant_insert end;
      execute format('select count(*) from %s where company_id in (%L,%L)', relation, home, away) into affected;
      perform pg_temp.assert_signing_document(affected = 0, db_role || ' RLS read');
      perform pg_temp.deny_signing_document(valid_insert, '42501', db_role || ' RLS insert');

      -- These writes read no target columns, so SELECT RLS cannot mask a write policy failure.
      execute format('update %s set document_id = %L', relation, actor);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_document(affected = 0, db_role || ' RLS update');
      execute format('delete from %s', relation);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_document(affected = 0, db_role || ' RLS delete');

      perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
      execute format('select count(*) from %s', relation) into affected;
      perform pg_temp.assert_signing_document(affected = 0, db_role || ' RLS read with forged worker claim');
      set local row_security = off;
      perform pg_temp.deny_signing_document(format('select * from %s', relation), '42501',
        db_role || ' row_security off cannot bypass RLS');
      set local row_security = on;
    end loop;
    reset role;
  end loop;

  revoke select, insert, update, delete on opencharter_private.signing_envelope_documents,
    opencharter_private.signing_envelope_document_grants from anon, authenticated;
  if not anon_had_usage then
    revoke usage on schema opencharter_private from anon;
  end if;
  perform set_config('request.jwt.claims', '', true);

  execute valid_document_insert;
  execute valid_grant_insert;
  perform pg_temp.assert_signing_document((select count(*) = 9
    from opencharter_private.signing_envelope_documents where company_id in (home, away)),
    'owner inserts the document denied to all tested roles and reads the fixtures');
  perform pg_temp.assert_signing_document((select count(*) = 11
    from opencharter_private.signing_envelope_document_grants where company_id in (home, away)),
    'owner inserts the grant denied to all tested roles and reads the fixtures');

  -- Roll back this block before the runner loads the other signing suites in the same transaction.
  raise exception 'Roll back reviewed document fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$$;
