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
  p_assembler public.memberships default null, p_expires_at timestamptz default clock_timestamp() + interval '1 day'
)
returns opencharter_private.signing_delivery_decisions language plpgsql as $$
declare
  decision opencharter_private.signing_delivery_decisions;
  company uuid := p_reviewer.company_id;
  envelope uuid := gen_random_uuid();
  revision uuid := gen_random_uuid();
  recipient uuid := gen_random_uuid();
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
    'parallel');
  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
      contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
  values (company, envelope, revision, 1, recipient, gen_random_uuid(), gen_random_uuid(), p_purpose, p_mode,
    case when p_purpose = 'signing' then 'signer' else 'viewer' end, 'parallel', wrapper);
  insert into opencharter_private.signing_envelope_documents
    (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
      document_slot, page_count, purpose, mode)
  values (company, envelope, revision, 1, document, source_version, 1, 1, p_purpose, p_mode);
  insert into opencharter_private.signing_envelope_document_grants
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, document_id,
      document_version_id, mode, access)
  values (company, envelope, revision, 1, recipient, document, source_version, p_mode,
    case when p_mode = 'sealed' then 'preview-and-download' else 'preview-only' end);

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
