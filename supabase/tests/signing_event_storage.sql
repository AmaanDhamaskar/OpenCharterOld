-- All fixtures and temporary role grants roll back before other suites run.
create function pg_temp.assert_signing_journal(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing journal assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_journal(p_sql text, p_code text, p_case text, p_constraint text default null)
returns void language plpgsql as $$
declare
  failed_constraint text;
begin
  execute p_sql;
  raise exception 'Signing journal unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name;
  if sqlstate <> p_code or (p_constraint is not null and failed_constraint is distinct from p_constraint) then
    raise exception 'Signing journal assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.signing_journal_insert(p_row opencharter_private.signing_events)
returns text language sql as $$
  select format(
    'insert into opencharter_private.signing_events (
       company_id, envelope_id, review_revision_id, version, sequence, occurred_at, event_type,
       principal_kind, principal_id, source_commitment, evidence_id, previous_digest, event_digest
     ) values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row.company_id, p_row.envelope_id, p_row.review_revision_id, p_row.version, p_row.sequence,
    p_row.occurred_at, p_row.event_type, p_row.principal_kind, p_row.principal_id, p_row.source_commitment,
    p_row.evidence_id, p_row.previous_digest, p_row.event_digest
  );
$$;

create function pg_temp.signing_journal_digest(p_row opencharter_private.signing_events)
returns bytea language sql as $$
  select opencharter_private.signing_event_digest(
    p_row.version, p_row.company_id, p_row.envelope_id, p_row.review_revision_id, p_row.sequence,
    p_row.occurred_at, p_row.event_type, p_row.principal_kind, p_row.principal_id, p_row.source_commitment,
    p_row.evidence_id, p_row.previous_digest
  );
$$;

-- Verify the presented order of detached rows against an independently captured checkpoint.
create function pg_temp.verify_signing_journal_copy(
  p_events opencharter_private.signing_events[], p_company uuid, p_envelope uuid, p_count integer, p_digest bytea
)
returns boolean language sql as $$
  with links as (
    select p_events[ordinality] as event, ordinality,
      lag((p_events[ordinality]).event_digest, 1, decode(repeat('00', 32), 'hex'))
        over (order by ordinality) as predecessor
    from generate_subscripts(p_events, 1) as indices(ordinality)
  )
  select count(*) = p_count and coalesce(bool_and(
    (event).company_id = p_company and (event).envelope_id = p_envelope and (event).sequence = ordinality
      and (event).previous_digest = predecessor and (event).event_digest = pg_temp.signing_journal_digest(event)
      and (ordinality <> p_count or (event).event_digest = p_digest)
  ), false)
  from links;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  envelope uuid := gen_random_uuid();
  other_envelope uuid := gen_random_uuid();
  first_review uuid := gen_random_uuid();
  next_review uuid := gen_random_uuid();
  away_review uuid := gen_random_uuid();
  other_review uuid := gen_random_uuid();
  service_principal uuid := gen_random_uuid();
  assignment uuid := gen_random_uuid();
  nil_assignment constant uuid := '00000000-0000-0000-0000-000000000000';
  recipient_principal uuid := gen_random_uuid();
  away_assignment uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  member_origin uuid;
  away_member_origin uuid;
  source_ab bytea := decode(repeat('ab', 32), 'hex');
  source_cd bytea := decode(repeat('cd', 32), 'hex');
  genesis bytea := decode(repeat('00', 32), 'hex');
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  contact_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('A', 64));
  first_event opencharter_private.signing_events;
  second_event opencharter_private.signing_events;
  third_event opencharter_private.signing_events;
  away_event opencharter_private.signing_events;
  probe opencharter_private.signing_events;
  altered opencharter_private.signing_events;
  checkpoint record;
  receipt record;
  candidate record;
  seen_from timestamptz;
  seen_until timestamptz;
  event_copy opencharter_private.signing_events[];
  published_vector text;
  valid_insert text;
  valid_append text;
  db_role text;
  app_role text;
  affected integer;
  signature regprocedure :=
    'opencharter_private.append_signing_event(uuid,uuid,uuid,text,text,uuid,bytea,uuid)'::regprocedure;
  events constant text := 'opencharter_private.signing_events';
begin
  set local time zone 'Pacific/Auckland';
  set local datestyle to 'SQL, DMY';
  set local bytea_output to 'escape';

  insert into public.companies (id, name)
  values (home, 'Fictional Journal Company'), (away, 'Fictional Separate Journal Company');
  insert into public.company_keys (company_id, wrapped_key)
  values (home, key_wrap || '{"masterKeyVersion":1}'::jsonb), (away, key_wrap || '{"masterKeyVersion":1}'::jsonb);
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);
  insert into public.memberships (company_id, user_id, role)
  values (home, actor, 'admin') returning id into member_origin;
  insert into public.memberships (company_id, user_id, role)
  values (away, actor, 'member') returning id into away_member_origin;
  delete from public.memberships where company_id = away and id = away_member_origin;

  insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values (home, envelope, 'secure-send', 'standard', 1, key_wrap),
    (home, other_envelope, 'secure-send', 'standard', 1, key_wrap),
    (away, envelope, 'secure-send', 'standard', 1, key_wrap);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, recipient_routing)
  values (home, envelope, first_review, 1, 'standard', source_ab, 'parallel'),
    (home, envelope, next_review, 2, 'standard', source_cd, 'parallel'),
    (away, envelope, away_review, 1, 'standard', source_ab, 'parallel'),
    (home, other_envelope, other_review, 1, 'standard', source_ab, 'parallel');
  insert into opencharter_private.signing_envelope_recipients (
    company_id, envelope_id, review_revision_id, review_revision_number, assignment_id,
    principal_id, contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact
  ) values
    (home, envelope, first_review, 1, assignment, recipient_principal, gen_random_uuid(),
      'secure-send', 'standard', 'viewer', 'parallel', contact_wrap),
    (home, envelope, next_review, 2, nil_assignment, gen_random_uuid(), gen_random_uuid(),
      'secure-send', 'standard', 'viewer', 'parallel', contact_wrap),
    (away, envelope, away_review, 1, away_assignment, gen_random_uuid(), gen_random_uuid(),
      'secure-send', 'standard', 'viewer', 'parallel', contact_wrap);

  perform pg_temp.assert_signing_journal((select journal_head_sequence is null and journal_head_digest is null
    from opencharter_private.signing_envelopes where (company_id, id) = (home, envelope)), 'empty envelope head');

  seen_from := date_trunc('milliseconds', clock_timestamp(), 'UTC');
  select * into receipt from opencharter_private.append_signing_event(
    home, envelope, first_review, 'sent', 'service', service_principal, source_ab, gen_random_uuid());
  select * into strict first_event from opencharter_private.signing_events
    where (company_id, envelope_id, sequence) = (home, envelope, 1);
  perform pg_temp.assert_signing_journal(receipt.event_count = 1 and receipt.head_digest = first_event.event_digest
    and first_event.previous_digest = genesis, 'service append and genesis receipt');

  select * into checkpoint from opencharter_private.append_signing_event(
    home, envelope, first_review, 'viewed', 'recipient', assignment, source_cd, gen_random_uuid());
  seen_until := date_trunc('milliseconds', clock_timestamp(), 'UTC');
  select * into strict second_event from opencharter_private.signing_events
    where (company_id, envelope_id, sequence) = (home, envelope, 2);
  perform pg_temp.assert_signing_journal(checkpoint.event_count = 2 and checkpoint.head_digest = second_event.event_digest
    and second_event.previous_digest = first_event.event_digest and second_event.recipient_assignment_id = assignment,
    'recipient assignment append and continuity');

  -- Project the two published T06 event vectors with this run's trusted time and fixture IDs.
  foreach probe in array array[first_event, second_event] loop
    published_vector := format(
      '{"version":1,"companyId":"%s","envelopeId":"%s","reviewRevisionId":"%s","sequence":%s,'
      || '"occurredAt":"%s","type":"%s","principalKind":"%s","principalId":"%s","sourceCommitment":"%s",'
      || '"evidenceId":"%s","previousDigest":"%s"}',
      home, envelope, first_review, probe.sequence,
      to_char(probe.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      case probe.sequence when 1 then 'sent' else 'viewed' end,
      case probe.sequence when 1 then 'service' else 'recipient' end,
      case probe.sequence when 1 then service_principal else assignment end,
      repeat(case probe.sequence when 1 then 'ab' else 'cd' end, 32), probe.evidence_id,
      encode(case probe.sequence when 1 then genesis else first_event.event_digest end, 'hex')
    );
    perform pg_temp.assert_signing_journal(probe.occurred_at between seen_from and seen_until
      and probe.occurred_at = date_trunc('milliseconds', probe.occurred_at, 'UTC')
      and probe.event_digest = sha256(convert_to(published_vector, 'UTF8')), 'stored UTC time and vector digest');
  end loop;

  -- Advancing the review pointer never starts a new chain.
  update opencharter_private.signing_envelopes
    set state = 'reviewed', current_review_revision_id = next_review, current_review_revision_number = 2
    where (company_id, id) = (home, envelope);
  select * into receipt from opencharter_private.append_signing_event(
    home, envelope, next_review, 'send_authorized', 'member', member_origin, source_cd, gen_random_uuid());
  select * into strict third_event from opencharter_private.signing_events
    where (company_id, envelope_id, sequence) = (home, envelope, 3);
  perform pg_temp.assert_signing_journal((select (journal_head_sequence, journal_head_digest) =
    (receipt.event_count, receipt.head_digest) from opencharter_private.signing_envelopes
      where (company_id, id) = (home, envelope))
    and receipt.event_count = 3 and receipt.head_digest = pg_temp.signing_journal_digest(third_event)
    and third_event.review_revision_id = next_review and third_event.previous_digest = checkpoint.head_digest
    and third_event.principal_id = member_origin, 'stored head advances across reviews with the exact member origin');

  perform opencharter_private.append_signing_event(
    away, envelope, away_review, 'viewed', 'recipient', away_assignment, source_ab, gen_random_uuid());
  select * into strict away_event from opencharter_private.signing_events
    where (company_id, envelope_id, sequence) = (away, envelope, 1);
  perform pg_temp.assert_signing_journal(away_event.previous_digest = genesis and
    (select (journal_head_sequence, journal_head_digest) = (1, away_event.event_digest)
      from opencharter_private.signing_envelopes where (company_id, id) = (away, envelope)),
    'same envelope UUID in a separate tenant has its own genesis and head');

  select array_agg(event order by event.sequence) into event_copy
    from opencharter_private.signing_events as event where (company_id, envelope_id) = (home, envelope);
  perform pg_temp.assert_signing_journal(
    pg_temp.verify_signing_journal_copy(event_copy, home, envelope, receipt.event_count, receipt.head_digest)
    and pg_temp.verify_signing_journal_copy(event_copy[1:checkpoint.event_count], home, envelope,
      checkpoint.event_count, checkpoint.head_digest), 'new head and earlier frozen prefix verify');
  altered := second_event;
  altered.event_type := 'downloaded';
  perform pg_temp.assert_signing_journal(not pg_temp.verify_signing_journal_copy(array[first_event, altered],
    home, envelope, checkpoint.event_count, checkpoint.head_digest), 'detached alteration fails stored digest');
  altered.event_digest := pg_temp.signing_journal_digest(altered);
  perform pg_temp.assert_signing_journal(not pg_temp.verify_signing_journal_copy(array[first_event, altered],
    home, envelope, checkpoint.event_count, checkpoint.head_digest), 'recomputed detached chain fails trusted head');
  perform pg_temp.assert_signing_journal(not pg_temp.verify_signing_journal_copy(array[second_event, first_event],
    home, envelope, checkpoint.event_count, checkpoint.head_digest), 'reordering fails verification');
  perform pg_temp.assert_signing_journal(not pg_temp.verify_signing_journal_copy(array[first_event],
    home, envelope, checkpoint.event_count, checkpoint.head_digest), 'truncation fails trusted count');
  perform pg_temp.assert_signing_journal(not pg_temp.verify_signing_journal_copy(array[away_event, second_event],
    home, envelope, checkpoint.event_count, checkpoint.head_digest), 'cross-tenant splice fails verification');

  for candidate in select * from (values
    (away, envelope, first_review, 'viewed', 'recipient', assignment, source_ab, 'cross-tenant review'),
    (home, other_envelope, first_review, 'viewed', 'recipient', assignment, source_ab, 'cross-envelope review'),
    (home, envelope, other_review, 'viewed', 'recipient', assignment, source_ab, 'review belongs to another envelope'),
    (home, envelope, next_review, 'viewed', 'recipient', assignment, source_ab, 'assignment from another revision'),
    (home, envelope, first_review, 'viewed', 'recipient', nil_assignment, source_ab, 'nil assignment from another revision'),
    (home, other_envelope, other_review, 'viewed', 'recipient', nil_assignment, source_ab, 'nil assignment from another envelope'),
    (away, envelope, away_review, 'viewed', 'recipient', nil_assignment, source_ab, 'nil assignment from another tenant'),
    (home, envelope, first_review, 'viewed', 'recipient', away_assignment, source_ab, 'assignment from another tenant'),
    (home, envelope, first_review, 'viewed', 'recipient', recipient_principal, source_ab, 'recipient principal in place of assignment'),
    (away, envelope, away_review, 'sent', 'member', member_origin, source_ab, 'member from another tenant'),
    (away, envelope, away_review, 'sent', 'member', away_member_origin, source_ab, 'revoked member'),
    (home, envelope, first_review, 'sent', 'agent', service_principal, source_ab, 'unknown principal kind'),
    (home, envelope, first_review, 'unknown', 'service', service_principal, source_ab, 'unknown event type'),
    (home, envelope, first_review, 'sent', 'service', service_principal, decode('ab', 'hex'), 'short source commitment')
  ) as cases(company, envelope_id, review, kind, origin, principal, commitment, label) loop
    perform pg_temp.deny_signing_journal(format(
      'select * from opencharter_private.append_signing_event(%L,%L,%L,%L,%L,%L,%L,%L)',
      candidate.company, candidate.envelope_id, candidate.review, candidate.kind, candidate.origin,
      candidate.principal, candidate.commitment, gen_random_uuid()), '22023', candidate.label);
  end loop;

  perform pg_temp.deny_signing_journal(pg_temp.signing_journal_insert(first_event), '23505', 'duplicate sequence');
  probe := third_event;
  probe.sequence := 4;
  probe.previous_digest := first_event.event_digest;
  probe.event_digest := pg_temp.signing_journal_digest(probe);
  perform pg_temp.deny_signing_journal(pg_temp.signing_journal_insert(probe), '23503',
    'a valid canonical event cannot link to the wrong predecessor', 'signing_events_previous_fkey');
  probe.previous_digest := third_event.event_digest;
  probe.event_digest := pg_temp.signing_journal_digest(probe);
  valid_insert := pg_temp.signing_journal_insert(probe);
  probe.event_digest := genesis;
  perform pg_temp.deny_signing_journal(pg_temp.signing_journal_insert(probe), '23514',
    'a supplied digest must match the event bytes', 'signing_events_canonical_digest');
  perform pg_temp.deny_signing_journal(format(
    'update opencharter_private.signing_envelopes set journal_head_sequence = 2, journal_head_digest = %L
       where (company_id,id) = (%L,%L)', second_event.event_digest, home, envelope), '23514', 'head cannot rewind');
  perform pg_temp.deny_signing_journal(format(
    'update opencharter_private.signing_envelopes set journal_head_sequence = 4, journal_head_digest = %L
       where (company_id,id) = (%L,%L)', genesis, home, envelope), '23503', 'head must reference its exact event',
    'signing_envelopes_journal_head_fkey');

  perform pg_temp.deny_signing_journal(format('update %s set event_type = %L
    where (company_id,envelope_id,sequence) = (%L,%L,1)', events, 'delivered', home, envelope),
    '55000', 'owner cannot update an event');
  perform pg_temp.deny_signing_journal(format('delete from %s
    where (company_id,envelope_id,sequence) = (%L,%L,1)', events, home, envelope),
    '55000', 'owner cannot delete an event');
  perform pg_temp.assert_signing_journal((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = events::regclass and
      ((tgname = 'signing_events_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_events_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'unconditional row and statement history triggers are always enabled');
  perform pg_temp.assert_signing_journal((select not prosecdef and provolatile = 'v'
    and proconfig = array['search_path=pg_catalog, pg_temp']
    and not exists (select 1 from aclexplode(proacl) where grantee = 0 and privilege_type = 'EXECUTE')
    from pg_catalog.pg_proc where oid = signature), 'append rights, search path and public ACL');

  -- Any failure of the surrounding operation must restore both the live head and event rows.
  valid_append := format('select * from opencharter_private.append_signing_event(%L,%L,%L,%L,%L,%L,%L,%L)',
    home, envelope, next_review, 'sent', 'service', service_principal, source_cd, gen_random_uuid());
  begin
    execute valid_append into receipt;
    perform pg_temp.assert_signing_journal(receipt.event_count = 4, 'owner appends transactionally');
    raise exception 'Roll back signing append' using errcode = 'OC201';
  exception when sqlstate 'OC201' then
    null;
  end;
  perform pg_temp.assert_signing_journal((select (journal_head_sequence, journal_head_digest) = (3, third_event.event_digest)
    from opencharter_private.signing_envelopes where (company_id, id) = (home, envelope))
    and (select count(*) = 3 from opencharter_private.signing_events where (company_id, envelope_id) = (home, envelope)),
    'rollback preserves the prior head and all three events');

  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_journal(not has_function_privilege(db_role, signature, 'EXECUTE')
      and not has_table_privilege(db_role, events, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      and not has_any_column_privilege(db_role, events, 'SELECT, INSERT, UPDATE, REFERENCES'),
      db_role || ' append and table ACLs');
    for app_role in select unnest(case when db_role = 'authenticated'
      then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
    loop
      if db_role = 'authenticated' then
        if app_role = 'nonmember' then
          delete from public.memberships where company_id = home and user_id = actor;
        else
          update public.memberships set role = app_role where company_id = home and user_id = actor;
        end if;
      end if;
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
      execute format('set local role %I', db_role);
      if db_role = 'authenticated' then
        perform pg_temp.assert_signing_journal(opencharter_private.has_role(home, array[app_role]) =
          (app_role <> 'nonmember') and not exists (select 1 from public.companies where id = away),
          app_role || ' tenant visibility control');
      end if;
      set local row_security = off;
      perform pg_temp.deny_signing_journal(valid_append, '42501', app_role || ' append execute denial');
      perform pg_temp.deny_signing_journal(format('select * from %s where company_id = %L', events, home),
        '42501', app_role || ' same-tenant ACL read');
      perform pg_temp.deny_signing_journal(format('select * from %s where company_id = %L', events, away),
        '42501', app_role || ' cross-tenant ACL read');
      perform pg_temp.deny_signing_journal(valid_insert, '42501', app_role || ' ACL insert');
      perform pg_temp.deny_signing_journal(format('update %s set event_type = %L', events, 'failed'),
        '42501', app_role || ' ACL update');
      perform pg_temp.deny_signing_journal(format('delete from %s', events), '42501', app_role || ' ACL delete');
      perform pg_temp.deny_signing_journal('set local session_replication_role = replica',
        '42501', app_role || ' cannot bypass history triggers');
      set local row_security = on;
      reset role;
    end loop;
  end loop;

  -- Rolled-back grants remove ACLs from the test so every non-bypass policy is exercised independently.
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin');
  grant select, insert, update, delete on opencharter_private.signing_events to anon, authenticated, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'authenticator'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
    execute format('set local role %I', db_role);
    if db_role = 'authenticated' then
      perform pg_temp.assert_signing_journal(opencharter_private.has_role(home, array['admin']), 'RLS admin control');
    end if;
    perform pg_temp.assert_signing_journal((select count(*) = 0 from opencharter_private.signing_events
      where company_id in (home, away)), db_role || ' RLS read');
    begin
      execute valid_insert;
      raise exception 'Signing event INSERT escaped RLS' using errcode = 'OC404';
    exception when insufficient_privilege then
      perform pg_temp.assert_signing_journal(
        sqlerrm = 'new row violates row-level security policy for table "signing_events"', db_role || ' RLS insert');
    end;

    -- Constant updates and unconditional deletes require no SELECT policy.
    update opencharter_private.signing_events set event_type = 'failed';
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_journal(affected = 0, db_role || ' RLS update');
    delete from opencharter_private.signing_events;
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_journal(affected = 0, db_role || ' RLS delete');

    perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
    perform pg_temp.assert_signing_journal((select count(*) = 0 from opencharter_private.signing_events),
      db_role || ' RLS read with forged worker claim');
    set local row_security = off;
    perform pg_temp.deny_signing_journal('select * from opencharter_private.signing_events', '42501',
      db_role || ' cannot disable RLS');
    set local row_security = on;
    reset role;
  end loop;

  -- Positive owner control for the denied INSERT. Restore the independent append path afterward.
  begin
    execute valid_insert;
    perform pg_temp.assert_signing_journal((select count(*) = 4 from opencharter_private.signing_events
      where (company_id, envelope_id) = (home, envelope)), 'owner inserts the RLS probe');
    raise exception 'Roll back signing insert probe' using errcode = 'OC201';
  exception when sqlstate 'OC201' then
    null;
  end;
  execute valid_append into receipt;
  perform pg_temp.assert_signing_journal(receipt.event_count = 4
    and (select count(*) = 4 from opencharter_private.signing_events where (company_id, envelope_id) = (home, envelope))
    and (select (journal_head_sequence, journal_head_digest) = (4, receipt.head_digest)
      from opencharter_private.signing_envelopes where (company_id, id) = (home, envelope)),
    'owner can retry the next append after rollback');

  select * into receipt from opencharter_private.append_signing_event(
    home, envelope, next_review, 'viewed', 'recipient', nil_assignment, source_cd, gen_random_uuid());
  select * into strict probe from opencharter_private.signing_events
    where (company_id, envelope_id, sequence) = (home, envelope, 5);
  perform pg_temp.assert_signing_journal(receipt.event_count = 5
    and receipt.head_digest = probe.event_digest and probe.event_digest = pg_temp.signing_journal_digest(probe)
    and probe.review_revision_id = next_review and probe.principal_kind = 'recipient'
    and probe.principal_id = nil_assignment and probe.recipient_assignment_id = nil_assignment
    and (select (journal_head_sequence, journal_head_digest) = (5, receipt.head_digest)
      from opencharter_private.signing_envelopes where (company_id, id) = (home, envelope)),
    'nil recipient assignment appends in its exact review and advances the canonical head');

  raise exception 'Roll back signing journal fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$$;
