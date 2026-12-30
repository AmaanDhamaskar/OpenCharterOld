-- Only the disposable runner loads this schema and commits its synthetic fixtures.
create schema signing_pending_logout_fixture;
create table signing_pending_logout_fixture.targets (
  name text primary key,
  company_id uuid not null references public.companies (id),
  flow_id uuid not null,
  family text not null,
  invitation opencharter_private.signing_invitation_closures,
  args jsonb,
  hint jsonb,
  prior_hint jsonb,
  claim jsonb
);

create function signing_pending_logout_fixture.assert_result(ok boolean, phase text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'Pending guest logout race failed at %', phase;
  end if;
end;
$$;

create function signing_pending_logout_fixture.prepare(
  target signing_pending_logout_fixture.targets, operation uuid, authority bigint default 9007199254740991
)
returns jsonb language plpgsql volatile as $$
declare
  a jsonb := target.args;
begin
  if a->>'challenge' is null then
    return opencharter_private.prepare_signing_guest_start_logout(target.company_id, a->>'origin',
      target.family, target.flow_id, (a->>'proofKeyGeneration')::bigint, (a->>'principal')::uuid, null,
      authority, target.hint, operation);
  end if;
  return opencharter_private.prepare_signing_code_entry_transition(target.company_id, a->>'origin',
    (a->>'proofKeyGeneration')::bigint, target.flow_id, (a->>'keyVersion')::bigint, (a->>'principal')::uuid,
    a->>'purpose', 'logout', (a->>'challenge')::uuid, authority, target.hint, operation, null);
end;
$$;

create function signing_pending_logout_fixture.finish(
  target signing_pending_logout_fixture.targets, operation uuid, verdict jsonb, authority bigint default 9007199254740991
)
returns jsonb language plpgsql volatile as $$
declare
  a jsonb := target.args;
begin
  if a->>'challenge' is null then
    return opencharter_private.finish_signing_guest_start_logout(target.company_id, a->>'origin',
      target.family, target.flow_id, (a->>'proofKeyGeneration')::bigint, (a->>'principal')::uuid, null,
      authority, target.hint, operation, verdict);
  end if;
  return opencharter_private.finish_signing_code_entry_transition(target.company_id, a->>'origin',
    (a->>'proofKeyGeneration')::bigint, target.flow_id, (a->>'keyVersion')::bigint, (a->>'principal')::uuid,
    a->>'purpose', 'logout', (a->>'challenge')::uuid, authority, target.hint, operation, null, verdict, null);
end;
$$;

create function signing_pending_logout_fixture.deny(
  target signing_pending_logout_fixture.targets, operation uuid, verdict jsonb default null,
  authority bigint default 9007199254740991
)
returns void language plpgsql volatile as $$
declare
  expected text := case when target.args->>'challenge' is null then 'Invalid signing guest start logout'
    else 'Invalid signing code entry transition' end;
  detail text;
  hint text;
begin
  if verdict is null then
    perform signing_pending_logout_fixture.prepare(target, operation, authority);
  else
    perform signing_pending_logout_fixture.finish(target, operation, verdict, authority);
  end if;
  raise exception 'Unexpected pending logout admission';
exception when check_violation then
  get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
  perform signing_pending_logout_fixture.assert_result((sqlerrm, detail, hint) = (expected, '', ''), 'fixed denial');
end;
$$;

create function signing_pending_logout_fixture.accept(
  target signing_pending_logout_fixture.targets, operation uuid, authority bigint default 9007199254740991
)
returns void language plpgsql volatile as $$
declare
  locked jsonb;
begin
  locked := signing_pending_logout_fixture.prepare(target, operation, authority);
  perform signing_pending_logout_fixture.assert_result(locked->'entry' = target.hint, 'exact locked proof projection');
  perform signing_pending_logout_fixture.assert_result(signing_pending_logout_fixture.finish(
    target, operation, locked->'proofCheck' || '{"verified":true}'::jsonb, authority) = '{"status":"revoked"}'::jsonb,
    'bounded revocation result');
end;
$$;

create function signing_pending_logout_fixture.history(target signing_pending_logout_fixture.targets)
returns jsonb language sql stable as $$
  select jsonb_build_array(
    (select to_jsonb(f) from opencharter_private.signing_guest_code_flows as f
       where (f.company_id, f.flow_id) = (target.company_id, target.flow_id)),
    (select to_jsonb(w) from opencharter_private.signing_initial_code_work as w
       where (w.company_id, w.operation_id) = (target.company_id, (target.args->>'operation')::uuid)),
    (select to_jsonb(h) - 'revoked_at' from opencharter_private.signing_guest_challenges as h
       where (h.company_id, h.id) = (target.company_id, (target.args->>'challenge')::uuid)),
    (select jsonb_agg(to_jsonb(a) order by a.generation)
       from opencharter_private.signing_code_verification_admissions as a
       where (a.company_id, a.flow_id) = (target.company_id, target.flow_id)),
    (select jsonb_agg(to_jsonb(r) order by r.operation_id)
       from opencharter_private.signing_guest_code_receipts as r
       where (r.company_id, r.challenge_id) = (target.company_id, (target.args->>'challenge')::uuid)),
    (select jsonb_agg(to_jsonb(m) order by m.budget)
       from opencharter_private.signing_guest_limits as m
       where (m.company_id, m.assignment_id) = (target.company_id, (target.args->>'assignment')::uuid)),
    (select jsonb_agg(to_jsonb(d) order by d.dispatch_id)
       from opencharter_private.signing_code_dispatch_attempts as d
       where (d.company_id, d.operation_id) = (target.company_id, (target.args->>'operation')::uuid)),
    (select jsonb_agg(to_jsonb(o) order by o.command_id)
       from opencharter_private.signing_code_observations as o
       where (o.company_id, o.operation_id) = (target.company_id, (target.args->>'operation')::uuid)),
    (select jsonb_agg(to_jsonb(e) order by e.sequence)
       from opencharter_private.signing_events as e
       where (e.company_id, e.envelope_id) = (target.company_id, (target.args->>'envelope')::uuid)),
    (select jsonb_agg(to_jsonb(s) order by s.id)
       from opencharter_private.signing_guest_sessions as s
       where (s.company_id, s.challenge_id) = (target.company_id, (target.args->>'challenge')::uuid))
  );
$$;

begin;
do $pending_logout_invitations$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  home_user uuid := gen_random_uuid();
  reviewer_user uuid := gen_random_uuid();
  away_user uuid := gen_random_uuid();
  home_admin public.memberships;
  home_reviewer public.memberships;
  away_admin public.memberships;
  fixture record;
  tenant uuid;
  intent uuid;
  flow uuid;
  slot integer := 215;
begin
  insert into public.companies (id, name)
  values (home, 'Fictional pending exit signer'), (away, 'Fictional pending exit viewer');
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
  select company, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), actor
  from (values (home, home_user), (away, away_user)) as fixture(company, actor);

  for fixture in select * from (values
    ('redeem-first', 'signer'), ('exit-first', 'viewer'), ('independent-start', 'viewer'), ('signer-exit', 'signer'),
    ('initial', 'signer'), ('rotated', 'viewer'), ('retry', 'signer'),
    ('exhausted', 'viewer'), ('expired', 'viewer'), ('verify-first', 'viewer'), ('verified', 'signer')
  ) as cases(name, family) loop
    if fixture.family = 'signer' then
      tenant := home;
      intent := (pg_temp.signing_claim_fixture(home_admin, home_reviewer, null, 'signing', 'parallel',
        clock_timestamp() + interval '1 hour', 'approve_send'))[1];
    else
      tenant := away;
      intent := (pg_temp.signing_claim_fixture(away_admin, away_admin, null, 'secure-send', 'parallel',
        clock_timestamp() + interval '1 hour', 'approve_share'))[1];
    end if;

    slot := slot + 1;
    flow := pg_temp.redemption_start(tenant, fixture.family, slot,
      floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
    insert into signing_pending_logout_fixture.targets (name, company_id, flow_id, family, args)
    values (fixture.name, tenant, flow, fixture.family, jsonb_build_object(
      'verifier', rpad('t215-' || fixture.name, 43, 'A'), 'intent', intent, 'origin', 'https://signing.example.test',
      'proofKeyGeneration', 7, 'principal', gen_random_uuid()));
  end loop;
end;
$pending_logout_invitations$;
commit;

begin;
update signing_pending_logout_fixture.targets as t set invitation = pg_temp.signing_dispatch_fixture(
  t.company_id, (t.args->>'intent')::uuid, t.args->>'verifier')
where t.name <> 'expired';

-- A short original invitation gives the challenge an earlier deadline.
-- A short first-code workload would also shorten the pending proof bundle.
do $pending_short_invitation$
declare
  fixture signing_pending_logout_fixture.targets;
  intent opencharter_private.signing_invitation_intents;
  claim uuid := gen_random_uuid();
  worker uuid := gen_random_uuid();
  lease_end timestamptz;
  expires_at timestamptz;
  closure opencharter_private.signing_invitation_closures;
begin
  select t.* into strict fixture from signing_pending_logout_fixture.targets as t where t.name = 'expired';
  select i.* into strict intent from opencharter_private.signing_invitation_intents as i
  where (i.company_id, i.operation_id) = (fixture.company_id, (fixture.args->>'intent')::uuid);
  perform opencharter_private.append_signing_invitation_claim(intent.company_id, intent.operation_id, claim, worker, 1);
  select c.lease_expires_at into strict lease_end from opencharter_private.signing_invitation_claims as c
  where (c.company_id, c.intent_operation_id, c.fence) = (intent.company_id, intent.operation_id, 1);
  expires_at := date_trunc('milliseconds', clock_timestamp() + interval '8 seconds');
  execute pg_temp.issue_signing_claim_sql(intent, claim, worker, gen_random_uuid(), fixture.args->>'verifier',
    expires_at, least(lease_end, expires_at));
  select c.* into strict closure from opencharter_private.signing_invitation_closures as c
  where (c.company_id, c.intent_operation_id) = (intent.company_id, intent.operation_id);
  update signing_pending_logout_fixture.targets as t set invitation = closure where t.name = fixture.name;
end;
$pending_short_invitation$;
commit;

begin;
do $pending_logout_invitation_dispatch$
declare
  fixture signing_pending_logout_fixture.targets;
begin
  for fixture in select * from signing_pending_logout_fixture.targets order by name loop
    execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
      pg_temp.signing_dispatch_args(fixture.invitation, gen_random_uuid()) || ')';
  end loop;
end;
$pending_logout_invitation_dispatch$;
commit;

begin;
update signing_pending_logout_fixture.targets as t
set args = pg_temp.stage_code_dispatch(t.company_id, t.args->>'verifier', t.flow_id, interval '29 seconds')
where t.name not in ('redeem-first', 'exit-first', 'independent-start', 'signer-exit');
commit;

begin;
do $pending_logout_generations$
declare
  fixture signing_pending_logout_fixture.targets;
  projection jsonb;
  operation uuid := gen_random_uuid();
  locked jsonb;
  candidate jsonb;
begin
  for fixture in select * from signing_pending_logout_fixture.targets order by name loop
    if fixture.args->>'challenge' is null then
      projection := opencharter_private.read_signing_guest_start(
        fixture.company_id, fixture.args->>'origin', (fixture.args->>'proofKeyGeneration')::bigint, fixture.flow_id);
    else
      projection := pg_temp.code_entry_read(fixture.args);
    end if;

    update signing_pending_logout_fixture.targets as t set hint = projection, prior_hint = projection where t.name = fixture.name;
    if fixture.name = 'rotated' then
      locked := pg_temp.code_rotation_prepare(fixture.args, projection, 'continue', operation, 1);
      candidate := pg_temp.code_rotation_candidate(locked, 't215-viewer-rotation');
      update signing_pending_logout_fixture.targets as t
      set hint = pg_temp.code_rotation_finish(fixture.args, projection, 'continue', operation, 1,
        locked->'proofCheck' || '{"verified":true}'::jsonb, candidate)
      where t.name = fixture.name;
    elsif fixture.name in ('retry', 'verified') then
      update signing_pending_logout_fixture.targets as t
      set claim = pg_temp.verification_admission_finish(fixture.args, projection, gen_random_uuid()),
        hint = projection || '{"retained":null}'::jsonb
      where t.name = fixture.name;
    end if;
  end loop;
end;
$pending_logout_generations$;
commit;

-- T196 permits only one preparation in a physical transaction, even when
-- the selected flows and verification operations are independent.
create procedure pg_temp.pending_logout_verification(fixture_name text)
language plpgsql as $$
declare
  f signing_pending_logout_fixture.targets;
  prepared jsonb;
begin
  select * into strict f from signing_pending_logout_fixture.targets as t where t.name = fixture_name;
  prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
  if fixture_name = 'retry' then
    perform pg_temp.verification_finish_apply(prepared, f.hint, pg_temp.signing_denial_result(prepared, 't215-retry'));
    update signing_pending_logout_fixture.targets as t set hint = pg_temp.code_entry_read(f.args) where t.name = fixture_name;
  else
    perform pg_temp.verification_finish_apply(prepared, f.hint, pg_temp.verification_equal_result(prepared, 't215-verified'));
  end if;
end;
$$;

begin;
call pg_temp.pending_logout_verification('retry');
commit;

begin;
call pg_temp.pending_logout_verification('verified');
commit;

begin;
do $pending_logout_prior_evidence$
declare
  f signing_pending_logout_fixture.targets;
  step integer;
  marker record;
begin
  select t.* into strict f from signing_pending_logout_fixture.targets as t where t.name = 'rotated';
  execute pg_temp.code_dispatch_call(f.args) into strict marker;
  perform signing_pending_logout_fixture.assert_result(marker.attempted_at is not null, 'live T174 marker before logout');

  select t.* into strict f from signing_pending_logout_fixture.targets as t where t.name = 'exhausted';
  for step in 1..5 loop
    update opencharter_private.signing_guest_challenges as h set failed_attempts = step
    where (h.company_id, h.id) = (f.company_id, (f.args->>'challenge')::uuid);
  end loop;
end;
$pending_logout_prior_evidence$;
commit;
