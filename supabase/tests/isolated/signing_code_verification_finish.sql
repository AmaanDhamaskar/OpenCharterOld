-- The fixture supplies committed T195 admissions behind the real T196 locks.
create function pg_temp.verification_equal_result(prepared jsonb, seed text)
returns jsonb language sql volatile as $$
  select jsonb_build_object('verdict', 'equal',
    'session', jsonb_build_object(
      'id', gen_random_uuid(), 'keyVersion', prepared #> '{code,credentialKeyVersion}',
      'verifier', rpad(seed || '-session', 43, 'A'), 'expiresAt', (prepared->>'checkedAt')::bigint + 60000),
    'durable', jsonb_build_object(
      'generation', (prepared #>> '{claim,generation}')::bigint + 1,
      'verifiedAt', prepared->'checkedAt', 'tabVerifier', rpad(seed || '-tab', 43, 'A'),
      'open-notice', rpad(seed || '-notice', 43, 'A'), 'logout', rpad(seed || '-logout', 43, 'A')));
$$;

create function pg_temp.verification_finish_apply(prepared jsonb, hint jsonb, result jsonb)
returns jsonb language sql volatile as $$
  select opencharter_private.finish_signing_code_verification(
    (prepared #>> '{claim,companyId}')::uuid, (prepared->>'continuationId')::uuid,
    prepared->'transaction', hint, result);
$$;

create function pg_temp.verification_finish_call(prepared jsonb, hint jsonb, result jsonb)
returns text language sql immutable as $$
  select format('select pg_temp.verification_finish_apply(%L, %L, %L)', prepared, hint, result);
$$;

create function pg_temp.verification_finish_snapshot(args jsonb)
returns jsonb language sql stable as $$
  select jsonb_build_array(pg_temp.signing_denial_snapshot(args),
    (select to_jsonb(g) from opencharter_private.signing_verified_guest_flows as g
      where (g.company_id, g.flow_id) = ((args->>'company')::uuid, (args->>'flow')::uuid)),
    (select count(*) from opencharter_private.signing_code_verification_finishes as f
      where (f.company_id, f.envelope_id) = ((args->>'company')::uuid, (args->>'envelope')::uuid)));
$$;

create function pg_temp.assert_verification_success(args jsonb, prepared jsonb, result jsonb, reply jsonb)
returns void language plpgsql as $$
declare
  company uuid := (args->>'company')::uuid;
  operation uuid := (prepared #>> '{claim,operationId}')::uuid;
begin
  perform pg_temp.assert_signing_claim(reply = jsonb_build_object(
    'transaction', prepared->'transaction', 'continuationId', prepared->'continuationId',
    'receipt', jsonb_build_object('outcome', 'session_created', 'target',
      (prepared #> '{pending,live,scope}') || jsonb_build_object(
        'command', 'verify_code', 'operationId', operation, 'challengeId', args->'challenge', 'loginRole', session_user))),
    'equal finish returns only the bounded tentative receipt');
  perform pg_temp.assert_signing_claim(exists (
    select 1
    from opencharter_private.signing_code_verification_finishes as f
    join opencharter_private.signing_code_verification_preparations as p using (company_id, continuation_id)
    join opencharter_private.signing_verified_guest_flows as g
      on (g.company_id, g.operation_id) = (f.company_id, f.operation_id)
    join opencharter_private.signing_guest_code_receipts as r
      on (r.company_id, r.operation_id) = (f.company_id, f.operation_id)
    join opencharter_private.signing_guest_sessions as s on (s.company_id, s.id) = (g.company_id, g.session_id)
    join opencharter_private.signing_guest_challenges as h on (h.company_id, h.id) = (g.company_id, g.challenge_id)
    join opencharter_private.signing_events as e
      on (e.company_id, e.envelope_id, e.sequence) = (f.company_id, f.envelope_id, f.event_sequence)
    join opencharter_private.signing_envelope_reviews as v
      on (v.company_id, v.envelope_id, v.id) = (e.company_id, e.envelope_id, e.review_revision_id)
    join opencharter_private.signing_guest_code_flows as flow
      on (flow.company_id, flow.flow_id) = (g.company_id, g.flow_id)
    join opencharter_private.signing_initial_code_work as w
      on (w.company_id, w.operation_id) = (flow.company_id, flow.code_operation_id)
    join opencharter_private.signing_invitation_intents as i
      on (i.company_id, i.operation_id) = (w.company_id, w.intent_operation_id)
    join opencharter_private.signing_delivery_decisions as d
      on (d.company_id, d.operation_id) = (i.company_id, i.decision_operation_id)
    join opencharter_private.signing_envelope_recipients as a
      on (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id) =
        (i.company_id, i.envelope_id, i.review_revision_id, i.assignment_id)
    join opencharter_private.signing_code_entry_current as c
      on (c.company_id, c.flow_id) = (g.company_id, g.flow_id)
    where (f.company_id, f.operation_id, f.outcome) = (company, operation, 'session_created')
      and (s.id, s.challenge_id, s.verifier, s.expires_at) =
        ((result #>> '{session,id}')::uuid, h.id, result #>> '{session,verifier}',
          to_timestamp((result #>> '{session,expiresAt}')::bigint / 1000.0))
      and (g.tab_verifier, g.open_notice_verifier, g.logout_verifier) =
        (result #>> '{durable,tabVerifier}', result #>> '{durable,open-notice}', result #>> '{durable,logout}')
      and r.outcome = f.outcome and r.purpose = args->>'purpose'
      and e.evidence_id = f.evidence_id and e.evidence_id <> f.continuation_id
      and e.evidence_id <> s.id and e.evidence_id <> f.operation_id
      and (e.event_type, e.principal_kind, e.principal_id, e.source_commitment) =
        ('verified', 'recipient', a.assignment_id, v.review_commitment)
      and (d.review_commitment, i.contact_version_id, w.challenge_id, w.issuance_id) =
        (v.review_commitment, a.contact_version_id, h.id, p.invitation_id)
      and h.consumed_at is not null and h.failed_attempts = p.challenge_failures
      and c.generation = p.generation and c.retired_at is not null and c.pending is null
  ), 'equal finish stores the original contact and delivery chain with one verified event and session');
end;
$$;

create function pg_temp.verification_finish_access(candidate jsonb, other_company uuid)
returns void language plpgsql as $$
declare
  relation constant text := 'opencharter_private.signing_code_verification_finishes';
  worker constant text := 'synthetic_verification_finish_worker';
  company uuid := (candidate->>'company_id')::uuid;
  home_actor uuid;
  away_actor uuid;
  actor uuid;
  role_name text;
  affected integer;
  insert_call text := format('insert into %s select (jsonb_populate_record(null::%s, %L)).*',
    relation, relation, candidate);
begin
  select user_id into strict home_actor from public.memberships
  where company_id = company and role = 'admin' order by id limit 1;
  select user_id into strict away_actor from public.memberships
  where company_id = other_company and role = 'admin' order by id limit 1;

  perform pg_temp.assert_signing_claim(
    (select count(*) from opencharter_private.signing_code_verification_finishes where company_id = company) = 1
    and (select count(*) from opencharter_private.signing_code_verification_finishes where company_id = other_company) = 0,
    'owner sees the populated finish scoped to its tenant');
  perform pg_temp.deny_signing_claim(format('update %s set outcome = ''metered_denial''', relation),
    '55000', 'owner cannot rewrite finish history');
  perform pg_temp.deny_signing_claim(format('delete from %s', relation), '55000', 'owner cannot delete finish history');

  create role synthetic_verification_finish_worker nologin;
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator,
    synthetic_verification_finish_worker;
  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator', worker] loop
    perform pg_temp.assert_signing_claim(not has_table_privilege(role_name, relation,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      and not has_any_column_privilege(role_name, relation, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not has_function_privilege(role_name,
        'opencharter_private.finish_signing_code_verification(uuid,uuid,jsonb,jsonb,jsonb)', 'EXECUTE'),
      'verification finish roles have no effective table column or command privileges');
    foreach actor in array array[home_actor, away_actor] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', actor)::text, true);
      execute format('set local role %I', role_name);
      if role_name = 'authenticated' then
        perform pg_temp.assert_signing_claim(opencharter_private.has_role(company, array['admin']) = (actor = home_actor),
          'browser actor has membership only in its tenant');
      end if;
      set local row_security = off;
      perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', relation, company),
        '42501', 'verification finish ACL read');
      perform pg_temp.deny_signing_claim(insert_call, '42501', 'verification finish ACL insert');
      perform pg_temp.deny_signing_claim(format('update %s set outcome = ''metered_denial''', relation),
        '42501', 'verification finish ACL update');
      perform pg_temp.deny_signing_claim(format('delete from %s', relation), '42501', 'verification finish ACL delete');
      perform pg_temp.deny_signing_claim(
        'select opencharter_private.finish_signing_code_verification(null, null, null, null, null)',
        '42501', 'verification finish command ACL');
      set local row_security = on;
      set local role none;
    end loop;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_code_verification_finishes
    to anon, authenticated, authenticator, synthetic_verification_finish_worker;
  foreach role_name in array array['anon', 'authenticated', 'authenticator', worker] loop
    perform pg_temp.assert_signing_claim(not exists (
      select 1 from pg_roles as r where r.rolname = role_name and (r.rolbypassrls or r.rolsuper)
    ), 'verification finish RLS roles cannot bypass RLS');
    foreach actor in array array[home_actor, away_actor] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', actor)::text, true);
      execute format('set local role %I', role_name);
      execute format('select count(*) from %s where company_id = %L', relation, company) into affected;
      perform pg_temp.assert_signing_claim(affected = 0, 'verification finish RLS hides populated tenant rows');
      perform pg_temp.deny_signing_claim(insert_call, '42501', 'verification finish RLS insert',
        'new row violates row-level security policy for table "signing_code_verification_finishes"');
      execute format('update %s set outcome = ''metered_denial''', relation);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_claim(affected = 0, 'verification finish RLS constant update');
      execute format('delete from %s', relation);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_claim(affected = 0, 'verification finish RLS unconditional delete');
      set local role none;
    end loop;
  end loop;
end;
$$;

create function pg_temp.verification_finish_family(fixture_name text, branch text)
returns void language plpgsql as $$
declare
  f record;
  args jsonb;
  prepared jsonb;
  result jsonb;
  reply jsonb;
  snapshot jsonb;
  candidate jsonb;
  other_company uuid;
  stage text := 'prepare';
begin
  select * into strict f from pg_temp.code_verify_fixture where name = fixture_name;
  snapshot := pg_temp.verification_finish_snapshot(f.args);
  begin
    set constraints all deferred;
    if branch = 'equal' then
      prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
      stage := 'finish';
      result := pg_temp.verification_equal_result(prepared, 't198-family-' || f.name);
      reply := pg_temp.verification_finish_apply(prepared, f.hint, result);
      stage := 'evidence';
      perform pg_temp.assert_verification_success(f.args, prepared, result, reply);
      if f.name = 'prepare-signing' then
        stage := 'access';
        select to_jsonb(g) into strict candidate
        from opencharter_private.signing_code_verification_finishes as g
        where (g.company_id, g.continuation_id) =
          ((f.args->>'company')::uuid, (prepared->>'continuationId')::uuid);
        select (a.args->>'company')::uuid into strict other_company from pg_temp.code_verify_fixture as a
        where a.name = 'verified-first-slot';
        perform pg_temp.verification_finish_access(candidate, other_company);
      end if;
    else
      args := f.args || jsonb_build_object('liveUntil', (f.claim->>'expiresAt')::bigint - 500);
      prepared := pg_temp.verification_prepare(args, f.hint, f.claim);
      stage := 'finish';
      result := pg_temp.signing_denial_result(prepared, 't198-denial-' || f.name);
      reply := pg_temp.verification_finish_apply(prepared, f.hint, result);
      stage := 'retry';
      perform pg_temp.assert_signing_denial_effects(args, prepared, reply, 1);
      perform pg_temp.assert_signing_claim(
        (result #>> '{rotation,context,expiresAt}')::bigint < (f.hint #>> '{current,context,expiresAt}')::bigint
        and pg_temp.code_entry_read(args) = f.hint || jsonb_build_object('current', result->'rotation')
        and exists (
          select 1 from opencharter_private.signing_code_verification_finishes as g
          where (g.company_id, g.continuation_id) =
            ((args->>'company')::uuid, (prepared->>'continuationId')::uuid)
            and g.outcome = 'metered_denial' and num_nonnulls(g.event_sequence, g.evidence_id) = 0
        ), 'paired denial persists the shorter retry projection and leaves verified evidence empty');
    end if;
    raise exception 'Roll back verification finish family fixture' using errcode = 'OC200';
  exception
    when sqlstate 'OC200' then null;
    when check_violation or insufficient_privilege then
      perform pg_temp.assert_signing_claim(false, 'Verification family ' || fixture_name || ' ' || branch || ' ' || stage);
  end;
  perform pg_temp.assert_signing_claim(pg_temp.verification_finish_snapshot(f.args) = snapshot,
    'rolling back a complete finish preserves the consumed admission and earlier history');
end;
$$;

begin;
select pg_temp.verification_finish_family('prepare-signing', 'equal');
rollback;
begin;
select pg_temp.verification_finish_family('prepare-signing', 'unequal');
rollback;
begin;
select pg_temp.verification_finish_family('verified-first-slot', 'equal');
rollback;
begin;
select pg_temp.verification_finish_family('verified-first-slot', 'unequal');
rollback;

begin;
do $finish_exhausted$
declare
  f record;
  prepared jsonb;
  reply jsonb;
  current_row jsonb;
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-viewer';
  select to_jsonb(c) into strict current_row from opencharter_private.signing_code_entry_current as c
  where (c.company_id, c.flow_id) = ((f.args->>'company')::uuid, (f.args->>'flow')::uuid);
  -- T35 permits only unit increments, including for synthetic fixtures.
  for attempt in 1..4 loop
    update opencharter_private.signing_guest_challenges as h set failed_attempts = h.failed_attempts + 1
    where (h.company_id, h.id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid);
  end loop;
  prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
  reply := pg_temp.verification_finish_apply(prepared, f.hint, '{"verdict":"unequal","rotation":null}'::jsonb);
  perform pg_temp.assert_signing_denial_effects(f.args, prepared, reply, 1);
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_code_entry_current as c
    where (c.company_id, c.flow_id) = ((f.args->>'company')::uuid, (f.args->>'flow')::uuid)
      and to_jsonb(c) = current_row
  ), 'the fifth failure writes its receipt and leaves the generation spent');
end;
$finish_exhausted$;
rollback;

begin;
create function pg_temp.interrupt_verification_finish()
returns trigger language plpgsql as $$
begin
  if current_setting('opencharter_test.finish_interrupt', true) = tg_table_name then
    raise exception 'Synthetic verification finish interruption';
  end if;
  if tg_when = 'BEFORE' then
    if current_setting('opencharter_test.finish_interrupt', true) = 'receipt_conflict' and pg_trigger_depth() = 1 then
      insert into opencharter_private.signing_guest_code_receipts values (new.*);
    end if;
    return new;
  end if;
  return null;
end;
$$;

create trigger z_finish_test_interrupt after update on opencharter_private.signing_guest_challenges
  for each row execute function pg_temp.interrupt_verification_finish();
create trigger z_finish_test_interrupt after update on opencharter_private.signing_guest_limits
  for each row execute function pg_temp.interrupt_verification_finish();
create trigger z_finish_test_interrupt after update on opencharter_private.signing_code_entry_current
  for each row execute function pg_temp.interrupt_verification_finish();
create trigger z_finish_test_interrupt after insert on opencharter_private.signing_guest_sessions
  for each row execute function pg_temp.interrupt_verification_finish();
create trigger z_finish_test_conflict before insert on opencharter_private.signing_guest_code_receipts
  for each row execute function pg_temp.interrupt_verification_finish();
create trigger z_finish_test_interrupt after insert on opencharter_private.signing_guest_code_receipts
  for each row execute function pg_temp.interrupt_verification_finish();
create trigger z_finish_test_interrupt after insert on opencharter_private.signing_verified_guest_flows
  for each row execute function pg_temp.interrupt_verification_finish();
create trigger z_finish_test_interrupt after insert on opencharter_private.signing_events
  for each row execute function pg_temp.interrupt_verification_finish();
create trigger z_finish_test_interrupt after update of journal_head_sequence on opencharter_private.signing_envelopes
  for each row execute function pg_temp.interrupt_verification_finish();
create trigger z_finish_test_interrupt after insert on opencharter_private.signing_code_verification_finishes
  for each row execute function pg_temp.interrupt_verification_finish();

do $finish_rollback$
declare
  f record;
  prepared jsonb;
  result jsonb;
  before_writes jsonb;
  stage record;
  unavailable constant text := 'Signing code verification finish unavailable';
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-viewer';
  for stage in select * from (values
    ('equal', 'signing_guest_challenges'), ('equal', 'signing_guest_sessions'),
    ('equal', 'signing_guest_code_receipts'), ('equal', 'receipt_conflict'), ('equal', 'signing_verified_guest_flows'),
    ('equal', 'signing_events'), ('equal', 'signing_envelopes'), ('equal', 'signing_code_verification_finishes'),
    ('unequal', 'signing_guest_challenges'), ('unequal', 'signing_guest_limits'),
    ('unequal', 'signing_guest_code_receipts'), ('unequal', 'receipt_conflict'),
    ('unequal', 'signing_code_entry_current'), ('unequal', 'signing_code_verification_finishes')
  ) as cases(branch, target)
  loop
    begin
      prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
      before_writes := pg_temp.verification_finish_snapshot(f.args);
      result := case stage.branch when 'equal' then pg_temp.verification_equal_result(prepared, 't198-fault')
        else pg_temp.signing_denial_result(prepared, 't198-fault') end;
      perform set_config('opencharter_test.finish_interrupt', stage.target, true);
      perform pg_temp.deny_signing_claim(pg_temp.verification_finish_call(prepared, f.hint, result),
        '42501', 'verification failure rolls back every effect with a fixed diagnostic', unavailable);
      perform pg_temp.assert_signing_claim(pg_temp.verification_finish_snapshot(f.args) = before_writes,
        'interrupted finish leaves the challenge budget receipt binding and journal unchanged');
      perform pg_temp.deny_signing_claim('set constraints all immediate', '23514',
        'interrupted finish leaves the preparation guard pending', 'Incomplete signing code verification');
      raise exception 'Roll back fault fixture' using errcode = 'OC200';
    exception when sqlstate 'OC200' then null;
    end;
  end loop;
end;
$finish_rollback$;
rollback;

begin;
do $finish_rejections$
declare
  f record;
  other record;
  prepared jsonb;
  result jsonb;
  before_writes jsonb;
  changed jsonb;
  unavailable constant text := 'Signing code verification finish unavailable';
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-viewer';
  select * into strict other from pg_temp.code_verify_fixture where name = 'prepare-signing';
  prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
  result := pg_temp.verification_equal_result(prepared, 't198-rejection');
  before_writes := pg_temp.verification_finish_snapshot(f.args);

  for changed in select v from (values
    (jsonb_set(prepared, '{claim,companyId}', other.args->'company')),
    (prepared || jsonb_build_object('continuationId', gen_random_uuid())),
    (jsonb_set(prepared, '{transaction,backendPid}', to_jsonb(pg_backend_pid() + 1))),
    (jsonb_set(prepared, '{transaction,xid}', to_jsonb('1'::text))),
    (jsonb_set(prepared, '{transaction,loginRole}', to_jsonb('synthetic_other_login'::text)))
  ) as cases(v)
  loop
    perform pg_temp.deny_signing_claim(pg_temp.verification_finish_call(changed, f.hint, result),
      '42501', 'finish rejects crossed transactions and continuation selectors', unavailable);
  end loop;
  perform pg_temp.deny_signing_claim(pg_temp.verification_finish_call(prepared, other.hint, result),
    '42501', 'finish rejects a different locked projection', unavailable);

  for changed in select v from (values
    (result || '{"verdict":"rejected"}'::jsonb),
    (result || '{"extra":true}'::jsonb),
    (jsonb_set(result, '{session,keyVersion}', to_jsonb(9007199254740991::bigint))),
    (jsonb_set(result, '{durable,generation}', '1'::jsonb)),
    (jsonb_set(result, '{durable,verifiedAt}', to_jsonb((prepared->>'checkedAt')::bigint - 1))),
    (jsonb_set(result, '{durable,tabVerifier}', f.hint #> '{current,verify}'))
  ) as cases(v)
  loop
    perform pg_temp.deny_signing_claim(pg_temp.verification_finish_call(prepared, f.hint, changed),
      '42501', 'finish rejects a malformed or mismatched comparison result', unavailable);
  end loop;

  perform pg_sleep_until(to_timestamp((prepared->>'finishBefore')::bigint / 1000.0));
  perform pg_temp.deny_signing_claim(pg_temp.verification_finish_call(prepared, f.hint, result),
    '42501', 'finish rejects the exact result at the exclusive cutoff', unavailable);
  perform pg_temp.assert_signing_claim(pg_temp.verification_finish_snapshot(f.args) = before_writes,
    'failed finishes preserve the admitted source and prior effects');
  perform pg_temp.deny_signing_claim('set constraints all immediate', '23514',
    'rejecting a wrong finish leaves the deferred guard active', 'Incomplete signing code verification');
end;
$finish_rejections$;
rollback;

-- A second submission is an uncaught error at the command boundary. Verify
-- the entire transaction rolls back, including the formerly valid first call.
begin;
create temporary table finish_duplicate_input (prepared jsonb, hint jsonb, result jsonb);
do $finish_first_submission$
declare
  f record;
  prepared jsonb;
  result jsonb;
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-signing';
  prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
  result := pg_temp.verification_equal_result(prepared, 't198-duplicate');
  perform pg_temp.verification_finish_apply(prepared, f.hint, result);
  insert into pg_temp.finish_duplicate_input values (prepared, f.hint, result);
end;
$finish_first_submission$;
\set ON_ERROR_STOP off
select pg_temp.verification_finish_apply(prepared, hint, result) from pg_temp.finish_duplicate_input;
\set finish_duplicate_state :SQLSTATE
\set finish_duplicate_message :LAST_ERROR_MESSAGE
commit;
\set ON_ERROR_STOP on
select pg_temp.assert_signing_claim(:'finish_duplicate_state' = '42501'
  and :'finish_duplicate_message' = 'Signing code verification finish unavailable',
  'a duplicate finish aborts the transaction with a fixed diagnostic');
do $finish_verify_aborted$
declare
  f record;
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-signing';
  perform pg_temp.assert_signing_claim(not exists (
    select 1 from opencharter_private.signing_code_verification_preparations as p
    where (p.company_id, p.operation_id) = ((f.args->>'company')::uuid, (f.claim->>'operationId')::uuid)
  ) and pg_temp.verification_admission_snapshot(f.args) = f.snapshot,
    'the aborted duplicate transaction leaves no credential receipt or journal changes');
end;
$finish_verify_aborted$;

-- Only the disposable harness sees this synthetic, already admitted input.
create table opencharter_private.signing_finish_race_fixture as
select args, hint, claim from pg_temp.code_verify_fixture where name = 'verified-first-slot';
