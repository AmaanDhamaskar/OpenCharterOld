-- The disposable T147 harness loads the T142/T147 synthetic helpers first.
create temporary table redemption_inputs (name text primary key, args jsonb not null);

create function pg_temp.redemption_call(p_name text, p_patch jsonb default '{}')
returns text language sql stable as $$
  select format('select * from opencharter_private.lock_initial_signing_guest_redemption(
    %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    a->>'company', a->>'scopeCompany', a->>'envelope', a->>'review', a->>'assignment',
    a->>'purpose', a->>'attempt', a->>'expiry', a->>'verifier', a->>'keyVersion',
    a->>'origin', a->>'family', a->>'flow', a->>'proofKeyGeneration', a->>'bindingGeneration', a->>'commandGeneration')
  from pg_temp.redemption_inputs as i cross join lateral (select i.args || p_patch as a) as input
  where i.name = p_name;
$$;

create function pg_temp.redemption_start(
  p_company uuid, p_family text, p_proof_set integer, p_started_at_ms bigint
)
returns uuid language plpgsql as $$
declare
  flow uuid := gen_random_uuid();
begin
  insert into opencharter_private.signing_guest_starts (
    company_id, flow_id, origin, family, key_generation, binding_generation, command_generation,
    started_at_ms, expires_at_ms, cookie_verifier, tab_verifier, redeem_verifier, continue_verifier, logout_verifier
  ) values (
    p_company, flow, 'https://signing.example.test', p_family, 7, 1, 1, p_started_at_ms, p_started_at_ms + 900000,
    rpad(to_hex(p_proof_set * 5 + 1), 43, 'A'), rpad(to_hex(p_proof_set * 5 + 2), 43, 'A'),
    rpad(to_hex(p_proof_set * 5 + 3), 43, 'A'), rpad(to_hex(p_proof_set * 5 + 4), 43, 'A'),
    rpad(to_hex(p_proof_set * 5 + 5), 43, 'A')
  );
  return flow;
end;
$$;

create function pg_temp.redemption_snapshot(p_companies uuid[])
returns jsonb language sql stable as $$
  select jsonb_build_array(
    (select jsonb_agg(to_jsonb(v) order by v.verifier)
      from opencharter_private.signing_guest_invitations as v where v.company_id = any(p_companies)),
    (select jsonb_agg(to_jsonb(s) order by s.flow_id)
      from opencharter_private.signing_guest_starts as s where s.company_id = any(p_companies)),
    (select jsonb_agg(to_jsonb(c) order by c.id)
      from opencharter_private.signing_guest_challenges as c where c.company_id = any(p_companies)),
    (select jsonb_agg(to_jsonb(s) order by s.id)
      from opencharter_private.signing_guest_sessions as s where s.company_id = any(p_companies)),
    (select jsonb_agg(to_jsonb(m) order by m.company_id, m.assignment_id, m.budget)
      from opencharter_private.signing_guest_limits as m where m.company_id = any(p_companies)),
    (select jsonb_agg(to_jsonb(j) order by j.company_id, j.envelope_id, j.sequence)
      from opencharter_private.signing_events as j where j.company_id = any(p_companies)),
    (select jsonb_agg(to_jsonb(d) order by d.dispatch_id)
      from opencharter_private.signing_invitation_dispatch_attempts as d where d.company_id = any(p_companies)),
    (select jsonb_agg(to_jsonb(o) order by o.command_id)
      from opencharter_private.signing_invitation_observations as o where o.company_id = any(p_companies))
  );
$$;

create procedure pg_temp.setup_redemption()
language plpgsql as $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  home_user uuid := gen_random_uuid();
  reviewer_user uuid := gen_random_uuid();
  away_user uuid := gen_random_uuid();
  home_admin public.memberships;
  home_reviewer public.memberships;
  away_admin public.memberships;
  home_work uuid[];
  away_work uuid[];
  short_work uuid[];
  signing opencharter_private.signing_invitation_closures;
  viewer opencharter_private.signing_invitation_closures;
  short_issued opencharter_private.signing_invitation_closures;
  short_intent opencharter_private.signing_invitation_intents;
  signing_dispatch uuid := gen_random_uuid();
  viewer_dispatch uuid := gen_random_uuid();
  short_dispatch uuid := gen_random_uuid();
  short_claim uuid := gen_random_uuid();
  short_worker uuid := gen_random_uuid();
  short_deadline timestamptz;
  signing_flow uuid;
  viewer_flow uuid;
  wrong_family_flow uuid;
  started_ms bigint;
  invalid constant text := 'Invalid signing guest redemption';
begin
  insert into public.companies (id, name)
  values (home, 'Fictional redemption signer'), (away, 'Fictional redemption viewer');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[home_user, reviewer_user, away_user]) as users(id);
  insert into public.memberships (company_id, user_id, role)
  values (home, home_user, 'admin') returning * into home_admin;
  insert into public.memberships (company_id, user_id, role)
  values (home, reviewer_user, 'admin') returning * into home_reviewer;
  insert into public.memberships (company_id, user_id, role)
  values (away, away_user, 'admin') returning * into away_admin;
  insert into public.company_keys (company_id, wrapped_key, created_by)
  select tenant, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), actor
  from (values (home, home_user), (away, away_user)) as keys(tenant, actor);

  home_work := pg_temp.signing_claim_fixture(home_admin, home_reviewer, null, 'signing', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_send');
  away_work := pg_temp.signing_claim_fixture(away_admin, away_admin, null, 'secure-send', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_share');
  short_work := pg_temp.signing_claim_fixture(home_admin, home_reviewer, null, 'signing', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_send');
  started_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  signing_flow := pg_temp.redemption_start(home, 'signer', 1, started_ms);
  viewer_flow := pg_temp.redemption_start(away, 'viewer', 2, started_ms);
  wrong_family_flow := pg_temp.redemption_start(home, 'viewer', 4, started_ms);
  commit;

  signing := pg_temp.signing_dispatch_fixture(home, home_work[1], repeat('a', 42) || 'A');
  viewer := pg_temp.signing_dispatch_fixture(away, away_work[1], repeat('b', 42) || 'A');
  perform pg_temp.signing_dispatch_fixture(home, home_work[2], null, 'cancelled');

  select i.* into strict short_intent from opencharter_private.signing_invitation_intents as i
  where (i.company_id, i.operation_id) = (home, short_work[1]);
  perform opencharter_private.append_signing_invitation_claim(home, short_work[1], short_claim, short_worker, 1);
  select a.lease_expires_at into strict short_deadline from opencharter_private.signing_invitation_claims as a
  where (a.company_id, a.intent_operation_id, a.fence) = (home, short_work[1], 1);
  execute pg_temp.issue_signing_claim_sql(short_intent, short_claim, short_worker, gen_random_uuid(),
    repeat('c', 42) || 'A', date_trunc('milliseconds', short_deadline + interval '1 second'), short_deadline);
  select c.* into strict short_issued from opencharter_private.signing_invitation_closures as c
  where (c.company_id, c.intent_operation_id) = (home, short_work[1]);

  insert into pg_temp.redemption_inputs
  select f.name, jsonb_build_object(
    'company', i.company_id, 'scopeCompany', i.company_id, 'envelope', i.envelope_id,
    'review', i.review_revision_id, 'assignment', i.assignment_id, 'purpose', i.credential_purpose,
    'attempt', null, 'expiry', floor(extract(epoch from v.expires_at) * 1000)::bigint,
    'verifier', v.verifier, 'keyVersion', 1, 'origin', 'https://signing.example.test',
    'family', i.recipient_role, 'flow', f.flow, 'proofKeyGeneration', 7,
    'bindingGeneration', 1, 'commandGeneration', 1)
  from (values
    ('signing', home, home_work[1], signing_flow),
    ('viewer', away, away_work[1], viewer_flow),
    ('wrong-family', home, home_work[1], wrong_family_flow),
    ('expiring', home, short_work[1], signing_flow)
  ) as f(name, company, operation, flow)
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.operation_id) = (f.company, f.operation)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.initial_intent_operation_id) = (i.company_id, i.operation_id);
  commit;

  perform pg_temp.deny_signing_claim(pg_temp.redemption_call('signing'),
    '23514', 'redemption rejects missing dispatch', invalid);
  execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
    pg_temp.signing_dispatch_args(signing, signing_dispatch) || ')';
  begin
    execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
      pg_temp.signing_dispatch_args(viewer, viewer_dispatch) || ')';
  exception when others then
    raise;
  end;
  execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
    pg_temp.signing_dispatch_args(short_issued, short_dispatch) || ')';
  perform pg_temp.deny_signing_claim(pg_temp.redemption_call('signing'),
    '23514', 'redemption requires earlier dispatch commit', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.redemption_call('viewer'),
    '23514', 'redemption rejects dispatch from a released subtransaction', invalid);
  commit;
end;
$$;

call pg_temp.setup_redemption();

begin isolation level repeatable read;
do $redemption_isolation$
begin
  perform pg_temp.deny_signing_claim(pg_temp.redemption_call('signing'),
    '25000', 'redemption requires Read Committed', 'Signing guest redemption requires Read Committed');
end;
$redemption_isolation$;
rollback;

begin;
do $redemption_checks$
declare
  signing jsonb := (select i.args from pg_temp.redemption_inputs as i where i.name = 'signing');
  viewer jsonb := (select i.args from pg_temp.redemption_inputs as i where i.name = 'viewer');
  home uuid := (signing->>'company')::uuid;
  away uuid := (viewer->>'company')::uuid;
  scope_ids uuid[] := array[home, away];
  observed_envelope uuid := (signing->>'envelope')::uuid;
  exact_invitation opencharter_private.signing_guest_invitations;
  exact_start opencharter_private.signing_guest_starts;
  signing_closure opencharter_private.signing_invitation_closures;
  viewer_closure opencharter_private.signing_invitation_closures;
  signing_dispatch uuid;
  viewer_dispatch uuid;
  principal uuid := gen_random_uuid();
  args jsonb;
  result record;
  before_checks jsonb;
  ended_at timestamptz;
  expiry_ms bigint;
  flow uuid;
  variant record;
  invalid constant text := 'Invalid signing guest redemption';
begin
  before_checks := pg_temp.redemption_snapshot(scope_ids);
  for args in select inputs.args from pg_temp.redemption_inputs as inputs where name in ('signing', 'viewer') loop
    select v.* into strict exact_invitation from opencharter_private.signing_guest_invitations as v
    where (v.company_id, v.verifier) = ((args->>'company')::uuid, args->>'verifier');
    select s.* into strict exact_start from opencharter_private.signing_guest_starts as s
    where (s.company_id, s.flow_id) = ((args->>'company')::uuid, (args->>'flow')::uuid);
    execute pg_temp.redemption_call(case args->>'purpose' when 'sign' then 'signing' else 'viewer' end)
      into strict result;
    perform pg_temp.assert_signing_claim(
      result.invitation_id = exact_invitation.issuance_id
      and result.checked_at_ms >= exact_start.started_at_ms
      and result.checked_at_ms < result.live_expires_at_ms
      and result.live_expires_at_ms = exact_start.expires_at_ms
      and (result.started_at_ms, result.expires_at_ms) = (exact_start.started_at_ms, exact_start.expires_at_ms)
      and (result.cookie_verifier, result.tab_verifier, result.redeem_verifier, result.continue_verifier,
        result.logout_verifier) = (exact_start.cookie_verifier, exact_start.tab_verifier, exact_start.redeem_verifier,
        exact_start.continue_verifier, exact_start.logout_verifier),
      'redemption locks the exact initial sign or view invitation and start');
  end loop;

  for variant in select * from (values
    ('company', jsonb_build_object('company', away)),
    ('same crossed tenant', jsonb_build_object('company', away, 'scopeCompany', away)),
    ('envelope', jsonb_build_object('envelope', viewer->'envelope')),
    ('review', jsonb_build_object('review', viewer->'review')),
    ('assignment', jsonb_build_object('assignment', (
      select i.assignment_id from opencharter_private.signing_invitation_intents as i
      where (i.company_id, i.envelope_id) = (home, observed_envelope)
        and i.assignment_id <> (signing->>'assignment')::uuid
    ))),
    ('origin', jsonb_build_object('origin', 'https://other.example.test')),
    ('flow', jsonb_build_object('flow', viewer->'flow')),
    ('family', jsonb_build_object('family', 'viewer')),
    ('same-company stored family', (
      select jsonb_build_object('flow', i.args->'flow')
      from pg_temp.redemption_inputs as i where i.name = 'wrong-family'
    )),
    ('purpose and family', jsonb_build_object('purpose', 'view', 'family', 'viewer')),
    ('final attempt', jsonb_build_object('purpose', 'final-confirmation', 'attempt', gen_random_uuid())),
    ('invitation generation', jsonb_build_object('keyVersion', 2)),
    ('proof key generation', jsonb_build_object('proofKeyGeneration', 8)),
    ('binding generation', jsonb_build_object('bindingGeneration', 2)),
    ('command generation', jsonb_build_object('commandGeneration', 2)),
    ('verifier', jsonb_build_object('verifier', viewer->'verifier')),
    ('expiry', jsonb_build_object('expiry', (signing->>'expiry')::bigint + 1))
  ) as crossed(label, patch)
  loop
    perform pg_temp.deny_signing_claim(pg_temp.redemption_call('signing', variant.patch),
      '23514', 'redemption rejects crossed ' || variant.label, invalid);
  end loop;

  for variant in select state from unnest(array['consumed_at', 'revoked_at', 'superseded_at']) as u(state) loop
    begin
      execute format('update opencharter_private.signing_guest_invitations set %I = clock_timestamp()
        where (company_id, verifier) = ($1, $2)', variant.state) using home, signing->>'verifier';
      perform pg_temp.deny_signing_claim(pg_temp.redemption_call('signing'),
        '23514', 'redemption rejects ' || variant.state, invalid);
      raise exception 'Roll back changed invitation' using errcode = 'OC160';
    exception when sqlstate 'OC160' then null;
    end;
  end loop;

  for variant in select id from public.memberships where company_id = home order by id loop
    begin
      update public.memberships set updated_at = clock_timestamp() where company_id = home and id = variant.id;
      perform pg_temp.deny_signing_claim(pg_temp.redemption_call('signing'),
        '23514', 'redemption rejects changed exact grant version', invalid);
      raise exception 'Roll back changed grant' using errcode = 'OC160';
    exception when sqlstate 'OC160' then null;
    end;
  end loop;

  begin
    update opencharter_private.signing_envelopes set state = 'sent'
    where (company_id, id) = (home, observed_envelope);
    perform pg_temp.deny_signing_claim(pg_temp.redemption_call('signing'),
      '23514', 'redemption rejects a conflicting envelope stage', invalid);
    raise exception 'Roll back changed stage' using errcode = 'OC160';
  exception when sqlstate 'OC160' then null;
  end;

  begin
    -- Reproduce the stored shape of a pre-T118 row in this disposable savepoint.
    alter table opencharter_private.signing_guest_invitations disable trigger signing_guest_invitations_issuance_guard;
    insert into opencharter_private.signing_guest_invitations (
      company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode,
      recipient_role, purpose, verifier, key_version, expires_at
    )
    select v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id, v.envelope_purpose, v.mode,
      v.recipient_role, v.purpose, repeat('d', 42) || 'A', v.key_version, v.expires_at
    from opencharter_private.signing_guest_invitations as v
    where (v.company_id, v.verifier) = (home, signing->>'verifier')
    returning * into strict exact_invitation;
    alter table opencharter_private.signing_guest_invitations enable always trigger signing_guest_invitations_issuance_guard;
    perform pg_temp.assert_signing_claim(exact_invitation.issuance_id is null, 'legacy fixture has no issuance ID');
    execute pg_temp.redemption_call('signing') into strict result;
    perform pg_temp.assert_signing_claim(result.invitation_id is not null, 'legacy fixture shares live issued authority');
    perform pg_temp.deny_signing_claim(pg_temp.redemption_call('signing',
      jsonb_build_object('verifier', exact_invitation.verifier)),
      '23514', 'redemption rejects missing issuance on live dispatched assignment', invalid);
    raise exception 'Roll back legacy fixture' using errcode = 'OC160';
  exception when sqlstate 'OC160' then null;
  end;

  begin
    expiry_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 1000;
    flow := pg_temp.redemption_start(home, 'signer', 3, expiry_ms - 900000);
    execute pg_temp.redemption_call('signing', jsonb_build_object('flow', flow)) into strict result;
    perform pg_temp.assert_signing_claim(result.live_expires_at_ms = expiry_ms, 'start deadline bounds redemption');
    perform pg_sleep_until(to_timestamp((expiry_ms + 1)::double precision / 1000));
    perform pg_temp.deny_signing_claim(pg_temp.redemption_call('signing', jsonb_build_object('flow', flow)),
      '23514', 'redemption rejects expired start', invalid);
    raise exception 'Roll back expiry fixture' using errcode = 'OC160';
  exception when sqlstate 'OC160' then null;
  end;

  select v.expires_at into strict ended_at from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.verifier) = (home, (select i.args->>'verifier' from pg_temp.redemption_inputs as i where i.name = 'expiring'));
  perform pg_sleep_until(ended_at);
  perform pg_temp.deny_signing_claim(pg_temp.redemption_call('expiring'),
    '23514', 'redemption rejects expired invitation with prior dispatch', invalid);
  perform pg_temp.assert_signing_claim(pg_temp.redemption_snapshot(scope_ids) = before_checks,
    'successful and refused redemption checks leave no durable writes');

  select c.* into strict signing_closure from opencharter_private.signing_invitation_closures as c
  join opencharter_private.signing_guest_invitations as v on (v.company_id, v.issuance_id) = (c.company_id, c.issuance_id)
  where (v.company_id, v.verifier) = (home, signing->>'verifier');
  select c.* into strict viewer_closure from opencharter_private.signing_invitation_closures as c
  join opencharter_private.signing_guest_invitations as v on (v.company_id, v.issuance_id) = (c.company_id, c.issuance_id)
  where (v.company_id, v.verifier) = (away, viewer->>'verifier');
  select a.dispatch_id into strict signing_dispatch from opencharter_private.signing_invitation_dispatch_attempts as a
  where (a.company_id, a.intent_operation_id) = (home, signing_closure.intent_operation_id);
  select a.dispatch_id into strict viewer_dispatch from opencharter_private.signing_invitation_dispatch_attempts as a
  where (a.company_id, a.intent_operation_id) = (away, viewer_closure.intent_operation_id);
  perform opencharter_private.record_initial_signing_invitation_observation(
    signing_closure.company_id, signing_closure.intent_operation_id, signing_dispatch, signing_closure.worker_instance_id,
    signing_closure.fence, 1, gen_random_uuid(), principal, 'unknown', gen_random_uuid(), null
  );
  execute pg_temp.redemption_call('signing') into strict result;
  perform pg_temp.assert_signing_claim(result.invitation_id = signing_closure.issuance_id,
    'redemption can proceed to proof checks after an unknown observation');
  perform opencharter_private.record_initial_signing_invitation_observation(
    signing_closure.company_id, signing_closure.intent_operation_id, signing_dispatch, signing_closure.worker_instance_id,
    signing_closure.fence, 1, gen_random_uuid(), principal, 'accepted', gen_random_uuid(), gen_random_uuid()
  );
  perform opencharter_private.record_initial_signing_invitation_observation(
    viewer_closure.company_id, viewer_closure.intent_operation_id, viewer_dispatch, viewer_closure.worker_instance_id,
    viewer_closure.fence, 1, gen_random_uuid(), principal, 'failed', gen_random_uuid(), null
  );

  before_checks := pg_temp.redemption_snapshot(scope_ids);
  execute pg_temp.redemption_call('signing') into strict result;
  perform pg_temp.assert_signing_claim(result.invitation_id = signing_closure.issuance_id and (
    select count(*) = 2 from opencharter_private.signing_invitation_observations
    where (company_id, dispatch_id) = (home, signing_dispatch)
  ), 'late acceptance leaves uncertainty intact and requires the original credential');
  perform pg_temp.deny_signing_claim(pg_temp.redemption_call('signing', jsonb_build_object('verifier', viewer->'verifier')),
    '23514', 'redemption requires the exact verifier after acceptance', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.redemption_call('viewer'),
    '23514', 'redemption rejects definitive failure', invalid);
  perform pg_temp.assert_signing_claim(pg_temp.redemption_snapshot(scope_ids) = before_checks,
    'redemption leaves transport observations and credential state as recorded');
end;
$redemption_checks$;
rollback;

begin;
do $redemption_acl$
declare
  call_sql text := pg_temp.redemption_call('signing');
  db_role text;
begin
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    execute format('set local role %I', db_role);
    perform pg_temp.deny_signing_claim(call_sql, '42501', db_role || ' cannot invoke redemption helper',
      'permission denied for function lock_initial_signing_guest_redemption');
    set local role none;
  end loop;
end;
$redemption_acl$;
rollback;
