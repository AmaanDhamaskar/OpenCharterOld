-- These tests reuse the two actual committed T163 controls.
create function pg_temp.code_rotation_prepare(a jsonb, p_hint jsonb, p_command text, p_operation uuid, p_sequence bigint)
returns jsonb language sql volatile as $$
  select opencharter_private.prepare_signing_code_entry_transition(
    (a->>'company')::uuid, a->>'origin', (a->>'proofKeyGeneration')::bigint, (a->>'flow')::uuid,
    (a->>'keyVersion')::bigint, (a->>'principal')::uuid, a->>'purpose', p_command,
    case when p_command <> 'continue' then (a->>'challenge')::uuid end,
    coalesce((a->>'liveUntil')::bigint, 9007199254740991), p_hint, p_operation, p_sequence
  );
$$;

create function pg_temp.code_rotation_finish(
  a jsonb, p_hint jsonb, p_command text, p_operation uuid, p_sequence bigint, p_verdict jsonb, p_durable jsonb
)
returns jsonb language sql volatile as $$
  select opencharter_private.finish_signing_code_entry_transition(
    (a->>'company')::uuid, a->>'origin', (a->>'proofKeyGeneration')::bigint, (a->>'flow')::uuid,
    (a->>'keyVersion')::bigint, (a->>'principal')::uuid, a->>'purpose', p_command,
    case when p_command <> 'continue' then (a->>'challenge')::uuid end,
    coalesce((a->>'liveUntil')::bigint, 9007199254740991), p_hint, p_operation, p_sequence, p_verdict, p_durable
  );
$$;

create function pg_temp.code_rotation_candidate(p_locked jsonb, p_seed text)
returns jsonb language sql immutable as $$
  select jsonb_build_object('current', jsonb_build_object(
    'context', (p_locked #> '{entry,current,context}') || jsonb_build_object(
      'issuedAt', p_locked->'checkedAt',
      'generation', (p_locked #>> '{entry,current,context,generation}')::bigint + 1),
    'verify', rpad(p_seed || '-verify-', 43, 'A'),
    'resend', rpad(p_seed || '-resend-', 43, 'A'),
    'continue', rpad(p_seed || '-continue-', 43, 'A'),
    'logout', rpad(p_seed || '-logout-', 43, 'A')
  ));
$$;

create function pg_temp.code_rotation_retire_invalid(a jsonb)
returns void language sql volatile as $$
  select opencharter_private.retire_invalidated_signing_code_source(
    (a->>'company')::uuid, (a->>'flow')::uuid, (a->>'challenge')::uuid, (a->>'operation')::uuid,
    (a->>'command')::uuid, (a->>'principal')::uuid);
$$;

begin;
do $rotation_access$
declare
  home uuid;
  away uuid;
  home_flow uuid;
  away_flow uuid;
  actor uuid;
  role_name text;
  affected integer;
  insert_probe text;
  relation constant text := 'opencharter_private.signing_code_entry_current';
begin
  select (f.args->>'company')::uuid, (f.args->>'flow')::uuid into strict home, home_flow
  from pg_temp.code_entry_fixture as f where f.name = 'viewer';
  select (f.args->>'company')::uuid, (f.args->>'flow')::uuid into strict away, away_flow
  from pg_temp.code_entry_fixture as f where f.name = 'signing';
  select m.user_id into actor from public.memberships as m
  where m.company_id = home and m.role = 'admin' order by m.id limit 1;
  perform pg_temp.assert_signing_claim(actor is not null and home <> away
    and not exists (select 1 from public.memberships as m where (m.company_id, m.user_id) = (away, actor)),
    'rotation admin belongs only to the home tenant');

  perform pg_temp.assert_signing_claim((select count(*) from opencharter_private.signing_code_entry_current
    where (company_id, flow_id) in ((home, home_flow), (away, away_flow))) = 2,
    'owner controls see both assigned flows');
  insert_probe := format('insert into %s (company_id, flow_id) values (%L, %L)', relation, home, away_flow);
  perform pg_temp.deny_signing_claim(insert_probe, '23503', 'owner cannot cross tenant flow parents');

  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', actor)::text, true);
    execute format('set local role %I', role_name);
    if role_name = 'authenticated' then
      perform pg_temp.assert_signing_claim(opencharter_private.has_role(home, array['admin'])
        and not opencharter_private.has_role(away, array['admin']), 'browser tenant membership control');
    end if;
    set local row_security = off;
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', relation, home),
      '42501', 'rotation home ACL read');
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', relation, away),
      '42501', 'rotation away ACL read');
    perform pg_temp.deny_signing_claim(insert_probe, '42501', 'rotation ACL insert');
    perform pg_temp.deny_signing_claim(format('update %s set last_continue_sequence = 4', relation),
      '42501', 'rotation ACL update');
    perform pg_temp.deny_signing_claim(format('delete from %s', relation), '42501', 'rotation ACL delete');
    set local row_security = on;
    set local role none;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_code_entry_current
    to anon, authenticated, authenticator;
  foreach role_name in array array['anon', 'authenticated', 'authenticator'] loop
    perform pg_temp.assert_signing_claim(
      not (select r.rolbypassrls from pg_roles as r where r.rolname = role_name),
      'RLS test role does not bypass policies');
    perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', actor)::text, true);
    execute format('set local role %I', role_name);
    execute format('select count(*) from %s where company_id = %L', relation, home) into affected;
    perform pg_temp.assert_signing_claim(affected = 0, 'rotation same tenant RLS read');
    execute format('select count(*) from %s where company_id = %L', relation, away) into affected;
    perform pg_temp.assert_signing_claim(affected = 0, 'rotation other tenant RLS read');
    perform pg_temp.deny_signing_claim(insert_probe, '42501', 'rotation RLS insert',
      'new row violates row-level security policy for table "signing_code_entry_current"');
    execute format('update %s set last_continue_sequence = 4', relation);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_claim(affected = 0, 'rotation RLS constant update');
    execute format('delete from %s', relation);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_claim(affected = 0, 'rotation RLS unconditional delete');
    set local role none;
  end loop;
  perform pg_temp.assert_signing_claim((select count(*) from opencharter_private.signing_code_entry_current
    where (company_id, flow_id) in ((home, home_flow), (away, away_flow))) = 2,
    'owner still sees both assigned controls');

  raise exception 'Roll back code rotation access fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$rotation_access$;
rollback;

begin;
do $rotation_checks$
declare
  fixture record;
  alternate record;
  variation record;
  a jsonb;
  hint jsonb;
  locked jsonb;
  result jsonb;
  issued jsonb;
  verdict jsonb;
  snapshot jsonb;
  operation uuid;
  pending_flow uuid;
  pending_verifier text;
  invalid constant text := 'Invalid signing code entry transition';
begin
  for fixture in select * from pg_temp.code_entry_fixture order by name loop
    a := fixture.args;
    operation := gen_random_uuid();
    hint := pg_temp.code_entry_read(a);
    pending_flow := pg_temp.redemption_start((a->>'company')::uuid, hint #>> '{binding,family}',
      18401, floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
    select s.cookie_verifier into strict pending_verifier from opencharter_private.signing_guest_starts as s
    where (s.company_id, s.flow_id) = ((a->>'company')::uuid, pending_flow);
    snapshot := pg_temp.code_entry_snapshot(a);
    select * into strict alternate from pg_temp.code_entry_fixture as f where f.name <> fixture.name;

    perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_retire_invalid(%L)', a),
      '23514', 'live source cannot use terminal retirement', invalid);
    for variation in select * from (values
      ('company', alternate.args->'company'), ('flow', alternate.args->'flow'),
      ('principal', to_jsonb(gen_random_uuid())), ('keyVersion', '2'::jsonb),
      ('liveUntil', to_jsonb(floor(extract(epoch from clock_timestamp()) * 1000)::bigint))
    ) as cases(field, replacement) loop
      perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_prepare(%L, %L, %L, %L, 1)',
        a || jsonb_build_object(variation.field, variation.replacement), hint, 'continue', operation),
        '23514', 'rotation rejects crossed or expired trusted coordinates', invalid);
    end loop;
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_prepare(%L, %L, %L, %L, 4294967296)',
      a, hint, 'continue', operation), '23514', 'rotation rejects sequence overflow', invalid);
    locked := pg_temp.code_rotation_prepare(a, hint, 'continue', operation, 1);
    issued := pg_temp.code_rotation_candidate(locked, 't184-' || fixture.name);
    verdict := (locked->'proofCheck') || '{"verified":true}'::jsonb;
    perform pg_temp.deny_signing_claim('set constraints all immediate',
      '23514', 'preparation cannot commit without a verdict', invalid);

    for variation in select * from (values
      ('{issuedAt}'::text[], '0'::jsonb),
      ('{expiresAt}'::text[], '10'::jsonb),
      ('{generation}'::text[], '4'::jsonb),
      ('{challenge,challengeId}'::text[], to_jsonb(gen_random_uuid()))
    ) as cases(path, replacement) loop
      perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_finish(%L, %L, %L, %L, 1, %L, %L)',
        a, hint, 'continue', operation, verdict,
        jsonb_set(issued, array['current', 'context'] || variation.path, variation.replacement)),
        '23514', 'mismatched durable projection denied', invalid);
    end loop;
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_finish(%L, %L, %L, %L, 1, %L, %L)',
      a, hint, 'continue', gen_random_uuid(), verdict, issued), '23514', 'crossed verdict operation denied', invalid);
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_finish(%L, %L, %L, %L, 1, %L, %L)',
      a, hint, 'continue', operation, verdict || '{"verified":false}', issued),
      '23514', 'worker must verify the retained proof', invalid);
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_finish(%L, %L, %L, %L, 1, %L, %L)',
      a, hint, 'continue', operation, verdict, jsonb_set(issued, '{current,logout}', issued #> '{current,verify}')),
      '23514', 'duplicate fresh verifiers denied', invalid);
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_finish(%L, %L, %L, %L, 1, %L, %L)',
      a, hint, 'continue', operation, verdict, jsonb_set(issued, '{current,logout}', hint #> '{current,verify}')),
      '23505', 'immutable assigned verifier cannot be reused', 'Signing code entry verifier already used');

    perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_finish(%L, %L, %L, %L, 1, %L, %L)',
      a, hint, 'continue', operation, verdict, jsonb_set(issued, '{current,logout}', to_jsonb(pending_verifier))),
      '23505', 'pending start verifier cannot be reused', 'Signing code entry verifier already used');

    result := pg_temp.code_rotation_finish(a, hint, 'continue', operation, 1, verdict, issued);
    perform pg_temp.assert_signing_claim(result = hint || issued and result = pg_temp.code_entry_read(a)
      and pg_temp.code_entry_snapshot(a) = snapshot, 'rotation changes only the exact current proof generation');
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, %L)', a, hint, 'verify'),
      '23514', 'stale generation cannot authorize an ordinary command', 'Invalid signing initial code entry');
    perform pg_temp.assert_signing_claim(pg_temp.code_entry_lock(a, result, 'verify')->'entry' = result,
      'ordinary locks resolve the rotated verifier projection');
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_prepare(%L, %L, %L, %L, 2)',
      a, result, 'continue', gen_random_uuid()), '23514', 'second transition requires prior commit', invalid);

  end loop;
end;
$rotation_checks$;
rollback;

begin;
do $rotation_invalidation$
declare
  a jsonb;
  hint jsonb;
  retired jsonb;
  invalid constant text := 'Invalid signing code entry transition';
begin
  select f.args into strict a from pg_temp.code_entry_fixture as f where f.name = 'viewer';
  hint := pg_temp.code_entry_read(a);
  perform pg_temp.assert_signing_claim((hint #>> '{current,context,generation}')::bigint = 2,
    'rolled back rotation preserves original current generation');

  update opencharter_private.signing_guest_challenges as h set revoked_at = clock_timestamp()
  where (h.company_id, h.id) = ((a->>'company')::uuid, (a->>'challenge')::uuid);
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_rotation_retire_invalid(%L)',
    a || jsonb_build_object('command', gen_random_uuid())), '23514', 'terminal retirement pins issuance', invalid);
  perform pg_temp.code_rotation_retire_invalid(a);
  perform pg_temp.code_rotation_retire_invalid(a);
  retired := pg_temp.code_entry_read(a);
  perform pg_temp.assert_signing_claim(retired = hint || '{"retained":null}'::jsonb,
    'terminal retirement hides the source while preserving the exact current generation');
  perform pg_temp.deny_signing_claim(format(
    'update opencharter_private.signing_code_entry_current set retired_at = null, change_transaction_id = null
     where (company_id, flow_id) = (%L, %L)', a->>'company', a->>'flow'),
    '23514', 'retirement cannot be undone', invalid);
end;
$rotation_invalidation$;
rollback;

-- Fresh T163 work supplies two live first-dispatch windows independently of
-- the short T183 fixtures. Keep a third live invitation for the reuse probe.
create temporary table code_rotation_dispatch_fixture (
  name text primary key,
  closure opencharter_private.signing_invitation_closures not null,
  args jsonb,
  snapshot jsonb
);

begin;
do $rotation_dispatch_invitations$
declare
  administrator public.memberships;
  kind text;
  intent uuid;
  invitation opencharter_private.signing_invitation_closures;
begin
  select m.* into strict administrator
  from pg_temp.code_entry_fixture as f
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.operation_id) = ((f.closure).company_id, (f.closure).intent_operation_id)
  join public.memberships as m on (m.company_id, m.id) = (i.company_id, i.authorizing_membership_id)
  where f.name = 'viewer';
  foreach kind in array array['rotated', 'retired', 'reuse'] loop
    intent := (pg_temp.signing_claim_fixture(administrator, administrator, null, 'secure-send', 'parallel',
      clock_timestamp() + interval '1 hour', 'approve_share'))[1];
    invitation := pg_temp.signing_dispatch_fixture(administrator.company_id, intent, rpad('t184-' || kind, 43, 'A'));
    insert into pg_temp.code_rotation_dispatch_fixture (name, closure) values (kind, invitation);
  end loop;
end;
$rotation_dispatch_invitations$;
commit;

begin;
do $rotation_dispatch_invitations_delivered$
declare
  f record;
begin
  for f in select * from pg_temp.code_rotation_dispatch_fixture order by name loop
    execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
      pg_temp.signing_dispatch_args(f.closure, gen_random_uuid()) || ')';
  end loop;
end;
$rotation_dispatch_invitations_delivered$;
commit;

begin;
do $rotation_dispatch_code_issued$
declare
  f record;
  tenant uuid;
  flow uuid;
  a jsonb;
  proof_set integer := 18402;
begin
  for f in select * from pg_temp.code_rotation_dispatch_fixture where name <> 'reuse' order by name loop
    tenant := (f.closure).company_id;
    flow := pg_temp.redemption_start(tenant, 'viewer', proof_set,
      floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
    a := pg_temp.stage_code_dispatch(tenant, rpad('t184-' || f.name, 43, 'A'), flow, interval '25 seconds');
    update pg_temp.code_rotation_dispatch_fixture as d set args = a where d.name = f.name;
    proof_set := proof_set + 1;
  end loop;
end;
$rotation_dispatch_code_issued$;
commit;

begin;
do $rotation_dispatch_admission$
declare
  f record;
  a jsonb;
  hint jsonb;
  locked jsonb;
  before_dispatch jsonb;
  operation uuid;
  expected text;
  sequence bigint;
  candidate jsonb;
begin
  for f in select * from pg_temp.code_rotation_dispatch_fixture where name <> 'reuse' order by name loop
    a := f.args;
    hint := pg_temp.code_entry_read(a);
    before_dispatch := pg_temp.code_entry_snapshot(a);
    operation := gen_random_uuid();
    expected := case when f.name = 'rotated' then 'continue' else 'logout' end;
    sequence := case when f.name = 'rotated' then 1 end;

    -- This live attempt proves eligibility before retirement. Roll back its
    -- marker so the same exact dispatch can be tested after admission.
    if f.name = 'retired' then
      begin
        execute pg_temp.code_dispatch_call(a);
        perform pg_temp.assert_signing_claim(exists (
          select 1 from opencharter_private.signing_code_dispatch_attempts as d
          where (d.company_id, d.operation_id, d.dispatch_id) =
            ((a->>'company')::uuid, (a->>'operation')::uuid, (a->>'dispatch')::uuid)),
          'unretired source has a live T174 dispatch control');
        raise exception 'Roll back live dispatch control' using errcode = 'OC200';
      exception when sqlstate 'OC200' then
        null;
      end;
    end if;

    locked := pg_temp.code_rotation_prepare(a, hint, expected, operation, sequence);
    candidate := case when f.name = 'rotated' then pg_temp.code_rotation_candidate(locked, 't184-dispatch') end;
    perform pg_temp.code_rotation_finish(a, hint, expected, operation, sequence,
      locked->'proofCheck' || '{"verified":true}'::jsonb, candidate);
    perform pg_temp.assert_signing_claim(pg_temp.code_entry_snapshot(a) = before_dispatch,
      'rotation and retirement preserve original dispatch and receipt counts');
    update pg_temp.code_rotation_dispatch_fixture as d set snapshot = before_dispatch where d.name = f.name;
  end loop;
end;
$rotation_dispatch_admission$;
commit;

begin;
do $rotation_dispatch_after_admission$
declare
  f record;
  a jsonb;
begin
  for f in select * from pg_temp.code_rotation_dispatch_fixture where name <> 'reuse' order by name loop
    a := f.args;
    perform pg_temp.assert_signing_claim(clock_timestamp() < (a->>'deadline')::timestamptz
      and pg_temp.code_entry_snapshot(a) = f.snapshot, 'original T174 custody is still live after commit');

    if f.name = 'retired' then
      perform pg_temp.deny_signing_claim(pg_temp.code_dispatch_call(a), '23514',
        'retirement fences an otherwise eligible T174 dispatch', 'Invalid signing code dispatch');
      perform pg_temp.assert_signing_claim(pg_temp.code_entry_snapshot(a) = f.snapshot,
        'retirement fence commits no dispatch attempt or identity');
    else
      execute pg_temp.code_dispatch_call(a);
      perform pg_temp.assert_signing_claim(exists (
        select 1 from opencharter_private.signing_code_dispatch_attempts as d
        where (d.company_id, d.operation_id, d.dispatch_id) =
          ((a->>'company')::uuid, (a->>'operation')::uuid, (a->>'dispatch')::uuid)),
        'rotation preserves the eligible original T174 dispatch');
    end if;
  end loop;
end;
$rotation_dispatch_after_admission$;
commit;

begin;
do $rotation_dispatch_recovery$
declare
  a jsonb;
  hint jsonb;
  locked jsonb;
  operation uuid := gen_random_uuid();
  marker record;
begin
  select f.args into strict a from pg_temp.code_rotation_dispatch_fixture as f where f.name = 'rotated';
  hint := pg_temp.code_entry_read(a);
  locked := pg_temp.code_rotation_prepare(a, hint, 'logout', operation, null);
  perform pg_temp.code_rotation_finish(a, hint, 'logout', operation, null,
    locked->'proofCheck' || '{"verified":true}'::jsonb, null);
  execute pg_temp.code_dispatch_call(a, true) into strict marker;
  perform pg_temp.assert_signing_claim(marker.attempted_at is not null
    and marker.dispatch_transaction_id is distinct from pg_current_xact_id_if_assigned(),
    'historical T174 recovery survives retirement of a rotated source');
end;
$rotation_dispatch_recovery$;
rollback;

begin;
do $rotation_bound_authority$
declare
  fixture pg_temp.code_rotation_dispatch_fixture;
  a jsonb;
  hint jsonb;
  retired jsonb;
  snapshot jsonb;
  account_id uuid;
  original_ban timestamptz;
  invalid constant text := 'Invalid signing initial code entry';
begin
  select * into strict fixture from pg_temp.code_rotation_dispatch_fixture where name = 'rotated';
  a := fixture.args;
  hint := pg_temp.code_entry_read(a);
  snapshot := pg_temp.code_entry_snapshot(a);
  perform pg_temp.assert_signing_claim(pg_temp.code_entry_lock(a, hint, 'continue')->'entry' = hint
    and (hint #>> '{current,context,generation}')::bigint = 3,
    'the rotated source is eligible before the bound account is banned');

  select u.id, u.banned_until into strict account_id, original_ban
  from opencharter_private.signing_invitation_intents as i
  join opencharter_private.signing_delivery_decisions as d
    on (d.company_id, d.envelope_id, d.review_revision_id, d.operation_id) =
      (i.company_id, i.envelope_id, i.review_revision_id, i.decision_operation_id)
  join auth.users as u on u.id = d.administrator_id
  where (i.company_id, i.operation_id) =
    ((fixture.closure).company_id, (fixture.closure).intent_operation_id);
  update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = account_id;
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, %L)', a, hint, 'continue'),
    '23514', 'bound account invalidation denies continuation', invalid);
  perform pg_temp.code_rotation_retire_invalid(a);

  update auth.users set banned_until = original_ban where id = account_id;
  retired := pg_temp.code_entry_read(a);
  perform pg_temp.assert_signing_claim(retired = hint || '{"retained":null}'::jsonb
    and pg_temp.code_entry_lock(a, retired, 'verify')->'entry' = retired
    and pg_temp.code_entry_snapshot(a) = snapshot,
    'restored bound authority leaves the exact rotated bundle and side effects intact');
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, %L)', a, retired, 'continue'),
    '23514', 'restored authority cannot revive the retired source', invalid);
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, %L)', a, hint, 'continue'),
    '23514', 'stale hint cannot revive the retired source after authority restoration', invalid);
end;
$rotation_bound_authority$;
rollback;

begin;
do $rotation_reciprocal_reuse$
declare
  rotated jsonb;
  entry_before jsonb;
  effects_before jsonb;
  tenant uuid;
  flow uuid;
  attempted_start jsonb;
  candidate_start uuid := gen_random_uuid();
  a jsonb;
  preparation jsonb;
  issuance jsonb;
  bundle jsonb;
  issuance_before jsonb;
begin
  select f.args into strict rotated from pg_temp.code_rotation_dispatch_fixture as f where f.name = 'rotated';
  tenant := (rotated->>'company')::uuid;
  entry_before := pg_temp.code_entry_read(rotated);
  perform pg_temp.assert_signing_claim((entry_before #>> '{current,context,generation}')::bigint = 3
    and (entry_before->'retained') <> 'null'::jsonb, 'reuse checks use a live committed rotation');
  flow := pg_temp.redemption_start(tenant, 'viewer', 18404, floor(extract(epoch from clock_timestamp()) * 1000)::bigint);

  select to_jsonb(s) into strict attempted_start from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id) = (tenant, flow);
  attempted_start := attempted_start || jsonb_build_object(
    'flow_id', candidate_start,
    'cookie_verifier', rpad('t184-reuse-start-cookie', 43, 'A'),
    'tab_verifier', rpad('t184-reuse-start-tab', 43, 'A'),
    'redeem_verifier', entry_before #> '{current,logout}',
    'continue_verifier', rpad('t184-reuse-start-continue', 43, 'A'),
    'logout_verifier', rpad('t184-reuse-start-logout', 43, 'A')
  );
  effects_before := pg_temp.code_entry_snapshot(rotated);
  perform pg_temp.deny_signing_claim(format(
    'insert into opencharter_private.signing_guest_starts
     select * from jsonb_populate_record(null::opencharter_private.signing_guest_starts, %L)', attempted_start),
    '23505', 'T156 start rejects a verifier held by the current rotation', 'Signing guest start identity already used');
  perform pg_temp.assert_signing_claim(not exists (
    select 1 from opencharter_private.signing_guest_starts as s
    where (s.company_id, s.flow_id) = (tenant, candidate_start))
    and pg_temp.code_entry_read(rotated) = entry_before and pg_temp.code_entry_snapshot(rotated) = effects_before,
    'rejected T156 start creates no row and preserves the rotation');

  a := pg_temp.first_code_input(tenant, rpad('t184-reuse', 43, 'A'), flow);
  preparation := pg_temp.first_code_prepare(a);
  issuance := pg_temp.first_code_issue(a, preparation);
  bundle := pg_temp.first_code_bundle(a, issuance);
  issuance_before := pg_temp.code_entry_snapshot(a);
  effects_before := pg_temp.code_entry_snapshot(rotated);
  perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(
    a, a, jsonb_set(bundle, '{current,verify}', entry_before #> '{current,resend}')),
    '23505', 'T162 assignment rejects a verifier held by the current rotation',
    'Signing guest code flow identity already used');
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_guest_starts as s
    join opencharter_private.signing_guest_code_admissions as d using (company_id, flow_id)
    where (s.company_id, s.flow_id, d.operation_id) = (tenant, flow, (a->>'operation')::uuid))
    and not exists (
      select 1 from opencharter_private.signing_guest_code_flows as f
      where (f.company_id, f.flow_id) = (tenant, flow))
    and not exists (
      select 1 from opencharter_private.signing_code_entry_current as c
      where (c.company_id, c.flow_id) = (tenant, flow))
    and pg_temp.code_entry_snapshot(a) = issuance_before
    and pg_temp.code_entry_read(rotated) = entry_before and pg_temp.code_entry_snapshot(rotated) = effects_before,
    'both rejected inserts preserve the rotation and the exact pending assignment');

  perform pg_temp.first_code_finish(a, preparation, bundle);
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_code_entry_current as c
    where (c.company_id, c.flow_id, c.generation) = (tenant, flow, 2)),
    'the same T162 assignment succeeds with fresh verifiers');
end;
$rotation_reciprocal_reuse$;
rollback;
