-- Roll back synthetic rows and temporary grants before other suites run.
create function pg_temp.assert_delivery_decision(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Delivery decision assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.exact_delivery_denial(
  p_sql text, p_code text, p_case text, p_message text default null
)
returns void language plpgsql as $$
declare
  message text;
  detail text;
  hint text;
begin
  execute p_sql;
  raise exception 'Unexpected delivery decision success' using errcode = 'OC404';
exception when others then
  get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
  perform pg_temp.assert_delivery_decision(sqlstate = p_code and
    (p_message is null or (message = p_message and detail = '' and hint = '')), p_case);
end;
$$;

create function pg_temp.delivery_decision_insert(p_row opencharter_private.signing_delivery_decisions)
returns text language sql as $$
  select format('insert into opencharter_private.signing_delivery_decisions
    (company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode, review_commitment,
      administrator_id, administrator_membership_id, administrator_membership_updated_at, action, operation_id,
      evidence_id, decided_at, event_sequence, event_digest)
    values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row.company_id, p_row.envelope_id, p_row.review_revision_id, p_row.review_revision_number, p_row.purpose,
    p_row.mode, p_row.review_commitment, p_row.administrator_id, p_row.administrator_membership_id,
    p_row.administrator_membership_updated_at, p_row.action, p_row.operation_id, p_row.evidence_id,
    p_row.decided_at, p_row.event_sequence, p_row.event_digest);
$$;

create function pg_temp.delivery_decision_fixture(
  p_reviewer public.memberships, p_administrator public.memberships, p_purpose text, p_mode text,
  p_assembler public.memberships default null, p_expires_at timestamptz default clock_timestamp() + interval '1 day',
  p_recipient_count integer default 1, p_serial_slots smallint[] default null, p_shared_assignment uuid default null
)
returns opencharter_private.signing_delivery_decisions language plpgsql as $$
declare
  decision opencharter_private.signing_delivery_decisions;
  company uuid := p_reviewer.company_id;
  envelope uuid := gen_random_uuid();
  revision uuid := gen_random_uuid();
  routing text := case when p_serial_slots is null then 'parallel' else 'serial' end;
  document uuid := gen_random_uuid();
  source_version uuid := gen_random_uuid();
  commitment bytea := decode(repeat('da', 32), 'hex');
  wrapper jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
begin
  insert into opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version)
  values (company, p_purpose, p_mode, 'disclosure', 1), (company, p_purpose, p_mode, 'access-logging', 1)
  on conflict do nothing;
  if p_purpose = 'signing' then
    insert into opencharter_private.signing_review_policy_versions
      (company_id, purpose, mode, kind, version, retention_days)
    values (company, p_purpose, p_mode, 'electronic-consent', 1, null),
      (company, p_purpose, p_mode, 'private-evidence-retention', 1, 90)
    on conflict do nothing;
  end if;

  insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values (company, envelope, p_purpose, p_mode,
    case when p_mode = 'standard' then 1 end, case when p_mode = 'standard' then wrapper end);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  values (company, envelope, revision, 1, p_mode, commitment,
    case when p_mode = 'sealed' then jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('0', 32)) end,
    routing);
  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
      contact_version_id, purpose, mode, role, routing, serial_slot, wrapped_delivery_contact)
  select company, envelope, revision, 1,
    case when n = 1 then coalesce(p_shared_assignment, gen_random_uuid()) else gen_random_uuid() end,
    gen_random_uuid(), gen_random_uuid(), p_purpose, p_mode,
    case when p_purpose = 'signing' then 'signer' else 'viewer' end, routing, p_serial_slots[n], wrapper
  from generate_series(1, p_recipient_count) as series(n);
  insert into opencharter_private.signing_envelope_documents
    (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
      document_slot, page_count, purpose, mode)
  values (company, envelope, revision, 1, document, source_version, 1, 1, p_purpose, p_mode);
  insert into opencharter_private.signing_envelope_document_grants
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, document_id,
      document_version_id, mode, access)
  select company, envelope, revision, 1, r.assignment_id, document, source_version, p_mode,
    case when p_mode = 'sealed' then 'preview-and-download' else 'preview-only' end
  from opencharter_private.signing_envelope_recipients as r
  where (r.company_id, r.envelope_id, r.review_revision_id) = (company, envelope, revision);

  update opencharter_private.signing_envelopes
  set state = 'reviewed', current_review_revision_id = revision, current_review_revision_number = 1
  where (company_id, id) = (company, envelope);
  insert into opencharter_private.signing_review_terms
    (company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode,
      reviewer_id, reviewer_membership_id, reviewer_membership_updated_at, expires_at, disclosure_version,
      access_logging_version, electronic_consent_version, private_evidence_retention_version,
      assembler_id, assembler_membership_id, assembler_membership_updated_at)
  values (company, envelope, revision, 1, p_purpose, p_mode,
    p_reviewer.user_id, p_reviewer.id, p_reviewer.updated_at, p_expires_at, 1, 1,
    case when p_purpose = 'signing' then 1 end, case when p_purpose = 'signing' then 1 end,
    p_assembler.user_id, p_assembler.id, p_assembler.updated_at);

  decision.company_id := company;
  decision.envelope_id := envelope;
  decision.review_revision_id := revision;
  decision.review_revision_number := 1;
  decision.purpose := p_purpose;
  decision.mode := p_mode;
  decision.review_commitment := commitment;
  decision.administrator_id := p_administrator.user_id;
  decision.administrator_membership_id := p_administrator.id;
  decision.administrator_membership_updated_at := p_administrator.updated_at;
  decision.action := case when p_purpose = 'signing' then 'approve_send' else 'approve_share' end;
  decision.operation_id := gen_random_uuid();
  decision.evidence_id := gen_random_uuid();
  return decision;
end;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  administrator uuid := gen_random_uuid();
  assembler uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  browser uuid := gen_random_uuid();
  reviewer_grant public.memberships;
  administrator_grant public.memberships;
  assembler_grant public.memberships;
  outsider_grant public.memberships;
  standard_send opencharter_private.signing_delivery_decisions;
  sealed_send opencharter_private.signing_delivery_decisions;
  viewer_share opencharter_private.signing_delivery_decisions;
  undecided opencharter_private.signing_delivery_decisions;
  reject_review opencharter_private.signing_delivery_decisions;
  probe opencharter_private.signing_delivery_decisions;
  replacement uuid := gen_random_uuid();
  short_expiry timestamptz;
  invalid constant text := 'Invalid signing delivery decision';
  duplicate constant text := 'Signing delivery decision identity already used';
  table_name constant text := 'opencharter_private.signing_delivery_decisions';
  prepare_sig constant text := 'opencharter_private.prepare_signing_delivery_decision()';
  lookup_sig constant text :=
    'opencharter_private.current_signing_review_terms(uuid, uuid, uuid, integer, timestamptz)';
  access_sql text;
  forged_time_sql text;
  db_role text;
  app_role text;
  matched integer;
begin
  set local row_security = on;
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[reviewer, administrator, assembler, outsider, browser]) as users(id);
  insert into public.companies (id, name) values (home, 'Fictional Home'), (away, 'Fictional Away');
  insert into public.memberships (company_id, user_id, role) values (home, reviewer, 'admin') returning * into reviewer_grant;
  insert into public.memberships (company_id, user_id, role, updated_at)
  values (home, administrator, 'admin', '2026-01-05 07:08:09.123456+00') returning * into administrator_grant;
  insert into public.memberships (company_id, user_id, role) values (home, assembler, 'admin') returning * into assembler_grant;
  insert into public.memberships (company_id, user_id, role) values (away, outsider, 'admin') returning * into outsider_grant;
  insert into public.company_keys (company_id, wrapped_key, created_by)
  select company, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), actor
  from (values (home, reviewer), (away, outsider)) as tenants(company, actor);

  standard_send := pg_temp.delivery_decision_fixture(reviewer_grant, administrator_grant, 'signing', 'standard');
  sealed_send := pg_temp.delivery_decision_fixture(reviewer_grant, administrator_grant, 'signing', 'sealed', assembler_grant);
  viewer_share := pg_temp.delivery_decision_fixture(outsider_grant, outsider_grant, 'secure-send', 'standard');
  reject_review := pg_temp.delivery_decision_fixture(reviewer_grant, administrator_grant, 'signing', 'standard');
  undecided := pg_temp.delivery_decision_fixture(reviewer_grant, administrator_grant, 'signing', 'standard');
  access_sql := pg_temp.delivery_decision_insert(undecided);
  probe := undecided;
  probe.decided_at := clock_timestamp();
  forged_time_sql := pg_temp.delivery_decision_insert(probe);

  probe := standard_send;
  probe.company_id := away;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'cross-tenant review', invalid);
  probe := standard_send;
  probe.review_revision_id := sealed_send.review_revision_id;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'cross-envelope review', invalid);
  probe := standard_send;
  probe.review_revision_number := 2;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'wrong review number', invalid);
  probe := standard_send;
  probe.review_commitment := decode(repeat('fa', 32), 'hex');
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'wrong commitment is omitted', invalid);
  probe := standard_send;
  probe.administrator_membership_id := outsider_grant.id;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'cross-tenant grant', invalid);
  probe := standard_send;
  probe.administrator_id := reviewer;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'crossed administrator', invalid);
  probe := standard_send;
  probe.administrator_membership_updated_at := administrator_grant.updated_at - interval '1 microsecond';
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'full deciding grant version', invalid);
  probe := standard_send;
  probe.mode := 'sealed';
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'mode mismatch', invalid);
  probe := viewer_share;
  probe.action := 'approve_send';
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'viewer cannot become signer', invalid);
  probe := standard_send;
  probe.action := 'approve_share';
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'share requires secure send', invalid);
  probe := standard_send;
  probe.decided_at := clock_timestamp();
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'caller time denied', invalid);

  execute pg_temp.delivery_decision_insert(standard_send);
  execute pg_temp.delivery_decision_insert(sealed_send);
  execute pg_temp.delivery_decision_insert(viewer_share);
  perform pg_temp.assert_delivery_decision((select count(*) = 3 and count(*) filter (where d.mode = 'sealed') = 1
    and count(*) filter (where d.action = 'approve_share' and d.purpose = 'secure-send') = 1
    from opencharter_private.signing_delivery_decisions as d
    join opencharter_private.signing_events as e on
      (e.company_id, e.envelope_id, e.sequence, e.event_digest, e.review_revision_id, e.evidence_id,
        e.principal_id, e.source_commitment) =
      (d.company_id, d.envelope_id, d.event_sequence, d.event_digest, d.review_revision_id, d.evidence_id,
        d.administrator_membership_id, d.review_commitment)
    join opencharter_private.signing_review_terms as t on (t.company_id, t.envelope_id, t.review_revision_id) =
      (d.company_id, d.envelope_id, d.review_revision_id)
    join opencharter_private.signing_envelopes as env on (env.company_id, env.id) = (d.company_id, d.envelope_id)
    where d.company_id in (home, away) and e.event_type = 'send_authorized' and e.principal_kind = 'member'
      and d.decided_at < t.expires_at and env.state = 'reviewed'
      and (env.journal_head_sequence, env.journal_head_digest) = (e.sequence, e.event_digest)),
    'each approval is exact member evidence with the original reviewed state');
  perform pg_temp.assert_delivery_decision((select count(*) = 1 from opencharter_private.signing_envelope_recipients as r
    join opencharter_private.signing_envelope_document_grants as g
      using (company_id, envelope_id, review_revision_id, assignment_id)
    where (r.company_id, r.envelope_id, r.review_revision_id) = (away, viewer_share.envelope_id, viewer_share.review_revision_id)
      and r.role = 'viewer' and g.access = 'preview-only'), 'share stays within its explicit viewer grant');

  probe := reject_review;
  probe.action := 'reject';
  probe.event_sequence := 1;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'supplied event denied', invalid);
  probe.event_sequence := null;
  execute pg_temp.delivery_decision_insert(probe);
  reject_review.operation_id := gen_random_uuid();
  reject_review.evidence_id := gen_random_uuid();
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(reject_review), '23505',
    'rejection prevents later approval', duplicate);
  perform pg_temp.assert_delivery_decision(exists (select 1 from opencharter_private.signing_delivery_decisions as d
    where (d.company_id, d.envelope_id, d.review_revision_id) = (home, reject_review.envelope_id, reject_review.review_revision_id)
      and d.action = 'reject' and d.event_sequence is null and d.event_digest is null)
    and not exists (select 1 from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id) = (home, reject_review.envelope_id)), 'rejection never appends authorization');

  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(standard_send) || ' on conflict do nothing',
    '23505', 'exact replay fails before journal append', duplicate);
  probe := undecided;
  probe.operation_id := standard_send.operation_id;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23505', 'operation reuse', duplicate);
  probe := undecided;
  probe.evidence_id := sealed_send.evidence_id;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23505', 'evidence reuse', duplicate);

  begin
    execute access_sql;
    raise exception 'Rollback decision and journal append' using errcode = 'OC200';
  exception when sqlstate 'OC200' then
    perform pg_temp.assert_delivery_decision(not exists (select 1 from opencharter_private.signing_delivery_decisions as d
      where (d.company_id, d.envelope_id) = (home, undecided.envelope_id))
      and not exists (select 1 from opencharter_private.signing_events as e
        where (e.company_id, e.envelope_id) = (home, undecided.envelope_id))
      and exists (select 1 from opencharter_private.signing_envelopes as e
        where (e.company_id, e.id) = (home, undecided.envelope_id) and e.journal_head_sequence is null),
      'rollback removes decision, event and journal head');
  end;

  probe := pg_temp.delivery_decision_fixture(reviewer_grant, administrator_grant, 'signing', 'standard');
  update opencharter_private.signing_envelopes set state = 'sent' where (company_id, id) = (home, probe.envelope_id);
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'only reviewed state', invalid);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, recipient_routing)
  values (home, probe.envelope_id, replacement, 2, 'standard', probe.review_commitment, 'parallel');
  update opencharter_private.signing_envelopes
    set state = 'reviewed', current_review_revision_id = replacement, current_review_revision_number = 2
    where (company_id, id) = (home, probe.envelope_id);
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'old selection retired', invalid);
  probe.review_revision_id := replacement;
  probe.review_revision_number := 2;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'missing replacement terms', invalid);

  short_expiry := clock_timestamp() + interval '2 seconds';
  probe := pg_temp.delivery_decision_fixture(reviewer_grant, administrator_grant, 'signing', 'standard', null, short_expiry);
  perform pg_sleep_until(short_expiry);
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'at or past strict expiry', invalid);

  perform pg_temp.assert_delivery_decision((select relrowsecurity from pg_catalog.pg_class
    where oid = table_name::regclass), 'RLS enabled');
  perform pg_temp.assert_delivery_decision((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = table_name::regclass and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and ((tgname = 'signing_delivery_decisions_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_delivery_decisions_keep_history_on_truncate' and tgtype = 2 + 32))),
    'unconditional history trigger metadata');
  perform pg_temp.exact_delivery_denial(format('update %s set action = %L', table_name, 'reject'),
    '55000', 'owner cannot change populated history');
  perform pg_temp.exact_delivery_denial(format('delete from %s', table_name), '55000', 'owner cannot delete populated history');

  grant usage on schema opencharter_private to anon, authenticated, service_role;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_delivery_decision(not has_table_privilege(db_role, table_name,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      and not has_any_column_privilege(db_role, table_name, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not has_function_privilege(db_role, prepare_sig, 'EXECUTE'), db_role || ' has no table or function grants');
  end loop;

  foreach db_role in array array['anon', 'authenticated', 'service_role'] loop
    for app_role in select unnest(case when db_role = 'authenticated'
      then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
    loop
      if db_role = 'authenticated' then
        if app_role = 'nonmember' then
          delete from public.memberships where company_id = home and user_id = browser;
        else
          insert into public.memberships (company_id, user_id, role) values (home, browser, app_role)
          on conflict (company_id, user_id) do update set role = excluded.role;
        end if;
      end if;
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser)::text, true);
      execute format('set local role %I', db_role);
      if db_role = 'authenticated' then
        perform pg_temp.assert_delivery_decision(opencharter_private.has_role(home, array[app_role]) =
          (app_role <> 'nonmember') and not exists (select 1 from public.companies where id = away), 'tenant and role control');
      end if;
      perform pg_temp.exact_delivery_denial(format('select * from %s where company_id = %L', table_name, home),
        '42501', app_role || ' same-tenant ACL denial');
      perform pg_temp.exact_delivery_denial(format('select * from %s where company_id = %L', table_name, away),
        '42501', app_role || ' cross-tenant ACL denial');
      perform pg_temp.exact_delivery_denial(access_sql, '42501', app_role || ' insert ACL denial');
      perform pg_temp.exact_delivery_denial(format('update %s set action = %L', table_name, 'reject'),
        '42501', app_role || ' update ACL denial');
      perform pg_temp.exact_delivery_denial(format('delete from %s', table_name), '42501', app_role || ' delete ACL denial');
      set local role none;
    end loop;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_delivery_decisions to anon, authenticated;
  insert into public.memberships (company_id, user_id, role) values (home, browser, 'admin');
  foreach db_role in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser)::text, true);
    execute format('set local role %I', db_role);
    execute format('select count(*) from %s where company_id in (%L,%L)', table_name, home, away) into matched;
    perform pg_temp.assert_delivery_decision(matched = 0, db_role || ' RLS read denial in both tenants');
    perform pg_temp.exact_delivery_denial(access_sql, '42501', db_role || ' RLS insert denial',
      'new row violates row-level security policy for table "signing_delivery_decisions"');
    execute format('update %s set action = %L', table_name, 'reject');
    get diagnostics matched = row_count;
    perform pg_temp.assert_delivery_decision(matched = 0, db_role || ' RLS update denial');
    execute format('delete from %s', table_name);
    get diagnostics matched = row_count;
    perform pg_temp.assert_delivery_decision(matched = 0, db_role || ' RLS delete denial');
    set local role none;
  end loop;

  -- Permission to run the private lookup activates preparation even when RLS
  -- applies. The INSERT policy and the rest of the private ACLs stay in place.
  grant execute on function opencharter_private.current_signing_review_terms(uuid, uuid, uuid, integer, timestamptz)
    to authenticated;
  set local role authenticated;
  perform pg_temp.assert_delivery_decision(row_security_active(table_name::regclass)
    and has_function_privilege(current_user, lookup_sig, 'EXECUTE'), 'guard test uses a non-bypass role');
  perform pg_temp.exact_delivery_denial(forged_time_sql, '23514', 'active RLS still rejects caller-supplied time in guard', invalid);
  set local role none;
  revoke execute on function opencharter_private.current_signing_review_terms(uuid, uuid, uuid, integer, timestamptz)
    from authenticated;

  execute access_sql;
  perform pg_temp.assert_delivery_decision((select count(*) = 5 and count(*) filter (where company_id = away) = 1
    from opencharter_private.signing_delivery_decisions where company_id in (home, away)),
    'owner reads populated history in both tenants and can retry the rolled-back insert');

  probe := pg_temp.delivery_decision_fixture(reviewer_grant, administrator_grant, 'signing', 'sealed', assembler_grant);
  update public.memberships set workspace_scopes = workspace_scopes where id = assembler_grant.id;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'same-role assembler edit', invalid);
  probe := pg_temp.delivery_decision_fixture(reviewer_grant, administrator_grant, 'signing', 'standard');
  update public.memberships set workspace_scopes = workspace_scopes where id = administrator_grant.id;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'same-role deciding grant edit', invalid);
  select * into strict administrator_grant from public.memberships where id = probe.administrator_membership_id;
  probe.administrator_membership_updated_at := administrator_grant.updated_at;
  update public.memberships set workspace_scopes = workspace_scopes where id = reviewer_grant.id;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'same-role reviewer edit', invalid);

  delete from public.memberships where id = administrator_grant.id;
  perform pg_temp.assert_delivery_decision((select count(*) = 4 and count(*) filter (
    where d.administrator_membership_updated_at = '2026-01-05 07:08:09.123456+00'::timestamptz) = 4
    from opencharter_private.signing_delivery_decisions as d
    join opencharter_private.used_membership_ids as r
      on (r.company_id, r.id) = (d.company_id, d.administrator_membership_id)
    where d.company_id = home and r.id = administrator_grant.id), 'history survives deciding grant withdrawal');

  raise exception 'Roll back delivery decision fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  perform pg_temp.assert_delivery_decision(not exists (select 1 from opencharter_private.signing_delivery_decisions
    where company_id in (home, away)), 'fixture rollback removes tenant history');
end;
$$;

create function pg_temp.invitation_intent_insert(p_row opencharter_private.signing_invitation_intents)
returns text language sql as $$
  select format('insert into opencharter_private.signing_invitation_intents (
    company_id, operation_id, envelope_id, review_revision_id, review_revision_number,
    decision_operation_id, authorizing_action, authorizing_membership_id,
    assignment_id, principal_id, contact_version_id, purpose, mode, recipient_role, consent_approval_revision_id
  ) values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row.company_id, p_row.operation_id, p_row.envelope_id, p_row.review_revision_id,
    p_row.review_revision_number, p_row.decision_operation_id, p_row.authorizing_action,
    p_row.authorizing_membership_id, p_row.assignment_id, p_row.principal_id, p_row.contact_version_id,
    p_row.purpose, p_row.mode, p_row.recipient_role, p_row.consent_approval_revision_id);
$$;

create function pg_temp.control_invitation_intent()
returns trigger language plpgsql as $$
declare
  fault text := current_setting('opencharter_test.invitation_fault', true);
begin
  if new.assignment_id::text = current_setting('opencharter_test.shared_assignment', true) then
    new.operation_id := current_setting('opencharter_test.shared_invitation', true)::uuid;
  end if;
  if new.assignment_id::text = current_setting('opencharter_test.fault_assignment', true) then
    if fault = 'skip' then
      return null;
    end if;
    if fault = 'wrong-role' then
      new.recipient_role := 'viewer';
    elsif fault = 'late-failure' then
      -- A distinct error if the first intent has not already been inserted.
      if not exists (
        select 1 from opencharter_private.signing_invitation_intents as i
        where (i.company_id, i.decision_operation_id) = (new.company_id, new.decision_operation_id)
      ) then
        raise unique_violation;
      end if;
      raise exception 'Synthetic later insert failure' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  home_user uuid := gen_random_uuid();
  away_user uuid := gen_random_uuid();
  home_grant public.memberships;
  away_grant public.memberships;
  standard_send opencharter_private.signing_delivery_decisions;
  sealed_send opencharter_private.signing_delivery_decisions;
  viewer_share opencharter_private.signing_delivery_decisions;
  failing_send opencharter_private.signing_delivery_decisions;
  rejected_send opencharter_private.signing_delivery_decisions;
  probe opencharter_private.signing_delivery_decisions;
  intent opencharter_private.signing_invitation_intents;
  recipient opencharter_private.signing_envelope_recipients;
  shared_assignment uuid := gen_random_uuid();
  shared_operation uuid := gen_random_uuid();
  fault_assignment uuid;
  saved_operations uuid[];
  insert_sql text;
  late_recipient_sql text;
  row_total integer;
  db_role text;
  fault text;
  quantity integer;
  invalid constant text := 'Invalid signing delivery decision';
  table_name constant text := 'opencharter_private.signing_invitation_intents';
  duplicate constant text := 'Signing delivery decision identity already used';
begin
  set local row_security = on;
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[home_user, away_user]) as users(id);
  insert into public.companies (id, name) values (home, 'Fictional Intent Home'), (away, 'Fictional Intent Away');
  insert into public.memberships (company_id, user_id, role) values (home, home_user, 'admin')
    returning * into home_grant;
  insert into public.memberships (company_id, user_id, role) values (away, away_user, 'admin')
    returning * into away_grant;
  insert into public.company_keys (company_id, wrapped_key, created_by)
  select company, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), actor
  from (values (home, home_user), (away, away_user)) as tenants(company, actor);

  create trigger signing_test_control_intent before insert on opencharter_private.signing_invitation_intents
    for each row execute function pg_temp.control_invitation_intent();
  perform set_config('opencharter_test.shared_assignment', shared_assignment::text, true);
  perform set_config('opencharter_test.shared_invitation', shared_operation::text, true);

  standard_send := pg_temp.delivery_decision_fixture(home_grant, home_grant, 'signing', 'standard',
    p_recipient_count => 2, p_shared_assignment => shared_assignment);
  sealed_send := pg_temp.delivery_decision_fixture(home_grant, home_grant, 'signing', 'sealed', home_grant,
    p_recipient_count => 3, p_serial_slots => array[3,1,2]::smallint[]);
  viewer_share := pg_temp.delivery_decision_fixture(away_grant, away_grant, 'secure-send', 'standard',
    p_recipient_count => 2, p_shared_assignment => shared_assignment);
  execute pg_temp.delivery_decision_insert(standard_send);
  execute pg_temp.delivery_decision_insert(sealed_send);
  execute pg_temp.delivery_decision_insert(viewer_share);

  perform pg_temp.assert_delivery_decision((select count(*) = 7
    and count(*) filter (where i.mode = 'sealed' and r.serial_slot = any(array[1,2,3])) = 3
    and count(*) filter (where i.mode = 'standard' and i.purpose = 'signing' and r.routing = 'parallel') = 2
    and count(*) filter (where i.credential_purpose = 'view' and r.role = 'viewer' and r.routing = 'parallel') = 2
    and bool_and(i.kind = 'invitation' and i.generation = 1 and i.predecessor_operation_id is null
      and i.attempt_id is null and i.attempt_authorization_id is null and i.consent_approval_revision_id is null
      and i.credential_purpose = case when r.role = 'signer' then 'sign' else 'view' end)
    from opencharter_private.signing_invitation_intents as i
    join opencharter_private.signing_delivery_decisions as d
      on (i.company_id, i.envelope_id, i.review_revision_id, i.review_revision_number, i.decision_operation_id,
        i.authorizing_action, i.authorizing_membership_id, i.purpose, i.mode, i.decision_invitation_set_version) =
      (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.operation_id,
        d.action, d.administrator_membership_id, d.purpose, d.mode, d.initial_invitation_set_version)
    join opencharter_private.signing_envelope_recipients as r
      on (i.company_id, i.envelope_id, i.review_revision_id, i.review_revision_number, i.assignment_id,
        i.principal_id, i.contact_version_id, i.purpose, i.mode, i.recipient_role) =
      (r.company_id, r.envelope_id, r.review_revision_id, r.review_revision_number, r.assignment_id,
        r.principal_id, r.contact_version_id, r.purpose, r.mode, r.role)
    join opencharter_private.signing_events as e
      on (d.company_id, d.envelope_id, d.event_sequence, d.event_digest, d.review_revision_id) =
        (e.company_id, e.envelope_id, e.sequence, e.event_digest, e.review_revision_id)
    where i.company_id in (home, away) and e.event_type = 'send_authorized'),
    'exact generation-one intent per standard, sealed serial and secure-send assignment');
  perform pg_temp.assert_delivery_decision((select count(*) = 2 and count(distinct company_id) = 2
    from opencharter_private.signing_invitation_intents
    where operation_id = shared_operation and assignment_id = shared_assignment and company_id in (home, away)),
    'same delivery and assignment identifiers remain separate in two tenants');
  perform pg_temp.assert_delivery_decision(not exists (select 1 from opencharter_private.signing_guest_invitations
    where company_id in (home, away)), 'the committed set issues no credential');

  select array_agg(operation_id order by operation_id) into saved_operations
  from opencharter_private.signing_invitation_intents where company_id in (home, away);
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(standard_send), '23505', 'repeat decision', duplicate);
  perform pg_temp.assert_delivery_decision((select array_agg(operation_id order by operation_id) = saved_operations
    from opencharter_private.signing_invitation_intents where company_id in (home, away)), 'replay leaves exact operations');

  probe := pg_temp.delivery_decision_fixture(home_grant, home_grant, 'signing', 'standard',
    p_shared_assignment => shared_assignment);
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23505', 'same-tenant delivery collision', duplicate);
  perform set_config('opencharter_test.shared_assignment', '', true);
  perform pg_temp.exact_delivery_denial(replace(replace(pg_temp.delivery_decision_insert(probe),
      '(company_id,', '(initial_invitation_set_version, company_id,'), 'values (', 'values (1,'),
    '23514', 'caller cannot set the invitation set version', invalid);
  perform pg_temp.assert_delivery_decision((select not atthasdef from pg_catalog.pg_attribute
    where attrelid = 'opencharter_private.signing_delivery_decisions'::regclass
      and attname = 'initial_invitation_set_version'), 'legacy decisions need no backfilled marker');
  foreach quantity in array array[0,65] loop
    probe := pg_temp.delivery_decision_fixture(home_grant, home_grant, 'signing', 'standard', p_recipient_count => quantity);
    perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'empty or too large', invalid);
  end loop;
  probe := pg_temp.delivery_decision_fixture(home_grant, home_grant, 'signing', 'standard',
    p_recipient_count => 2, p_serial_slots => array[1,3]::smallint[]);
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(probe), '23514', 'serial gap', invalid);

  failing_send := pg_temp.delivery_decision_fixture(home_grant, home_grant, 'signing', 'standard',
    p_recipient_count => 2, p_serial_slots => array[1,2]::smallint[]);
  select assignment_id into strict fault_assignment from opencharter_private.signing_envelope_recipients
  where (company_id, envelope_id, review_revision_id, serial_slot) =
    (home, failing_send.envelope_id, failing_send.review_revision_id, 2);
  perform set_config('opencharter_test.fault_assignment', fault_assignment::text, true);
  foreach fault in array array['late-failure', 'skip', 'wrong-role'] loop
    perform set_config('opencharter_test.invitation_fault', fault, true);
    perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(failing_send), '23514', fault, invalid);
    perform pg_temp.assert_delivery_decision(
      not exists (select 1 from opencharter_private.signing_delivery_decisions
        where (company_id, operation_id) = (home, failing_send.operation_id))
      and not exists (select 1 from opencharter_private.signing_invitation_intents
        where (company_id, decision_operation_id) = (home, failing_send.operation_id))
      and not exists (select 1 from opencharter_private.signing_events
        where (company_id, envelope_id) = (home, failing_send.envelope_id))
      and exists (select 1 from opencharter_private.signing_envelopes
        where (company_id, id) = (home, failing_send.envelope_id)
          and journal_head_sequence is null and journal_head_digest is null),
      'later error rolls back the decision, both intents, event and head');
  end loop;
  perform set_config('opencharter_test.invitation_fault', '', true);

  rejected_send := pg_temp.delivery_decision_fixture(home_grant, home_grant, 'signing', 'standard', p_recipient_count => 2);
  rejected_send.action := 'reject';
  execute pg_temp.delivery_decision_insert(rejected_send);
  perform pg_temp.assert_delivery_decision(exists (select 1 from opencharter_private.signing_delivery_decisions
    where (company_id, operation_id) = (home, rejected_send.operation_id) and initial_invitation_set_version is null)
    and not exists (select 1 from opencharter_private.signing_invitation_intents
      where (company_id, decision_operation_id) = (home, rejected_send.operation_id)), 'rejection creates no work');

  select * into strict recipient from opencharter_private.signing_envelope_recipients
  where (company_id, envelope_id, review_revision_id, assignment_id) =
    (home, standard_send.envelope_id, standard_send.review_revision_id, shared_assignment);
  late_recipient_sql := format('insert into opencharter_private.signing_envelope_recipients (
    company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
    contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact
  ) values (%L,%L,%L,%L,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),%L,%L,%L,%L,%L)',
    recipient.company_id, recipient.envelope_id, recipient.review_revision_id, recipient.review_revision_number,
    recipient.purpose, recipient.mode, recipient.role, recipient.routing, recipient.wrapped_delivery_contact);
  perform pg_temp.exact_delivery_denial(late_recipient_sql, '23514', 'positive set is closed to late additions',
    'Invalid signing review recipient addition');

  select * into strict intent from opencharter_private.signing_invitation_intents
  where (company_id, operation_id) = (home, shared_operation);
  intent.operation_id := gen_random_uuid();
  insert_sql := pg_temp.invitation_intent_insert(intent);
  perform pg_temp.exact_delivery_denial(insert_sql, '23505', 'duplicate assignment');
  intent.assignment_id := gen_random_uuid();
  perform pg_temp.exact_delivery_denial(pg_temp.invitation_intent_insert(intent), '23503', 'unreviewed assignment');
  intent.company_id := away;
  perform pg_temp.exact_delivery_denial(pg_temp.invitation_intent_insert(intent), '23503', 'cross-tenant parents');

  perform pg_temp.assert_delivery_decision((select relrowsecurity and relforcerowsecurity from pg_catalog.pg_class
    where oid = table_name::regclass), 'intent RLS enabled and forced');
  perform pg_temp.assert_delivery_decision((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = table_name::regclass and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and ((tgname = 'signing_invitation_intents_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_invitation_intents_keep_history_on_truncate' and tgtype = 2 + 32))),
    'intent history guards cover row changes and whole-table removal');
  perform pg_temp.exact_delivery_denial(format('update %s set purpose = %L', table_name, 'signing'),
    '55000', 'owner cannot update intent history');
  perform pg_temp.exact_delivery_denial(format('delete from %s', table_name), '55000', 'owner cannot delete intent history');

  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_delivery_decision(not has_table_privilege(db_role, table_name,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      and not has_any_column_privilege(db_role, table_name, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not has_function_privilege(db_role, 'opencharter_private.mark_initial_signing_invitation_set()', 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.commit_initial_signing_invitation_set()', 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.guard_signing_invitation_recipient_set()', 'EXECUTE'),
      db_role || ' has no effective intent privileges');
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', home_user)::text, true);
    execute format('set local role %I', db_role);
    perform pg_temp.exact_delivery_denial(format('select * from %s where company_id = %L', table_name, home),
      '42501', db_role || ' same-tenant ACL denial');
    perform pg_temp.exact_delivery_denial(format('select * from %s where company_id = %L', table_name, away),
      '42501', db_role || ' other-tenant ACL denial');
    perform pg_temp.exact_delivery_denial(insert_sql, '42501', db_role || ' insert ACL denial');
    perform pg_temp.exact_delivery_denial(format('update %s set purpose = %L', table_name, 'signing'),
      '42501', db_role || ' update ACL denial');
    perform pg_temp.exact_delivery_denial(format('delete from %s', table_name), '42501', db_role || ' delete ACL denial');
    set local role none;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_invitation_intents to anon, authenticated;
  foreach db_role in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', home_user)::text, true);
    execute format('set local role %I', db_role);
    perform pg_temp.assert_delivery_decision(row_security_active(table_name::regclass), db_role || ' activates RLS');
    execute format('select count(*) from %s where company_id in (%L, %L)', table_name, home, away) into row_total;
    perform pg_temp.assert_delivery_decision(row_total = 0, db_role || ' RLS read denial in both tenants');
    perform pg_temp.exact_delivery_denial(insert_sql, '42501', db_role || ' RLS insert denial',
      'new row violates row-level security policy for table "signing_invitation_intents"');
    execute format('update %s set purpose = %L', table_name, 'signing');
    get diagnostics row_total = row_count;
    perform pg_temp.assert_delivery_decision(row_total = 0, db_role || ' RLS update denial');
    execute format('delete from %s', table_name);
    get diagnostics row_total = row_count;
    perform pg_temp.assert_delivery_decision(row_total = 0, db_role || ' RLS delete denial');
    set local role none;
  end loop;

  update public.memberships set workspace_scopes = workspace_scopes where id = home_grant.id;
  perform pg_temp.exact_delivery_denial(pg_temp.delivery_decision_insert(failing_send), '23514', 'stale exact grant', invalid);
  delete from public.memberships where id = home_grant.id;
  perform pg_temp.assert_delivery_decision((select array_agg(operation_id order by operation_id) = saved_operations
    from opencharter_private.signing_invitation_intents where company_id in (home, away)),
    'owner reads unchanged intent history across grant version change and withdrawal');

  raise exception 'Roll back initial invitation fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  perform pg_temp.assert_delivery_decision(not exists (select 1 from opencharter_private.signing_invitation_intents
    where company_id in (home, away)) and not exists (select 1 from opencharter_private.signing_delivery_decisions
    where company_id in (home, away)), 'initial invitation fixture rollback');
end;
$$;
