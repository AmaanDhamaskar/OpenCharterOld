-- All product effects in these probes roll back independently of the base fixtures.
create function pg_temp.first_code_snapshot(p_company uuid)
returns jsonb language sql stable as $$
  select jsonb_build_array(
    pg_temp.redemption_snapshot(array[p_company]),
    (select jsonb_agg(to_jsonb(f) order by f.flow_id) from opencharter_private.signing_guest_code_flows as f
      where f.company_id = p_company),
    (select jsonb_agg(to_jsonb(w) order by w.operation_id) from opencharter_private.signing_initial_code_work as w
      where w.company_id = p_company),
    (select jsonb_agg(to_jsonb(p) order by p.operation_id) from opencharter_private.signing_guest_first_code_pending as p
      where p.company_id = p_company),
    (select jsonb_agg(to_jsonb(a) order by a.flow_id) from opencharter_private.signing_guest_code_admissions as a
      where a.company_id = p_company)
  );
$$;

begin;
create function pg_temp.fail_first_code_effect() returns trigger language plpgsql as $$
begin
  if current_setting('opencharter.test_first_code_failure', true) = tg_argv[0] then
    raise exception 'Synthetic first code effect failure' using errcode = '23514';
  end if;
  return null;
end;
$$;
create trigger zz_first_code_meter after update on opencharter_private.signing_guest_limits
  for each row execute function pg_temp.fail_first_code_effect('meter');
create trigger zz_first_code_invitation after update on opencharter_private.signing_guest_invitations
  for each row execute function pg_temp.fail_first_code_effect('invitation');
create trigger zz_first_code_challenge after insert on opencharter_private.signing_guest_challenges
  for each row execute function pg_temp.fail_first_code_effect('challenge');
create trigger zz_first_code_work after insert on opencharter_private.signing_initial_code_work
  for each row execute function pg_temp.fail_first_code_effect('work');
create trigger zz_first_code_flow after insert on opencharter_private.signing_guest_code_flows
  for each row execute function pg_temp.fail_first_code_effect('flow');

do $first_code_cases$
declare
  a jsonb;
  p jsonb;
  i jsonb;
  bundle jsonb;
  tenant uuid;
  fixture_name text;
  fault text;
  args jsonb;
  before_state jsonb;
  issued_state jsonb;
  journal_before jsonb;
  invalid constant text := 'Invalid signing first code';
  effect_sql text;
  bundle_deadline bigint;
  authority_deadline bigint;
  custody_deadline timestamptz;
begin
  foreach fixture_name in array array['signing', 'viewer'] loop
    select r.args into strict args from pg_temp.redemption_inputs as r where r.name = fixture_name;
    tenant := (args->>'company')::uuid;
    a := pg_temp.first_code_input(tenant, args->>'verifier', (args->>'flow')::uuid);
    before_state := pg_temp.first_code_snapshot(tenant);
    journal_before := pg_temp.redemption_snapshot(array[tenant])->5;
    select least(s.expires_at_ms, floor(extract(epoch from t.expires_at) * 1000)::bigint)
      into strict bundle_deadline
    from opencharter_private.signing_guest_starts as s
    join opencharter_private.signing_review_terms as t on t.company_id = s.company_id
    where (s.company_id, s.flow_id, t.envelope_id, t.review_revision_id) =
      (tenant, (a->>'flow')::uuid, (a->>'envelope')::uuid, (a->>'review')::uuid);

    authority_deadline := floor(extract(epoch from clock_timestamp() + interval '90 seconds') * 1000)::bigint;
    perform pg_temp.assert_signing_claim(authority_deadline < least(bundle_deadline, (a->>'expiry')::bigint),
      'worker authority fixture expires before the normal bundle and invitation');

    perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_prepare(%L)', a ||
      jsonb_build_object('scopeCompany', gen_random_uuid())), '23514', 'first code rejects crossed tenant', invalid);
    perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_prepare(%L)', a ||
      jsonb_build_object('generation', 2)), '23514', 'first code rejects changed scope or generation', invalid);
    perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_issue(%L, %L)', a,
      jsonb_build_object('continuation_id', gen_random_uuid())), '23514', 'first code requires preparation', invalid);

    foreach fault in array array['meter', 'invitation', 'challenge', 'work', 'flow'] loop
      begin
        p := pg_temp.first_code_prepare(a);
        perform set_config('opencharter.test_first_code_failure', fault, true);
        effect_sql := format('select pg_temp.first_code_issue(%L, %L)', a, p);
        if fault = 'flow' then
          i := pg_temp.first_code_issue(a, p);
          effect_sql := format('select pg_temp.first_code_finish(%L, %L, %L)', a, p, pg_temp.first_code_bundle(a, i));
        end if;
        perform pg_temp.deny_signing_claim(effect_sql, '23514', 'first code fault rejects ' || fault, invalid);
        raise exception 'Rollback first code fault probe' using errcode = 'OC163';
      exception when sqlstate 'OC163' then null;
      end;
      perform pg_temp.assert_signing_claim(pg_temp.first_code_snapshot(tenant) = before_state,
        'first code effects roll back after ' || fault);
    end loop;

    begin
      p := pg_temp.first_code_prepare(a, authority_deadline);
      perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_issue(%L, %L, false)', a, p),
        '23514', 'first code requires worker confirmation', invalid);
      perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_finish(%L, %L, %L)', a, p, '{}'),
        '23514', 'first code finish requires issuance', invalid);
      i := pg_temp.first_code_issue(a, p);
      perform pg_temp.assert_signing_claim(
        (p->>'admission_expires_at_ms')::bigint = authority_deadline
        and (p->>'challenge_expires_at_ms')::bigint = authority_deadline
        and (i->>'challenge_expires_at_ms')::bigint = authority_deadline
        and (i->>'bundle_expires_at_ms')::bigint = authority_deadline
        and p->'invitation_id' = a->'issuance'
        and (i->>'challenge_expires_at_ms')::bigint - (i->>'issued_at_ms')::bigint between 1 and 600000,
        'first code worker projection pins the earlier live authority for admission and code entry');
      issued_state := pg_temp.first_code_snapshot(tenant);
      perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_issue(%L, %L)', a, p),
        '23514', 'first code issue is single use before finish', invalid);
      perform pg_temp.assert_signing_claim(pg_temp.first_code_snapshot(tenant) = issued_state,
        'repeated first code issue preserves the first charge consumption assignment and work');

      bundle := pg_temp.first_code_bundle(a, i);
      perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_finish(%L, %L, %L)', a, p,
        jsonb_set(bundle, '{current,context,expiresAt}', to_jsonb(bundle_deadline))),
        '23514', 'first code finish rejects a bundle beyond checked worker authority', invalid);
      perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_finish(%L, %L, %L)', a, p,
        jsonb_set(bundle, '{current,context,challenge,challengeId}', to_jsonb(gen_random_uuid()))),
        '23514', 'first code finish rejects mismatched challenge', invalid);
      perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_finish(%L, %L, %L)',
        a || jsonb_build_object('worker', gen_random_uuid()), p, bundle), '23514', 'first code rejects crossed worker', invalid);
      perform pg_temp.first_code_finish(a, p, bundle);
      perform pg_temp.assert_signing_claim(
        exists (select 1 from opencharter_private.signing_initial_code_work as w
          join opencharter_private.signing_guest_code_flows as f
            on (f.company_id, f.code_operation_id, f.challenge_id) = (w.company_id, w.operation_id, w.challenge_id)
          join opencharter_private.signing_guest_invitations as v
            on (v.company_id, v.issuance_id) = (w.company_id, w.issuance_id)
          join opencharter_private.signing_guest_limits as m
            on (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
              (v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id, 'issuance')
          where (w.company_id, w.operation_id, w.issuance_command_id, w.challenge_id, f.flow_id) =
            (tenant, (a->>'operation')::uuid, (a->>'command')::uuid, (a->>'challenge')::uuid, (a->>'flow')::uuid)
            and v.consumed_at is not null and m.event_ids = array[w.challenge_id]
            and f.bundle_expires_at_ms = authority_deadline and f.source_expires_at_ms = authority_deadline)
        and not exists (select 1 from opencharter_private.signing_guest_first_code_pending as pending
          where pending.company_id = tenant)
        and not exists (select 1 from opencharter_private.signing_guest_starts as s
          where (s.company_id, s.flow_id) = (tenant, (a->>'flow')::uuid))
        and pg_temp.redemption_snapshot(array[tenant])->5 = journal_before,
        'first code changes the exact receipt flow meter and invitation without a journal append');
      perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_finish(%L, %L, %L)', a, p, bundle),
        '23514', 'first code finish is single use', invalid);
      raise exception 'Rollback completed first code probe' using errcode = 'OC163';
    exception when sqlstate 'OC163' then null;
    end;

    perform pg_temp.assert_signing_claim(pg_temp.first_code_snapshot(tenant) = before_state,
      'same first code identity can retry after known rollback');

    foreach fault in array array['cooldown', 'budget', 'duplicate'] loop
      begin
        insert into opencharter_private.signing_guest_limits
          (company_id, envelope_id, review_revision_id, assignment_id, budget, event_ids, event_times)
        values (tenant, (a->>'envelope')::uuid, (a->>'review')::uuid, (a->>'assignment')::uuid, 'issuance',
          case fault when 'budget' then array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()]
            when 'duplicate' then array[(a->>'challenge')::uuid] else array[gen_random_uuid()] end,
          case fault when 'budget' then array[clock_timestamp() - interval '6 minutes',
            clock_timestamp() - interval '4 minutes', clock_timestamp() - interval '2 minutes']
            else array[clock_timestamp()] end);
        p := pg_temp.first_code_prepare(a);
        perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_issue(%L, %L)', a, p),
          '23514', 'first code meter denies ' || fault, invalid);
        raise exception 'Rollback first code meter probe' using errcode = 'OC163';
      exception when sqlstate 'OC163' then null;
      end;
    end loop;

    begin
      p := pg_temp.first_code_prepare(a);
      custody_deadline := clock_timestamp() + interval '500 milliseconds';
      perform pg_sleep_until(custody_deadline);
      perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_issue(%L, %L)',
        a || jsonb_build_object('custodyExpiry', custody_deadline), p),
        '23514', 'first code rejects expired custody before consumption', invalid);
      raise exception 'Rollback first code deadline probe' using errcode = 'OC163';
    exception when sqlstate 'OC163' then null;
    end;
    begin
      p := pg_temp.first_code_prepare(a);
      a := a || jsonb_build_object('custodyExpiry', clock_timestamp() + interval '500 milliseconds');
      i := pg_temp.first_code_issue(a, p);
      perform pg_sleep_until((a->>'custodyExpiry')::timestamptz);
      perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_finish(%L, %L, %L)',
        a, p, pg_temp.first_code_bundle(a, i)), '23514', 'first code rejects custody expiry before finish', invalid);
      raise exception 'Rollback first code deadline probe' using errcode = 'OC163';
    exception when sqlstate 'OC163' then null;
    end;
    perform pg_temp.assert_signing_claim(pg_temp.first_code_snapshot(tenant) = before_state,
      'first code budget and deadline denials preserve state');
  end loop;
end;
$first_code_cases$;
rollback;

-- Populate both tenants under the owner before isolating deny policies.
begin;
do $first_code_rls$
declare
  scope jsonb;
  home uuid;
  away uuid;
begin
  select (args->>'company')::uuid into strict home from pg_temp.redemption_inputs where name = 'signing';
  select (args->>'company')::uuid into strict away from pg_temp.redemption_inputs where name = 'viewer';
  for scope in select args from pg_temp.redemption_inputs where name in ('signing', 'viewer') loop
    insert into opencharter_private.signing_guest_first_code_pending
      (company_id, flow_id, envelope_id, review_revision_id, assignment_id, issuance_id,
        operation_id, issuance_command_id, challenge_id, checked_at_ms, authority_expires_at_ms,
        admission_expires_at_ms, challenge_expires_at_ms, backend_pid)
    select v.company_id, (scope->>'flow')::uuid, v.envelope_id, v.review_revision_id, v.assignment_id,
      v.issuance_id, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
      1, 2, 2, 2, case v.company_id when home then 1 else 2 end
    from opencharter_private.signing_guest_invitations as v
    where (v.company_id, v.verifier) = ((scope->>'company')::uuid, scope->>'verifier');
  end loop;
  perform pg_temp.check_code_flow_rls('opencharter_private.signing_guest_first_code_pending',
    'update opencharter_private.signing_guest_first_code_pending set checked_at_ms = 2',
    'select opencharter_private.finish_signing_guest_first_code(null, null, null, null, null, null, null)', home, away);
end;
$first_code_rls$;
rollback;

select pg_temp.assert_signing_claim(not exists (select 1 from opencharter_private.signing_guest_first_code_pending),
  'first code ACL and owner fixture independently rolled back');

-- A successful issue followed by a bare COMMIT must roll back every effect.
create temporary table first_code_unfinished_probe as
select pg_temp.first_code_input((r.args->>'company')::uuid, r.args->>'verifier', (r.args->>'flow')::uuid) as input,
  pg_temp.first_code_snapshot((r.args->>'company')::uuid) as snapshot
from pg_temp.redemption_inputs as r where r.name = 'viewer';

begin;
do $first_code_unfinished$
declare
  a jsonb := (select input from first_code_unfinished_probe);
  p jsonb;
begin
  p := pg_temp.first_code_prepare(a);
  perform pg_temp.first_code_issue(a, p);
end;
$first_code_unfinished$;
\set ON_ERROR_STOP off
commit;
\set first_code_unfinished_state :SQLSTATE
\set ON_ERROR_STOP on
select pg_temp.assert_signing_claim(:'first_code_unfinished_state' = '23514'
  and (select snapshot = pg_temp.first_code_snapshot((input->>'company')::uuid) from first_code_unfinished_probe),
  'first code bare commit rejects missing finish and rolls back every effect');

-- Stage the race deliveries and a short invitation for the deadline and
-- command reuse probes. The older T160 probes still own their fixtures.
create procedure pg_temp.setup_first_code_races()
language plpgsql as $$
declare
  tenant uuid := (select (args->>'company')::uuid from pg_temp.redemption_inputs where name = 'signing');
  administrator public.memberships;
  reviewer public.memberships;
  intents uuid[];
  extra uuid[];
  intent_id uuid;
  verifier text;
  short_intent opencharter_private.signing_invitation_intents;
  claim_id uuid := gen_random_uuid();
  worker_id uuid := gen_random_uuid();
  lease_end timestamptz;
  issued opencharter_private.signing_invitation_closures;
  position integer := 0;
begin
  select m.* into strict administrator from public.memberships as m
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.authorizing_membership_id) = (m.company_id, m.id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.initial_intent_operation_id) = (i.company_id, i.operation_id)
  where v.verifier = (select args->>'verifier' from pg_temp.redemption_inputs where name = 'signing');
  select m.* into strict reviewer from public.memberships as m
  where m.company_id = tenant and m.id <> administrator.id;
  intents := pg_temp.signing_claim_fixture(administrator, reviewer, null, 'signing', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_send');
  extra := pg_temp.signing_claim_fixture(administrator, reviewer, null, 'signing', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_send');
  foreach intent_id in array array[intents[1], intents[2], extra[1]] loop
    position := position + 1;
    verifier := rpad('race' || position, 43, 'A');
    perform pg_temp.signing_dispatch_fixture(tenant, intent_id, verifier);
  end loop;

  select i.* into strict short_intent from opencharter_private.signing_invitation_intents as i
  where (i.company_id, i.operation_id) = (tenant, extra[2]);
  perform opencharter_private.append_signing_invitation_claim(tenant, extra[2], claim_id, worker_id, 1);
  select a.lease_expires_at into strict lease_end from opencharter_private.signing_invitation_claims as a
  where (a.company_id, a.intent_operation_id, a.fence) = (tenant, extra[2], 1);
  execute pg_temp.issue_signing_claim_sql(short_intent, claim_id, worker_id, gen_random_uuid(),
    rpad('short-code', 43, 'A'), date_trunc('milliseconds', clock_timestamp() + interval '90 seconds'), lease_end);
  commit;

  for issued in select c.* from opencharter_private.signing_invitation_closures as c
    where c.company_id = tenant and c.intent_operation_id in (intents[1], intents[2], extra[1], extra[2])
  loop
    execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
      pg_temp.signing_dispatch_args(issued, gen_random_uuid()) || ')';
  end loop;
  commit;
end;
$$;
call pg_temp.setup_first_code_races();

-- Commit the first operation so command reuse is tested against durable work.
begin;
do $first_code_short_invitation$
declare
  tenant uuid := (select (args->>'company')::uuid from pg_temp.redemption_inputs where name = 'signing');
  flow uuid := pg_temp.redemption_start(tenant, 'signer', 34, floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  a jsonb := pg_temp.first_code_input(tenant, rpad('short-code', 43, 'A'), flow);
  p jsonb;
  i jsonb;
  invitation_deadline bigint := (a->>'expiry')::bigint;
begin
  p := pg_temp.first_code_prepare(a);
  i := pg_temp.first_code_issue(a, p);
  perform pg_temp.assert_signing_claim(
    (p->>'admission_expires_at_ms')::bigint = invitation_deadline
    and (i->>'issued_at_ms')::bigint < invitation_deadline
    and (i->>'challenge_expires_at_ms')::bigint = (p->>'checked_at_ms')::bigint + 600000
    and (i->>'challenge_expires_at_ms')::bigint > invitation_deadline
    and i->'bundle_expires_at_ms' = p->'expires_at_ms',
    'short invitation bounds redemption while the code and bundle keep independent lifetimes');
  perform pg_temp.first_code_finish(a, p, pg_temp.first_code_bundle(a, i));
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_guest_code_flows as f
    where (f.company_id, f.flow_id) = (tenant, flow)
      and f.source_expires_at_ms = invitation_deadline
      and f.bundle_expires_at_ms = (i->>'bundle_expires_at_ms')::bigint
  ), 'only the retained continuation is capped by the original invitation');
end;
$first_code_short_invitation$;
commit;

begin;
do $first_code_reused_command$
declare
  tenant uuid := (select (args->>'company')::uuid from pg_temp.redemption_inputs where name = 'signing');
  flow uuid := pg_temp.redemption_start(tenant, 'signer', 35, floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  a jsonb := pg_temp.first_code_input(tenant, rpad('race1', 43, 'A'), flow);
  reused_command uuid;
  reused jsonb;
  p jsonb;
  i jsonb;
  before_state jsonb := pg_temp.first_code_snapshot(tenant);
  prepared_state jsonb;
begin
  select w.issuance_command_id into strict reused_command
  from opencharter_private.signing_initial_code_work as w
  join opencharter_private.signing_guest_invitations as v using (company_id, issuance_id)
  where v.company_id = tenant and v.verifier = rpad('short-code', 43, 'A')
    and v.issuance_id <> (a->>'issuance')::uuid and v.assignment_id <> (a->>'assignment')::uuid
    and w.issuance_transaction_id <> pg_current_xact_id();
  reused := a || jsonb_build_object('command', reused_command);

  begin
    p := pg_temp.first_code_prepare(reused);
    prepared_state := pg_temp.first_code_snapshot(tenant);
    perform pg_temp.deny_signing_claim(format('select pg_temp.first_code_issue(%L, %L)', reused, p),
      '23514', 'first code rejects an issuance command reused on a second eligible invitation', 'Invalid signing first code');
    perform pg_temp.assert_signing_claim(pg_temp.first_code_snapshot(tenant) = prepared_state,
      'reused first code command creates no meter charge consumption assignment or work');
    raise exception 'Rollback reused first code preparation' using errcode = 'OC163';
  exception when sqlstate 'OC163' then null;
  end;
  perform pg_temp.assert_signing_claim(pg_temp.first_code_snapshot(tenant) = before_state,
    'reused first code command leaves the second invitation and start untouched');

  -- A fresh command on the same eligible invitation and start can finish.
  p := pg_temp.first_code_prepare(a);
  i := pg_temp.first_code_issue(a, p);
  perform pg_temp.first_code_finish(a, p, pg_temp.first_code_bundle(a, i));
end;
$first_code_reused_command$;
rollback;
