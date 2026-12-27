-- The fixture block rolls back independently of the surrounding suite.
create function pg_temp.assert_signing_address(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing address evidence assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_address(
  p_sql text, p_code text, p_case text, p_constraint text default null, p_message_prefix text default null
)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
begin
  execute p_sql;
  raise exception 'Signing address evidence unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text;
  if sqlstate <> p_code
    or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix)) then
    raise exception 'Signing address evidence assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.signing_address_insert(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.signing_address_evidence
       (company_id, envelope_id, review_revision_id, mode, assignment_id, event_sequence, evidence_id, wrapped_address)
     values (%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row ->> 'company_id', p_row ->> 'envelope_id', p_row ->> 'review_revision_id', p_row ->> 'mode',
    p_row ->> 'assignment_id', p_row ->> 'event_sequence', p_row ->> 'evidence_id', (p_row -> 'wrapped_address')::text
  );
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  envelope uuid := gen_random_uuid();
  other_envelope uuid := gen_random_uuid();
  sealed_envelope uuid := gen_random_uuid();
  viewer_envelope uuid := gen_random_uuid();
  review uuid := gen_random_uuid();
  later_review uuid := gen_random_uuid();
  assignment uuid := gen_random_uuid();
  other_assignment uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  evidence uuid := gen_random_uuid();
  ambiguous_evidence uuid := gen_random_uuid();
  later_evidence uuid := gen_random_uuid();
  away_evidence uuid := gen_random_uuid();
  sealed_evidence uuid := gen_random_uuid();
  viewer_evidence uuid := gen_random_uuid();
  rollback_evidence uuid := gen_random_uuid();
  commitment bytea := decode(repeat('ab', 32), 'hex');
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  address_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('D', 112));
  max_address_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('E', 512));
  sealed_parameters jsonb := jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32));
  address_table constant text := 'opencharter_private.signing_address_evidence';
  event_fk constant text := 'signing_address_evidence_event_fkey';
  envelope_fk constant text := 'signing_address_evidence_envelope_fkey';
  format_check constant text := 'signing_address_evidence_wrapper';
  ambiguity_check constant text := 'signing_address_evidence_unambiguous_event';
  receipt record;
  fixture record;
  probe jsonb;
  role_probe text;
  history_filter text;
  prior_digest bytea;
  db_role text;
  app_role text;
  affected integer;
  rls_phase boolean;
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Evidence Company'), (away, 'Fictional Separate Evidence Company');
  insert into public.company_keys (company_id, wrapped_key)
  values (home, key_wrap || '{"masterKeyVersion":1}'::jsonb), (away, key_wrap || '{"masterKeyVersion":1}'::jsonb);

  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values
    (home, envelope, 'signing', 'standard', 1, key_wrap),
    (away, envelope, 'signing', 'standard', 1, key_wrap),
    (home, other_envelope, 'signing', 'standard', 1, key_wrap),
    (home, sealed_envelope, 'signing', 'sealed', null, null),
    (home, viewer_envelope, 'secure-send', 'standard', 1, key_wrap);

  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  select e.company_id, e.id, f.review_id, f.revision, e.mode, commitment,
    case e.mode when 'sealed' then sealed_parameters end, 'parallel'
  from (values (home, envelope, review, 1), (away, envelope, review, 1),
    (home, other_envelope, review, 1), (home, sealed_envelope, review, 1),
    (home, viewer_envelope, review, 1), (home, envelope, later_review, 2))
      as f(company_id, envelope_id, review_id, revision)
  join opencharter_private.signing_envelopes e on (e.company_id, e.id) = (f.company_id, f.envelope_id);

  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
     contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
  select r.company_id, r.envelope_id, r.id, r.revision_number, assignment,
    gen_random_uuid(), gen_random_uuid(), e.purpose, r.mode,
    case e.purpose when 'signing' then 'signer' else 'viewer' end, r.recipient_routing, address_wrap
  from opencharter_private.signing_envelope_reviews r
  join opencharter_private.signing_envelopes e on (r.company_id, r.envelope_id) = (e.company_id, e.id)
  where r.company_id in (home, away);

  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
     contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
  values (home, envelope, review, 1, other_assignment, gen_random_uuid(), gen_random_uuid(),
    'signing', 'standard', 'signer', 'parallel', address_wrap);

  for fixture in select * from (values
    (home, envelope, review, 'signed', 'recipient', ambiguous_evidence, 1),
    (home, envelope, review, 'consented', 'recipient', evidence, 2),
    (home, envelope, review, 'signed', 'service', evidence, 3),
    (home, envelope, later_review, 'signed', 'recipient', later_evidence, 4),
    (home, envelope, review, 'signed', 'recipient', ambiguous_evidence, 5),
    (home, envelope, review, 'signed', 'recipient', evidence, 6),
    (home, other_envelope, review, 'signed', 'recipient', evidence, 1),
    (away, envelope, review, 'signed', 'recipient', away_evidence, 1),
    (away, envelope, review, 'signed', 'recipient', evidence, 2),
    (home, sealed_envelope, review, 'signed', 'recipient', sealed_evidence, 1),
    (home, viewer_envelope, review, 'signed', 'recipient', viewer_evidence, 1)
  ) as f(company_id, envelope_id, review_id, event_type, principal_kind, evidence_id, expected_sequence)
  loop
    select * into strict receipt from opencharter_private.append_signing_event(
      fixture.company_id, fixture.envelope_id, fixture.review_id, fixture.event_type,
      fixture.principal_kind, assignment, commitment, fixture.evidence_id);
    perform pg_temp.assert_signing_address(receipt.event_count = fixture.expected_sequence,
      'journal append retains its existing contract');
  end loop;

  probe := jsonb_build_object('company_id', home, 'envelope_id', envelope, 'review_revision_id', review,
    'mode', 'standard', 'assignment_id', assignment, 'event_sequence', 6,
    'evidence_id', evidence, 'wrapped_address', address_wrap);

  -- Both events share the exact T15 context, so neither can claim a projection.
  -- Try the later event first while no projection has used the evidence GUID.
  perform pg_temp.deny_signing_address(pg_temp.signing_address_insert(probe ||
    jsonb_build_object('event_sequence', 5, 'evidence_id', ambiguous_evidence)),
    '23514', 'later event cannot claim the ambiguous evidence first', ambiguity_check);
  perform pg_temp.deny_signing_address(pg_temp.signing_address_insert(probe ||
    jsonb_build_object('event_sequence', 1, 'evidence_id', ambiguous_evidence)),
    '23514', 'earlier event also cannot claim the ambiguous evidence', ambiguity_check);
  perform pg_temp.assert_signing_address(not exists (
    select 1 from opencharter_private.signing_address_evidence
    where company_id = home and evidence_id = ambiguous_evidence), 'no ambiguous projection is recorded');

  for fixture in select * from (values
    ('tenant', jsonb_build_object('company_id', away), event_fk),
    ('envelope', jsonb_build_object('envelope_id', other_envelope), event_fk),
    ('review', jsonb_build_object('review_revision_id', later_review), event_fk),
    ('mode', '{"mode":"sealed"}'::jsonb, envelope_fk),
    ('sequence', '{"event_sequence":0}'::jsonb, event_fk),
    ('non-signature event', '{"event_sequence":2}'::jsonb, event_fk),
    ('non-recipient principal', '{"event_sequence":3}'::jsonb, event_fk),
    ('other signer in same review', jsonb_build_object('assignment_id', other_assignment), event_fk),
    ('resource ID', jsonb_build_object('evidence_id', gen_random_uuid()), event_fk),
    ('viewer assignment', jsonb_build_object('envelope_id', viewer_envelope, 'event_sequence', 1,
      'evidence_id', viewer_evidence), envelope_fk)
  ) as f(label, difference, constraint_id)
  loop
    perform pg_temp.deny_signing_address(pg_temp.signing_address_insert(probe || fixture.difference),
      '23503', fixture.label, fixture.constraint_id);
  end loop;

  for fixture in select * from (values
    ('null wrapper', 'null'::jsonb),
    ('non-object wrapper', jsonb_build_array(address_wrap)),
    ('extra field', address_wrap || '{"addressSource":"unavailable"}'::jsonb),
    ('missing version', address_wrap - 'formatVersion'),
    ('missing nonce', address_wrap - 'nonce'),
    ('missing ciphertext', address_wrap - 'ciphertext'),
    ('missing tag', address_wrap - 'tag'),
    ('string version', address_wrap || '{"formatVersion":"1"}'::jsonb),
    ('unknown version', address_wrap || '{"formatVersion":2}'::jsonb),
    ('non-string ciphertext', address_wrap || '{"ciphertext":1234}'::jsonb),
    ('nonce length', address_wrap || jsonb_build_object('nonce', repeat('A', 15))),
    ('nonce alphabet', address_wrap || jsonb_build_object('nonce', repeat('A', 15) || '+')),
    ('tag length', address_wrap || jsonb_build_object('tag', repeat('A', 21))),
    ('tag padding bits', address_wrap || jsonb_build_object('tag', repeat('A', 21) || 'B')),
    ('empty ciphertext', address_wrap || '{"ciphertext":""}'::jsonb),
    ('padded ciphertext', address_wrap || '{"ciphertext":"AA=="}'::jsonb),
    ('ciphertext length remainder', address_wrap || '{"ciphertext":"AAAAA"}'::jsonb),
    ('ciphertext padding bits remainder two', address_wrap || '{"ciphertext":"AB"}'::jsonb),
    ('ciphertext padding bits remainder three', address_wrap || '{"ciphertext":"AAB"}'::jsonb),
    ('ciphertext over 384 bytes', address_wrap || jsonb_build_object('ciphertext', repeat('A', 514)))
  ) as f(label, wrapper)
  loop
    -- JSON null remains a JSON value so it also exercises the format constraint.
    perform pg_temp.deny_signing_address(
      pg_temp.signing_address_insert(probe || jsonb_build_object('wrapped_address', fixture.wrapper)),
      '23514', fixture.label, format_check);
  end loop;

  execute pg_temp.signing_address_insert(probe);
  -- Opaque IDs can coincide across tenants without granting cross-tenant access.
  execute pg_temp.signing_address_insert(probe || jsonb_build_object('company_id', away, 'event_sequence', 2));
  execute pg_temp.signing_address_insert(probe || jsonb_build_object('envelope_id', sealed_envelope,
    'mode', 'sealed', 'event_sequence', 1, 'evidence_id', sealed_evidence, 'wrapped_address', max_address_wrap));

  perform pg_temp.deny_signing_address(pg_temp.signing_address_insert(probe), '23505', 'duplicate attachment');
  perform pg_temp.deny_signing_address(pg_temp.signing_address_insert(probe ||
    jsonb_build_object('envelope_id', other_envelope, 'event_sequence', 1)),
    '23505', 'same tenant evidence GUID cannot bind to a second envelope', 'signing_address_evidence_pkey');
  perform pg_temp.deny_signing_address(pg_temp.signing_address_insert(probe) ||
    ' on conflict (company_id, evidence_id) do update set wrapped_address = excluded.wrapped_address',
    '55000', 'upsert cannot replace history');

  history_filter := format(' where company_id = %L and evidence_id = %L', home, evidence);
  perform pg_temp.deny_signing_address(format('update %s set wrapped_address = %L%s',
    address_table, max_address_wrap, history_filter), '55000', 'owner cannot replace the wrapper');
  perform pg_temp.deny_signing_address(format('update %s set event_sequence = 5%s', address_table, history_filter),
    '55000', 'owner cannot rebind to another signed event');
  perform pg_temp.deny_signing_address(format('delete from %s%s', address_table, history_filter),
    '55000', 'owner cannot delete the projection');

  select journal_head_digest into strict prior_digest from opencharter_private.signing_envelopes
    where (company_id, id) = (home, envelope);
  begin
    select * into strict receipt from opencharter_private.append_signing_event(
      home, envelope, later_review, 'signed', 'recipient', assignment, commitment, rollback_evidence);
    execute pg_temp.signing_address_insert(probe || jsonb_build_object(
      'review_revision_id', later_review, 'event_sequence', receipt.event_count, 'evidence_id', rollback_evidence));
    perform pg_temp.assert_signing_address(receipt.event_count = 7 and exists (
      select 1 from opencharter_private.signing_address_evidence
      where company_id = home and evidence_id = rollback_evidence), 'append and evidence are staged together');
    raise exception 'Roll back signing address operation' using errcode = 'OC201';
  exception when sqlstate 'OC201' then
    null;
  end;
  perform pg_temp.assert_signing_address((select (journal_head_sequence, journal_head_digest) = (6, prior_digest)
    from opencharter_private.signing_envelopes where (company_id, id) = (home, envelope))
    and not exists (select 1 from opencharter_private.signing_events
      where company_id = home and envelope_id = envelope and sequence = 7)
    and not exists (select 1 from opencharter_private.signing_address_evidence
      where company_id = home and evidence_id = rollback_evidence), 'rollback restores head and removes both records');

  perform pg_temp.assert_signing_address((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = address_table::regclass
      and ((tgname = 'signing_address_evidence_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_address_evidence_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'row and statement history triggers are unconditional and always enabled');
  perform pg_temp.assert_signing_address((select relrowsecurity
    and not exists (select 1 from aclexplode(relacl) where grantee = 0)
    from pg_catalog.pg_class where oid = address_table::regclass), 'RLS enabled with no PUBLIC ACL');
  perform pg_temp.assert_signing_address((select array_agg(polcmd::text order by polcmd::text) = array['a','d','r','w']
    from pg_catalog.pg_policy where polrelid = address_table::regclass and polpermissive
      and polroles = array[0::oid]
      and case polcmd when 'a' then polqual is null
        else pg_get_expr(polqual, polrelid) = 'false' end
      and case when polcmd in ('a','w') then pg_get_expr(polwithcheck, polrelid) = 'false'
        else polwithcheck is null end), 'all four policies explicitly deny their operation');

  role_probe := pg_temp.signing_address_insert(probe || jsonb_build_object(
    'review_revision_id', later_review, 'event_sequence', 4, 'evidence_id', later_evidence));

  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach rls_phase in array array[false, true] loop
    if rls_phase then
      -- The temporary grants isolate RLS. The shared worker bypasses RLS and stays ACL-denied.
      grant select, insert, update, delete on opencharter_private.signing_address_evidence
        to anon, authenticated, authenticator;
    end if;

    for db_role in select rolname from pg_catalog.pg_roles
      where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
        and (not rls_phase or not rolbypassrls)
    loop
      if not rls_phase then
        perform pg_temp.assert_signing_address(not has_table_privilege(db_role, address_table,
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          and not has_any_column_privilege(db_role, address_table, 'SELECT, INSERT, UPDATE, REFERENCES'),
          db_role || ' has no evidence ACLs');
      end if;
      for app_role in select unnest(case when db_role = 'authenticated'
        then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
      loop
        if db_role = 'authenticated' then
          if app_role = 'nonmember' then
            delete from public.memberships where (company_id, user_id) = (home, actor);
          else
            insert into public.memberships (company_id, user_id, role) values (home, actor, app_role)
            on conflict (company_id, user_id) do update set role = excluded.role;
          end if;
        end if;
        perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
        execute format('set local role %I', db_role);
        if db_role = 'authenticated' then
          perform pg_temp.assert_signing_address(opencharter_private.has_role(home, array[app_role]) =
            (app_role <> 'nonmember')
            and exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
            and not exists (select 1 from public.companies where id = away), app_role || ' active tenant control');
        end if;

        if rls_phase then
          perform pg_temp.assert_signing_address(not exists (
            select 1 from opencharter_private.signing_address_evidence where company_id = home)
            and not exists (select 1 from opencharter_private.signing_address_evidence where company_id = away),
            app_role || ' same- and other-tenant RLS read');
          perform pg_temp.deny_signing_address(role_probe, '42501', app_role || ' RLS insert', null,
            'new row violates row-level security policy');
          -- These statements do not read target columns or depend on SELECT RLS.
          update opencharter_private.signing_address_evidence set event_sequence = 1;
          get diagnostics affected = row_count;
          perform pg_temp.assert_signing_address(affected = 0, app_role || ' RLS update');
          delete from opencharter_private.signing_address_evidence;
          get diagnostics affected = row_count;
          perform pg_temp.assert_signing_address(affected = 0, app_role || ' RLS delete');
          perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
          perform pg_temp.assert_signing_address(not exists (
            select 1 from opencharter_private.signing_address_evidence), app_role || ' forged worker claim');
          set local row_security = off;
          perform pg_temp.deny_signing_address(format('select * from %s', address_table),
            '42501', app_role || ' cannot disable RLS', null, 'query would be affected by row-level security policy');
        else
          -- Keep RLS enabled so query rewrite reaches the table ACL check.
          set local row_security = on;
          perform pg_temp.deny_signing_address(format('select * from %s where company_id = %L', address_table, home),
            '42501', app_role || ' same-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_signing_address(format('select * from %s where company_id = %L', address_table, away),
            '42501', app_role || ' other-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_signing_address(role_probe, '42501', app_role || ' ACL insert', null,
            'permission denied for table');
          perform pg_temp.deny_signing_address(format('update %s set event_sequence = 1', address_table),
            '42501', app_role || ' ACL update', null, 'permission denied for table');
          perform pg_temp.deny_signing_address(format('delete from %s', address_table),
            '42501', app_role || ' ACL delete', null, 'permission denied for table');
        end if;
        set local row_security = on;
        reset role;
      end loop;
    end loop;
  end loop;

  execute role_probe;
  perform pg_temp.assert_signing_address((select count(*) = 4 and count(*) filter (where a.company_id = away) = 1
    and count(*) filter (where a.mode = 'sealed' and a.wrapped_address = max_address_wrap) = 1
    and bool_and(a.assignment_id = j.recipient_assignment_id and j.event_type = 'signed'
      and a.review_revision_id = j.review_revision_id and a.evidence_id = j.evidence_id)
    from opencharter_private.signing_address_evidence a
    join opencharter_private.signing_events j
      on (a.company_id, a.envelope_id, a.event_sequence) = (j.company_id, j.envelope_id, j.sequence)
    where a.company_id in (home, away)), 'owner inserts the probe and reads the intact projections');

  select * into strict receipt from opencharter_private.append_signing_event(
    home, envelope, review, 'signed', 'recipient', assignment, commitment, evidence);
  perform pg_temp.assert_signing_address(receipt.event_count = 7 and (select event_sequence = 6
    from opencharter_private.signing_address_evidence where company_id = home and evidence_id = evidence),
    'a later generic append preserves the existing exact attachment');
  perform pg_temp.deny_signing_address(pg_temp.signing_address_insert(probe || '{"event_sequence":7}'::jsonb),
    '23505', 'a later journal reference cannot acquire the existing projection', 'signing_address_evidence_pkey');

  raise exception 'Roll back signing address evidence fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$$;
