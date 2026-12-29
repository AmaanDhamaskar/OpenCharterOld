-- T160's committed synthetic invitations seed both guest families. This suite
-- adds a second live invitation and an undelivered sibling for ancestry checks.
create function pg_temp.initial_code_case(p_name text)
returns jsonb language sql volatile as $$
  select jsonb_build_object(
    'company', i.company_id, 'intent', i.operation_id, 'closure', c.closure_command_id,
    'issuance', c.issuance_id, 'dispatch', d.dispatch_id, 'parent', v.verifier,
    'operation', gen_random_uuid(), 'command', gen_random_uuid(),
    'principal', gen_random_uuid(), 'worker', gen_random_uuid(), 'custody', gen_random_uuid(),
    'challenge', gen_random_uuid(), 'challengeVerifier', replace(gen_random_uuid()::text, '-', '') || repeat('A', 11),
    'challengeExpiry', date_trunc('milliseconds', clock_timestamp() +
      case when r.name in ('code-sibling', 'code-undelivered') then interval '1 minute' else interval '5 minutes' end),
    'custodyExpiry', clock_timestamp() + interval '25 seconds',
    'dispatchDeadline', clock_timestamp() + interval '15 seconds'
  )
  from pg_temp.redemption_inputs as r
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.verifier) = ((r.args->>'company')::uuid, r.args->>'verifier')
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.operation_id) = (v.company_id, v.initial_intent_operation_id)
  join opencharter_private.signing_invitation_closures as c
    on (c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id) =
      (i.company_id, i.operation_id, v.initial_closure_command_id, v.issuance_id)
  left join opencharter_private.signing_invitation_dispatch_attempts as d
    on (d.company_id, d.intent_operation_id) = (i.company_id, i.operation_id)
  where r.name = p_name;
$$;

create function pg_temp.initial_code_sql(a jsonb, p_part text default 'pair')
returns text language plpgsql stable as $$
declare
  challenge_sql text := format('insert into opencharter_private.signing_guest_challenges
    (company_id, id, invitation_verifier, verifier, expires_at, initial_code_operation_id)
    values (%L, %L, %L, %L, %L, %L)',
    coalesce(a->>'challengeCompany', a->>'company'), a->>'challenge', a->>'parent', a->>'challengeVerifier',
    a->>'challengeExpiry', case when p_part <> 'legacy' then a->>'operation' end);
  work_sql text := format('insert into opencharter_private.signing_initial_code_work
    (company_id, operation_id, intent_operation_id, closure_command_id, issuance_id, invitation_dispatch_id,
     challenge_id, issuance_command_id, service_principal_id, worker_instance_id, custody_owner_id,
     custody_expires_at, dispatch_deadline, issued_at, issuance_transaction_id)
    select %L, %L, %L, %L, %L, %L, %s, %L, %L, %L, %L, %L, %L, %L, %L',
    a->>'company', a->>'operation', a->>'intent', a->>'closure', a->>'issuance', a->>'dispatch',
    case when p_part = 'pair' then 'fresh.id' else quote_literal(a->>'challenge') end,
    a->>'command', a->>'principal', a->>'worker', a->>'custody', a->>'custodyExpiry',
    a->>'dispatchDeadline', a->>'issuedAt', a->>'transactionId');
begin
  return case p_part
    when 'pair' then 'with fresh as (' || challenge_sql || ' returning id) ' || work_sql || ' from fresh'
    when 'work' then work_sql
    else challenge_sql
  end;
end;
$$;

create function pg_temp.consume_initial_code_parent(a jsonb)
returns void language plpgsql as $$
begin
  update opencharter_private.signing_guest_invitations set consumed_at = clock_timestamp()
  where (company_id, verifier) = ((a->>'company')::uuid, a->>'parent');
  perform pg_temp.assert_signing_claim(found, 'synthetic code parent is present');
end;
$$;

create procedure pg_temp.setup_initial_code_work()
language plpgsql as $$
declare
  home uuid := (select (args->>'company')::uuid from pg_temp.redemption_inputs where name = 'signing');
  home_admin public.memberships;
  home_reviewer public.memberships;
  other_work uuid[];
  intent opencharter_private.signing_invitation_intents;
  intent_id uuid;
  claim_id uuid;
  worker_id uuid;
  lease_end timestamptz;
  verifier text;
  sibling opencharter_private.signing_invitation_closures;
  sibling_dispatch uuid := gen_random_uuid();
  a jsonb;
begin
  select m.* into strict home_admin
  from opencharter_private.signing_invitation_intents as i
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.initial_intent_operation_id) = (i.company_id, i.operation_id)
  join public.memberships as m on (m.company_id, m.id) = (i.company_id, i.authorizing_membership_id)
  where v.verifier = (select args->>'verifier' from pg_temp.redemption_inputs where name = 'signing');
  select m.* into strict home_reviewer from public.memberships as m
  where m.company_id = home and m.id <> home_admin.id;

  other_work := pg_temp.signing_claim_fixture(home_admin, home_reviewer, null, 'signing', 'parallel',
    clock_timestamp() + interval '2 minutes', 'approve_send');
  foreach intent_id in array other_work loop
    claim_id := gen_random_uuid();
    worker_id := gen_random_uuid();
    verifier := repeat(case when intent_id = other_work[1] then 'e' else 'f' end, 42) || 'A';
    select * into strict intent from opencharter_private.signing_invitation_intents
    where (company_id, operation_id) = (home, intent_id);
    perform opencharter_private.append_signing_invitation_claim(home, intent_id, claim_id, worker_id, 1);
    select lease_expires_at into strict lease_end from opencharter_private.signing_invitation_claims
    where (company_id, intent_operation_id, fence) = (home, intent_id, 1);
    execute pg_temp.issue_signing_claim_sql(intent, claim_id, worker_id, gen_random_uuid(), verifier,
      date_trunc('milliseconds', clock_timestamp() + interval '90 seconds'), lease_end);
  end loop;
  select * into strict sibling from opencharter_private.signing_invitation_closures
  where (company_id, intent_operation_id) = (home, other_work[1]);
  insert into pg_temp.redemption_inputs values
    ('code-sibling', jsonb_build_object('company', home, 'verifier', repeat('e', 42) || 'A')),
    ('code-undelivered', jsonb_build_object('company', home, 'verifier', repeat('f', 42) || 'A'));
  commit;

  begin
    execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
      pg_temp.signing_dispatch_args(sibling, sibling_dispatch) || ')';
  exception when others then
    raise;
  end;
  a := pg_temp.initial_code_case('code-sibling');
  begin
    -- A marker from a released subtransaction is visible but uncommitted.
    perform pg_temp.consume_initial_code_parent(a);
    perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(a), '23514',
      'code work rejects a same transaction dispatch', 'Invalid signing initial code work');
    raise exception 'Roll back code probe' using errcode = 'OC161';
  exception when sqlstate 'OC161' then null;
  end;
  commit;
end;
$$;

call pg_temp.setup_initial_code_work();

create function pg_temp.wait_for_code_deadline()
returns trigger language plpgsql as $$
begin
  perform pg_sleep_until(new.dispatch_deadline);
  return new;
end;
$$;

begin;
do $code_work$
declare
  signer jsonb := pg_temp.initial_code_case('signing');
  viewer jsonb := pg_temp.initial_code_case('viewer');
  sibling jsonb := pg_temp.initial_code_case('code-sibling');
  undelivered jsonb := pg_temp.initial_code_case('code-undelivered');
  home uuid := (signer->>'company')::uuid;
  away uuid := (viewer->>'company')::uuid;
  table_name constant text := 'opencharter_private.signing_initial_code_work';
  challenge_table constant text := 'opencharter_private.signing_guest_challenges';
  invalid constant text := 'Invalid signing initial code work';
  rls_denial constant text := 'new row violates row-level security policy for table "signing_initial_code_work"';
  browser uuid := gen_random_uuid();
  role_name text;
  app_role text;
  affected integer;
  code_case jsonb;
  variant record;
  deadline timestamptz;
  legacy_id uuid;
  legacy_case jsonb;
  prior_snapshot jsonb;
  update_work constant text := 'update opencharter_private.signing_initial_code_work set dispatch_deadline = now()';
  delete_work constant text := 'delete from opencharter_private.signing_initial_code_work';
begin
  perform pg_temp.assert_signing_claim(
    signer is not null and viewer is not null and sibling is not null and undelivered is not null,
    'both code families and crossed ancestry fixtures exist');

  prior_snapshot := pg_temp.redemption_snapshot(array[home, away]);
  perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(signer), '23514',
    'the unconsumed invitation cannot have a code challenge', 'Signing guest challenge requires a redeemed invitation');

  begin
    create trigger signing_initial_code_work_zz_wait before insert on opencharter_private.signing_initial_code_work
      for each row execute function pg_temp.wait_for_code_deadline();
    perform pg_temp.consume_initial_code_parent(signer);
    deadline := date_trunc('milliseconds', clock_timestamp()) + interval '750 milliseconds';
    perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(signer || jsonb_build_object(
      'dispatchDeadline', deadline, 'challengeExpiry', deadline)), '23514',
      'stale challenge and dispatch deadline are rejected after waiting', invalid);
    raise exception 'Roll back delayed code probe' using errcode = 'OC161';
  exception when sqlstate 'OC161' then null;
  end;
  perform pg_temp.assert_signing_claim(pg_temp.redemption_snapshot(array[home, away]) = prior_snapshot
    and not exists (select 1 from opencharter_private.signing_initial_code_work),
    'code validation failures retain neither side nor the partial parent transition');

  perform pg_temp.consume_initial_code_parent(signer);
  perform pg_temp.consume_initial_code_parent(viewer);
  perform pg_temp.consume_initial_code_parent(sibling);
  perform pg_temp.consume_initial_code_parent(undelivered);

  for variant in select * from (values
    ('missing closure', jsonb_build_object('closure', gen_random_uuid()), '23503', null::text),
    ('wrong closure', jsonb_build_object('closure', sibling->'closure'), '23503', null),
    ('wrong issuance', jsonb_build_object('issuance', sibling->'issuance'), '23503', null),
    ('missing dispatch', jsonb_build_object('dispatch', gen_random_uuid()), '23503', null),
    ('wrong dispatch', jsonb_build_object('dispatch', sibling->'dispatch'), '23503', null),
    ('cross tenant dispatch', jsonb_build_object('dispatch', viewer->'dispatch'), '23503', null),
    ('cross tenant challenge', jsonb_build_object('challengeCompany', away, 'parent', viewer->'parent'), '23503', null),
    ('wrong same tenant challenge parent', jsonb_build_object('parent', sibling->'parent'), '23514', invalid),
    ('expired dispatch deadline', jsonb_build_object('dispatchDeadline', clock_timestamp() - interval '1 second'), '23514', null),
    ('dispatch over thirty seconds', jsonb_build_object('dispatchDeadline', clock_timestamp() + interval '40 seconds',
      'custodyExpiry', clock_timestamp() + interval '1 minute'), '23514', null),
    ('dispatch beyond custody', jsonb_build_object('custodyExpiry', clock_timestamp() + interval '1 second'), '23514', null),
    ('dispatch beyond challenge', jsonb_build_object('challengeExpiry', date_trunc('milliseconds',
      clock_timestamp() + interval '2 seconds')), '23514', invalid),
    ('caller issued time', jsonb_build_object('issuedAt', clock_timestamp()), '23514', invalid),
    ('caller transaction ID', jsonb_build_object('transactionId', pg_current_xact_id()::text), '23514', invalid)
  ) as cases(label, patch, code, message)
  loop
    perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(signer || variant.patch),
      variant.code, 'code work rejects ' || variant.label, variant.message);
  end loop;
  perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(sibling || jsonb_build_object(
    'challengeExpiry', date_trunc('milliseconds', clock_timestamp() + interval '5 minutes'))),
    '23514', 'code work rejects a T35 valid challenge beyond live review authority', invalid);
  begin
    execute pg_temp.initial_code_sql(sibling);
    raise exception 'Roll back valid short authority control' using errcode = 'OC161';
  exception when sqlstate 'OC161' then null;
  end;

  perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(undelivered ||
    jsonb_build_object('dispatch', signer->'dispatch')), '23503', 'code work requires dispatch for its own issuance');
  perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(signer, 'challenge'), '23503',
    'marked challenge cannot be written without matching code work');
  perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(signer, 'work'), '23503',
    'code work cannot be written without matching marked challenge');

  -- An unmarked row still uses T35's verification and revocation lifecycle.
  execute pg_temp.initial_code_sql(undelivered, 'legacy');
  legacy_id := (undelivered->>'challenge')::uuid;
  perform pg_temp.deny_signing_claim(format('update %s set initial_code_operation_id = %L where (company_id, id) = (%L, %L)',
    challenge_table, gen_random_uuid(), home, legacy_id), '23514', 'legacy challenge cannot acquire a code mark',
    'Signing guest challenge code operation is immutable');
  update opencharter_private.signing_guest_challenges set failed_attempts = 1 where (company_id, id) = (home, legacy_id);
  update opencharter_private.signing_guest_challenges set revoked_at = clock_timestamp()
  where (company_id, id) = (home, legacy_id);

  for variant in select * from (values ('consumed', signer), ('revoked', viewer)) as cases(retirement, code_case) loop
    begin
      legacy_id := gen_random_uuid();
      legacy_case := variant.code_case || jsonb_build_object('challenge', legacy_id,
        'challengeVerifier', replace(legacy_id::text, '-', '') || repeat('B', 10) || 'A');
      execute pg_temp.initial_code_sql(legacy_case, 'legacy');
      update opencharter_private.signing_guest_challenges set
        consumed_at = case when variant.retirement = 'consumed' then clock_timestamp() end,
        revoked_at = case when variant.retirement = 'revoked' then clock_timestamp() end
      where (company_id, id) = ((legacy_case->>'company')::uuid, legacy_id);
      perform pg_temp.assert_signing_claim(found, 'retired unmarked challenge exists on the dispatched invitation');
      perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(variant.code_case), '23514',
        'first code work rejects ' || variant.retirement || ' unmarked challenge history', invalid);
      perform pg_temp.assert_signing_claim(not exists (
        select 1 from opencharter_private.signing_initial_code_work
        where (company_id, operation_id) = ((legacy_case->>'company')::uuid, (legacy_case->>'operation')::uuid)
      ), 'rejected first code work leaves no receipt');
      -- T35 still permits an unmarked replacement in the released open slot.
      execute pg_temp.initial_code_sql(variant.code_case, 'legacy');
      raise exception 'Roll back retired challenge probe' using errcode = 'OC161';
    exception when sqlstate 'OC161' then null;
    end;
  end loop;

  begin
    update opencharter_private.signing_guest_invitations set revoked_at = clock_timestamp()
    where (company_id, verifier) = (home, signer->>'parent');
    perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(signer), '23514',
      'code work rejects a revoked parent', 'Signing guest challenge requires a redeemed invitation');
    raise exception 'Roll back revoked parent' using errcode = 'OC161';
  exception when sqlstate 'OC161' then null;
  end;
  begin
    perform opencharter_private.record_initial_signing_invitation_observation(
      home, (sibling->>'intent')::uuid, (sibling->>'dispatch')::uuid, c.worker_instance_id, c.fence, 1,
      gen_random_uuid(), gen_random_uuid(), 'failed', gen_random_uuid(), null
    )
    from opencharter_private.signing_invitation_closures as c
    where (c.company_id, c.intent_operation_id) = (home, (sibling->>'intent')::uuid);
    perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(sibling), '23514',
      'definitive dispatch failure prevents initial code work', invalid);
    raise exception 'Roll back failed dispatch probe' using errcode = 'OC161';
  exception when sqlstate 'OC161' then null;
  end;

  -- Exercise both populated receipts through the private storage path.
  foreach code_case in array array[signer, viewer] loop
    execute pg_temp.initial_code_sql(code_case);
    perform pg_temp.assert_signing_claim(exists (
      select 1 from opencharter_private.signing_initial_code_work as w
      join opencharter_private.signing_invitation_intents as i
        on (i.company_id, i.operation_id) = (w.company_id, w.intent_operation_id)
      join opencharter_private.signing_guest_challenges as h
        on (h.company_id, h.id, h.initial_code_operation_id) = (w.company_id, w.challenge_id, w.operation_id)
      where (w.company_id, w.operation_id, w.issuance_command_id, w.service_principal_id, w.worker_instance_id, w.custody_owner_id) =
        ((code_case->>'company')::uuid, (code_case->>'operation')::uuid, (code_case->>'command')::uuid,
          (code_case->>'principal')::uuid, (code_case->>'worker')::uuid, (code_case->>'custody')::uuid)
        and w.issuance_transaction_id = pg_current_xact_id() and w.issued_at >= h.issued_at
        and w.dispatch_deadline = (code_case->>'dispatchDeadline')::timestamptz
        and w.custody_expires_at = (code_case->>'custodyExpiry')::timestamptz
        and w.kind = 'code' and w.generation = 1 and w.fence = 1 and i.contact_version_id is not null
    ), 'exact generation one code receipt preserves worker custody and scope');
  end loop;

  perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(sibling || jsonb_build_object('command', viewer->'command')),
    '23505', 'issuance command cannot be reused across tenants');
  perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(sibling || jsonb_build_object('operation', viewer->'operation')),
    '23505', 'operation cannot be reused across tenants');

  update opencharter_private.signing_guest_challenges set failed_attempts = 1
  where (company_id, id) = (home, (signer->>'challenge')::uuid);
  update opencharter_private.signing_guest_challenges set consumed_at = clock_timestamp()
  where (company_id, id) = (home, (signer->>'challenge')::uuid);
  perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(signer || jsonb_build_object(
    'operation', gen_random_uuid(), 'command', gen_random_uuid(), 'challenge', gen_random_uuid(),
    'challengeVerifier', repeat('1', 42) || 'A')), '23505', 'consumed challenge cannot issue another first work');
  perform pg_temp.deny_signing_claim(format('update %s set initial_code_operation_id = null where (company_id, id) = (%L, %L)',
    challenge_table, home, signer->>'challenge'), '23514', 'marked challenge cannot lose its exact binding',
    'Signing guest challenge code operation is immutable');
  perform pg_temp.deny_signing_claim(update_work, '55000', 'owner cannot change populated code work');
  perform pg_temp.deny_signing_claim(delete_work, '55000', 'owner cannot delete populated code work');

  begin
    grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (browser, browser::text || '@example.test', clock_timestamp(), false);
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', browser)::text, true);
      execute format('set local role %I', role_name);
      perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, home),
        '42501', role_name || ' same tenant ACL read');
      perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, away),
        '42501', role_name || ' other tenant ACL read');
      perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(sibling, 'work'), '42501', role_name || ' ACL insert');
      perform pg_temp.deny_signing_claim(update_work, '42501', role_name || ' ACL update');
      perform pg_temp.deny_signing_claim(delete_work, '42501', role_name || ' ACL delete');
      set local role none;
    end loop;
    grant insert on opencharter_private.signing_initial_code_work to service_role;
    set local role service_role;
    perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(sibling, 'work'),
      '23502', 'worker table grant alone cannot stamp code work');
    set local role none;

    grant select, insert, update, delete on opencharter_private.signing_initial_code_work
      to anon, authenticated, authenticator;
    foreach role_name in array array['anon', 'authenticated', 'authenticator'] loop
      for app_role in select unnest(case when role_name = 'authenticated'
        then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[role_name] end)
      loop
        if role_name = 'authenticated' and app_role <> 'nonmember' then
          insert into public.memberships (company_id, user_id, role) values (home, browser, app_role)
          on conflict (company_id, user_id) do update set role = excluded.role;
        elsif app_role = 'nonmember' then
          delete from public.memberships where (company_id, user_id) = (home, browser);
        end if;
        perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', browser)::text, true);
        execute format('set local role %I', role_name);
        perform pg_temp.assert_signing_claim(row_security_active(table_name::regclass)
          and has_table_privilege(table_name, 'SELECT') and has_table_privilege(table_name, 'INSERT')
          and has_table_privilege(table_name, 'UPDATE') and has_table_privilege(table_name, 'DELETE'),
          app_role || ' has temporary code work grants under RLS');
        if role_name = 'authenticated' then
          perform pg_temp.assert_signing_claim(opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
            and not exists (select 1 from public.companies where id = away), app_role || ' code work membership control');
        end if;
        execute format('select count(*) from %s where company_id in (%L, %L)', table_name, home, away) into affected;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' RLS hides both tenants');
        perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(sibling, 'work'),
          '42501', app_role || ' RLS same tenant insert', rls_denial);
        perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(viewer, 'work'),
          '42501', app_role || ' RLS other tenant insert', rls_denial);
        execute update_work;
        get diagnostics affected = row_count;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' constant RLS update');
        execute delete_work;
        get diagnostics affected = row_count;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' unconditional RLS delete');
        set local role none;
      end loop;
    end loop;
    raise exception 'Roll back code work role fixture' using errcode = 'OC161';
  exception when sqlstate 'OC161' then null;
  end;

  perform pg_temp.assert_signing_claim((select count(*) = 2 and count(*) filter (where company_id = away) = 1
    from opencharter_private.signing_initial_code_work where company_id in (home, away))
    and not exists (select 1 from auth.users where id = browser)
    and not has_table_privilege('anon', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticated', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticator', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('service_role', table_name, 'INSERT'),
    'role fixtures roll back independently of populated owner controls');
end;
$code_work$;
rollback;

do $code_work_rollback$
begin
  perform pg_temp.assert_signing_claim(not exists (select 1 from opencharter_private.signing_initial_code_work)
    and not exists (select 1 from opencharter_private.signing_guest_challenges)
    and not exists (select 1 from opencharter_private.signing_guest_invitations where consumed_at is not null),
    'code work fixture rolls back the challenges invitations and receipts');
end;
$code_work_rollback$;
