-- The surrounding network-free T147 harness supplies the T160/T163 helpers.
-- Only the synthetic invitations and their actual T163 issuance control commit.
create temporary table code_entry_fixture (
  name text primary key, closure opencharter_private.signing_invitation_closures,
  args jsonb, expected jsonb
);

create function pg_temp.code_entry_read(a jsonb)
returns jsonb language sql volatile as $$
  select opencharter_private.read_initial_signing_code_entry(
    (a->>'company')::uuid, a->>'origin', (a->>'proofKeyGeneration')::bigint, (a->>'flow')::uuid
  );
$$;

create function pg_temp.code_entry_lock(a jsonb, p_hint jsonb, p_command text)
returns jsonb language sql volatile as $$
  select opencharter_private.lock_initial_signing_code_entry(
    (a->>'company')::uuid, a->>'origin', (a->>'proofKeyGeneration')::bigint, (a->>'flow')::uuid,
    (a->>'keyVersion')::bigint, (a->>'principal')::uuid, a->>'purpose', p_command,
    case when p_command <> 'continue' then (a->>'challenge')::uuid end,
    coalesce((a->>'liveUntil')::bigint, 9007199254740991), p_hint
  );
$$;

create function pg_temp.code_entry_snapshot(a jsonb)
returns jsonb language sql stable as $$
  select jsonb_build_array(
    pg_temp.code_settlement_snapshot(a),
    (select jsonb_agg(to_jsonb(d) order by d.dispatch_id)
      from opencharter_private.signing_code_dispatch_attempts as d
      where (d.company_id, d.operation_id) = ((a->>'company')::uuid, (a->>'operation')::uuid))
  );
$$;

begin;
do $code_entry_invitations$
declare
  fixture record;
  administrator public.memberships;
  reviewer public.memberships;
  intent opencharter_private.signing_invitation_intents;
  invitation opencharter_private.signing_invitation_closures;
  operation uuid;
  claim uuid := gen_random_uuid();
  worker uuid := gen_random_uuid();
  lease_end timestamptz;
  verifier text;
begin
  -- Start the short signer invitation last.
  for fixture in select * from pg_temp.redemption_inputs where name in ('signing', 'viewer') order by name desc loop
    select m.* into strict administrator
    from opencharter_private.signing_guest_invitations as v
    join opencharter_private.signing_invitation_intents as i
      on (i.company_id, i.operation_id) = (v.company_id, v.initial_intent_operation_id)
    join public.memberships as m on (m.company_id, m.id) = (i.company_id, i.authorizing_membership_id)
    where (v.company_id, v.verifier) = ((fixture.args->>'company')::uuid, fixture.args->>'verifier');
    reviewer := administrator;
    if fixture.name = 'signing' then
      select m.* into strict reviewer from public.memberships as m
      where m.company_id = administrator.company_id and m.id <> administrator.id;
    end if;
    operation := (pg_temp.signing_claim_fixture(administrator, reviewer, null,
      case fixture.name when 'signing' then 'signing' else 'secure-send' end, 'parallel',
      clock_timestamp() + interval '1 hour',
      case fixture.name when 'signing' then 'approve_send' else 'approve_share' end))[1];
    verifier := rpad('t183entry-' || fixture.name, 43, 'A');

    if fixture.name = 'signing' then
      select i.* into strict intent from opencharter_private.signing_invitation_intents as i
      where (i.company_id, i.operation_id) = (administrator.company_id, operation);
      perform opencharter_private.append_signing_invitation_claim(intent.company_id, operation, claim, worker, 1);
      select c.lease_expires_at into strict lease_end from opencharter_private.signing_invitation_claims as c
      where (c.company_id, c.intent_operation_id, c.fence) = (intent.company_id, operation, 1);
      execute pg_temp.issue_signing_claim_sql(intent, claim, worker, gen_random_uuid(), verifier,
        date_trunc('milliseconds', lease_end + interval '6 seconds'), lease_end);
      select c.* into strict invitation from opencharter_private.signing_invitation_closures as c
      where (c.company_id, c.intent_operation_id) = (intent.company_id, operation);
    else
      invitation := pg_temp.signing_dispatch_fixture(administrator.company_id, operation, verifier);
    end if;

    insert into pg_temp.code_entry_fixture (name, closure) values (fixture.name, invitation);
  end loop;
end;
$code_entry_invitations$;
commit;

begin;
do $code_entry_dispatch$
declare
  fixture record;
begin
  for fixture in select * from pg_temp.code_entry_fixture order by name loop
    execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
      pg_temp.signing_dispatch_args(fixture.closure, gen_random_uuid()) || ')';
  end loop;
end;
$code_entry_dispatch$;
commit;

begin;
do $code_entry_first_issuance$
declare
  fixture record;
  tenant uuid;
  flow uuid;
  a jsonb;
  p jsonb;
  i jsonb;
  bundle jsonb;
  pending opencharter_private.signing_guest_starts;
  expected_entry jsonb;
  invalid constant text := 'Invalid signing initial code entry';
begin
  for fixture in select * from pg_temp.code_entry_fixture order by name loop
    tenant := (fixture.closure).company_id;
    flow := pg_temp.redemption_start(tenant, case fixture.name when 'signing' then 'signer' else 'viewer' end,
      case fixture.name when 'signing' then 183 else 184 end,
      floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
    a := pg_temp.first_code_input(tenant, rpad('t183entry-' || fixture.name, 43, 'A'), flow)
      || jsonb_build_object('custodyExpiry', clock_timestamp() + interval '6 seconds');
    select s.* into strict pending from opencharter_private.signing_guest_starts as s
    where (s.company_id, s.flow_id) = (tenant, flow);

    -- Issue in a savepoint that succeeds without committing the outer transaction.
    begin
      p := pg_temp.first_code_prepare(a);
      i := pg_temp.first_code_issue(a, p);
      bundle := pg_temp.first_code_bundle(a, i);
      perform pg_temp.first_code_finish(a, p, bundle);
    exception when others then
      raise;
    end;

    expected_entry := bundle || jsonb_build_object(
      'binding', jsonb_build_object(
        'companyId', pending.company_id, 'origin', pending.origin, 'family', pending.family, 'flowId', pending.flow_id,
        'keyGeneration', pending.key_generation, 'bindingGeneration', 1, 'startedAt', pending.started_at_ms,
        'expiresAt', pending.expires_at_ms, 'cookieVerifier', pending.cookie_verifier, 'tabVerifier', pending.tab_verifier
      ),
      'retained', jsonb_build_object(
        'source', jsonb_build_object('stage', 'redeem', 'flowId', pending.flow_id, 'generation', 1,
          'issuedAt', pending.started_at_ms, 'expiresAt', pending.expires_at_ms),
        'verifier', pending.continue_verifier, 'resultInvitationId', a->'issuance',
        'resultChallengeId', a->'challenge', 'firstResultGeneration', 2,
        'expiresAt', least(pending.expires_at_ms, (i->>'bundle_expires_at_ms')::bigint,
          (i->>'challenge_expires_at_ms')::bigint, (a->>'expiry')::bigint)
      ),
      'correlation', jsonb_build_object('operationId', a->'operation', 'issuanceCommandId', a->'command',
        'credentialKeyVersion', a->'keyVersion')
    );
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_read(%L)', a),
      '23514', 'entry hint requires a prior committed T163 issuance', invalid);
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, ''verify'')', a, expected_entry),
      '23514', 'entry locks require a prior committed T163 issuance', invalid);
    update pg_temp.code_entry_fixture as f set args = a, expected = expected_entry
    where f.name = fixture.name;
  end loop;
end;
$code_entry_first_issuance$;
commit;

begin isolation level repeatable read;
do $code_entry_isolation$
declare
  f record;
begin
  select * into strict f from pg_temp.code_entry_fixture where name = 'signing';
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_read(%L)', f.args),
    '25000', 'entry hint requires Read Committed', 'Signing initial code entry requires Read Committed');
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, ''verify'')', f.args, f.expected),
    '25000', 'entry locks require Read Committed', 'Signing initial code entry requires Read Committed');
end;
$code_entry_isolation$;
rollback;

begin;
do $code_entry_committed$
declare
  f record;
  variation record;
  command text;
  a jsonb;
  other_tenant uuid;
  hint jsonb;
  result jsonb;
  snapshot jsonb;
  invalid constant text := 'Invalid signing initial code entry';
begin
  for f in select * from pg_temp.code_entry_fixture order by name loop
    a := f.args;
    snapshot := pg_temp.code_entry_snapshot(a);
    hint := pg_temp.code_entry_read(a);
    perform pg_temp.assert_signing_claim(hint = f.expected
      and strpos(hint::text, a->>'challengeVerifier') = 0,
      'committed signer and viewer hints have the exact T155 shape with no code comparison verifier');
    foreach command in array array['verify', 'continue', 'resend', 'logout'] loop
      result := pg_temp.code_entry_lock(a, hint, command);
      perform pg_temp.assert_signing_claim(result = jsonb_build_object(
        'entry', hint, 'checkedAt', result->'checkedAt',
        'eligibleUntil', case command
          when 'verify' then hint #> '{current,context,challenge,expiresAt}'
          when 'continue' then hint #> '{retained,expiresAt}'
          else hint #> '{current,context,expiresAt}'
        end,
        'live', jsonb_build_object('expiresAt', hint #> '{current,context,expiresAt}',
          'challenge', jsonb_build_object('id', a->'challenge', 'state', 'pending'))
      ) and (result->>'checkedAt')::bigint < (result->>'eligibleUntil')::bigint,
        'locked entry has the closed result and exclusive command deadline');
    end loop;

    select (x.args->>'company')::uuid into strict other_tenant
    from pg_temp.code_entry_fixture as x where x.name <> f.name;
    for variation in select * from (values
      ('company', to_jsonb(other_tenant)), ('origin', to_jsonb('https://SIGNING.example.test'::text)),
      ('proofKeyGeneration', '8'::jsonb), ('flow', to_jsonb(gen_random_uuid()))
    ) as cases(field, replacement) loop
      perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_read(%L)',
        a || jsonb_build_object(variation.field, variation.replacement)),
        '23514', 'entry hint rejects crossed tenant, exact origin, key and flow', invalid);
      perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, ''verify'')',
        a || jsonb_build_object(variation.field, variation.replacement), hint),
        '23514', 'entry locks reject crossed tenant, exact origin, key and flow', invalid);
    end loop;

    for variation in select * from (values
      ('keyVersion', '2'::jsonb), ('principal', to_jsonb(gen_random_uuid())),
      ('purpose', to_jsonb(case a->>'purpose' when 'sign' then 'view' else 'sign' end)),
      ('challenge', to_jsonb(gen_random_uuid())), ('liveUntil', result->'checkedAt')
    ) as cases(field, replacement) loop
      perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, ''verify'')',
        a || jsonb_build_object(variation.field, variation.replacement), hint),
        '23514', 'entry locks independently pin credential key, workload, route, challenge and live deadline', invalid);
    end loop;
    for variation in select * from (values
      ('{current,context,generation}'::text[], '3'::jsonb),
      ('{current,context,challenge,scope,attemptId}', to_jsonb(gen_random_uuid())),
      ('{correlation,operationId}', to_jsonb(gen_random_uuid())),
      ('{correlation,issuanceCommandId}', to_jsonb(gen_random_uuid())),
      ('{binding,cookieVerifier}', to_jsonb(repeat('A', 43))),
      ('{retained,extra}', 'true'::jsonb)
    ) as cases(path, replacement) loop
      perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, ''verify'')',
        a, jsonb_set(hint, variation.path, variation.replacement)),
        '23514', 'entry rejects stale, crossed and expanded hints', invalid);
    end loop;
    perform pg_temp.assert_signing_claim(pg_temp.code_entry_snapshot(a) = snapshot,
      'initial entry reads and denials preserve mail, metering, sessions, journal and issuance state');
  end loop;
end;
$code_entry_committed$;
rollback;

begin;
do $code_entry_dispositions$
declare
  f record;
  a jsonb;
  tenant uuid;
  challenge uuid;
  snapshot jsonb;
  hint jsonb;
  i integer;
  invalid constant text := 'Invalid signing initial code entry';
begin
  select * into strict f from pg_temp.code_entry_fixture where name = 'viewer';
  a := f.args;
  tenant := (a->>'company')::uuid;
  challenge := (a->>'challenge')::uuid;
  hint := pg_temp.code_entry_read(a);
  for i in 1..5 loop
    update opencharter_private.signing_guest_challenges as h set failed_attempts = i
    where (h.company_id, h.id) = (tenant, challenge);
  end loop;
  snapshot := pg_temp.code_entry_snapshot(a);
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, ''verify'')', a, hint),
    '23514', 'exhausted challenge cannot be verified', invalid);
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, ''continue'')', a, hint),
    '23514', 'exhausted challenge cannot be continued', invalid);
  perform pg_temp.assert_signing_claim(
    pg_temp.code_entry_lock(a, hint, 'resend') #>> '{live,challenge,state}' = 'exhausted'
    and pg_temp.code_entry_lock(a, hint, 'logout') #>> '{live,challenge,state}' = 'exhausted'
    and pg_temp.code_entry_snapshot(a) = snapshot,
    'the same exhausted challenge can be resolved for resend or logout without effects'
  );

  update opencharter_private.signing_guest_invitations as v set superseded_at = clock_timestamp()
  where (v.company_id, v.issuance_id) = (tenant, (a->>'issuance')::uuid);
  perform pg_temp.assert_signing_claim(pg_temp.code_entry_read(a) = hint,
    'a metadata hint cannot establish current invitation disposition');
  perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, ''logout'')', a, hint),
    '23514', 'a superseded invitation is ineligible even for logout', invalid);
end;
$code_entry_dispositions$;
rollback;

begin;
do $code_entry_expiry$
declare
  f record;
  a jsonb;
  tenant uuid;
  operation uuid;
  challenge uuid;
  challenge_deadline timestamptz;
  expiry_ms bigint;
  authority_ms bigint;
  hint jsonb;
  snapshot jsonb;
  command text;
  result jsonb;
  invalid constant text := 'Invalid signing initial code entry';
begin
  select * into strict f from pg_temp.code_entry_fixture where name = 'viewer';
  a := f.args;
  tenant := (a->>'company')::uuid;
  operation := (a->>'operation')::uuid;
  challenge := (a->>'challenge')::uuid;
  select date_trunc('milliseconds',
    greatest(w.dispatch_deadline + interval '1 millisecond', clock_timestamp() + interval '2 seconds'))
  into strict challenge_deadline
  from opencharter_private.signing_initial_code_work as w
  where (w.company_id, w.operation_id, w.challenge_id) = (tenant, operation, challenge);
  expiry_ms := (extract(epoch from challenge_deadline) * 1000)::bigint;
  authority_ms := floor(extract(epoch from clock_timestamp() + interval '30 seconds') * 1000)::bigint;
  a := a || jsonb_build_object('liveUntil', authority_ms);

  -- Shorten the committed synthetic challenge and its retained source together.
  -- Restore both guards before testing and roll back the fixture changes.
  alter table opencharter_private.signing_guest_challenges disable trigger signing_guest_challenges_guard;
  update opencharter_private.signing_guest_challenges as h set expires_at = challenge_deadline
  where (h.company_id, h.initial_code_operation_id, h.id) = (tenant, operation, challenge)
    and h.expires_at > challenge_deadline
    and h.failed_attempts = 0 and h.consumed_at is null and h.revoked_at is null;
  perform pg_temp.assert_signing_claim(found, 'an open unused challenge has its own earlier deadline');
  alter table opencharter_private.signing_guest_challenges enable trigger signing_guest_challenges_guard;

  alter table opencharter_private.signing_guest_code_flows disable trigger signing_guest_code_flows_keep_history;
  update opencharter_private.signing_guest_code_flows as c set source_expires_at_ms = expiry_ms
  where (c.company_id, c.flow_id, c.code_operation_id, c.challenge_id) =
    (tenant, (a->>'flow')::uuid, operation, challenge);
  perform pg_temp.assert_signing_claim(found, 'the original flow retains the exact challenge deadline');
  alter table opencharter_private.signing_guest_code_flows enable always trigger signing_guest_code_flows_keep_history;

  hint := pg_temp.code_entry_read(a);
  snapshot := pg_temp.code_entry_snapshot(a);
  perform pg_temp.assert_signing_claim(expiry_ms < authority_ms
    and authority_ms < least((hint #>> '{current,context,expiresAt}')::bigint,
      (hint #>> '{current,context,challenge,invitationExpiresAt}')::bigint)
    and (hint #>> '{current,context,challenge,expiresAt}')::bigint = expiry_ms
    and (hint #>> '{retained,expiresAt}')::bigint = expiry_ms,
    'the challenge expires before the invitation, code flow and worker authority');

  foreach command in array array['verify', 'continue'] loop
    result := pg_temp.code_entry_lock(a, hint, command);
    perform pg_temp.assert_signing_claim(result->'eligibleUntil' = to_jsonb(expiry_ms)
      and (result->>'checkedAt')::bigint < expiry_ms, command || ' resolves before challenge expiry');
  end loop;
  perform pg_sleep_until(challenge_deadline);
  foreach command in array array['verify', 'continue'] loop
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, %L)', a, hint, command),
      '23514', command || ' denies an expired challenge with fixed diagnostics', invalid);
  end loop;
  foreach command in array array['resend', 'logout'] loop
    result := pg_temp.code_entry_lock(a, hint, command);
    perform pg_temp.assert_signing_claim(result = jsonb_build_object(
      'entry', hint, 'checkedAt', result->'checkedAt', 'eligibleUntil', authority_ms,
      'live', jsonb_build_object('expiresAt', authority_ms,
        'challenge', jsonb_build_object('id', challenge, 'state', 'pending'))
    ) and (result->>'checkedAt')::bigint >= expiry_ms
      and (result->>'checkedAt')::bigint < authority_ms,
      command || ' resolves the same expired challenge under live authority');
  end loop;
  perform pg_temp.assert_signing_claim(pg_temp.code_entry_snapshot(a) = snapshot,
    'expired challenge checks preserve mail, metering and credential state');
end;
$code_entry_expiry$;
rollback;
