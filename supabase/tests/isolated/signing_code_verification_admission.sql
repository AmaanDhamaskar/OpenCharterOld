-- The network-free harness supplies the same T163 issuance and T184
-- rotation functions used for the other committed code-entry controls.

create function pg_temp.verification_admission_finish(a jsonb, p_hint jsonb, p_operation uuid)
returns jsonb language plpgsql volatile as $$
declare
  locked jsonb;
begin
  locked := pg_temp.code_rotation_prepare(a, p_hint, 'verify', p_operation, null);
  return pg_temp.code_rotation_finish(a, p_hint, 'verify', p_operation, null,
    locked->'proofCheck' || '{"verified":true}'::jsonb, null);
end;
$$;

create function pg_temp.verification_admission_confirm(a jsonb, p_hint jsonb, p_claim jsonb)
returns jsonb language sql volatile as $$
  select opencharter_private.confirm_signing_code_verification_admission(
    (a->>'company')::uuid, a->>'origin', (a->>'proofKeyGeneration')::bigint, (a->>'flow')::uuid,
    (a->>'keyVersion')::bigint, (a->>'principal')::uuid, a->>'purpose', (a->>'challenge')::uuid,
    coalesce((a->>'liveUntil')::bigint, 9007199254740991), p_hint,
    (p_claim->>'operationId')::uuid, (p_claim->>'generation')::bigint, (p_claim->>'expiresAt')::bigint
  );
$$;

create temporary table code_verify_fixture (
  name text primary key, closure opencharter_private.signing_invitation_closures,
  args jsonb, hint jsonb, claim jsonb, snapshot jsonb
);

begin;
create function pg_temp.verification_admission_snapshot(a jsonb)
returns jsonb language sql stable as $$
  select jsonb_build_array(
    pg_temp.code_entry_snapshot(a),
    (select count(*) from opencharter_private.signing_guest_code_receipts as r
      where r.company_id = (a->>'company')::uuid)
  );
$$;

do $verify_invites$
declare
  target record;
  source record;
  administrator public.memberships;
  reviewer public.memberships;
  intent uuid;
  invitation opencharter_private.signing_invitation_closures;
  intent_row opencharter_private.signing_invitation_intents;
  claim uuid;
  worker uuid := gen_random_uuid();
  lease_end timestamptz;
  verifier text;
  recovery_sign_company uuid := gen_random_uuid();
  recovery_view_company uuid := gen_random_uuid();
  recovery_sign_user uuid := gen_random_uuid();
  recovery_review_user uuid := gen_random_uuid();
  recovery_view_user uuid := gen_random_uuid();
  recovery_sign_admin public.memberships;
  recovery_sign_reviewer public.memberships;
  recovery_view_admin public.memberships;
begin
  -- The other invitation races change the original fixture's membership
  -- versions. Give recovery two independent reviewed workload bindings.
  insert into public.companies (id, name) values
    (recovery_sign_company, 'Fictional receipt signer'),
    (recovery_view_company, 'Fictional receipt viewer');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[recovery_sign_user, recovery_review_user, recovery_view_user]) as users(id);
  insert into public.memberships (company_id, user_id, role)
    values (recovery_sign_company, recovery_sign_user, 'admin') returning * into recovery_sign_admin;
  insert into public.memberships (company_id, user_id, role)
    values (recovery_sign_company, recovery_review_user, 'admin') returning * into recovery_sign_reviewer;
  insert into public.memberships (company_id, user_id, role)
    values (recovery_view_company, recovery_view_user, 'admin') returning * into recovery_view_admin;
  insert into public.company_keys (company_id, wrapped_key, created_by)
  select tenant, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), actor
  from (values (recovery_sign_company, recovery_sign_user), (recovery_view_company, recovery_view_user))
    as keys(tenant, actor);

  for target in select * from (values ('signing', 'signing'), ('viewer', 'viewer'),
    ('racing', 'viewer'), ('source-expiry', 'viewer'), ('prepare-signing', 'signing'),
    ('prepare-viewer', 'viewer'), ('prepare-racing', 'viewer'),
    ('verified-first-slot', 'viewer'), ('recovery-signing', 'signing'),
    ('recovery-viewer', 'viewer'), ('recovery-rollback', 'viewer')) as targets(name, family)
    order by (name = 'source-expiry'), name
  loop
    if target.name = 'recovery-signing' then
      administrator := recovery_sign_admin;
      reviewer := recovery_sign_reviewer;
    elsif target.name in ('recovery-viewer', 'recovery-rollback') then
      administrator := recovery_view_admin;
      reviewer := recovery_view_admin;
    else
      select * into strict source from pg_temp.code_entry_fixture as f where f.name = target.family;
      select m.* into strict administrator
      from opencharter_private.signing_invitation_intents as i
      join public.memberships as m on (m.company_id, m.id) = (i.company_id, i.authorizing_membership_id)
      where (i.company_id, i.operation_id) = ((source.closure).company_id, (source.closure).intent_operation_id);
      reviewer := administrator;
      if target.family = 'signing' then
        select m.* into strict reviewer from public.memberships as m
        where m.company_id = administrator.company_id and m.id <> administrator.id;
      end if;
    end if;
    intent := (pg_temp.signing_claim_fixture(administrator, reviewer, null,
      case target.family when 'signing' then 'signing' else 'secure-send' end, 'parallel',
      clock_timestamp() + interval '1 hour',
      case target.family when 'signing' then 'approve_send' else 'approve_share' end))[1];
    verifier := rpad('t195entry-' || target.name, 43, 'A');
    if target.name in ('source-expiry', 'verified-first-slot') then
      -- Give each consumed invitation its own historical deadline and claim.
      claim := gen_random_uuid();
      select i.* into strict intent_row from opencharter_private.signing_invitation_intents as i
      where (i.company_id, i.operation_id) = (administrator.company_id, intent);
      perform opencharter_private.append_signing_invitation_claim(intent_row.company_id, intent, claim, worker, 1);
      select c.lease_expires_at into strict lease_end from opencharter_private.signing_invitation_claims as c
      where (c.company_id, c.intent_operation_id, c.fence) = (intent_row.company_id, intent, 1);
      execute pg_temp.issue_signing_claim_sql(intent_row, claim, worker, gen_random_uuid(), verifier,
        date_trunc('milliseconds', lease_end + case target.name
          when 'source-expiry' then interval '6 seconds' else interval '24 seconds' end), lease_end);
      select c.* into strict invitation from opencharter_private.signing_invitation_closures as c
      where (c.company_id, c.intent_operation_id) = (intent_row.company_id, intent);
    else
      invitation := pg_temp.signing_dispatch_fixture(administrator.company_id, intent, verifier);
    end if;
    insert into pg_temp.code_verify_fixture (name, closure) values (target.name, invitation);
  end loop;
end;
$verify_invites$;
commit;

begin;
do $verify_invite_dispatch$
declare
  f record;
begin
  for f in select * from pg_temp.code_verify_fixture order by name loop
    execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
      pg_temp.signing_dispatch_args(f.closure, gen_random_uuid()) || ')';
  end loop;
end;
$verify_invite_dispatch$;
commit;

begin;
do $verify_issued$
declare
  f record;
  a jsonb;
  flow uuid;
  slot integer := 195;
begin
  for f in select * from pg_temp.code_verify_fixture order by name loop
    slot := slot + 1;
    flow := pg_temp.redemption_start((f.closure).company_id,
      case when f.name in ('signing', 'prepare-signing', 'recovery-signing') then 'signer' else 'viewer' end,
      slot, floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
    a := pg_temp.stage_code_dispatch((f.closure).company_id, rpad('t195entry-' || f.name, 43, 'A'),
      flow, case f.name when 'source-expiry' then interval '6 seconds' else interval '29 seconds' end,
      case f.name when 'verified-first-slot' then interval '45 seconds' end);
    update pg_temp.code_verify_fixture as v set args = a where v.name = f.name;
  end loop;
end;
$verify_issued$;
commit;

begin;
do $verify_rotate$
declare
  f record;
  original_hint jsonb;
  operation uuid;
  locked jsonb;
  candidate jsonb;
  continue_sequence bigint;
begin
  for f in select * from pg_temp.code_verify_fixture order by name loop
    original_hint := pg_temp.code_entry_read(f.args);
    -- Preserve the actual first code-entry slot for the T197 history check.
    if f.name <> 'verified-first-slot' and f.name not like 'recovery-%' then
      operation := gen_random_uuid();
      continue_sequence := case f.name when 'prepare-signing' then 19 else 1 end;
      locked := pg_temp.code_rotation_prepare(f.args, original_hint, 'continue', operation, continue_sequence);
      candidate := pg_temp.code_rotation_candidate(locked, 't195-' || f.name);
      perform pg_temp.code_rotation_finish(f.args, original_hint, 'continue', operation, continue_sequence,
        locked->'proofCheck' || '{"verified":true}'::jsonb, candidate);
      original_hint := original_hint || candidate;
    end if;
    update pg_temp.code_verify_fixture as v set hint = original_hint,
      snapshot = pg_temp.verification_admission_snapshot(f.args)
    where v.name = f.name;
  end loop;
end;
$verify_rotate$;
commit;

begin;
do $verify_claims$
declare
  f record;
  a jsonb;
  operation uuid;
  first_operation uuid;
  locked jsonb;
  tentative jsonb;
  expected_generation bigint;
  command text;
  invalid constant text := 'Invalid signing code entry transition';
  rejected constant text := 'Invalid signing initial code entry';
begin
  for f in select * from pg_temp.code_verify_fixture where name not in ('racing', 'prepare-racing') and name not like 'recovery-%' order by name loop
    a := f.args;
    operation := gen_random_uuid();
    expected_generation := case f.name when 'verified-first-slot' then 2 else 3 end;

    perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_finish(%L, %L, %L)',
      a, f.hint #- '{current,context,generation}', operation), '23514', 'verify admission rejects stale generation',
      invalid);
    if first_operation is not null then
      perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_finish(%L, %L, %L)',
        a, f.hint, first_operation), '23514', 'verify admission operation cannot cross tenants', invalid);
    end if;

    begin
      locked := pg_temp.code_rotation_prepare(a, f.hint, 'verify', operation, null);
      perform pg_temp.deny_signing_claim(format(
        'select pg_temp.code_rotation_finish(%L, %L, ''verify'', %L, null, %L, null)',
        a, f.hint, operation,
        jsonb_set(locked->'proofCheck', '{operationId}', to_jsonb(gen_random_uuid())) || '{"verified":true}'::jsonb),
        '23514', 'verify admission requires the exact proof verdict', invalid);
      perform pg_temp.code_rotation_finish(a, f.hint, 'verify', operation, null,
        locked->'proofCheck' || '{"verified":true}'::jsonb, null);
      raise exception 'Roll back verification admission control' using errcode = 'OC200';
    exception when sqlstate 'OC200' then
      null;
    end;
    perform pg_temp.assert_signing_claim(pg_temp.code_entry_read(a) = f.hint,
      'rollback preserves the live generation and retained source');
    perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
      a, f.hint || '{"retained":null}'::jsonb, jsonb_build_object('operationId', operation, 'generation', expected_generation,
        'expiresAt', f.hint #> '{current,context,challenge,expiresAt}')),
      '23514', 'a rolled back admission has no comparison authority', rejected);
    perform pg_temp.assert_signing_claim(pg_temp.verification_admission_snapshot(a) = f.snapshot,
      'rollback leaves metering, sessions, journals and verification receipts intact');

    -- An independently committed claim has a short but live workload bound
    -- on the viewer, so the test can observe its exclusive expiry later.
    if f.name = 'viewer' then
      a := a || jsonb_build_object('liveUntil', floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 3000);
    end if;
    tentative := pg_temp.verification_admission_finish(a, f.hint, operation);
    perform pg_temp.assert_signing_claim(tentative = jsonb_build_object(
      'companyId', a->'company', 'origin', a->'origin', 'flowId', a->'flow', 'challengeId', a->'challenge',
      'generation', expected_generation, 'operationId', operation, 'expiresAt', least(
        (f.hint #>> '{current,context,challenge,expiresAt}')::bigint,
        (f.hint #>> '{current,context,expiresAt}')::bigint,
        (a->>'liveUntil')::bigint)),
      'tentative admission carries the exact T194 claim');
    perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
      a, f.hint || '{"retained":null}'::jsonb, tentative), '23514', 'same transaction confirmation denies', rejected);
    perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_finish(%L, %L, %L)',
      a, f.hint, gen_random_uuid()), '23514', 'second verification admission denies', invalid);
    foreach command in array array['verify', 'continue', 'resend', 'logout'] loop
      perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, %L)', a, f.hint, command),
        '23514', 'ordinary pending command cannot reuse admitted generation', rejected);
    end loop;

    perform pg_temp.deny_signing_claim(pg_temp.code_dispatch_call(a), '23514',
      'admission fences first dispatch of the original code work', 'Invalid signing code dispatch');
    perform pg_temp.assert_signing_claim(pg_temp.verification_admission_snapshot(a) = f.snapshot,
      'admission preserves original issuance, dispatch and verification receipts');
    update pg_temp.code_verify_fixture as v
    set claim = tentative, args = a, hint = f.hint || '{"retained":null}'::jsonb
    where v.name = f.name;
    first_operation := coalesce(first_operation, operation);
  end loop;
end;
$verify_claims$;
commit;

begin;
do $verify_unlocked$
declare
  f record;
begin
  -- Start from a new transaction and do not take any authority locks.
  for f in select * from pg_temp.code_verify_fixture where claim is not null order by name loop
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_read(%L)', f.args),
      '23514', 'consumed correlation cannot be read by the unlocked hint path', 'Invalid signing initial code entry');
    perform pg_temp.deny_signing_claim(format(
      'select opencharter_private.resolve_initial_signing_code_entry_slot(
        %L, %L, %L, %L, null, null, null, null, null, null, null, %L, %L, %L, false)',
      f.args->>'company', f.args->>'origin', f.args->>'proofKeyGeneration', f.args->>'flow',
      f.claim->>'operationId', f.claim->>'generation', f.claim->>'expiresAt'),
      '23514', 'presenting a committed admission does not unlock the projection', 'Invalid signing initial code entry');
  end loop;
end;
$verify_unlocked$;
rollback;

begin;
do $verify_after_commit$
declare
  f record;
  crossed record;
  change record;
  affirmative jsonb;
  rejected constant text := 'Invalid signing initial code entry';
begin
  for f in select * from pg_temp.code_verify_fixture where claim is not null order by name loop
    affirmative := pg_temp.verification_admission_confirm(f.args, f.hint, f.claim);
    perform pg_temp.assert_signing_claim(affirmative = jsonb_build_object(
      'claim', f.claim, 'status', 'committed', 'retainedSource', 'retired'),
      'confirmed admission projects only the original committed claim');
    select v.* into strict crossed from pg_temp.code_verify_fixture as v
    where v.claim is not null and v.name <> f.name order by v.name limit 1;
    perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
      f.args, f.hint, crossed.claim), '23514', 'crossed verification operation cannot confirm', rejected);
    perform pg_temp.assert_signing_claim(opencharter_private.lock_admitted_signing_code_verification(
      (f.args->>'company')::uuid, f.args->>'origin', (f.args->>'proofKeyGeneration')::bigint,
      (f.args->>'flow')::uuid, (f.args->>'keyVersion')::bigint, (f.args->>'principal')::uuid,
      f.args->>'purpose', (f.args->>'challenge')::uuid,
      coalesce((f.args->>'liveUntil')::bigint, 9007199254740991), f.hint,
      (f.claim->>'operationId')::uuid, (f.claim->>'generation')::bigint, (f.claim->>'expiresAt')::bigint
    )->'entry' = f.hint, 'the locked admitted path returns the exact original correlation');
    for change in select * from (values
      ('purpose', to_jsonb(case f.args->>'purpose' when 'sign' then 'view' else 'sign' end)),
      ('challenge', to_jsonb(gen_random_uuid())), ('principal', to_jsonb(gen_random_uuid())),
      ('liveUntil', to_jsonb(floor(extract(epoch from clock_timestamp()) * 1000)::bigint))
    ) as attempts(field, value) loop
      perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
        f.args || jsonb_build_object(change.field, change.value), f.hint, f.claim),
        '23514', 'confirmation rechecks the exact live workload and credential scope', rejected);
    end loop;
    perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
      f.args, jsonb_set(f.hint, '{correlation,operationId}', to_jsonb(gen_random_uuid())), f.claim),
      '23514', 'confirmation rejects a stale issuance projection', rejected);
    perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
      f.args, f.hint, jsonb_set(f.claim, '{expiresAt}', to_jsonb((f.claim->>'expiresAt')::bigint + 1))),
      '23514', 'confirmation rejects an extended claim', rejected);
    perform pg_temp.assert_signing_claim(pg_temp.verification_admission_snapshot(f.args) = f.snapshot,
      'confirmation preserves metering, sessions, journals and verification receipts');
  end loop;
end;
$verify_after_commit$;
rollback;

do $verification_admission_access$
declare
  home uuid;
  away uuid;
  home_flow uuid;
  away_flow uuid;
  actor uuid;
  role_name text;
  affected integer;
  insert_probe text;
  wrong_parent_probe text;
  home_challenge uuid;
  relation constant text := 'opencharter_private.signing_code_verification_admissions';
begin
  select (f.args->>'company')::uuid, (f.args->>'flow')::uuid, (f.args->>'challenge')::uuid
    into strict home, home_flow, home_challenge
  from pg_temp.code_verify_fixture as f where f.name = 'viewer';
  select (f.args->>'company')::uuid, (f.args->>'flow')::uuid into strict away, away_flow
  from pg_temp.code_verify_fixture as f where f.name = 'signing';
  select m.user_id into actor from public.memberships as m
  where m.company_id = home and m.role = 'admin' order by m.id limit 1;
  perform pg_temp.assert_signing_claim(actor is not null and home <> away
    and not exists (select 1 from public.memberships as m where (m.company_id, m.user_id) = (away, actor)),
    'verification admin belongs only to the home tenant');

  perform pg_temp.assert_signing_claim((select count(*) from opencharter_private.signing_code_verification_admissions
    where (company_id, flow_id) in ((home, home_flow), (away, away_flow))) = 2,
    'owner controls see both assigned flows');
  insert_probe := format('insert into %s values (%L, %L, %L, 4, %L, session_user, pg_current_xact_id(), 1, false)',
    relation, home, home_flow, home_challenge, gen_random_uuid());
  wrong_parent_probe := format('insert into %s values (%L, %L, %L, 4, %L, session_user, pg_current_xact_id(), 1, false)',
    relation, home, away_flow, home_challenge, gen_random_uuid());
  perform pg_temp.deny_signing_claim(wrong_parent_probe, '23503', 'owner cannot cross tenant flow parents');
  wrong_parent_probe := format('insert into %s values (%L, %L, %L, 4, %L, session_user, pg_current_xact_id(), 1, false)',
    relation, home, home_flow, gen_random_uuid(), gen_random_uuid());
  perform pg_temp.deny_signing_claim(wrong_parent_probe, '23503', 'owner cannot cross the assigned challenge');
  create role synthetic_verification_worker nologin;
  perform pg_temp.assert_signing_claim(not has_table_privilege('synthetic_verification_worker', relation,
    'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
    and not has_any_column_privilege('synthetic_verification_worker', relation, 'SELECT, INSERT, UPDATE, REFERENCES'),
    'worker has no direct verification admission privilege');

  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator, synthetic_verification_worker;
  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator', 'synthetic_verification_worker'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', actor)::text, true);
    execute format('set local role %I', role_name);
    if role_name = 'authenticated' then
      perform pg_temp.assert_signing_claim(opencharter_private.has_role(home, array['admin'])
        and not opencharter_private.has_role(away, array['admin']), 'browser tenant membership control');
    end if;
    set local row_security = off;
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', relation, home),
      '42501', 'verification home ACL read');
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', relation, away),
      '42501', 'verification away ACL read');
    perform pg_temp.deny_signing_claim(insert_probe, '42501', 'verification ACL insert');
    perform pg_temp.deny_signing_claim(format('update %s set invalidated = true', relation),
      '42501', 'verification ACL update');
    perform pg_temp.deny_signing_claim(format('delete from %s', relation), '42501', 'verification ACL delete');
    set local row_security = on;
    set local role none;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_code_verification_admissions
    to anon, authenticated, authenticator, synthetic_verification_worker;
  foreach role_name in array array['anon', 'authenticated', 'authenticator', 'synthetic_verification_worker'] loop
    perform pg_temp.assert_signing_claim(
      not (select r.rolbypassrls from pg_roles as r where r.rolname = role_name),
      'RLS test role does not bypass policies');
    perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', actor)::text, true);
    execute format('set local role %I', role_name);
    execute format('select count(*) from %s where company_id = %L', relation, home) into affected;
    perform pg_temp.assert_signing_claim(affected = 0, 'verification same tenant RLS read');
    execute format('select count(*) from %s where company_id = %L', relation, away) into affected;
    perform pg_temp.assert_signing_claim(affected = 0, 'verification other tenant RLS read');
    perform pg_temp.deny_signing_claim(insert_probe, '42501', 'verification RLS insert',
      'new row violates row-level security policy for table "signing_code_verification_admissions"');
    execute format('update %s set invalidated = true', relation);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_claim(affected = 0, 'verification RLS constant update');
    execute format('delete from %s', relation);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_claim(affected = 0, 'verification RLS unconditional delete');
    set local role none;
  end loop;
  perform pg_temp.assert_signing_claim((select count(*) from opencharter_private.signing_code_verification_admissions
    where (company_id, flow_id) in ((home, home_flow), (away, away_flow))) = 2,
    'owner still sees both assigned controls');

  raise exception 'Roll back code verification access fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$verification_admission_access$;

begin;
do $verify_invalidation$
declare
  f record;
  rejected constant text := 'Invalid signing initial code entry';
begin
  select v.* into strict f from pg_temp.code_verify_fixture as v where v.name = 'signing';

  create role synthetic_wrong_verification_login superuser nologin;
  set local session authorization synthetic_wrong_verification_login;
  perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
    f.args, f.hint, f.claim), '23514', 'another authenticated login cannot confirm a committed admission', rejected);
  reset session authorization;

  begin
    update public.memberships as m set updated_at = clock_timestamp()
    from opencharter_private.signing_review_terms as t
    join opencharter_private.signing_guest_invitations as v using (company_id, envelope_id, review_revision_id)
    where (m.company_id, m.id) = (t.company_id, t.reviewer_membership_id)
      and (v.company_id, v.issuance_id) = ((f.args->>'company')::uuid, (f.args->>'issuance')::uuid);
    perform pg_temp.assert_signing_claim(found, 'reviewer version mutation reaches the bound grant');
    perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
      f.args, f.hint, f.claim), '23514', 'unchanged role and scope with new version cannot confirm', rejected);
    raise exception 'Roll back later verification failure' using errcode = 'OC200';
  exception when sqlstate 'OC200' then
    null;
  end;

  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_code_entry_current as c
    join opencharter_private.signing_code_verification_admissions as a using (company_id, flow_id, generation)
    where a.operation_id = (f.claim->>'operationId')::uuid and c.retired_at is not null and c.pending is null
  ) and pg_temp.verification_admission_snapshot(f.args) = f.snapshot, 'a subsequent rolled back failure preserves retirement');

  update opencharter_private.signing_guest_challenges as h set revoked_at = clock_timestamp()
  where (h.company_id, h.id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid);
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_read(%L)', f.args),
    '23514', 'revoked challenge exposes no admitted correlation to the hint path', rejected);
  perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
    f.args, f.hint, f.claim), '23514', 'confirmation rechecks challenge revocation before writer retirement', rejected);
  perform pg_temp.code_rotation_retire_invalid(f.args);
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_code_verification_admissions as a
    where a.operation_id = (f.claim->>'operationId')::uuid and a.invalidated
  ), 'terminal challenge revocation marks the exact admission');
  perform pg_temp.deny_signing_claim(format(
    'update opencharter_private.signing_code_entry_current set retired_at = null, change_transaction_id = null
     where (company_id, flow_id) = (%L, %L)', f.args->>'company', f.args->>'flow'),
    '23514', 'invalidation cannot restore the retired source', 'Invalid signing code entry transition');
end;
$verify_invalidation$;
rollback;

do $verification_admission_expired$
declare
  f record;
  deadline bigint;
begin
  select v.* into strict f from pg_temp.code_verify_fixture as v where v.name = 'viewer';
  deadline := (f.claim->>'expiresAt')::bigint;
  perform pg_sleep(greatest(0, (deadline - floor(extract(epoch from clock_timestamp()) * 1000)) / 1000.0));
  perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
    f.args - 'liveUntil', f.hint, f.claim), '23514', 'admitted expiry is exclusive even under a longer live workload',
    'Invalid signing initial code entry');
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_read(%L)', f.args),
    '23514', 'expiry leaves the generation consumed', 'Invalid signing initial code entry');
end;
$verification_admission_expired$;

create temporary table verification_account_restore (
  account_id uuid primary key, banned_until timestamptz
);

begin;
do $verify_ban$
declare
  f record;
  account_id uuid;
  original_ban timestamptz;
begin
  select v.* into strict f from pg_temp.code_verify_fixture as v where v.name = 'signing';
  perform 1 from public.companies as c where c.id = (f.args->>'company')::uuid for update of c;

  select u.id, u.banned_until into strict account_id, original_ban
  from opencharter_private.signing_invitation_intents as i
  join opencharter_private.signing_delivery_decisions as d
    on (d.company_id, d.envelope_id, d.review_revision_id, d.operation_id) =
      (i.company_id, i.envelope_id, i.review_revision_id, i.decision_operation_id)
  join auth.users as u on u.id = d.administrator_id
  where (i.company_id, i.operation_id) = ((f.closure).company_id, (f.closure).intent_operation_id);
  insert into pg_temp.verification_account_restore values (account_id, original_ban);

  update auth.users as u set banned_until = clock_timestamp() + interval '1 hour' where u.id = account_id;
  perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
    f.args, f.hint, f.claim), '23514', 'a banned bound account denies committed confirmation',
    'Invalid signing initial code entry');
  perform pg_temp.code_rotation_retire_invalid(f.args);
  perform pg_temp.code_rotation_retire_invalid(f.args);
end;
$verify_ban$;
commit;

begin;
do $verify_restore$
declare
  f record;
  expiry_ms bigint;
  rejected constant text := 'Invalid signing initial code entry';
begin
  select v.* into strict f from pg_temp.code_verify_fixture as v where v.name = 'signing';
  perform 1 from public.companies as c where c.id = (f.args->>'company')::uuid for update of c;

  update auth.users as u set banned_until = r.banned_until
  from pg_temp.verification_account_restore as r where u.id = r.account_id;
  perform pg_temp.assert_signing_claim(found, 'the writer restored the exact bound account');
  select floor(extract(epoch from e.expires_at) * 1000)::bigint into strict expiry_ms
  from opencharter_private.lock_initial_signing_invitation_eligibility(
    (f.closure).company_id, (f.closure).intent_operation_id) as e;
  perform pg_temp.assert_signing_claim(floor(extract(epoch from clock_timestamp()) * 1000)::bigint
    < least(expiry_ms, (f.claim->>'expiresAt')::bigint), 'restored authority and the original verification deadline are live');

  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_code_entry_current as c
    join opencharter_private.signing_code_verification_admissions as a using (company_id, flow_id, generation)
    where a.operation_id = (f.claim->>'operationId')::uuid and a.invalidated
      and c.retired_at is not null and c.pending is null
  ), 'committed invalidation leaves the original slot consumed');
  perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
    f.args, f.hint, f.claim), '23514', 'restoring bound authority cannot revive an invalidated admission', rejected);
  perform pg_temp.deny_signing_claim(format(
    'update opencharter_private.signing_code_verification_admissions set invalidated = false where operation_id = %L',
    f.claim->>'operationId'), '23514', 'the invalidation marker cannot be cleared', 'Invalid signing code entry transition');
  perform pg_temp.assert_signing_claim(pg_temp.verification_admission_snapshot(f.args) = f.snapshot,
    'committed invalidation preserves metering, sessions, journals and verification receipts');
end;
$verify_restore$;
commit;

begin;
do $verify_independent_windows$
declare
  f record;
  invitation_deadline timestamptz;
  challenge_deadline timestamptz;
  rejected constant text := 'Invalid signing initial code entry';
begin
  select v.* into strict f from pg_temp.code_verify_fixture as v where v.name = 'source-expiry';
  select v.expires_at into strict invitation_deadline
  from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id) = ((f.args->>'company')::uuid, (f.args->>'issuance')::uuid);
  perform pg_sleep_until(invitation_deadline);
  perform pg_temp.code_rotation_retire_invalid(f.args);
  perform pg_temp.assert_signing_claim(
    pg_temp.verification_admission_confirm(f.args, f.hint, f.claim)->>'status' = 'committed' and exists (
      select 1 from opencharter_private.signing_code_verification_admissions as a
      where a.operation_id = (f.claim->>'operationId')::uuid and not a.invalidated
    ), 'expired retained source leaves an independently live verification admitted');

  -- Shorten the synthetic challenge within this rollback-only fixture.
  challenge_deadline := date_trunc('milliseconds', clock_timestamp()) + interval '1 second';
  alter table opencharter_private.signing_guest_challenges disable trigger signing_guest_challenges_guard;
  update opencharter_private.signing_guest_challenges as h set expires_at = challenge_deadline
  where (h.company_id, h.id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid)
    and h.expires_at > challenge_deadline;
  perform pg_temp.assert_signing_claim(found, 'the independent challenge can reach its own earlier expiry');
  alter table opencharter_private.signing_guest_challenges enable trigger signing_guest_challenges_guard;

  perform pg_sleep_until(challenge_deadline);
  perform pg_temp.code_rotation_retire_invalid(f.args);
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_code_verification_admissions as a
    where a.operation_id = (f.claim->>'operationId')::uuid and a.invalidated
  ), 'challenge expiry invalidates the admission after the retained source independently expired');
  perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_confirm(%L, %L, %L)',
    f.args, jsonb_set(f.hint, '{current,context,challenge,expiresAt}',
      to_jsonb(floor(extract(epoch from challenge_deadline) * 1000)::bigint)), f.claim),
    '23514', 'expired challenge denies the admitted verification', rejected);
end;
$verify_independent_windows$;
rollback;
