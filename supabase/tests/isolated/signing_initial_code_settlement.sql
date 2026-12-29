-- These fixtures run only in the network-free T174 PostgreSQL harness.
create function pg_temp.code_settlement_snapshot(a jsonb)
returns jsonb language sql stable as $$
  select jsonb_build_array(
    pg_temp.first_code_snapshot((a->>'company')::uuid),
    (select to_jsonb(e) from opencharter_private.signing_envelopes as e
      where (e.company_id, e.id) = ((a->>'company')::uuid, (a->>'envelope')::uuid)),
    (select jsonb_agg(to_jsonb(o) order by o.event_sequence)
      from opencharter_private.signing_code_observations as o
      where (o.company_id, o.operation_id) = ((a->>'company')::uuid, (a->>'operation')::uuid)),
    (select jsonb_agg(to_jsonb(o) order by o.event_sequence)
      from opencharter_private.signing_invitation_observations as o
      where (o.company_id, o.envelope_id) = ((a->>'company')::uuid, (a->>'envelope')::uuid)),
    (select jsonb_agg(to_jsonb(b) order by b.event_sequence)
      from opencharter_private.signing_observation_bindings as b
      where (b.company_id, b.envelope_id) = ((a->>'company')::uuid, (a->>'envelope')::uuid))
  )
$$;

create temporary table code_settlement_race_fixture (
  company_id uuid not null, verifier text not null,
  closure opencharter_private.signing_invitation_closures not null, args jsonb
);

begin;
do $race_origin$
declare
  administrator public.memberships;
  reviewer public.memberships;
  intent uuid;
  verifier constant text := rpad('t175settle', 43, 'A');
begin
  select m.* into strict administrator
  from pg_temp.code_dispatch_fixture as f
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.operation_id) = (f.company_id, f.intent_operation_id)
  join public.memberships as m on (m.company_id, m.id) = (i.company_id, i.authorizing_membership_id)
  where f.name = 'signer';
  select m.* into strict reviewer from public.memberships as m
  where m.company_id = administrator.company_id and m.id <> administrator.id;
  intent := (pg_temp.signing_claim_fixture(administrator, reviewer, null, 'signing', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_send'))[1];
  insert into pg_temp.code_settlement_race_fixture (company_id, verifier, closure)
  values (administrator.company_id, verifier, pg_temp.signing_dispatch_fixture(administrator.company_id, intent, verifier));
end;
$race_origin$;
commit;

begin;
do $race_invitation$
declare
  fixture pg_temp.code_settlement_race_fixture;
begin
  select * into strict fixture from pg_temp.code_settlement_race_fixture;
  execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
    pg_temp.signing_dispatch_args(fixture.closure, gen_random_uuid()) || ')';
end;
$race_invitation$;
commit;

begin;
do $race_issuance$
declare
  fixture pg_temp.code_settlement_race_fixture;
  coordinates jsonb;
  flow uuid;
begin
  select * into strict fixture from pg_temp.code_settlement_race_fixture;
  flow := pg_temp.redemption_start(fixture.company_id, 'signer', 110,
    floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  coordinates := pg_temp.stage_code_dispatch(fixture.company_id, fixture.verifier, flow, interval '29 seconds');
  update pg_temp.code_settlement_race_fixture set args = pg_temp.code_settlement_input(coordinates, 'unknown');
end;
$race_issuance$;
commit;

begin;
do $marker_commit$
declare
  args jsonb := (select f.args from pg_temp.code_settlement_race_fixture as f);
  before_state jsonb := pg_temp.code_settlement_snapshot(args);
  observed_at timestamptz;
  marker record;
  invalid constant text := 'Invalid signing code observation';
begin
  perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(args), '23514', 'settlement needs a dispatch', invalid);
  execute pg_temp.code_settlement_call(args, true) into strict observed_at;
  perform pg_temp.assert_code_settlement(observed_at is null, 'missing marker cannot recover evidence');

  begin
    execute pg_temp.code_dispatch_call(args) into strict marker;
  exception when others then
    raise;
  end;
  perform pg_temp.assert_code_settlement(marker.dispatch_transaction_id = pg_current_xact_id(),
    'marker uses the enclosing transaction ID after savepoint release');
  perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(args), '23514',
    'released savepoint does not commit the dispatch', invalid);
  execute pg_temp.code_settlement_call(args, true) into strict observed_at;
  perform pg_temp.assert_code_settlement(observed_at is null
    and pg_temp.code_settlement_snapshot(args) = before_state, 'tentative marker never leaves settlement effects');
end;
$marker_commit$;
commit;

-- The legacy acceptance was committed after both dispatches on the same
-- envelope. All journal fields except the new kind binding suit either path.
begin;
do $cross_kind$
declare
  legacy pg_temp.code_settlement_legacy_invitation;
  invitation_event opencharter_private.signing_invitation_observations;
  signer jsonb := (select f.args from pg_temp.code_dispatch_fixture as f where name = 'signer');
  viewer jsonb := (select f.args from pg_temp.code_dispatch_fixture as f where name = 'viewer');
  signer_code jsonb := pg_temp.code_settlement_input(signer, 'accepted');
  viewer_code jsonb := pg_temp.code_settlement_input(viewer, 'accepted');
  viewer_invitation jsonb := pg_temp.invitation_settlement_input('viewer', 'accepted');
  before_state jsonb;
  variant text;
  recovered timestamptz;
begin
  select * into strict legacy from pg_temp.code_settlement_legacy_invitation;
  select * into strict invitation_event from opencharter_private.signing_invitation_observations
    where (company_id, command_id) = ((legacy.args->>'company')::uuid, (legacy.args->>'observation')::uuid);
  execute pg_temp.invitation_settlement_call(legacy.args, true) into strict recovered;
  perform pg_temp.assert_code_settlement(recovered = legacy.recorded_at
    and exists (
      select 1 from opencharter_private.signing_observation_bindings as b
      where (b.company_id, b.envelope_id, b.event_sequence, b.event_digest, b.dispatch_id,
        b.intent_operation_id, b.command_id, b.evidence_id, b.handoff_receipt_id) =
        (invitation_event.company_id, invitation_event.envelope_id, invitation_event.event_sequence,
          invitation_event.event_digest, invitation_event.dispatch_id, invitation_event.intent_operation_id,
          invitation_event.command_id, invitation_event.evidence_id, invitation_event.handoff_receipt_id)
        and b.code_operation_id is null
    ), 'migration preserves the committed invitation receipt and binds its exact event');

  before_state := pg_temp.code_settlement_snapshot(signer);
  perform pg_temp.deny_code_dispatch(format('insert into opencharter_private.signing_code_observations (
    company_id, operation_id, issuance_command_id, dispatch_id, worker_instance_id, fence, generation,
    command_id, service_principal_id, outcome, evidence_id, handoff_receipt_id,
    envelope_id, event_sequence, event_digest
  ) values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    signer->>'company', signer->>'operation', signer->>'command', signer->>'dispatch', signer->>'worker',
    signer->>'fence', signer->>'generation', signer_code->>'observation', invitation_event.service_principal_id,
    invitation_event.outcome, invitation_event.evidence_id, signer_code->>'receipt',
    invitation_event.envelope_id, invitation_event.event_sequence, invitation_event.event_digest),
    '23514', 'owner cannot attach a code receipt to a committed invitation event');

  foreach variant in array array['evidence', 'receipt'] loop
    perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(signer_code ||
      jsonb_build_object(variant, legacy.args->variant)),
      '23505', 'code rejects a reserved invitation identity', 'Signing code observation identity already used');
  end loop;
  perform pg_temp.assert_code_settlement(pg_temp.code_settlement_snapshot(signer) = before_state,
    'invitation-first rejections preserve the journal and observation history');
  execute pg_temp.code_settlement_call(signer_code);

  execute pg_temp.code_settlement_call(viewer_code);
  before_state := pg_temp.code_settlement_snapshot(viewer);
  foreach variant in array array['evidence', 'receipt'] loop
    perform pg_temp.deny_code_dispatch(pg_temp.invitation_settlement_call(viewer_invitation ||
      jsonb_build_object(variant, viewer_code->variant)),
      '23505', 'invitation rejects a reserved code identity', 'Signing invitation observation identity already used');
  end loop;
  perform pg_temp.assert_code_settlement(pg_temp.code_settlement_snapshot(viewer) = before_state,
    'code-first rejections preserve the journal and observation history');
  execute pg_temp.invitation_settlement_call(viewer_invitation);

  perform pg_temp.assert_code_settlement((
    select count(*) = 2 and count(b.handoff_receipt_id) = 2
      and count(*) filter (where b.intent_operation_id = (viewer_invitation->>'operation')::uuid
        and b.dispatch_id = (viewer_invitation->>'dispatch')::uuid) = 1
      and count(*) filter (where b.code_operation_id = (viewer_code->>'operation')::uuid
        and b.dispatch_id = (viewer_code->>'dispatch')::uuid) = 1
    from opencharter_private.signing_observation_bindings as b
    where (b.company_id, b.envelope_id) = ((viewer->>'company')::uuid, (viewer->>'envelope')::uuid)
  ), 'distinct observations bind separate events and receipts to their own dispatches');
end;
$cross_kind$;
rollback;

-- The main fixture already holds one committed marker for each initial family.
create temporary table code_settlement_results (
  name text primary key, args jsonb not null, observed_at timestamptz not null
);

begin isolation level repeatable read;
do $code_settlement_isolation$
declare
  a jsonb := (select f.args from pg_temp.code_settlement_race_fixture as f);
  message constant text := 'Signing code observation requires Read Committed';
begin
  perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(a), '25000', 'record requires Read Committed', message);
  perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(a, true), '25000', 'lookup requires Read Committed', message);
end;
$code_settlement_isolation$;
rollback;

begin;
do $code_settlement_unknown$
declare
  item record;
  signer jsonb := (select f.args from pg_temp.code_dispatch_fixture as f where name = 'signer');
  viewer jsonb := (select f.args from pg_temp.code_dispatch_fixture as f where name = 'viewer');
  a jsonb := pg_temp.code_settlement_input(signer, 'accepted');
  origin opencharter_private.signing_invitation_closures;
  invitation_dispatch uuid;
  before_state jsonb := pg_temp.code_settlement_snapshot(a);
  variant record;
  observed timestamptz;
  recovered timestamptz;
  invalid constant text := 'Invalid signing code observation';
  duplicate constant text := 'Signing code observation identity already used';
begin
  for variant in select * from (values
    ('company', viewer->'company'), ('operation', viewer->'operation'), ('command', viewer->'command'),
    ('dispatch', viewer->'dispatch'), ('worker', viewer->'worker'), ('generation', '2'::jsonb), ('fence', '2'::jsonb),
    ('receipt', 'null'::jsonb), ('outcome', '"delivered"'::jsonb), ('outcome', '"unknown"'::jsonb),
    ('observer', 'null'::jsonb), ('evidence', a->'observation')
  ) as changed(key, value) loop
    perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(a || jsonb_build_object(variant.key, variant.value)),
      '23514', 'record rejects crossed origin or invalid observation shape', invalid);
  end loop;

  select (f.closure).* into strict origin from pg_temp.code_dispatch_fixture as f where f.name = 'signer';
  select w.invitation_dispatch_id into strict invitation_dispatch
  from opencharter_private.signing_initial_code_work as w
  where (w.company_id, w.operation_id) = ((a->>'company')::uuid, (a->>'operation')::uuid);
  perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(a || jsonb_build_object(
    'operation', origin.intent_operation_id, 'dispatch', invitation_dispatch,
    'command', origin.closure_command_id, 'worker', origin.worker_instance_id)),
    '23514', 'only code dispatch coordinates resolve a code observation', invalid);
  perform pg_temp.deny_code_dispatch(format(
    'select opencharter_private.record_initial_signing_invitation_observation(%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    origin.company_id, origin.intent_operation_id, a->>'dispatch', origin.worker_instance_id,
    origin.fence, a->>'generation', a->>'observation', a->>'observer', a->>'outcome', a->>'evidence', a->>'receipt'),
    '23514', 'invitation settlement cannot resolve the related code dispatch', 'Invalid signing invitation observation');

  begin
    execute pg_temp.code_settlement_call(a) into strict observed;
    execute pg_temp.code_settlement_call(a, true) into strict recovered;
    perform pg_temp.assert_code_settlement(observed is not null and recovered is null,
      'lookup does not confirm a write from its own transaction');
    raise exception 'Rollback observation' using errcode = 'OC175';
  exception when sqlstate 'OC175' then null;
  end;
  execute pg_temp.code_settlement_call(a, true) into strict recovered;
  perform pg_temp.assert_code_settlement(recovered is null and pg_temp.code_settlement_snapshot(a) = before_state,
    'rollback removes the observation receipt journal event and envelope update');

  for item in select f.name, f.args from pg_temp.code_dispatch_fixture as f where f.name in ('signer', 'viewer') loop
    a := pg_temp.code_settlement_input(item.args, 'unknown');
    execute pg_temp.code_settlement_call(a) into strict observed;
    insert into pg_temp.code_settlement_results values (item.name || '_unknown', a, observed);
    perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(a), '23505', 'duplicate unknown refused', duplicate);
  end loop;
end;
$code_settlement_unknown$;
commit;

begin;
update opencharter_private.signing_guest_challenges as h set revoked_at = clock_timestamp()
from pg_temp.code_dispatch_fixture as f
where f.name in ('signer', 'viewer') and (h.company_id, h.id) = (f.company_id, (f.args->>'challenge')::uuid);
update opencharter_private.signing_guest_invitations as v set revoked_at = clock_timestamp()
from pg_temp.code_dispatch_fixture as f
where f.name in ('signer', 'viewer') and (v.company_id, v.issuance_id) = (f.company_id, (f.args->>'issuance')::uuid);
commit;

begin;
do $code_settlement_conclusive$
declare
  signer jsonb := (select f.args from pg_temp.code_dispatch_fixture as f where name = 'signer');
  viewer jsonb := (select f.args from pg_temp.code_dispatch_fixture as f where name = 'viewer');
  accepted jsonb := pg_temp.code_settlement_input(signer, 'accepted');
  refused jsonb := pg_temp.code_settlement_input(viewer, 'failed');
  duplicate constant text := 'Signing code observation identity already used';
  before_state jsonb;
  observed timestamptz;
  count_affected integer;
  conflict_column text;
  a jsonb;
  initial_envelope jsonb;
  resulting_envelope jsonb;
  unchanged_guest_state jsonb := pg_temp.redemption_snapshot(array[(signer->>'company')::uuid, (viewer->>'company')::uuid]) - 5;
begin
  select to_jsonb(e) into strict initial_envelope from opencharter_private.signing_envelopes as e
  where (e.company_id, e.id) = ((signer->>'company')::uuid, (signer->>'envelope')::uuid);
  execute pg_temp.code_settlement_call(accepted) into strict observed;
  insert into pg_temp.code_settlement_results values ('signer_accepted', accepted, observed);
  select to_jsonb(e) into strict resulting_envelope from opencharter_private.signing_envelopes as e
  where (e.company_id, e.id) = ((signer->>'company')::uuid, (signer->>'envelope')::uuid);
  perform pg_temp.assert_code_settlement(
    (resulting_envelope->>'updated_at')::timestamptz > (initial_envelope->>'updated_at')::timestamptz
    and resulting_envelope - array['updated_at', 'journal_head_sequence', 'journal_head_digest'] =
      initial_envelope - array['updated_at', 'journal_head_sequence', 'journal_head_digest'],
    'journal advance touches envelope time and preserves envelope authority');

  before_state := pg_temp.code_settlement_snapshot(viewer);
  foreach a in array array[
    pg_temp.code_settlement_input(viewer, 'accepted') || jsonb_build_object('receipt', accepted->'receipt'),
    refused || jsonb_build_object('observation', accepted->'observation'),
    refused || jsonb_build_object('evidence', accepted->'evidence')
  ] loop
    perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(a), '23505', 'second use of an opaque identity refused', duplicate);
  end loop;
  perform pg_temp.assert_code_settlement(before_state = pg_temp.code_settlement_snapshot(viewer),
    'cross operation uniqueness failures leave no journal or envelope update');

  execute pg_temp.code_settlement_call(refused) into strict observed;
  insert into pg_temp.code_settlement_results values ('viewer_failed', refused, observed);
  before_state := pg_temp.code_settlement_snapshot(signer);
  foreach a in array array[accepted, pg_temp.code_settlement_input(signer, 'accepted'),
    pg_temp.code_settlement_input(signer, 'failed'), pg_temp.code_settlement_input(signer, 'unknown')] loop
    perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(a), '23505', 'conclusive observation closes the dispatch', duplicate);
  end loop;
  foreach conflict_column in array array['command_id', 'evidence_id', 'handoff_receipt_id'] loop
    execute pg_temp.code_settlement_insert((accepted->>'observation')::uuid,
      format('on conflict (%I) do nothing', conflict_column));
    get diagnostics count_affected = row_count;
    perform pg_temp.assert_code_settlement(count_affected = 0, 'owner conflict no-op skips the observation');
  end loop;
  perform pg_temp.assert_code_settlement(before_state = pg_temp.code_settlement_snapshot(signer),
    'conflicts leave no orphan event or head update');
  perform pg_temp.assert_code_settlement(unchanged_guest_state =
    pg_temp.redemption_snapshot(array[(signer->>'company')::uuid, (viewer->>'company')::uuid]) - 5,
    'late acceptance and refusal leave revoked credentials and guest authority unchanged');
end;
$code_settlement_conclusive$;
commit;

do $code_settlement_recovery$
declare
  item record;
  variant record;
  recovered timestamptz;
begin
  for item in select * from pg_temp.code_settlement_results loop
    execute pg_temp.code_settlement_call(item.args, true) into strict recovered;
    perform pg_temp.assert_code_settlement(recovered = item.observed_at, 'lookup recovers the exact committed observation');
    perform pg_temp.assert_code_settlement(exists (
      select 1 from opencharter_private.signing_code_observations as o
      join opencharter_private.signing_code_dispatch_attempts as a using (company_id, operation_id, dispatch_id)
      join opencharter_private.signing_initial_code_work as w using (company_id, operation_id, challenge_id)
      join opencharter_private.signing_invitation_intents as i on (i.company_id, i.operation_id) = (w.company_id, w.intent_operation_id)
      join opencharter_private.signing_delivery_decisions as d
        on (d.company_id, d.operation_id, d.envelope_id, d.review_revision_id) =
          (i.company_id, i.decision_operation_id, i.envelope_id, i.review_revision_id)
      join opencharter_private.signing_events as e on (e.company_id, e.envelope_id, e.sequence, e.event_digest) =
        (o.company_id, o.envelope_id, o.event_sequence, o.event_digest)
      where (o.company_id, o.operation_id, o.dispatch_id, o.command_id, o.evidence_id, o.observed_at) =
        ((item.args->>'company')::uuid, (item.args->>'operation')::uuid, (item.args->>'dispatch')::uuid,
          (item.args->>'observation')::uuid, (item.args->>'evidence')::uuid, recovered)
        and (e.event_type, e.principal_kind, e.principal_id, e.source_commitment, e.occurred_at, e.evidence_id) =
          ('delivery_' || (item.args->>'outcome'), 'service', (item.args->>'observer')::uuid,
            d.review_commitment, recovered, o.evidence_id)
        and (e.envelope_id, e.review_revision_id) = (i.envelope_id, i.review_revision_id)
        and recovered >= date_trunc('milliseconds', a.attempted_at, 'UTC')
        and (o.outcome = 'unknown' or exists (
          select 1 from opencharter_private.signing_code_observations as earlier
          where (earlier.company_id, earlier.operation_id, earlier.dispatch_id, earlier.outcome) =
            (o.company_id, o.operation_id, o.dispatch_id, 'unknown')
            and earlier.event_sequence + 1 = o.event_sequence and earlier.event_digest = e.previous_digest
        ))
        and o.handoff_receipt_id is not distinct from (item.args->>'receipt')::uuid
    ), 'event binds exact code observation principal review time evidence digest and sequence');

    for variant in select * from (values
      ('company', to_jsonb(gen_random_uuid())), ('operation', to_jsonb(gen_random_uuid())),
      ('command', to_jsonb(gen_random_uuid())), ('dispatch', to_jsonb(gen_random_uuid())),
      ('worker', to_jsonb(gen_random_uuid())), ('fence', '2'::jsonb), ('generation', '2'::jsonb),
      ('observation', to_jsonb(gen_random_uuid())), ('observer', to_jsonb(gen_random_uuid())),
      ('outcome', '"delivered"'::jsonb), ('evidence', to_jsonb(gen_random_uuid())), ('receipt', to_jsonb(gen_random_uuid()))
    ) as changed(key, value) loop
      execute pg_temp.code_settlement_call(item.args || jsonb_build_object(variant.key, variant.value), true) into strict recovered;
      perform pg_temp.assert_code_settlement(recovered is null, 'lookup requires every exact coordinate');
    end loop;
  end loop;
  perform pg_temp.assert_code_settlement((select count(*) = 4 and count(handoff_receipt_id) = 1
    from opencharter_private.signing_code_observations), 'one receipt exists for the four code observations');
end;
$code_settlement_recovery$;

-- Temporary grants isolate the policy behavior from ACLs. Keep this block
-- independent of the committed synthetic rows used by the contention probe.
begin;
do $code_settlement_rls$
declare
  home jsonb := (select s.args from pg_temp.code_settlement_results as s where s.name = 'signer_accepted');
  away jsonb := (select s.args from pg_temp.code_settlement_results as s where s.name = 'viewer_failed');
  target constant text := 'opencharter_private.signing_code_observations';
  denial constant text := 'new row violates row-level security policy for table "signing_code_observations"';
  browser uuid;
  db_role text;
  item opencharter_private.signing_code_observations;
  binding opencharter_private.signing_observation_bindings;
  bindings constant text := 'opencharter_private.signing_observation_bindings';
  binding_denial constant text := 'new row violates row-level security policy for table "signing_observation_bindings"';
  binding_inserts text[] := '{}';
  inserts text[] := '{}';
  reads text[] := '{}';
  insert_sql text;
  read_sql text;
  change_sql constant text := 'update opencharter_private.signing_code_observations set fence = 2';
  delete_sql constant text := 'delete from opencharter_private.signing_code_observations';
  binding_update constant text := 'update opencharter_private.signing_observation_bindings set event_sequence = 1';
  binding_delete constant text := 'delete from opencharter_private.signing_observation_bindings';
  affected bigint;
begin
  select m.user_id into strict browser
  from pg_temp.code_dispatch_fixture as f
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.operation_id) = (f.company_id, f.intent_operation_id)
  join public.memberships as m on (m.company_id, m.id) = (i.company_id, i.authorizing_membership_id)
  where f.name = 'signer';
  for item in select * from opencharter_private.signing_code_observations
    where command_id in ((home->>'observation')::uuid, (away->>'observation')::uuid)
  loop
    reads := array_append(reads, format('select count(*) from %s where company_id = %L', target, item.company_id));
    inserts := array_append(inserts, format('insert into %s (
      company_id, operation_id, issuance_command_id, dispatch_id, worker_instance_id, fence, generation,
      command_id, service_principal_id, outcome, evidence_id, handoff_receipt_id,
      envelope_id, event_sequence, event_digest
    ) values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)', target,
      item.company_id, item.operation_id, item.issuance_command_id, item.dispatch_id, item.worker_instance_id,
      item.fence, item.generation, item.command_id, item.service_principal_id, item.outcome, item.evidence_id,
      item.handoff_receipt_id, item.envelope_id, item.event_sequence, item.event_digest));
  end loop;
  for binding in select * from opencharter_private.signing_observation_bindings
    where command_id in ((home->>'observation')::uuid, (away->>'observation')::uuid)
  loop
    reads := array_append(reads, format('select count(*) from %s where company_id = %L', bindings, binding.company_id));
    binding_inserts := array_append(binding_inserts, format('insert into %s (
      company_id, envelope_id, event_sequence, event_digest, dispatch_id,
      intent_operation_id, code_operation_id, command_id, evidence_id, handoff_receipt_id
    ) values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)', bindings,
      binding.company_id, binding.envelope_id, binding.event_sequence, binding.event_digest, binding.dispatch_id,
      binding.intent_operation_id, binding.code_operation_id, binding.command_id, binding.evidence_id,
      binding.handoff_receipt_id));
  end loop;
  perform pg_temp.assert_code_settlement(cardinality(inserts) = 2 and cardinality(binding_inserts) = 2
    and (home->>'company') <> (away->>'company'), 'owner can read populated observations and bindings from both tenants');
  perform pg_temp.deny_code_dispatch(change_sql, '55000', 'owner cannot update code observation history');
  perform pg_temp.deny_code_dispatch(delete_sql, '55000', 'owner cannot delete code observation history');
  perform pg_temp.deny_code_dispatch(binding_update, '55000', 'owner cannot update settlement bindings');
  perform pg_temp.deny_code_dispatch(binding_delete, '55000', 'owner cannot delete settlement bindings');

  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser)::text, true);
    execute format('set local role %I', db_role);
    if db_role = 'authenticated' then
      perform pg_temp.assert_code_settlement(opencharter_private.has_role((home->>'company')::uuid, array['admin'])
        and not exists (select 1 from public.companies as c where c.id = (away->>'company')::uuid),
        'browser control has administrator authority for the home tenant only');
    end if;
    foreach read_sql in array reads loop
      perform pg_temp.deny_code_dispatch(read_sql, '42501', 'code observation ACL excludes both tenants');
    end loop;
    foreach insert_sql in array (inserts || binding_inserts) loop
      perform pg_temp.deny_code_dispatch(insert_sql, '42501', 'settlement ACL rejects both tenant inserts');
    end loop;
    perform pg_temp.deny_code_dispatch(change_sql, '42501', 'code observation ACL rejects update');
    perform pg_temp.deny_code_dispatch(delete_sql, '42501', 'code observation ACL rejects delete');
    perform pg_temp.deny_code_dispatch(binding_update, '42501', 'binding ACL rejects update');
    perform pg_temp.deny_code_dispatch(binding_delete, '42501', 'binding ACL rejects delete');
    perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(home), '42501', 'application role cannot settle');
    perform pg_temp.deny_code_dispatch(pg_temp.code_settlement_call(home, true), '42501', 'application role cannot recover');
    set local role none;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_code_observations,
    opencharter_private.signing_observation_bindings to anon, authenticated, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'authenticator'] loop
    perform pg_temp.assert_code_settlement(not (select r.rolbypassrls from pg_roles as r where r.rolname = db_role),
      'RLS probes use non bypass roles');
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser)::text, true);
    execute format('set local role %I', db_role);
    foreach read_sql in array reads loop
      execute read_sql into strict affected;
      perform pg_temp.assert_code_settlement(affected = 0, 'RLS hides both populated tenants');
    end loop;
    foreach insert_sql in array inserts loop
      perform pg_temp.deny_code_dispatch(insert_sql, '42501', 'RLS rejects both tenant inserts', denial);
    end loop;
    foreach insert_sql in array binding_inserts loop
      perform pg_temp.deny_code_dispatch(insert_sql, '42501', 'binding RLS rejects both tenant inserts', binding_denial);
    end loop;
    execute change_sql;
    get diagnostics affected = row_count;
    perform pg_temp.assert_code_settlement(affected = 0, 'RLS excludes rows from constant update');
    execute delete_sql;
    get diagnostics affected = row_count;
    perform pg_temp.assert_code_settlement(affected = 0, 'RLS excludes rows from unconditional delete');
    execute binding_update;
    get diagnostics affected = row_count;
    perform pg_temp.assert_code_settlement(affected = 0, 'binding RLS excludes rows from constant update');
    execute binding_delete;
    get diagnostics affected = row_count;
    perform pg_temp.assert_code_settlement(affected = 0, 'binding RLS excludes rows from unconditional delete');
    set local role none;
  end loop;
end;
$code_settlement_rls$;
rollback;

select pg_temp.assert_code_settlement(not has_table_privilege('authenticated',
  'opencharter_private.signing_code_observations', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('authenticated', 'opencharter_private.signing_observation_bindings', 'SELECT, INSERT, UPDATE, DELETE'),
  'the isolated role grants were rolled back');
