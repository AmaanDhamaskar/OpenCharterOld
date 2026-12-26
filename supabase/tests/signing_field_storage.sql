-- The database runner rolls back this suite and all its fixtures.
create function pg_temp.assert_signing_field(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing field storage assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_field(p_sql text, p_code text, p_case text, p_constraint text default null)
returns void language plpgsql as $$
declare
  failed_constraint text;
begin
  execute p_sql;
  raise exception 'Signing field storage unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name;
  if sqlstate <> p_code or (p_constraint is not null and failed_constraint is distinct from p_constraint) then
    raise exception 'Signing field storage assertion failed: % (expected %, got %)',
      p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.insert_signing_field(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.signing_envelope_fields
      (company_id, envelope_id, review_revision_id, review_revision_number, field_id, field_slot, assignment_id,
       document_id, document_version_id, mode, recipient_role, kind, page_count, page_number, x, y, width, height)
     values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row ->> 'company_id', p_row ->> 'envelope_id', p_row ->> 'review_revision_id',
    p_row ->> 'review_revision_number', p_row ->> 'field_id', p_row ->> 'field_slot', p_row ->> 'assignment_id',
    p_row ->> 'document_id', p_row ->> 'document_version_id', p_row ->> 'mode', p_row ->> 'recipient_role',
    p_row ->> 'kind', p_row ->> 'page_count', p_row ->> 'page_number', p_row ->> 'x', p_row ->> 'y',
    p_row ->> 'width', p_row ->> 'height'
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
  standard_review uuid := gen_random_uuid();
  next_review uuid := gen_random_uuid();
  other_review uuid := gen_random_uuid();
  away_review uuid := gen_random_uuid();
  sealed_review uuid := gen_random_uuid();
  send_review uuid := gen_random_uuid();
  first_director uuid := gen_random_uuid();
  second_director uuid := gen_random_uuid();
  next_assignment uuid := gen_random_uuid();
  other_assignment uuid := gen_random_uuid();
  away_assignment uuid := gen_random_uuid();
  sealed_assignment uuid := gen_random_uuid();
  viewer_assignment uuid := gen_random_uuid();
  first_document uuid := gen_random_uuid();
  second_document uuid := gen_random_uuid();
  first_version uuid := gen_random_uuid();
  second_version uuid := gen_random_uuid();
  next_version uuid := gen_random_uuid();
  first_field_id uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  contact_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('A', 64));
  sealed_parameters jsonb := jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32));
  review_commitment bytea := decode(repeat('ab', 32), 'hex');
  first_field jsonb;
  second_field jsonb;
  secure_send_field jsonb;
  probe jsonb;
  fixture jsonb;
  test_case record;
  owner_filter text;
  valid_insert text;
  db_role text;
  app_role text;
  affected integer;
  anon_had_usage boolean := has_schema_privilege('anon', 'opencharter_private', 'USAGE');
  fields constant text := 'opencharter_private.signing_envelope_fields';
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Field Company'), (away, 'Fictional Separate Field Company');
  insert into public.company_keys (company_id, wrapped_key)
  select id, key_wrap || '{"masterKeyVersion":1}'::jsonb from public.companies where id in (home, away);

  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values
    (home, standard_envelope, 'signing', 'standard', 1, key_wrap),
    (home, other_envelope, 'signing', 'standard', 1, key_wrap),
    (away, standard_envelope, 'signing', 'standard', 1, key_wrap),
    (home, sealed_envelope, 'signing', 'sealed', null, null),
    (home, send_envelope, 'secure-send', 'standard', 1, key_wrap);

  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  values
    (home, standard_envelope, standard_review, 1, 'standard', review_commitment, null, 'serial'),
    (home, standard_envelope, next_review, 2, 'standard', review_commitment, null, 'parallel'),
    (home, other_envelope, other_review, 1, 'standard', review_commitment, null, 'parallel'),
    (away, standard_envelope, away_review, 1, 'standard', review_commitment, null, 'parallel'),
    (home, sealed_envelope, sealed_review, 1, 'sealed', review_commitment, sealed_parameters, 'parallel'),
    (home, send_envelope, send_review, 1, 'standard', review_commitment, null, 'parallel');

  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
     contact_version_id, purpose, mode, role, routing, serial_slot, wrapped_delivery_contact)
  select reviews.company_id, reviews.envelope_id, reviews.id, reviews.revision_number, recipients.assignment_id,
    gen_random_uuid(), gen_random_uuid(), envelope.purpose, reviews.mode,
    case envelope.purpose when 'signing' then 'signer' else 'viewer' end,
    reviews.recipient_routing, recipients.serial_slot, contact_wrap
  from (values
    (home, standard_envelope, standard_review, first_director, 1),
    (home, standard_envelope, standard_review, second_director, 2),
    (home, standard_envelope, next_review, next_assignment, null),
    (home, other_envelope, other_review, other_assignment, null),
    (away, standard_envelope, away_review, away_assignment, null),
    (home, sealed_envelope, sealed_review, sealed_assignment, null),
    (home, send_envelope, send_review, viewer_assignment, null)
  ) as recipients(company_id, envelope_id, review_id, assignment_id, serial_slot)
  join opencharter_private.signing_envelope_reviews as reviews
    on (reviews.company_id, reviews.envelope_id, reviews.id) = (recipients.company_id, recipients.envelope_id, recipients.review_id)
  join opencharter_private.signing_envelopes as envelope
    on (envelope.company_id, envelope.id) = (reviews.company_id, reviews.envelope_id);

  insert into opencharter_private.signing_envelope_documents
    (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
     document_slot, page_count, purpose, mode)
  select reviews.company_id, reviews.envelope_id, reviews.id, reviews.revision_number,
    documents.document_id, documents.version_id, documents.slot, documents.pages, envelope.purpose, reviews.mode
  from (values
    (home, standard_envelope, standard_review, first_document, first_version, 1, 2),
    (home, standard_envelope, standard_review, second_document, second_version, 2, 10000),
    (home, standard_envelope, next_review, first_document, next_version, 1, 2),
    (home, other_envelope, other_review, first_document, first_version, 1, 2),
    (away, standard_envelope, away_review, first_document, first_version, 1, 2),
    (home, sealed_envelope, sealed_review, first_document, first_version, 1, 2),
    (home, send_envelope, send_review, first_document, first_version, 1, 2)
  ) as documents(company_id, envelope_id, review_id, document_id, version_id, slot, pages)
  join opencharter_private.signing_envelope_reviews as reviews
    on (reviews.company_id, reviews.envelope_id, reviews.id) = (documents.company_id, documents.envelope_id, documents.review_id)
  join opencharter_private.signing_envelopes as envelope
    on (envelope.company_id, envelope.id) = (reviews.company_id, reviews.envelope_id);

  insert into opencharter_private.signing_envelope_document_grants
    (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
     assignment_id, mode, access)
  select documents.company_id, documents.envelope_id, documents.review_revision_id, documents.review_revision_number,
    documents.document_id, documents.document_version_id, recipients.assignment_id, documents.mode,
    case when documents.mode = 'sealed' or recipients.assignment_id = second_director then 'preview-and-download'
      else 'preview-only' end
  from opencharter_private.signing_envelope_documents as documents
  join opencharter_private.signing_envelope_recipients as recipients using (company_id, envelope_id, review_revision_id)
  where documents.company_id in (home, away)
    and (documents.review_revision_id <> standard_review
      or (recipients.assignment_id, documents.document_id) in
        ((first_director, first_document), (second_director, second_document)));

  first_field := jsonb_build_object(
    'company_id', home, 'envelope_id', standard_envelope, 'review_revision_id', standard_review,
    'review_revision_number', 1, 'assignment_id', first_director, 'document_id', first_document,
    'document_version_id', first_version, 'mode', 'standard', 'recipient_role', 'signer',
    'field_id', first_field_id, 'field_slot', 1, 'kind', 'signature', 'page_count', 2, 'page_number', 1,
    'x', 0, 'y', 0, 'width', 200, 'height', 200);
  second_field := first_field || jsonb_build_object(
    'assignment_id', second_director, 'document_id', second_document, 'document_version_id', second_version,
    'field_id', gen_random_uuid(), 'field_slot', 2, 'page_count', 10000, 'page_number', 10000, 'x', 9800, 'y', 9800);
  secure_send_field := first_field || jsonb_build_object(
    'envelope_id', send_envelope, 'review_revision_id', send_review, 'assignment_id', viewer_assignment);
  probe := first_field || jsonb_build_object('field_id', gen_random_uuid(), 'field_slot', 7, 'page_number', 2);
  valid_insert := pg_temp.insert_signing_field(probe);

  foreach fixture in array array[
    first_field, second_field,
    first_field || jsonb_build_object('field_id', gen_random_uuid(), 'field_slot', 3, 'kind', 'initials', 'x', 200),
    first_field || jsonb_build_object('field_id', gen_random_uuid(), 'field_slot', 4, 'kind', 'date', 'x', 400),
    second_field || jsonb_build_object('field_id', gen_random_uuid(), 'field_slot', 5, 'kind', 'text', 'x', 9600),
    second_field || jsonb_build_object('field_id', gen_random_uuid(), 'field_slot', 1024, 'kind', 'checkbox', 'x', 9400),
    first_field || jsonb_build_object('review_revision_id', next_review, 'review_revision_number', 2,
      'assignment_id', next_assignment, 'document_version_id', next_version),
    first_field || jsonb_build_object('company_id', away, 'review_revision_id', away_review, 'assignment_id', away_assignment),
    first_field || jsonb_build_object('envelope_id', other_envelope, 'review_revision_id', other_review,
      'assignment_id', other_assignment),
    first_field || jsonb_build_object('envelope_id', sealed_envelope, 'review_revision_id', sealed_review,
      'assignment_id', sealed_assignment, 'mode', 'sealed')
  ] loop
    execute pg_temp.insert_signing_field(fixture);
  end loop;

  perform pg_temp.assert_signing_field((select count(*) = 6 and count(distinct kind) = 5
    and count(distinct assignment_id) filter (where kind = 'signature') = 2
    and count(distinct document_id) filter (where kind = 'signature') = 2
    from opencharter_private.signing_envelope_fields
    where company_id = home and envelope_id = standard_envelope and review_revision_id = standard_review),
    'owner reads all five kinds across two directors and two granted PDFs');
  perform pg_temp.assert_signing_field((select count(*) = 10
    from opencharter_private.signing_envelope_fields where company_id in (home, away)),
    'owner reads fields across tenants, modes, envelopes and reviews');

  for test_case in select * from (values
    (jsonb_build_object('field_id', first_field_id), '23505', 'signing_fields_pkey', 'duplicate field ID'),
    ('{"field_slot":1}'::jsonb, '23505', 'signing_fields_slot_key', 'duplicate field slot'),
    ('{"page_number":1}'::jsonb, '23505', 'signing_fields_placement_key', 'duplicate definition with new identity and slot'),
    ('{"field_slot":0}'::jsonb, '23514', 'signing_fields_slot_range', 'field slot below range'),
    ('{"field_slot":1025}'::jsonb, '23514', 'signing_fields_slot_range', 'field slot above range'),
    ('{"kind":"stamp"}'::jsonb, '23514', 'signing_fields_kind', 'invalid field kind'),
    ('{"kind":"Signature"}'::jsonb, '23514', 'signing_fields_kind', 'case-sensitive field kinds'),
    ('{"page_number":0}'::jsonb, '23514', 'signing_fields_page', 'page below range'),
    ('{"page_number":3}'::jsonb, '23514', 'signing_fields_page', 'page beyond exact document'),
    ('{"page_count":3,"page_number":3}'::jsonb, '23503', 'signing_fields_document_fkey', 'forged page count'),
    ('{"x":-1}'::jsonb, '23514', 'signing_fields_rectangle', 'negative horizontal origin'),
    ('{"y":-1}'::jsonb, '23514', 'signing_fields_rectangle', 'negative vertical origin'),
    ('{"width":0}'::jsonb, '23514', 'signing_fields_rectangle', 'zero width'),
    ('{"height":-1}'::jsonb, '23514', 'signing_fields_rectangle', 'negative height'),
    ('{"x":9801}'::jsonb, '23514', 'signing_fields_rectangle', 'right edge outside page'),
    ('{"y":9801}'::jsonb, '23514', 'signing_fields_rectangle', 'bottom edge outside page'),
    ('{"x":32767,"width":32767}'::jsonb, '23514', 'signing_fields_rectangle', 'large horizontal sum is safely rejected'),
    ('{"recipient_role":"viewer"}'::jsonb, '23514', 'signing_fields_signer_role', 'viewer role rejected'),
    ('{"mode":"sealed"}'::jsonb, '23503', 'signing_fields_document_fkey', 'wrong envelope mode'),
    ('{"review_revision_number":2}'::jsonb, '23503', 'signing_fields_document_fkey', 'wrong review number'),
    ('{"document_version_id":null}'::jsonb, '23502', null, 'source version required'),
    (jsonb_build_object('document_version_id', next_version),
      '23503', 'signing_fields_document_fkey', 'source version from another review'),
    (jsonb_build_object('review_revision_id', next_review, 'review_revision_number', 2, 'assignment_id', next_assignment),
      '23503', 'signing_fields_document_fkey', 'historical version in next review despite same document ID'),
    (jsonb_build_object('assignment_id', second_director),
      '23503', 'signing_fields_grant_fkey', 'existing signer lacks a grant on this document'),
    (jsonb_build_object('document_id', second_document, 'document_version_id', second_version, 'page_count', 10000),
      '23503', 'signing_fields_grant_fkey', 'first director cannot fill a field on the other director''s PDF'),
    (jsonb_build_object('assignment_id', next_assignment), '23503', null, 'signer from another review'),
    (jsonb_build_object('assignment_id', other_assignment), '23503', null, 'signer from another envelope'),
    (jsonb_build_object('assignment_id', away_assignment), '23503', null, 'signer from another company'),
    (jsonb_build_object('company_id', away), '23503', null, 'cross-tenant scope'),
    (jsonb_build_object('envelope_id', other_envelope), '23503', null, 'cross-envelope scope')
  ) as cases(patch, code, failed_constraint, label) loop
    perform pg_temp.deny_signing_field(pg_temp.insert_signing_field(probe || test_case.patch),
      test_case.code, test_case.label, test_case.failed_constraint);
  end loop;

  perform pg_temp.deny_signing_field(pg_temp.insert_signing_field(secure_send_field),
    '23503', 'secure-send viewer grant does not confer the signer role', 'signing_fields_recipient_fkey');
  perform pg_temp.deny_signing_field(pg_temp.insert_signing_field(secure_send_field || '{"recipient_role":"viewer"}'::jsonb),
    '23514', 'a field cannot declare the actual viewer role even with a grant', 'signing_fields_signer_role');

  owner_filter := format(' where company_id = %L and envelope_id = %L and review_revision_id = %L and field_id = %L',
    home, standard_envelope, standard_review, first_field_id);
  perform pg_temp.deny_signing_field(format('update %s set x = 0%s', fields, owner_filter),
    '55000', 'owner cannot update field history even with the existing value');
  perform pg_temp.deny_signing_field(format('delete from %s%s', fields, owner_filter), '55000', 'owner cannot delete field history');

  perform pg_temp.assert_signing_field((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = fields::regclass
      and ((tgname = 'signing_fields_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_fields_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'O' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'enabled unconditional row mutation and statement truncation guards');

  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_field(not has_table_privilege(db_role, fields,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'), db_role || ' table ACL');
    perform pg_temp.assert_signing_field(not has_any_column_privilege(db_role, fields,
      'SELECT, INSERT, UPDATE, REFERENCES'), db_role || ' column ACL');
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
        perform pg_temp.assert_signing_field(
          exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' tenant visibility control');
        perform pg_temp.assert_signing_field(opencharter_private.has_role(home, array[app_role]) =
          (app_role <> 'nonmember'), app_role || ' membership role control');
      end if;
      set local row_security = off;
      perform pg_temp.deny_signing_field(format('select * from %s where company_id = %L', fields, home),
        '42501', app_role || ' same-tenant ACL read');
      perform pg_temp.deny_signing_field(format('select * from %s where company_id = %L', fields, away),
        '42501', app_role || ' cross-tenant ACL read');
      perform pg_temp.deny_signing_field(valid_insert, '42501', app_role || ' ACL insert');
      perform pg_temp.deny_signing_field(format('update %s set x = 0', fields), '42501', app_role || ' ACL update');
      perform pg_temp.deny_signing_field(format('delete from %s', fields), '42501', app_role || ' ACL delete');
      set local row_security = on;
      reset role;
    end loop;
  end loop;

  -- Give only the non-bypass roles temporary table ACLs to exercise RLS independently.
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin');
  grant select, insert, update, delete on opencharter_private.signing_envelope_fields to anon, authenticated;
  foreach db_role in array array['anon', 'authenticated'] loop
    execute format('set local role %I', db_role);
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
    if db_role = 'authenticated' then
      perform pg_temp.assert_signing_field(opencharter_private.has_role(home, array['admin']),
        'admin membership control for the independent policies');
    end if;
    execute format('select count(*) from %s where company_id in (%L,%L)', fields, home, away) into affected;
    perform pg_temp.assert_signing_field(affected = 0, db_role || ' RLS read');
    perform pg_temp.deny_signing_field(valid_insert, '42501', db_role || ' RLS insert');

    -- Read no target columns so the SELECT policy cannot mask a write policy failure.
    execute format('update %s set x = 0', fields);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_field(affected = 0, db_role || ' RLS update');
    execute format('delete from %s', fields);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_field(affected = 0, db_role || ' RLS delete');

    perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
    execute format('select count(*) from %s', fields) into affected;
    perform pg_temp.assert_signing_field(affected = 0, db_role || ' RLS read with forged worker claim');
    set local row_security = off;
    perform pg_temp.deny_signing_field(format('select * from %s', fields), '42501', db_role || ' row_security off cannot bypass RLS');
    set local row_security = on;
    reset role;
  end loop;

  revoke select, insert, update, delete on opencharter_private.signing_envelope_fields from anon, authenticated;
  if not anon_had_usage then
    revoke usage on schema opencharter_private from anon;
  end if;
  perform set_config('request.jwt.claims', '', true);

  execute valid_insert;
  perform pg_temp.assert_signing_field((select count(*) = 11
    from opencharter_private.signing_envelope_fields where company_id in (home, away)),
    'owner inserts the same field denied to other roles and reads the fixtures');

  -- Roll back fixtures and grants before other signing suites in the runner's transaction.
  raise exception 'Roll back reviewed field fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$$;
