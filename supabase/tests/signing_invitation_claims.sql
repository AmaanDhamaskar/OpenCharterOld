-- Synthetic evidence is built through T77, T95 and T124, then rolled back.
create function pg_temp.assert_signing_claim(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing invitation claim assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_claim(p_sql text, p_code text, p_case text, p_message text default null)
returns void language plpgsql as $$
declare
  message text;
  detail text;
  hint text;
begin
  execute p_sql;
  raise exception 'Unexpected signing invitation claim success' using errcode = 'OC404';
exception when others then
  get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
  perform pg_temp.assert_signing_claim(sqlstate = p_code and
    (p_message is null or (message = p_message and detail = '' and hint = '')), p_case);
end;
$$;

create function pg_temp.signing_claim_fixture(
  p_authorizer public.memberships, p_reviewer public.memberships, p_assembler public.memberships,
  p_purpose text, p_routing text, p_expires_at timestamptz, p_action text
)
returns uuid[] language plpgsql as $$
declare
  company uuid := p_authorizer.company_id;
  envelope uuid := gen_random_uuid();
  review uuid := gen_random_uuid();
  review_mode text := case when p_assembler.id is null then 'standard' else 'sealed' end;
  commitment bytea := decode(repeat('ca', 32), 'hex');
  wrapper jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  operations uuid[];
begin
  insert into opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version)
  values (company, p_purpose, review_mode, 'disclosure', 1), (company, p_purpose, review_mode, 'access-logging', 1)
  on conflict do nothing;
  if p_purpose = 'signing' then
    insert into opencharter_private.signing_review_policy_versions
      (company_id, purpose, mode, kind, version, retention_days)
    values (company, p_purpose, review_mode, 'electronic-consent', 1, null),
      (company, p_purpose, review_mode, 'private-evidence-retention', 1, 90)
    on conflict do nothing;
  end if;

  insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values (company, envelope, p_purpose, review_mode,
    case when review_mode = 'standard' then 1 end, case when review_mode = 'standard' then wrapper end);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  values (company, envelope, review, 1, review_mode, commitment,
    case when review_mode = 'sealed' then jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('0', 32)) end,
    p_routing);
  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
      contact_version_id, purpose, mode, role, routing, serial_slot, wrapped_delivery_contact)
  select company, envelope, review, 1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    p_purpose, review_mode, case when p_purpose = 'signing' then 'signer' else 'viewer' end,
    p_routing, case when p_routing = 'serial' then slot::smallint end, wrapper
  from generate_series(1, 2) as slots(slot);

  update opencharter_private.signing_envelopes
  set state = 'reviewed', current_review_revision_id = review, current_review_revision_number = 1
  where (company_id, id) = (company, envelope);
  insert into opencharter_private.signing_review_terms
    (company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode,
      reviewer_id, reviewer_membership_id, reviewer_membership_updated_at, expires_at, disclosure_version,
      access_logging_version, electronic_consent_version, private_evidence_retention_version,
      assembler_id, assembler_membership_id, assembler_membership_updated_at)
  values (company, envelope, review, 1, p_purpose, review_mode, p_reviewer.user_id, p_reviewer.id,
    p_reviewer.updated_at, p_expires_at, 1, 1, case when p_purpose = 'signing' then 1 end,
    case when p_purpose = 'signing' then 1 end, p_assembler.user_id, p_assembler.id, p_assembler.updated_at);

  insert into opencharter_private.signing_delivery_decisions
    (company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode, review_commitment,
      administrator_id, administrator_membership_id, administrator_membership_updated_at, action, operation_id, evidence_id)
  values (company, envelope, review, 1, p_purpose, review_mode, commitment, p_authorizer.user_id,
    p_authorizer.id, p_authorizer.updated_at, p_action, gen_random_uuid(), gen_random_uuid());
  select array_agg(i.operation_id order by a.serial_slot nulls last, a.assignment_id) into operations
  from opencharter_private.signing_invitation_intents as i
  join opencharter_private.signing_envelope_recipients as a
    on (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id) =
      (i.company_id, i.envelope_id, i.review_revision_id, i.assignment_id)
  where (i.company_id, i.envelope_id, i.review_revision_id) = (company, envelope, review);
  return operations;
end;
$$;

do $fixture$
declare
  home constant uuid := 'c1290000-0000-4000-8000-000000000001';
  away constant uuid := 'c1290000-0000-4000-8000-000000000002';
  authorizer_user uuid := gen_random_uuid();
  reviewer_user uuid := gen_random_uuid();
  assembler_user uuid := gen_random_uuid();
  outsider_user uuid := gen_random_uuid();
  authorizer public.memberships;
  reviewer public.memberships;
  assembler public.memberships;
  outsider public.memberships;
  worker uuid := gen_random_uuid();
  successor uuid := gen_random_uuid();
  command uuid := gen_random_uuid();
  next_command uuid := gen_random_uuid();
  other_command uuid := gen_random_uuid();
  browser uuid := gen_random_uuid();
  grant_id uuid;
  account_id uuid;
  home_work uuid[];
  away_work uuid[];
  serial_work uuid[];
  capped_work uuid[];
  capped_expiry timestamptz;
  regular_expiry timestamptz := clock_timestamp() + interval '1 day';
  first_claim opencharter_private.signing_invitation_claims;
  takeover opencharter_private.signing_invitation_claims;
  active_intent opencharter_private.signing_invitation_intents;
  eligibility record;
  eligibility_started_at timestamptz;
  catchup_review uuid := gen_random_uuid();
  table_name constant text := 'opencharter_private.signing_invitation_claims';
  append_signature constant text :=
    'opencharter_private.append_signing_invitation_claim(uuid, uuid, uuid, uuid, bigint)';
  append_sql constant text := 'select opencharter_private.append_signing_invitation_claim(%L, %L, %L, %L, %L)';
  eligibility_signature constant text :=
    'opencharter_private.lock_initial_signing_invitation_eligibility(uuid, uuid, uuid, bigint)';
  eligibility_sql constant text :=
    'select * from opencharter_private.lock_initial_signing_invitation_eligibility(%L, %L)';
  insert_sql constant text := 'insert into opencharter_private.signing_invitation_claims
    (company_id, intent_operation_id, claim_command_id, worker_instance_id, fence) values (%L, %L, %L, %L, 1)';
  invalid constant text := 'Invalid signing invitation claim';
  duplicate constant text := 'Signing invitation claim command already used';
  rls_denial constant text := 'new row violates row-level security policy for table "signing_invitation_claims"';
  same_tenant_insert text;
  other_tenant_insert text;
  db_role text;
  app_role text;
  affected integer;
begin
  set local row_security = on;
  insert into public.companies (id, name) values (home, 'Fictional claim home'), (away, 'Fictional claim away');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[authorizer_user, reviewer_user, assembler_user, outsider_user, browser]) as users(id);
  insert into public.memberships (company_id, user_id, role) values (home, authorizer_user, 'admin')
  returning * into authorizer;
  insert into public.memberships (company_id, user_id, role) values (home, reviewer_user, 'admin')
  returning * into reviewer;
  insert into public.memberships (company_id, user_id, role) values (home, assembler_user, 'admin')
  returning * into assembler;
  insert into public.memberships (company_id, user_id, role) values (away, outsider_user, 'admin')
  returning * into outsider;
  insert into public.company_keys (company_id, wrapped_key, created_by)
  select tenant, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), actor
  from (values (home, authorizer.user_id), (away, outsider.user_id)) as keys(tenant, actor);

  home_work := pg_temp.signing_claim_fixture(authorizer, reviewer, null, 'signing', 'parallel',
    regular_expiry, 'approve_send');
  away_work := pg_temp.signing_claim_fixture(outsider, outsider, null, 'secure-send', 'parallel',
    regular_expiry, 'approve_share');
  serial_work := pg_temp.signing_claim_fixture(authorizer, reviewer, assembler, 'signing', 'serial',
    regular_expiry, 'approve_send');
  perform pg_temp.assert_signing_claim(cardinality(home_work) = 2 and cardinality(away_work) = 2
    and cardinality(serial_work) = 2 and pg_temp.signing_claim_fixture(
      authorizer, reviewer, null, 'signing', 'parallel', regular_expiry, 'reject'
    ) is null, 'positive decisions bind each assignment and a rejection creates no claimable intent');

  for active_intent in
    select i.* from opencharter_private.signing_invitation_intents as i
    where (i.company_id, i.operation_id) in ((home, home_work[1]), (home, serial_work[1]), (away, away_work[1]))
  loop
    eligibility_started_at := clock_timestamp();
    select * into strict eligibility from opencharter_private.lock_initial_signing_invitation_eligibility(
      active_intent.company_id, active_intent.operation_id
    );
    perform pg_temp.assert_signing_claim(
      (eligibility.envelope_id, eligibility.review_revision_id, eligibility.review_revision_number,
        eligibility.assignment_id, eligibility.purpose, eligibility.mode, eligibility.recipient_role) =
      (active_intent.envelope_id, active_intent.review_revision_id, active_intent.review_revision_number,
        active_intent.assignment_id, active_intent.purpose, active_intent.mode, active_intent.recipient_role)
      and eligibility.expires_at = regular_expiry
      and eligibility.checked_at between eligibility_started_at and clock_timestamp(),
      'direct eligibility binds the exact parallel signer, first serial signer and secure-send viewer');
  end loop;
  perform pg_temp.assert_signing_claim(not exists (
    select 1 from opencharter_private.signing_invitation_claims where company_id in (home, away)
  ), 'direct eligibility writes no claim history');

  perform pg_temp.assert_signing_claim(not exists (
    select 1 from (values ('public.companies', 'RowShareLock'), ('public.memberships', 'RowShareLock'),
      ('auth.users', 'RowShareLock'), ('opencharter_private.signing_envelopes', 'RowShareLock'),
      ('opencharter_private.signing_envelope_reviews', 'RowShareLock'),
      ('opencharter_private.signing_envelope_recipients', 'RowShareLock')) as expected(relation, mode)
    where not exists (
      select 1 from pg_catalog.pg_locks as l where l.pid = pg_backend_pid() and l.granted
        and l.relation = expected.relation::regclass and l.mode = expected.mode
    )
  ), 'eligibility retains the company, grants, accounts, envelope, review and assignment lock footprint');

  perform pg_temp.deny_signing_claim(format(eligibility_sql, home, gen_random_uuid()),
    '23514', 'direct lookup cannot use an unknown intent', invalid);
  perform pg_temp.deny_signing_claim(format(eligibility_sql, away, home_work[1]),
    '23514', 'direct lookup cannot cross tenants', invalid);
  perform pg_temp.deny_signing_claim(format(eligibility_sql, home, serial_work[2]),
    '23514', 'direct lookup rejects the later serial stage', invalid);
  perform pg_temp.deny_signing_claim(format(
    'select * from opencharter_private.lock_initial_signing_invitation_eligibility(%L, %L, %L)',
    home, home_work[1], command
  ), '23514', 'command and fence must be supplied together', invalid);

  perform pg_temp.deny_signing_claim(format(append_sql, home, gen_random_uuid(), command, worker, 1),
    '23514', 'unknown intent', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, away, home_work[1], command, worker, 1),
    '23514', 'different tenant binding', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], command, null, 1),
    '23514', 'missing exact worker', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], command, worker, 0),
    '23514', 'nonpositive predecessor', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], command, worker, 2),
    '23514', 'first fence must be one', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, home, serial_work[2], command, worker, 1),
    '23514', 'later serial slot needs earlier receipts', invalid);

  foreach grant_id in array array[authorizer.id, reviewer.id, assembler.id] loop
    begin
      update public.memberships set workspace_scopes = workspace_scopes where id = grant_id;
      perform pg_temp.deny_signing_claim(format(eligibility_sql, home, serial_work[1]),
        '23514', 'direct lookup rejects a stale authorizer, reviewer or assembler version', invalid);
      perform pg_temp.deny_signing_claim(format(append_sql, home, serial_work[1], command, worker, 1),
        '23514', 'same-role, same-scope edit invalidates an exact grant version', invalid);
      raise exception 'Restore the authorized grant' using errcode = 'OC901';
    exception when sqlstate 'OC901' then
      null;
    end;
  end loop;
  foreach account_id in array array[authorizer.user_id, reviewer.user_id, assembler.user_id] loop
    begin
      update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = account_id;
      perform pg_temp.deny_signing_claim(format(eligibility_sql, home, serial_work[1]),
        '23514', 'direct lookup requires every applicable live account', invalid);
      perform pg_temp.deny_signing_claim(format(append_sql, home, serial_work[1], command, worker, 1),
        '23514', 'withdrawn account eligibility', invalid);
      raise exception 'Restore the eligible account' using errcode = 'OC902';
    exception when sqlstate 'OC902' then
      null;
    end;
  end loop;
  perform opencharter_private.append_signing_invitation_claim(home, serial_work[1], gen_random_uuid(), worker, 1);

  begin
    perform opencharter_private.append_signing_invitation_claim(home, home_work[2], other_command, worker, 1);
    raise exception 'Roll back successful claim statement' using errcode = 'OC903';
  exception when sqlstate 'OC903' then
    perform pg_temp.assert_signing_claim(not exists (select 1 from opencharter_private.signing_invitation_claims
      where company_id = home and claim_command_id = other_command), 'failed transaction leaves no claim or command');
  end;
  perform opencharter_private.append_signing_invitation_claim(home, home_work[2], other_command, worker, 1);
  perform opencharter_private.append_signing_invitation_claim(away, away_work[1], gen_random_uuid(), worker, 1);
  perform opencharter_private.append_signing_invitation_claim(home, home_work[1], command, worker, 1);
  select * into strict first_claim from opencharter_private.signing_invitation_claims
  where (company_id, intent_operation_id, fence) = (home, home_work[1], 1);
  perform pg_temp.assert_signing_claim(first_claim.claim_command_id = command and first_claim.worker_instance_id = worker
    and first_claim.claimed_at <= clock_timestamp()
    and first_claim.lease_expires_at = first_claim.claimed_at + interval '5 seconds',
    'owner sees the exact worker, command and database-stamped lease');
  perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], next_command, successor, 2),
    '23514', 'live lease blocks a different worker', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], command, worker, 1),
    '23505', 'exact command replay is lookup only', duplicate);
  perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], command, successor, 1),
    '23505', 'same command cannot change worker', duplicate);
  perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[2], command, worker, 2),
    '23505', 'same command cannot change assignment and fence', duplicate);
  perform pg_temp.deny_signing_claim(format(append_sql, away, away_work[2], command, worker, 1),
    '23505', 'cross-tenant native command collision has fixed diagnostics', duplicate);
  begin
    update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = authorizer.user_id;
    perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], command, worker, 1),
      '23505', 'same-tenant command reuse precedes the final account check', duplicate);
    raise exception 'Restore account after the precedence test' using errcode = 'OC902';
  exception when sqlstate 'OC902' then
    null;
  end;

  capped_expiry := clock_timestamp() + interval '4 seconds';
  capped_work := pg_temp.signing_claim_fixture(authorizer, reviewer, null, 'signing', 'parallel',
    capped_expiry, 'approve_send');
  perform opencharter_private.append_signing_invitation_claim(home, capped_work[1], gen_random_uuid(), worker, 1);
  perform pg_temp.assert_signing_claim((select lease_expires_at = capped_expiry
    from opencharter_private.signing_invitation_claims where (company_id, intent_operation_id, fence) =
      (home, capped_work[1], 1)), 'lease is capped by the pinned authorization expiry');

  -- Wait for stored database deadlines, using neither a write bypass nor a mocked clock.
  perform pg_sleep_until(greatest(first_claim.lease_expires_at, capped_expiry));
  perform pg_temp.deny_signing_claim(format(eligibility_sql, home, capped_work[2]),
    '23514', 'direct eligibility stops at the exclusive expiry', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, home, capped_work[2], gen_random_uuid(), worker, 1),
    '23514', 'authorization expiry is exclusive', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], next_command, successor, 3),
    '23514', 'expired lease still requires a consecutive fence', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], next_command, worker, 1),
    '23514', 'an expired fence cannot be renewed', invalid);
  perform opencharter_private.append_signing_invitation_claim(home, home_work[1], next_command, successor, 2);
  select * into strict takeover from opencharter_private.signing_invitation_claims
  where (company_id, intent_operation_id, fence) = (home, home_work[1], 2);
  perform pg_temp.assert_signing_claim(takeover.worker_instance_id = successor
    and takeover.claimed_at >= first_claim.lease_expires_at
    and exists (select 1 from opencharter_private.signing_invitation_claims as c
      where (c.company_id, c.intent_operation_id, c.fence, c.claim_command_id, c.worker_instance_id,
        c.claimed_at, c.lease_expires_at) =
        (home, home_work[1], 1, command, worker, first_claim.claimed_at, first_claim.lease_expires_at)),
    'takeover starts at or after expiry and prior evidence is intact');
  perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], command, worker, 1),
    '23505', 'superseded command remains reserved', duplicate);

  select * into strict active_intent from opencharter_private.signing_invitation_intents
  where (company_id, operation_id) = (home, serial_work[1]);
  update opencharter_private.signing_envelopes set state = 'completed'
  where (company_id, id) = (home, active_intent.envelope_id);
  perform pg_temp.deny_signing_claim(format(eligibility_sql, home, serial_work[1]),
    '23514', 'direct eligibility requires the reviewed stage', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, home, serial_work[1], gen_random_uuid(), successor, 2),
    '23514', 'completed review cannot authorize takeover', invalid);

  select * into strict active_intent from opencharter_private.signing_invitation_intents
  where (company_id, operation_id) = (away, away_work[2]);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, recipient_routing)
  values (away, active_intent.envelope_id, catchup_review, 2, 'standard', decode(repeat('cd', 32), 'hex'), 'parallel');
  update opencharter_private.signing_envelopes
  set current_review_revision_id = catchup_review, current_review_revision_number = 2
  where (company_id, id) = (away, active_intent.envelope_id);
  perform pg_temp.deny_signing_claim(format(eligibility_sql, away, away_work[2]),
    '23514', 'direct eligibility rejects a superseded review', invalid);
  perform pg_temp.deny_signing_claim(format(append_sql, away, away_work[2], gen_random_uuid(), worker, 1),
    '23514', 'superseded review cannot authorize a first claim', invalid);

  perform pg_temp.assert_signing_claim((select provolatile = 'v' and not prosecdef
    and proconfig = array['search_path=pg_catalog, pg_temp']
    from pg_catalog.pg_proc where oid = eligibility_signature::regprocedure),
    'eligibility is a volatile invoker with a fixed search path');
  perform pg_temp.assert_signing_claim((select relrowsecurity and relforcerowsecurity from pg_catalog.pg_class
    where oid = table_name::regclass), 'claim RLS is enabled and forced');
  perform pg_temp.assert_signing_claim((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = table_name::regclass and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and ((tgname = 'signing_invitation_claims_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_invitation_claims_keep_history_on_truncate' and tgtype = 2 + 32))),
    'claim history guards cover row changes and whole-table removal');
  perform pg_temp.deny_signing_claim(format('update %s set fence = 1', table_name), '55000', 'owner cannot update');
  perform pg_temp.deny_signing_claim(format('delete from %s', table_name), '55000', 'owner cannot delete');
  perform pg_temp.assert_signing_claim((select count(*) = 6 and count(*) filter (where company_id = away) = 1
    from opencharter_private.signing_invitation_claims where company_id in (home, away)),
    'owner reads both populated tenants and all retained fences');

  same_tenant_insert := format(insert_sql, home, home_work[1], gen_random_uuid(), worker);
  other_tenant_insert := format(insert_sql, away, away_work[1], gen_random_uuid(), worker);
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_claim(not has_table_privilege(db_role, table_name,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      and not has_any_column_privilege(db_role, table_name, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not has_function_privilege(db_role, append_signature, 'EXECUTE')
      and not has_function_privilege(db_role, eligibility_signature, 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.prepare_signing_invitation_claim()', 'EXECUTE')
      and not has_function_privilege(db_role,
        'opencharter_private.check_inserted_signing_invitation_claims()', 'EXECUTE'),
      db_role || ' has no effective table, column or function privileges');
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', authorizer.user_id)::text, true);
    execute format('set local role %I', db_role);
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, home),
      '42501', db_role || ' same-tenant ACL read');
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, away),
      '42501', db_role || ' other-tenant ACL read');
    perform pg_temp.deny_signing_claim(same_tenant_insert, '42501', db_role || ' ACL insert');
    perform pg_temp.deny_signing_claim(format('update %s set fence = 1', table_name), '42501', db_role || ' ACL update');
    perform pg_temp.deny_signing_claim(format('delete from %s', table_name), '42501', db_role || ' ACL delete');
    perform pg_temp.deny_signing_claim(format(append_sql, home, home_work[1], gen_random_uuid(), worker, 2),
      '42501', db_role || ' private append ACL');
    perform pg_temp.deny_signing_claim(format(eligibility_sql, home, home_work[1]),
      '42501', db_role || ' private eligibility ACL');
    set local role none;
  end loop;

  grant insert on opencharter_private.signing_invitation_claims to service_role;
  set local role service_role;
  perform pg_temp.deny_signing_claim(same_tenant_insert, '23502', 'worker table grant cannot stamp a lease');
  set local role none;

  grant select, insert, update, delete on opencharter_private.signing_invitation_claims to anon, authenticated, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'authenticator'] loop
    for app_role in select unnest(case when db_role = 'authenticated'
      then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
    loop
      if db_role = 'authenticated' and app_role <> 'nonmember' then
        insert into public.memberships (company_id, user_id, role) values (home, browser, app_role)
        on conflict (company_id, user_id) do update set role = excluded.role;
      elsif app_role = 'nonmember' then
        delete from public.memberships where company_id = home and user_id = browser;
      end if;
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser)::text, true);
      execute format('set local role %I', db_role);
      perform pg_temp.assert_signing_claim(row_security_active(table_name::regclass)
        and has_table_privilege(table_name, 'SELECT') and has_table_privilege(table_name, 'INSERT')
        and has_table_privilege(table_name, 'UPDATE') and has_table_privilege(table_name, 'DELETE'),
        app_role || ' has temporary grants under active RLS');
      if db_role = 'authenticated' then
        perform pg_temp.assert_signing_claim(opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' membership control');
      end if;
      execute format('select count(*) from %s where company_id in (%L, %L)', table_name, home, away) into affected;
      perform pg_temp.assert_signing_claim(affected = 0, app_role || ' RLS hides both tenants');
      perform pg_temp.deny_signing_claim(same_tenant_insert, '42501', app_role || ' RLS insert same tenant', rls_denial);
      perform pg_temp.deny_signing_claim(other_tenant_insert, '42501', app_role || ' RLS insert other tenant', rls_denial);
      execute format('update %s set fence = 1', table_name);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_claim(affected = 0, app_role || ' unconditional RLS update');
      execute format('delete from %s', table_name);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_claim(affected = 0, app_role || ' unconditional RLS delete');
      set local role none;
    end loop;
  end loop;

  raise exception 'Roll back invitation claim fixtures' using errcode = 'OC129';
exception when sqlstate 'OC129' then
  perform pg_temp.assert_signing_claim(not exists (select 1 from public.companies where id in (home, away))
    and not exists (select 1 from opencharter_private.signing_invitation_claims where company_id in (home, away))
    and not has_table_privilege('anon', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticated', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticator', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('service_role', table_name, 'INSERT'),
    'fixture data and temporary grants were rolled back independently');
end;
$fixture$;


-- Exercise closure independently of the claim fixtures above.
create function pg_temp.issue_signing_claim_sql(
  p_intent opencharter_private.signing_invitation_intents, p_claim uuid, p_worker uuid, p_command uuid,
  p_verifier text, p_expires_at timestamptz, p_dispatch_deadline timestamptz default null, p_fence bigint default 1
)
returns text language sql as $$
  select format(
    'select opencharter_private.close_initial_signing_invitation_claim(
      %L, %L, %L, %L, %L, %L, ''issued'', %L, %L, %L, %L, %L, %L, %L, 1, %L, %L)',
    p_intent.company_id, p_intent.operation_id, p_claim, p_worker, p_fence, p_command,
    p_intent.envelope_id, p_intent.review_revision_id, p_intent.assignment_id, p_intent.credential_purpose,
    p_intent.mode, p_intent.recipient_role, p_verifier, p_expires_at, p_dispatch_deadline
  )
$$;

-- A rolled-back statement trigger holds the write through the lease deadline.
-- The normal closure statement check must still unwind the two inserts.
create function pg_temp.delay_signing_invitation_closure()
returns trigger language plpgsql as $$
begin
  perform pg_sleep(5);
  return null;
end;
$$;

do $closure_fixture$
declare
  home constant uuid := 'c1420000-0000-4000-8000-000000000001';
  away constant uuid := 'c1420000-0000-4000-8000-000000000002';
  home_user uuid := gen_random_uuid();
  away_user uuid := gen_random_uuid();
  browser uuid := gen_random_uuid();
  home_admin public.memberships;
  away_admin public.memberships;
  work uuid[];
  serial_work uuid[];
  initial opencharter_private.signing_invitation_intents;
  viewer opencharter_private.signing_invitation_intents;
  terminal opencharter_private.signing_invitation_intents;
  later_slot opencharter_private.signing_invitation_intents;
  wrong_context opencharter_private.signing_invitation_intents;
  worker uuid := gen_random_uuid();
  other_worker uuid := gen_random_uuid();
  initial_claim uuid := gen_random_uuid();
  viewer_claim uuid := gen_random_uuid();
  terminal_claim uuid := gen_random_uuid();
  next_claim uuid := gen_random_uuid();
  initial_command uuid := gen_random_uuid();
  viewer_command uuid := gen_random_uuid();
  terminal_command uuid := gen_random_uuid();
  legacy_issuance uuid;
  initial_issuance uuid;
  viewer_issuance uuid;
  terminal_issuance uuid;
  verifier constant text := repeat('P', 42) || 'A';
  view_verifier constant text := repeat('Q', 43);
  existing_verifier constant text := repeat('R', 42) || 'A';
  legacy_verifier constant text := repeat('T', 42) || 'A';
  review_deadline timestamptz := clock_timestamp() + interval '2 days';
  view_deadline timestamptz := clock_timestamp() + interval '30 minutes';
  invitation_deadline timestamptz := date_trunc('milliseconds', clock_timestamp() + interval '20 minutes');
  dispatch_by timestamptz;
  lease_deadline timestamptz;
  invalid constant text := 'Invalid signing invitation closure';
  duplicate_command constant text := 'Signing invitation closure identity already used';
  table_name constant text := 'opencharter_private.signing_invitation_closures';
  close_signature constant text := 'opencharter_private.close_initial_signing_invitation_claim(
    uuid, uuid, uuid, uuid, bigint, uuid, text, uuid, uuid, uuid, text, text, text, text, bigint, timestamptz, timestamptz
  )';
  close_sql constant text := 'select opencharter_private.close_initial_signing_invitation_claim(%L, %L, %L, %L, %L, %L, %L)';
  raw_insert constant text := 'insert into opencharter_private.signing_invitation_closures
    (company_id, intent_operation_id, claim_command_id, worker_instance_id, fence, closure_command_id, outcome, issuance_id)
    values (%L, %L, %L, %L, 1, %L, %L, %L)';
  claim_sql constant text := 'select opencharter_private.append_signing_invitation_claim(%L, %L, %L, %L, %L)';
  rls_denial constant text := 'new row violates row-level security policy for table "signing_invitation_closures"';
  same_tenant_insert text;
  other_tenant_insert text;
  db_role text;
  app_role text;
  affected integer;
begin
  set local row_security = on;
  insert into public.companies (id, name) values (home, 'Fictional closure home'), (away, 'Fictional closure away');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[home_user, away_user, browser]) as users(id);
  insert into public.memberships (company_id, user_id, role) values (home, home_user, 'admin')
    returning * into home_admin;
  insert into public.memberships (company_id, user_id, role) values (away, away_user, 'admin')
    returning * into away_admin;
  insert into public.company_keys (company_id, wrapped_key, created_by)
  select tenant, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), actor
  from (values (home, home_user), (away, away_user)) as keys(tenant, actor);

  work := pg_temp.signing_claim_fixture(home_admin, home_admin, null, 'signing', 'parallel',
    review_deadline, 'approve_send');
  select * into strict initial from opencharter_private.signing_invitation_intents
  where (company_id, operation_id) = (home, work[1]);
  select * into strict terminal from opencharter_private.signing_invitation_intents
  where (company_id, operation_id) = (home, work[2]);
  work := pg_temp.signing_claim_fixture(away_admin, away_admin, null, 'secure-send', 'parallel',
    view_deadline, 'approve_share');
  select * into strict viewer from opencharter_private.signing_invitation_intents
  where (company_id, operation_id) = (away, work[1]);
  serial_work := pg_temp.signing_claim_fixture(home_admin, home_admin, null, 'signing', 'serial',
    review_deadline, 'approve_send');
  select * into strict later_slot from opencharter_private.signing_invitation_intents
  where (company_id, operation_id) = (home, serial_work[2]);

  perform pg_temp.deny_signing_claim(format(claim_sql, home, later_slot.operation_id, gen_random_uuid(), worker, 1),
    '23514', 'later serial slot cannot acquire an initial lease', 'Invalid signing invitation claim');
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    later_slot, gen_random_uuid(), worker, initial_command, verifier, invitation_deadline
  ), '23514', 'later serial slot cannot issue', invalid);

  perform opencharter_private.append_signing_invitation_claim(home, initial.operation_id, initial_claim, worker, 1);
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    initial, initial_claim, other_worker, initial_command, verifier, invitation_deadline
  ), '23514', 'wrong worker cannot bind the exact claim', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    initial, gen_random_uuid(), worker, initial_command, verifier, invitation_deadline
  ), '23514', 'wrong claim command cannot bind the lease', invalid);

  wrong_context := initial;
  wrong_context.company_id := away;
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    wrong_context, initial_claim, worker, initial_command, verifier, invitation_deadline
  ), '23514', 'cannot close an intent from another company', invalid);
  wrong_context := initial;
  wrong_context.assignment_id := terminal.assignment_id;
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    wrong_context, initial_claim, worker, initial_command, verifier, invitation_deadline
  ), '23514', 'other reviewed assignment cannot inherit the lease', invalid);
  wrong_context := initial;
  wrong_context.credential_purpose := 'view';
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    wrong_context, initial_claim, worker, initial_command, verifier, invitation_deadline
  ), '23514', 'signing lease cannot issue a view credential', invalid);
  wrong_context := initial;
  wrong_context.review_revision_id := viewer.review_revision_id;
  wrong_context.mode := 'sealed';
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    wrong_context, initial_claim, worker, initial_command, verifier, invitation_deadline
  ), '23514', 'another review and mode cannot inherit the lease', invalid);

  begin
    update public.memberships set workspace_scopes = workspace_scopes where id = home_admin.id;
    perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
      initial, initial_claim, worker, initial_command, verifier, invitation_deadline
    ), '23514', 'same-role grant edit invalidates issuance', invalid);
    raise exception 'Restore the grant fixture' using errcode = 'OC942';
  exception when sqlstate 'OC942' then null;
  end;
  begin
    update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = home_user;
    perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
      initial, initial_claim, worker, initial_command, verifier, invitation_deadline
    ), '23514', 'inactive account invalidates issuance', invalid);
    raise exception 'Restore the account fixture' using errcode = 'OC942';
  exception when sqlstate 'OC942' then null;
  end;

  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(initial, initial_claim, worker, initial_command,
    verifier, date_trunc('milliseconds', clock_timestamp() + interval '25 hours')
  ), '23514', 'invitation expiry cannot exceed 24 hours', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(initial, initial_claim, worker, initial_command,
    verifier, date_trunc('milliseconds', clock_timestamp())
  ), '23514', 'past invitation expiry cannot issue', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(initial, initial_claim, worker, initial_command,
    verifier, invitation_deadline, clock_timestamp() + interval '10 seconds'
  ), '23514', 'dispatch deadline cannot exceed the lease', invalid);

  insert into opencharter_private.signing_guest_invitations (
    company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
    purpose, verifier, key_version, expires_at
  ) values (home, initial.envelope_id, initial.review_revision_id, initial.assignment_id,
    'signing', 'standard', 'signer', 'sign', existing_verifier, 1, invitation_deadline)
  returning issuance_id into legacy_issuance;
  perform pg_temp.deny_signing_claim(format(raw_insert,
    home, initial.operation_id, initial_claim, worker, initial_command, 'issued', legacy_issuance
  ), '23503', 'a pre-existing credential in the exact scope cannot be attached');
  perform pg_temp.deny_signing_claim(format(
    'update opencharter_private.signing_guest_invitations
     set initial_intent_operation_id = %L, initial_closure_command_id = %L where company_id = %L and issuance_id = %L',
     initial.operation_id, initial_command, home, legacy_issuance
  ), '23514', 'an existing credential cannot acquire an initial closure marker', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    initial, initial_claim, worker, initial_command, existing_verifier, invitation_deadline
  ), '23505', 'a verifier conflict cannot reuse the existing row', duplicate_command);

  alter table opencharter_private.signing_guest_invitations disable trigger signing_guest_invitations_issuance_guard;
  insert into opencharter_private.signing_guest_invitations (
    company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
    purpose, verifier, key_version, expires_at
  ) values (home, initial.envelope_id, initial.review_revision_id, initial.assignment_id,
    'signing', 'standard', 'signer', 'sign', legacy_verifier, 1, invitation_deadline);
  alter table opencharter_private.signing_guest_invitations enable always trigger signing_guest_invitations_issuance_guard;
  perform pg_temp.deny_signing_claim(format(raw_insert,
    home, initial.operation_id, initial_claim, worker, initial_command, 'issued', null
  ), '23514', 'a legacy null-ID invitation cannot be attached');
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    initial, initial_claim, worker, initial_command, legacy_verifier, invitation_deadline
  ), '23505', 'a legacy verifier conflict cannot reuse the existing row', duplicate_command);

  select lease_expires_at into strict lease_deadline from opencharter_private.signing_invitation_claims
  where (company_id, intent_operation_id, fence) = (home, initial.operation_id, 1);
  dispatch_by := lease_deadline;
  execute pg_temp.issue_signing_claim_sql(initial, initial_claim, worker, initial_command,
    verifier, invitation_deadline, dispatch_by) into strict initial_issuance;
  perform pg_temp.assert_signing_claim(initial_issuance is not null and exists (
    select 1 from opencharter_private.signing_invitation_closures as c
    join opencharter_private.signing_guest_invitations as v on (v.company_id, v.issuance_id) = (c.company_id, c.issuance_id)
    where (c.company_id, c.intent_operation_id, c.claim_command_id, c.worker_instance_id, c.fence, c.closure_command_id) =
      (home, initial.operation_id, initial_claim, worker, 1, initial_command)
      and (c.outcome, c.issuance_id, c.dispatch_deadline) = ('issued', initial_issuance, dispatch_by)
      and (v.envelope_id, v.review_revision_id, v.assignment_id, v.purpose, v.mode, v.recipient_role) =
        (initial.envelope_id, initial.review_revision_id, initial.assignment_id, 'sign', 'standard', 'signer')
      and (v.initial_intent_operation_id, v.initial_closure_command_id, v.expires_at) =
        (initial.operation_id, initial_command, invitation_deadline)
      and v.issued_at <= c.closed_at and c.closed_at < c.dispatch_deadline
  ), 'exact receipt recovers the issued signing invitation without reading its verifier');
  perform pg_temp.assert_signing_claim(not exists (
    select 1 from opencharter_private.signing_invitation_closures
    where (company_id, intent_operation_id, closure_command_id, claim_command_id, worker_instance_id, fence) in (
      (away, initial.operation_id, initial_command, initial_claim, worker, 1),
      (home, initial.operation_id, initial_command, initial_claim, other_worker, 1),
      (home, initial.operation_id, initial_command, initial_claim, worker, 2)
    )
  ), 'receipt cannot be recovered using a crossed tenant, worker or fence');

  perform opencharter_private.append_signing_invitation_claim(away, viewer.operation_id, viewer_claim, worker, 1);
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    viewer, viewer_claim, worker, viewer_command, view_verifier, date_trunc('milliseconds', view_deadline + interval '1 second')
  ), '23514', 'secure-send credential cannot outlive the exclusive review window', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    viewer, viewer_claim, worker, initial_command, view_verifier, invitation_deadline
  ), '23505', 'a command used by another tenant cannot be reused', duplicate_command);
  perform pg_temp.assert_signing_claim(not exists (
    select 1 from opencharter_private.signing_guest_invitations where company_id = away
  ), 'a closure insert collision rolls the fresh credential back');
  execute pg_temp.issue_signing_claim_sql(viewer, viewer_claim, worker, viewer_command,
    view_verifier, invitation_deadline) into strict viewer_issuance;
  perform pg_temp.assert_signing_claim(viewer_issuance is not null and viewer_issuance <> initial_issuance and exists (
    select 1 from opencharter_private.signing_invitation_closures as c
    join opencharter_private.signing_guest_invitations as v on (v.company_id, v.issuance_id) = (c.company_id, c.issuance_id)
    where (c.company_id, c.intent_operation_id, c.claim_command_id, c.worker_instance_id, c.fence, c.closure_command_id) =
      (away, viewer.operation_id, viewer_claim, worker, 1, viewer_command)
      and (v.assignment_id, v.purpose, v.mode, v.recipient_role) = (viewer.assignment_id, 'view', 'standard', 'viewer')
      and c.issuance_id = viewer_issuance and c.outcome = 'issued' and c.dispatch_deadline is null
  ), 'secure-send issues and recovers its exact viewer credential without a dispatch deadline');

  perform opencharter_private.append_signing_invitation_claim(home, terminal.operation_id, terminal_claim, worker, 1);
  create trigger signing_invitation_closures_00_fixture_delay after insert
    on opencharter_private.signing_invitation_closures for each statement
    execute function pg_temp.delay_signing_invitation_closure();
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    terminal, terminal_claim, worker, terminal_command, verifier || 'A', invitation_deadline
  ), '23514', 'invalid verifier cannot issue', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.issue_signing_claim_sql(
    terminal, terminal_claim, worker, terminal_command, repeat('V', 42) || 'A', invitation_deadline
  ), '23514', 'lease expiry after the inserts rolls back both writes', invalid);
  perform pg_temp.assert_signing_claim(not exists (
    select 1 from opencharter_private.signing_invitation_closures
    where (company_id, intent_operation_id) = (home, terminal.operation_id)
  ) and not exists (
    select 1 from opencharter_private.signing_guest_invitations
    where (company_id, assignment_id) = (home, terminal.assignment_id)
  ), 'statement-end lease failure reserves neither the command nor the credential');

  -- Disable only the synthetic wait. The fixture rollback removes the trigger.
  alter table opencharter_private.signing_invitation_closures disable trigger signing_invitation_closures_00_fixture_delay;
  perform pg_temp.deny_signing_claim(format(close_sql, home, terminal.operation_id, terminal_claim, worker, 1,
    terminal_command, 'cancelled'), '23514', 'elapsed lease cannot close even without issuance', invalid);
  perform opencharter_private.append_signing_invitation_claim(home, terminal.operation_id, next_claim, other_worker, 2);
  perform pg_temp.deny_signing_claim(format(close_sql, home, terminal.operation_id, terminal_claim, worker, 1,
    terminal_command, 'cancelled'), '23514', 'old fence cannot close after takeover', invalid);
  perform pg_temp.deny_signing_claim(format(close_sql, home, terminal.operation_id, next_claim, other_worker, 2,
    terminal_command, 'unknown'), '23514', 'terminal outcome accepts only a fixed vocabulary', invalid);
  terminal_issuance := opencharter_private.close_initial_signing_invitation_claim(
    home, terminal.operation_id, next_claim, other_worker, 2, terminal_command, 'cancelled'
  );
  perform pg_temp.assert_signing_claim(terminal_issuance is null and exists (
    select 1 from opencharter_private.signing_invitation_closures as c
    where (c.company_id, c.intent_operation_id, c.closure_command_id, c.claim_command_id, c.worker_instance_id, c.fence) =
      (home, terminal.operation_id, terminal_command, next_claim, other_worker, 2)
      and c.outcome = 'cancelled' and c.issuance_id is null and c.dispatch_deadline is null
  ), 'terminal receipt closes exactly the current takeover without issuance');

  select lease_expires_at into strict lease_deadline from opencharter_private.signing_invitation_claims
  where (company_id, intent_operation_id, fence) = (home, terminal.operation_id, 2);
  perform pg_sleep(greatest(0, extract(epoch from lease_deadline - clock_timestamp())));
  update opencharter_private.signing_guest_invitations set revoked_at = clock_timestamp()
  where (company_id, issuance_id) = (home, initial_issuance);
  perform pg_temp.deny_signing_claim(format(claim_sql, home, initial.operation_id, gen_random_uuid(), other_worker, 2),
    '23514', 'issued intent cannot be taken over after lease expiry and credential retirement', 'Invalid signing invitation claim');
  perform pg_temp.deny_signing_claim(format(claim_sql, home, terminal.operation_id, gen_random_uuid(), worker, 3),
    '23514', 'terminal intent cannot be taken over after the lease expires', 'Invalid signing invitation claim');
  perform pg_temp.deny_signing_claim(format(close_sql, home, initial.operation_id, initial_claim, worker, 1,
    gen_random_uuid(), 'ineligible'), '23514', 'closed intent cannot get a replacement outcome', invalid);

  perform pg_temp.assert_signing_claim((select relrowsecurity and relforcerowsecurity from pg_catalog.pg_class
    where oid = table_name::regclass), 'closure RLS is enabled and forced');
  perform pg_temp.assert_signing_claim((select count(*) = 4
    and array_agg(p.polcmd::text order by p.polcmd) filter (
      where p.polpermissive and p.polroles = array[0::oid]
        and pg_get_expr(p.polqual, p.polrelid) is not distinct from
          case when p.polcmd in ('d', 'r', 'w') then 'false' end
        and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from
          case when p.polcmd in ('a', 'w') then 'false' end
    ) = array['a', 'd', 'r', 'w']
    from pg_catalog.pg_policy as p where p.polrelid = table_name::regclass),
    'closure policies explicitly deny all four operations');
  perform pg_temp.assert_signing_claim((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = table_name::regclass and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and ((tgname = 'signing_invitation_closures_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_invitation_closures_keep_history_on_truncate' and tgtype = 2 + 32))),
    'closure history guards cover row changes and whole-table removal');
  perform pg_temp.deny_signing_claim(format('update %s set fence = 1', table_name), '55000', 'owner cannot update history');
  perform pg_temp.deny_signing_claim(format('delete from %s', table_name), '55000', 'owner cannot delete history');
  perform pg_temp.assert_signing_claim((select count(*) = 3 and count(*) filter (where company_id = away) = 1
    from opencharter_private.signing_invitation_closures where company_id in (home, away)),
    'owner sees the populated history of both tenants');

  same_tenant_insert := format(raw_insert, home, initial.operation_id, initial_claim, worker, gen_random_uuid(), 'cancelled', null);
  other_tenant_insert := format(raw_insert, away, viewer.operation_id, viewer_claim, worker, gen_random_uuid(), 'cancelled', null);
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_claim(not has_table_privilege(db_role, table_name,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      and not has_any_column_privilege(db_role, table_name, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not has_function_privilege(db_role, close_signature, 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.guard_initial_signing_invitation_issuance()', 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.prepare_signing_invitation_closure()', 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.check_inserted_signing_invitation_closures()', 'EXECUTE'),
      db_role || ' has no effective closure table, column or function privileges');
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', home_user)::text, true);
    execute format('set local role %I', db_role);
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, home),
      '42501', db_role || ' closure same-tenant ACL read');
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, away),
      '42501', db_role || ' closure other-tenant ACL read');
    perform pg_temp.deny_signing_claim(same_tenant_insert, '42501', db_role || ' closure ACL insert');
    perform pg_temp.deny_signing_claim(format('update %s set fence = 1', table_name), '42501', db_role || ' closure ACL update');
    perform pg_temp.deny_signing_claim(format('delete from %s', table_name), '42501', db_role || ' closure ACL delete');
    perform pg_temp.deny_signing_claim(format(close_sql, home, initial.operation_id, initial_claim, worker, 1,
      gen_random_uuid(), 'cancelled'), '42501', db_role || ' closure private helper ACL');
    set local role none;
  end loop;

  grant insert on opencharter_private.signing_invitation_closures to service_role;
  set local role service_role;
  perform pg_temp.deny_signing_claim(same_tenant_insert, '23502', 'worker table grant cannot stamp a closure');
  set local role none;

  grant select, insert, update, delete on opencharter_private.signing_invitation_closures to anon, authenticated, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'authenticator'] loop
    for app_role in select unnest(case when db_role = 'authenticated'
      then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
    loop
      if db_role = 'authenticated' and app_role <> 'nonmember' then
        insert into public.memberships (company_id, user_id, role) values (home, browser, app_role)
        on conflict (company_id, user_id) do update set role = excluded.role;
      elsif app_role = 'nonmember' then
        delete from public.memberships where company_id = home and user_id = browser;
      end if;
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser)::text, true);
      execute format('set local role %I', db_role);
      perform pg_temp.assert_signing_claim(row_security_active(table_name::regclass)
        and has_table_privilege(table_name, 'SELECT') and has_table_privilege(table_name, 'INSERT')
        and has_table_privilege(table_name, 'UPDATE') and has_table_privilege(table_name, 'DELETE'),
        app_role || ' has temporary closure grants under active RLS');
      if db_role = 'authenticated' then
        perform pg_temp.assert_signing_claim(opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' closure membership control');
      end if;
      execute format('select count(*) from %s where company_id in (%L, %L)', table_name, home, away) into affected;
      perform pg_temp.assert_signing_claim(affected = 0, app_role || ' closure RLS hides both tenants');
      perform pg_temp.deny_signing_claim(same_tenant_insert, '42501', app_role || ' closure RLS insert same tenant', rls_denial);
      perform pg_temp.deny_signing_claim(other_tenant_insert, '42501', app_role || ' closure RLS insert other tenant', rls_denial);
      execute format('update %s set fence = 1', table_name);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_claim(affected = 0, app_role || ' unconditional closure RLS update');
      execute format('delete from %s', table_name);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_claim(affected = 0, app_role || ' unconditional closure RLS delete');
      set local role none;
    end loop;
  end loop;

  raise exception 'Roll back invitation closure fixtures' using errcode = 'OC142';
exception when sqlstate 'OC142' then
  perform pg_temp.assert_signing_claim(not exists (select 1 from public.companies where id in (home, away))
    and not exists (select 1 from opencharter_private.signing_invitation_closures where company_id in (home, away))
    and not exists (select 1 from opencharter_private.signing_guest_invitations where company_id in (home, away))
    and not has_table_privilege('anon', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticated', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticator', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('service_role', table_name, 'INSERT'),
    'closure fixtures, credentials, probe trigger and temporary grants rolled back independently');
end;
$closure_fixture$;

-- Dispatch fixtures reuse the reviewed intent setup and roll back separately.
create function pg_temp.signing_dispatch_fixture(
  p_company uuid, p_intent uuid, p_verifier text, p_outcome text default 'issued', p_with_deadline boolean default true
)
returns opencharter_private.signing_invitation_closures language plpgsql as $$
declare
  intent opencharter_private.signing_invitation_intents;
  claim_command uuid := gen_random_uuid();
  worker uuid := gen_random_uuid();
  closure_command uuid := gen_random_uuid();
  deadline timestamptz;
  closure opencharter_private.signing_invitation_closures;
begin
  select * into strict intent from opencharter_private.signing_invitation_intents
  where (company_id, operation_id) = (p_company, p_intent);
  perform opencharter_private.append_signing_invitation_claim(p_company, p_intent, claim_command, worker, 1);
  if p_outcome = 'issued' then
    if p_with_deadline then
      select lease_expires_at into strict deadline from opencharter_private.signing_invitation_claims
      where (company_id, intent_operation_id, fence) = (p_company, p_intent, 1);
    end if;
    execute pg_temp.issue_signing_claim_sql(intent, claim_command, worker, closure_command, p_verifier,
      date_trunc('milliseconds', clock_timestamp() + interval '20 minutes'), deadline);
  else
    perform opencharter_private.close_initial_signing_invitation_claim(
      p_company, p_intent, claim_command, worker, 1, closure_command, p_outcome);
  end if;
  select * into strict closure from opencharter_private.signing_invitation_closures
  where (company_id, intent_operation_id) = (p_company, p_intent);
  return closure;
end;
$$;

create function pg_temp.signing_dispatch_args(
  p_closure opencharter_private.signing_invitation_closures, p_dispatch_id uuid, p_generation integer default 1
)
returns text language sql as $$
  select format('%L, %L, %L, %L, %L, %L, %L, %L, %L, %L', p_closure.company_id, p_closure.intent_operation_id,
    p_closure.closure_command_id, p_closure.issuance_id, p_closure.claim_command_id, p_closure.worker_instance_id,
    p_closure.fence, p_generation, p_closure.dispatch_deadline, p_dispatch_id)
$$;

do $dispatch_fixture$
declare
  home constant uuid := 'c1470000-0000-4000-8000-000000000001';
  away constant uuid := 'c1470000-0000-4000-8000-000000000002';
  home_user uuid := gen_random_uuid();
  away_user uuid := gen_random_uuid();
  browser uuid := gen_random_uuid();
  home_admin public.memberships;
  away_admin public.memberships;
  signing_work uuid[];
  viewer_work uuid[];
  signing_closure opencharter_private.signing_invitation_closures;
  viewer_closure opencharter_private.signing_invitation_closures;
  denied_closure opencharter_private.signing_invitation_closures;
  crossed opencharter_private.signing_invitation_closures;
  signing_dispatch uuid := gen_random_uuid();
  viewer_dispatch uuid := gen_random_uuid();
  signing_recorded_at timestamptz;
  viewer_recorded_at timestamptz;
  recovered_at timestamptz;
  journal_count bigint;
  probe integer;
  state_column text;
  table_name constant text := 'opencharter_private.signing_invitation_dispatch_attempts';
  record_call constant text := 'select opencharter_private.record_initial_signing_invitation_dispatch(';
  find_call constant text := 'select opencharter_private.find_initial_signing_invitation_dispatch(';
  find_signature constant text := 'opencharter_private.find_initial_signing_invitation_dispatch(
    uuid, uuid, uuid, uuid, uuid, uuid, bigint, integer, timestamptz, uuid)';
  record_signature constant text := 'opencharter_private.record_initial_signing_invitation_dispatch(
    uuid, uuid, uuid, uuid, uuid, uuid, bigint, integer, timestamptz, uuid)';
  raw_insert constant text := 'insert into opencharter_private.signing_invitation_dispatch_attempts
    (company_id, intent_operation_id, closure_command_id, issuance_id, dispatch_id) values (%L, %L, %L, %L, %L)';
  invalid constant text := 'Invalid signing invitation dispatch';
  duplicate constant text := 'Signing invitation dispatch identity already used';
  rls_denial constant text := 'new row violates row-level security policy for table "signing_invitation_dispatch_attempts"';
  same_tenant_insert text;
  other_tenant_insert text;
  signing_args text;
  viewer_args text;
  denied_call text;
  db_role text;
  app_role text;
  affected integer;
begin
  set local row_security = on;
  insert into public.companies (id, name) values (home, 'Fictional dispatch home'), (away, 'Fictional dispatch away');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[home_user, away_user, browser]) as users(id);
  insert into public.memberships (company_id, user_id, role) values (home, home_user, 'admin')
    returning * into home_admin;
  insert into public.memberships (company_id, user_id, role) values (away, away_user, 'admin')
    returning * into away_admin;
  insert into public.company_keys (company_id, wrapped_key, created_by)
  select tenant, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), actor
  from (values (home, home_user), (away, away_user)) as keys(tenant, actor);

  signing_work := pg_temp.signing_claim_fixture(home_admin, home_admin, null, 'signing', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_send');
  viewer_work := pg_temp.signing_claim_fixture(away_admin, away_admin, null, 'secure-send', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_share');
  signing_closure := pg_temp.signing_dispatch_fixture(home, signing_work[1], repeat('D', 42) || 'A');
  viewer_closure := pg_temp.signing_dispatch_fixture(away, viewer_work[1], repeat('E', 42) || 'A');
  signing_args := pg_temp.signing_dispatch_args(signing_closure, signing_dispatch);
  viewer_args := pg_temp.signing_dispatch_args(viewer_closure, viewer_dispatch);

  for probe in 1..8 loop
    crossed := signing_closure;
    case probe
      when 1 then crossed.company_id := away;
      when 2 then crossed.intent_operation_id := viewer_closure.intent_operation_id;
      when 3 then crossed.closure_command_id := viewer_closure.closure_command_id;
      when 4 then crossed.issuance_id := viewer_closure.issuance_id;
      when 5 then crossed.claim_command_id := viewer_closure.claim_command_id;
      when 6 then crossed.worker_instance_id := viewer_closure.worker_instance_id;
      when 7 then crossed.fence := 2;
      when 8 then crossed.dispatch_deadline := crossed.dispatch_deadline + interval '1 microsecond';
    end case;
    perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(crossed, signing_dispatch) || ')',
      '23514', 'a changed dispatch coordinate is rejected', invalid);
  end loop;
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(signing_closure, signing_dispatch, 2) || ')',
    '23514', 'only generation one can dispatch', invalid);

  select count(*) into journal_count from opencharter_private.signing_events where company_id in (home, away);
  begin
    execute record_call || signing_args || ')' into strict signing_recorded_at;
    perform pg_temp.assert_signing_claim(signing_recorded_at is not null, 'the rollback trial recorded an attempt');
    raise exception 'Roll back the recorded attempt' using errcode = 'OC147';
  exception when sqlstate 'OC147' then
    execute find_call || signing_args || ')' into signing_recorded_at;
    perform pg_temp.assert_signing_claim(signing_recorded_at is null, 'a rollback leaves no attempt or reservation');
  end;
  execute record_call || signing_args || ')' into strict signing_recorded_at;
  perform pg_temp.deny_signing_claim(record_call || signing_args || ')', '23505', 'exact replay cannot insert', duplicate);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(signing_closure, gen_random_uuid()) || ')',
    '23505', 'a new dispatch ID cannot reopen the same intent', duplicate);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(viewer_closure, signing_dispatch) || ')',
    '23505', 'the opaque dispatch ID is unique across tenants', duplicate);
  execute record_call || viewer_args || ')' into strict viewer_recorded_at;
  perform pg_temp.assert_signing_claim(signing_recorded_at >= signing_closure.closed_at
    and signing_recorded_at < signing_closure.dispatch_deadline
    and viewer_recorded_at >= viewer_closure.closed_at and viewer_recorded_at < viewer_closure.dispatch_deadline,
    'signing and secure send each record one attempt within the exact committed bounds');
  perform pg_temp.assert_signing_claim((select count(*) = journal_count from opencharter_private.signing_events
    where company_id in (home, away)), 'attempts emit no signing journal event');

  update opencharter_private.signing_guest_invitations set revoked_at = clock_timestamp()
  where (company_id, issuance_id) = (home, signing_closure.issuance_id);
  execute find_call || signing_args || ')' into strict recovered_at;
  perform pg_temp.assert_signing_claim(recovered_at = signing_recorded_at,
    'exact recovery returns the original history after revocation');
  execute find_call || pg_temp.signing_dispatch_args(viewer_closure, signing_dispatch) || ')' into recovered_at;
  perform pg_temp.assert_signing_claim(recovered_at is null, 'recovery rejects crossed dispatch and tenant');
  crossed := signing_closure;
  crossed.worker_instance_id := viewer_closure.worker_instance_id;
  execute find_call || pg_temp.signing_dispatch_args(crossed, signing_dispatch) || ')' into recovered_at;
  perform pg_temp.assert_signing_claim(recovered_at is null, 'recovery rejects a changed worker instance');
  perform pg_temp.deny_signing_claim(record_call || signing_args || ')', '23514',
    'revocation prevents a repeated attempt', invalid);

  denied_closure := pg_temp.signing_dispatch_fixture(home, signing_work[2], null, 'cancelled');
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(denied_closure, gen_random_uuid()) || ')',
    '23514', 'terminal closure has no attempt', invalid);
  denied_closure := pg_temp.signing_dispatch_fixture(away, viewer_work[2], repeat('F', 42) || 'A', 'issued', false);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(denied_closure, gen_random_uuid()) || ')',
    '23514', 'issued closure without a deadline has no attempt', invalid);

  viewer_work := pg_temp.signing_claim_fixture(away_admin, away_admin, null, 'secure-send', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_share');
  denied_closure := pg_temp.signing_dispatch_fixture(away, viewer_work[1], repeat('G', 42) || 'A');
  denied_call := record_call || pg_temp.signing_dispatch_args(denied_closure, gen_random_uuid()) || ')';
  foreach state_column in array array['consumed_at', 'revoked_at', 'superseded_at'] loop
    begin
      execute format('update opencharter_private.signing_guest_invitations set %I = clock_timestamp()
        where (company_id, issuance_id) = (%L, %L)', state_column, away, denied_closure.issuance_id);
      perform pg_temp.deny_signing_claim(denied_call, '23514', 'a retired credential cannot dispatch', invalid);
      raise exception 'Roll back credential change' using errcode = 'OC147';
    exception when sqlstate 'OC147' then null;
    end;
  end loop;
  begin
    update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = away_user;
    perform pg_temp.deny_signing_claim(denied_call, '23514', 'an inactive account invalidates eligibility', invalid);
    raise exception 'Roll back account change' using errcode = 'OC147';
  exception when sqlstate 'OC147' then null;
  end;
  begin
    update public.memberships set workspace_scopes = workspace_scopes where id = away_admin.id;
    perform pg_temp.deny_signing_claim(denied_call, '23514', 'same-role same-scope edits invalidate grant versions', invalid);
    raise exception 'Roll back authority change' using errcode = 'OC147';
  exception when sqlstate 'OC147' then null;
  end;
  begin
    update opencharter_private.signing_envelopes set state = 'completed'
    where (company_id, id) = (away, (select envelope_id from opencharter_private.signing_invitation_intents
      where (company_id, operation_id) = (away, viewer_work[1])));
    perform pg_temp.deny_signing_claim(denied_call, '23514', 'a changed envelope stage invalidates the attempt', invalid);
    raise exception 'Roll back stage change' using errcode = 'OC147';
  exception when sqlstate 'OC147' then null;
  end;

  perform pg_temp.assert_signing_claim((select relrowsecurity and relforcerowsecurity from pg_catalog.pg_class
    where oid = table_name::regclass), 'dispatch RLS is enabled and forced');
  perform pg_temp.assert_signing_claim((select count(*) = 4
    and array_agg(p.polcmd::text order by p.polcmd) filter (
      where p.polpermissive and p.polroles = array[0::oid]
        and pg_get_expr(p.polqual, p.polrelid) is not distinct from
          case when p.polcmd in ('d', 'r', 'w') then 'false' end
        and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from
          case when p.polcmd in ('a', 'w') then 'false' end
    ) = array['a', 'd', 'r', 'w']
    from pg_catalog.pg_policy as p where p.polrelid = table_name::regclass),
    'dispatch policies explicitly deny all four operations');
  perform pg_temp.assert_signing_claim((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = table_name::regclass and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and ((tgname = 'signing_invitation_dispatch_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_invitation_dispatch_keep_history_on_truncate' and tgtype = 2 + 32))),
    'dispatch history guards cover row changes and whole-table removal');
  perform pg_temp.assert_signing_claim((select count(*) = 2 from opencharter_private.signing_invitation_dispatch_attempts
    where (company_id, intent_operation_id, dispatch_id, attempted_at) in (
      (home, signing_work[1], signing_dispatch, signing_recorded_at),
      (away, viewer_closure.intent_operation_id, viewer_dispatch, viewer_recorded_at)
    )), 'owner sees exactly one retained attempt per populated tenant');
  perform pg_temp.deny_signing_claim(format('update %s set dispatch_id = %L', table_name, gen_random_uuid()),
    '55000', 'owner cannot update attempt history');
  perform pg_temp.deny_signing_claim(format('delete from %s', table_name), '55000', 'owner cannot delete attempt history');

  same_tenant_insert := format(raw_insert, home, signing_work[1], signing_closure.closure_command_id,
    signing_closure.issuance_id, gen_random_uuid());
  other_tenant_insert := format(raw_insert, away, viewer_closure.intent_operation_id, viewer_closure.closure_command_id,
    viewer_closure.issuance_id, gen_random_uuid());
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_claim(not has_table_privilege(db_role, table_name,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      and not has_any_column_privilege(db_role, table_name, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not has_function_privilege(db_role, record_signature, 'EXECUTE')
      and not has_function_privilege(db_role, find_signature, 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.prepare_signing_invitation_dispatch()', 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.check_signing_invitation_dispatch_deadline()', 'EXECUTE'),
      db_role || ' has no effective dispatch table, column or function privileges');
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', home_user)::text, true);
    execute format('set local role %I', db_role);
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, home),
      '42501', db_role || ' same-tenant ACL read');
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, away),
      '42501', db_role || ' other-tenant ACL read');
    perform pg_temp.deny_signing_claim(same_tenant_insert, '42501', db_role || ' ACL insert');
    perform pg_temp.deny_signing_claim(format('update %s set dispatch_id = %L', table_name, gen_random_uuid()),
      '42501', db_role || ' ACL update');
    perform pg_temp.deny_signing_claim(format('delete from %s', table_name), '42501', db_role || ' ACL delete');
    perform pg_temp.deny_signing_claim(record_call || signing_args || ')', '42501', db_role || ' private record ACL');
    perform pg_temp.deny_signing_claim(find_call || signing_args || ')', '42501', db_role || ' private recovery ACL');
    set local role none;
  end loop;

  grant insert on opencharter_private.signing_invitation_dispatch_attempts to service_role;
  set local role service_role;
  perform pg_temp.deny_signing_claim(same_tenant_insert, '23502', 'worker table grant cannot stamp an attempt');
  set local role none;

  grant select, insert, update, delete on opencharter_private.signing_invitation_dispatch_attempts
    to anon, authenticated, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'authenticator'] loop
    for app_role in select unnest(case when db_role = 'authenticated'
      then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
    loop
      if db_role = 'authenticated' and app_role <> 'nonmember' then
        insert into public.memberships (company_id, user_id, role) values (home, browser, app_role)
        on conflict (company_id, user_id) do update set role = excluded.role;
      elsif app_role = 'nonmember' then
        delete from public.memberships where (company_id, user_id) = (home, browser);
      end if;
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser)::text, true);
      execute format('set local role %I', db_role);
      perform pg_temp.assert_signing_claim(row_security_active(table_name::regclass)
        and has_table_privilege(table_name, 'SELECT') and has_table_privilege(table_name, 'INSERT')
        and has_table_privilege(table_name, 'UPDATE') and has_table_privilege(table_name, 'DELETE'),
        app_role || ' has temporary dispatch grants under active RLS');
      if db_role = 'authenticated' then
        perform pg_temp.assert_signing_claim(opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' dispatch membership control');
      end if;
      execute format('select count(*) from %s where company_id in (%L, %L)', table_name, home, away) into affected;
      perform pg_temp.assert_signing_claim(affected = 0, app_role || ' RLS hides both tenants');
      perform pg_temp.deny_signing_claim(same_tenant_insert, '42501', app_role || ' RLS insert same tenant', rls_denial);
      perform pg_temp.deny_signing_claim(other_tenant_insert, '42501', app_role || ' RLS insert other tenant', rls_denial);
      execute format('update %s set dispatch_id = %L', table_name, gen_random_uuid());
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_claim(affected = 0, app_role || ' constant RLS update');
      execute format('delete from %s', table_name);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_claim(affected = 0, app_role || ' unconditional RLS delete');
      set local role none;
    end loop;
  end loop;

  raise exception 'Roll back invitation dispatch fixtures' using errcode = 'OC147';
exception when sqlstate 'OC147' then
  perform pg_temp.assert_signing_claim(not exists (select 1 from public.companies where id in (home, away))
    and not exists (select 1 from opencharter_private.signing_invitation_dispatch_attempts where company_id in (home, away))
    and not has_table_privilege('anon', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticated', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticator', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('service_role', table_name, 'INSERT'),
    'dispatch fixtures and temporary grants rolled back independently');
end;
$dispatch_fixture$;
