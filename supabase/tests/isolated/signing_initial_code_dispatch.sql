-- Durable synthetic inputs stay in the network-free disposable T163 cluster.
create temporary table code_dispatch_fixture (
  name text primary key, company_id uuid not null, verifier text not null,
  intent_operation_id uuid not null, closure opencharter_private.signing_invitation_closures, args jsonb, attempted_at timestamptz
);
begin;
do $dispatch_inputs$
declare
  administrator public.memberships;
  reviewer public.memberships;
  target record;
  use_signer boolean;
  intent uuid;
  token text;
begin
  for target in select * from (values ('signer', 'signing'), ('viewer', 'viewer'),
    ('spare', 'signing'), ('expires', 'signing'), ('reverse', 'signing')) as scenario(name, family)
  loop
    use_signer := target.family = 'signing';
    select m.* into strict administrator from pg_temp.redemption_inputs as r
    join opencharter_private.signing_guest_invitations as v
      on (v.company_id, v.verifier) = ((r.args->>'company')::uuid, r.args->>'verifier')
    join opencharter_private.signing_invitation_intents as i
      on (i.company_id, i.operation_id) = (v.company_id, v.initial_intent_operation_id)
    join public.memberships as m on (m.company_id, m.id) = (i.company_id, i.authorizing_membership_id)
    where r.name = target.family;
    reviewer := administrator;
    if use_signer then
      select m.* into strict reviewer from public.memberships as m
      where m.company_id = administrator.company_id and m.id <> administrator.id;
    end if;
    intent := (pg_temp.signing_claim_fixture(administrator, reviewer, null,
      case when use_signer then 'signing' else 'secure-send' end, 'parallel',
      clock_timestamp() + interval '1 hour', case when use_signer then 'approve_send' else 'approve_share' end))[1];
    token := rpad('t174' || target.name, 43, 'A');
    if target.name <> 'reverse' then
      insert into pg_temp.code_dispatch_fixture (name, company_id, verifier, intent_operation_id, closure)
      values (target.name, administrator.company_id, token, intent,
        pg_temp.signing_dispatch_fixture(administrator.company_id, intent, token));
    else
      -- Leave its short invitation dispatch lease to be acquired immediately before the reverse check.
      insert into pg_temp.code_dispatch_fixture (name, company_id, verifier, intent_operation_id)
      values (target.name, administrator.company_id, token, intent);
    end if;
  end loop;
end;
$dispatch_inputs$;
commit;

begin;
do $dispatch_invites$
declare
  item record;
begin
  for item in select * from pg_temp.code_dispatch_fixture where name <> 'reverse' loop
    execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
      pg_temp.signing_dispatch_args(item.closure, gen_random_uuid()) || ')';
  end loop;
end;
$dispatch_invites$;
commit;

begin;
do $dispatch_issuance$
declare
  item record;
  a jsonb;
  flow uuid;
  slot integer := 70;
  invalid constant text := 'Invalid signing code dispatch';
begin
  for item in select * from pg_temp.code_dispatch_fixture where name in ('signer', 'viewer', 'spare') loop
    slot := slot + 1;
    flow := pg_temp.redemption_start(item.company_id, case when item.name = 'viewer' then 'viewer' else 'signer' end,
      slot, floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
    begin
      a := pg_temp.stage_code_dispatch(item.company_id, item.verifier, flow, interval '29 seconds');
      -- The nested block which issued the code succeeds, releasing its savepoint.
    exception when others then
      raise;
    end;
    perform pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(a), '23514', 'rejects same transaction issuance', invalid);
    update pg_temp.code_dispatch_fixture set args = a where name = item.name;
  end loop;
end;
$dispatch_issuance$;
commit;

begin;
do $dispatch_denials$
declare
  a jsonb := (select args from pg_temp.code_dispatch_fixture where name = 'spare');
  signer jsonb := (select args from pg_temp.code_dispatch_fixture where name = 'signer');
  viewer jsonb := (select args from pg_temp.code_dispatch_fixture where name = 'viewer');
  before_state jsonb := pg_temp.first_code_snapshot((a->>'company')::uuid);
  variation record;
  versioned_grant uuid;
  related_dispatch uuid;
  origin opencharter_private.signing_invitation_closures;
  recorded record;
  invalid constant text := 'Invalid signing code dispatch';
begin
  for variation in select * from (values
    ('company', viewer->'company'), ('operation', signer->'operation'), ('command', signer->'command'),
    ('challenge', signer->'challenge'), ('flow', signer->'flow'), ('principal', to_jsonb(gen_random_uuid())),
    ('worker', to_jsonb(gen_random_uuid())), ('custody', to_jsonb(gen_random_uuid())),
    ('fence', '2'::jsonb), ('generation', '2'::jsonb), ('deadline', to_jsonb(clock_timestamp() + interval '1 day')),
    ('operation', to_jsonb(gen_random_uuid()))
  ) as changed(coordinate, replacement) loop
    perform pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(a || jsonb_build_object(
      variation.coordinate, variation.replacement)), '23514', 'rejects crossed code dispatch coordinates', invalid);
  end loop;

  select w.invitation_dispatch_id into strict related_dispatch from opencharter_private.signing_initial_code_work as w
  where (w.company_id, w.operation_id) = ((a->>'company')::uuid, (a->>'operation')::uuid);
  perform pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(a || jsonb_build_object('dispatch', related_dispatch)),
    '23505', 'rejects reuse of a backfilled or new invitation dispatch identity', 'Signing code dispatch identity already used');
  execute pg_temp.code_dispatch_call(a || jsonb_build_object('dispatch', related_dispatch), true) into recorded;
  perform pg_temp.assert_code_dispatch(recorded.attempted_at is null, 'code lookup cannot resolve an invitation marker');

  select (f.closure).* into strict origin from pg_temp.code_dispatch_fixture as f where f.name = 'spare';
  begin
    perform opencharter_private.record_initial_signing_invitation_observation(
      origin.company_id, origin.intent_operation_id, related_dispatch, origin.worker_instance_id,
      origin.fence, 1, gen_random_uuid(), gen_random_uuid(), 'failed', gen_random_uuid(), null
    );
    perform pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(a), '23514', 'rejects definitive invitation failure', invalid);
    raise exception 'Rollback invitation failure' using errcode = 'OC174';
  exception when sqlstate 'OC174' then null;
  end;

  for versioned_grant in
    select t.reviewer_membership_id from opencharter_private.signing_review_terms as t
      where (t.company_id, t.envelope_id, t.review_revision_id) =
        ((a->>'company')::uuid, (a->>'envelope')::uuid, (a->>'review')::uuid)
    union
    select d.administrator_membership_id from opencharter_private.signing_delivery_decisions as d
      where (d.company_id, d.envelope_id, d.review_revision_id) =
        ((a->>'company')::uuid, (a->>'envelope')::uuid, (a->>'review')::uuid)
  loop
    begin
      update public.memberships set updated_at = clock_timestamp()
      where (company_id, id) = ((a->>'company')::uuid, versioned_grant);
      perform pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(a), '23514', 'rejects changed grant version', invalid);
      raise exception 'Rollback version change' using errcode = 'OC174';
    exception when sqlstate 'OC174' then null;
    end;
  end loop;

  for variation in select * from (values ('consumed_at'), ('revoked_at'), ('failed_attempts')) as state(col) loop
    begin
      if variation.col = 'failed_attempts' then
        for step in 1..5 loop
          update opencharter_private.signing_guest_challenges set failed_attempts = step
          where (company_id, id) = ((a->>'company')::uuid, (a->>'challenge')::uuid);
        end loop;
      else
        execute format('update opencharter_private.signing_guest_challenges set %I = clock_timestamp()
          where (company_id, id) = ($1, $2)', variation.col) using (a->>'company')::uuid, (a->>'challenge')::uuid;
      end if;
      perform pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(a), '23514', 'rejects ineligible challenge', invalid);
      raise exception 'Rollback challenge change' using errcode = 'OC174';
    exception when sqlstate 'OC174' then null;
    end;
  end loop;

  begin
    update opencharter_private.signing_guest_invitations set revoked_at = clock_timestamp()
    where (company_id, issuance_id) = ((a->>'company')::uuid, (a->>'issuance')::uuid);
    perform pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(a), '23514', 'rejects revoked invitation', invalid);
    raise exception 'Rollback invitation change' using errcode = 'OC174';
  exception when sqlstate 'OC174' then null;
  end;

  begin
    execute pg_temp.code_dispatch_call(a) into strict recorded;
    perform pg_temp.assert_code_dispatch(recorded.dispatch_transaction_id = pg_current_xact_id(), 'stamps marker transaction');
    execute pg_temp.code_dispatch_call(a, true) into recorded;
    perform pg_temp.assert_code_dispatch(recorded.attempted_at is null, 'lookup requires prior marker commit');
    raise exception 'Rollback marker attempt' using errcode = 'OC174';
  exception when sqlstate 'OC174' then null;
  end;
  execute pg_temp.code_dispatch_call(a, true) into recorded;
  perform pg_temp.assert_code_dispatch(recorded.attempted_at is null
    and not exists (select 1 from opencharter_private.signing_code_dispatch_attempts where operation_id = (a->>'operation')::uuid)
    and not exists (select 1 from opencharter_private.signing_dispatch_identities where dispatch_id = (a->>'dispatch')::uuid)
    and pg_temp.first_code_snapshot((a->>'company')::uuid) = before_state, 'rollback keeps code state and leaves the slot free');
end;
$dispatch_denials$;
rollback;

begin;
do $dispatch_record$
declare
  item record;
  recorded record;
begin
  for item in select * from pg_temp.code_dispatch_fixture where name in ('signer', 'viewer') loop
    execute pg_temp.code_dispatch_call(item.args) into strict recorded;
    perform pg_temp.assert_code_dispatch(recorded.attempted_at < (item.args->>'deadline')::timestamptz
      and recorded.dispatch_transaction_id = pg_current_xact_id(), 'original worker marks signer and viewer in time');
    update pg_temp.code_dispatch_fixture set attempted_at = recorded.attempted_at where name = item.name;
    perform pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(item.args), '23505',
      'rejects exact duplicate marker', 'Signing code dispatch identity already used');
    perform pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(item.args || jsonb_build_object('dispatch', gen_random_uuid())),
      '23505', 'rejects another marker for the same operation', 'Signing code dispatch identity already used');
  end loop;
end;
$dispatch_record$;
commit;

begin;
update pg_temp.code_dispatch_fixture as f
set closure = pg_temp.signing_dispatch_fixture(f.company_id, f.intent_operation_id, f.verifier)
where f.name = 'reverse';
commit;

begin;
do $dispatch_recovery$
declare
  signer record;
  viewer record;
  reverse record;
  recovered record;
  fixed constant text := 'Signing invitation dispatch identity already used';
begin
  select * into strict signer from pg_temp.code_dispatch_fixture where name = 'signer';
  select * into strict viewer from pg_temp.code_dispatch_fixture where name = 'viewer';
  select * into strict reverse from pg_temp.code_dispatch_fixture where name = 'reverse';
  perform pg_temp.deny_code_dispatch('select opencharter_private.record_initial_signing_invitation_dispatch(' ||
    pg_temp.signing_dispatch_args(reverse.closure, (signer.args->>'dispatch')::uuid) || ')',
    '23505', 'invitation cannot reuse a code dispatch identity', fixed);
  execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
    pg_temp.signing_dispatch_args(reverse.closure, gen_random_uuid()) || ')';

  update opencharter_private.signing_guest_challenges set revoked_at = clock_timestamp()
  where (company_id, id) = (signer.company_id, (signer.args->>'challenge')::uuid);
  execute pg_temp.code_dispatch_call(signer.args, true) into strict recovered;
  perform pg_temp.assert_code_dispatch(recovered.attempted_at = signer.attempted_at
    and recovered.dispatch_transaction_id <> pg_current_xact_id(), 'fresh recovery returns exact history after invalidation');
  execute pg_temp.code_dispatch_call(viewer.args, true) into strict recovered;
  perform pg_temp.assert_code_dispatch(recovered.attempted_at = viewer.attempted_at, 'viewer recovers exact marker');
  execute pg_temp.code_dispatch_call(signer.args || jsonb_build_object('dispatch', viewer.args->'dispatch'), true) into recovered;
  perform pg_temp.assert_code_dispatch(recovered.attempted_at is null, 'recovery cannot cross tenant or marker');
  execute pg_temp.code_dispatch_call(signer.args || jsonb_build_object('worker', gen_random_uuid()), true) into recovered;
  perform pg_temp.assert_code_dispatch(recovered.attempted_at is null, 'successor instance cannot recover the marker');
end;
$dispatch_recovery$;
rollback;

begin;
do $dispatch_rls$
declare
  home record;
  away record;
  browser uuid;
  target text;
  role_name text;
  owner_count bigint;
  affected bigint;
  probe text;
  same_insert text;
  other_insert text;
  mark_call text;
  recover_call text;
  change_row text;
begin
  select * into strict home from pg_temp.code_dispatch_fixture where name = 'signer';
  select * into strict away from pg_temp.code_dispatch_fixture where name = 'viewer';
  select i.authorizing_membership_id into strict browser
  from opencharter_private.signing_invitation_intents as i
  where (i.company_id, i.operation_id) = (home.company_id, home.intent_operation_id);
  select m.user_id into strict browser from public.memberships as m
  where (m.company_id, m.id) = (home.company_id, browser);
  mark_call := pg_temp.code_dispatch_call(home.args);
  recover_call := pg_temp.code_dispatch_call(home.args, true);
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;

  foreach target in array array['opencharter_private.signing_code_dispatch_attempts',
    'opencharter_private.signing_dispatch_identities'] loop
    if target like '%code_dispatch_attempts' then
      probe := 'insert into ' || target ||
        ' (company_id, operation_id, challenge_id, flow_id, dispatch_id) values (%L,%L,%L,%L,%L)';
      same_insert := format(probe, home.company_id, home.args->>'operation', home.args->>'challenge',
        home.args->>'flow', home.args->>'dispatch');
      other_insert := format(probe, away.company_id, away.args->>'operation', away.args->>'challenge',
        away.args->>'flow', away.args->>'dispatch');
    else
      probe := 'insert into ' || target || ' (company_id, dispatch_id, code_operation_id) values (%L,%L,%L)';
      same_insert := format(probe, home.company_id, home.args->>'dispatch', home.args->>'operation');
      other_insert := format(probe, away.company_id, away.args->>'dispatch', away.args->>'operation');
    end if;

    change_row := format('update %s set dispatch_id = %L', target, gen_random_uuid());
    execute format('select count(*) from %s where (company_id, dispatch_id) in ((%L,%L),(%L,%L))',
      target, home.company_id, home.args->>'dispatch', away.company_id, away.args->>'dispatch') into owner_count;
    perform pg_temp.assert_code_dispatch(owner_count = 2, 'owner can read markers in both populated tenants');
    perform pg_temp.deny_code_dispatch(change_row, '55000', 'owner cannot update dispatch history');
    perform pg_temp.deny_code_dispatch('delete from ' || target, '55000', 'owner cannot delete dispatch history');

    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', browser)::text, true);
      execute format('set local role %I', role_name);
      if role_name = 'authenticated' then
        perform pg_temp.assert_code_dispatch(opencharter_private.has_role(home.company_id, array['admin'])
          and not exists (select 1 from public.companies as c where c.id = away.company_id),
          'authenticated control has same tenant admin access only');
      end if;
      perform pg_temp.deny_code_dispatch(format('select * from %s where company_id = %L',
        target, home.company_id), '42501', 'dispatch same tenant ACL read denial');
      perform pg_temp.deny_code_dispatch(format('select * from %s where company_id = %L',
        target, away.company_id), '42501', 'dispatch other tenant ACL read denial');
      perform pg_temp.deny_code_dispatch(same_insert, '42501', 'dispatch ACL insert denial');
      perform pg_temp.deny_code_dispatch(change_row, '42501', 'dispatch ACL update denial');
      perform pg_temp.deny_code_dispatch('delete from ' || target, '42501', 'dispatch ACL delete denial');
      perform pg_temp.deny_code_dispatch(mark_call, '42501', 'browser or worker cannot mark code dispatch');
      perform pg_temp.deny_code_dispatch(recover_call, '42501', 'browser or worker cannot recover code dispatch');
      set local role none;
    end loop;

    execute format('grant select, insert, update, delete on %s to anon, authenticated', target);
    foreach role_name in array array['anon', 'authenticated'] loop
      perform pg_temp.assert_code_dispatch(not (select r.rolbypassrls from pg_roles as r where r.rolname = role_name),
        'temporary grants isolate RLS for non bypass roles');
      perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', browser)::text, true);
      execute format('set local role %I', role_name);
      execute format('select count(*) from %s where company_id in (%L,%L)',
        target, home.company_id, away.company_id) into affected;
      perform pg_temp.assert_code_dispatch(affected = 0, 'dispatch RLS hides same and other tenant rows');
      perform pg_temp.deny_code_dispatch(same_insert, '42501', 'dispatch RLS denies same tenant insert',
        format('new row violates row-level security policy for table "%s"', split_part(target,'.',2)));
      perform pg_temp.deny_code_dispatch(other_insert, '42501', 'dispatch RLS denies other tenant insert',
        format('new row violates row-level security policy for table "%s"', split_part(target,'.',2)));
      execute change_row;
      get diagnostics affected = row_count;
      perform pg_temp.assert_code_dispatch(affected = 0, 'dispatch update policy excludes rows');
      execute 'delete from ' || target;
      get diagnostics affected = row_count;
      perform pg_temp.assert_code_dispatch(affected = 0, 'dispatch delete policy excludes rows');
      set local role none;
    end loop;
  end loop;
end;
$dispatch_rls$;
rollback;

select pg_temp.assert_code_dispatch(not exists (
  select 1 from opencharter_private.signing_invitation_dispatch_attempts as a
  where not exists (select 1 from opencharter_private.signing_dispatch_identities as d
    where (d.company_id, d.dispatch_id, d.intent_operation_id) = (a.company_id, a.dispatch_id, a.intent_operation_id))
), 'existing and new invitation attempts reserve exact dispatch identities');
