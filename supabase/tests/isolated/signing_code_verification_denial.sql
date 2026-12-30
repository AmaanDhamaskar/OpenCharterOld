-- Reuse the committed T195 fixtures and real T196 preparation. All
-- verification effects in this file are rolled back or rejected on commit.
create function pg_temp.signing_denial_result(prepared jsonb, seed text)
returns jsonb language sql immutable as $$
  select jsonb_build_object('verdict', 'unequal', 'rotation', jsonb_build_object(
    'context', (prepared #> '{pending,current,context}') || jsonb_build_object(
      'generation', (prepared #>> '{claim,generation}')::bigint + 1,
      'issuedAt', prepared->'checkedAt',
      'expiresAt', least((prepared #>> '{pending,current,context,expiresAt}')::bigint,
        (prepared #>> '{pending,live,authorityExpiresAt}')::bigint)),
    'verify', rpad(seed || '-verify-', 43, 'A'),
    'resend', rpad(seed || '-resend-', 43, 'A'),
    'continue', rpad(seed || '-continue-', 43, 'A'),
    'logout', rpad(seed || '-logout-', 43, 'A')
  ));
$$;

create function pg_temp.signing_denial_apply(prepared jsonb, hint jsonb, result jsonb)
returns jsonb language sql volatile as $$
  select opencharter_private.apply_signing_code_verification_denial(
    (prepared #>> '{claim,companyId}')::uuid, (prepared->>'continuationId')::uuid,
    prepared->'transaction', hint, result
  );
$$;

create function pg_temp.signing_denial_call(prepared jsonb, hint jsonb, result jsonb)
returns text language sql immutable as $$
  select format('select pg_temp.signing_denial_apply(%L, %L, %L)', prepared, hint, result);
$$;

create function pg_temp.signing_denial_snapshot(a jsonb)
returns jsonb language sql stable as $$
  select jsonb_build_array(pg_temp.verification_admission_snapshot(a),
    (select to_jsonb(c) from opencharter_private.signing_code_entry_current as c
      where (c.company_id, c.flow_id) = ((a->>'company')::uuid, (a->>'flow')::uuid)),
    (select to_jsonb(h) from opencharter_private.signing_guest_challenges as h
      where (h.company_id, h.id) = ((a->>'company')::uuid, (a->>'challenge')::uuid)),
    (select to_jsonb(m) from opencharter_private.signing_guest_limits as m
      where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
        ((a->>'company')::uuid, (a->>'envelope')::uuid, (a->>'review')::uuid, (a->>'assignment')::uuid, 'failure'))
  );
$$;

create function pg_temp.assert_signing_denial_effects(a jsonb, prepared jsonb, reply jsonb, post_failures integer)
returns void language plpgsql as $$
declare
  operation uuid := (prepared #>> '{claim,operationId}')::uuid;
  before_count integer := (prepared #>> '{pending,live,challengeFailures}')::integer;
begin
  perform pg_temp.assert_signing_claim(reply = jsonb_build_object(
    'transaction', prepared->'transaction', 'continuationId', prepared->'continuationId',
    'receipt', jsonb_build_object('outcome', 'metered_denial', 'target',
      (prepared #> '{pending,live,scope}') || jsonb_build_object(
        'command', 'verify_code', 'operationId', operation,
        'challengeId', a->'challenge', 'loginRole', session_user))),
    'denial returns the exact tentative T194 receipt');
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_guest_challenges as h
    where (h.company_id, h.id) = ((a->>'company')::uuid, (a->>'challenge')::uuid)
      and h.failed_attempts = before_count + 1 and h.consumed_at is null and h.revoked_at is null
  ) and exists (
    select 1 from opencharter_private.signing_guest_limits as m
    where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
      ((a->>'company')::uuid, (a->>'envelope')::uuid, (a->>'review')::uuid, (a->>'assignment')::uuid, 'failure')
      and cardinality(m.event_ids) = post_failures and m.event_ids[post_failures] = operation
      and (select count(*) from unnest(m.event_ids) as e(event_id) where e.event_id = operation) = 1
  ) and exists (
    select 1 from opencharter_private.signing_guest_code_receipts as r
    where (r.company_id, r.operation_id, r.envelope_id, r.review_revision_id, r.assignment_id,
      r.purpose, r.challenge_id, r.guest_login, r.command, r.outcome) =
      ((a->>'company')::uuid, operation, (a->>'envelope')::uuid, (a->>'review')::uuid, (a->>'assignment')::uuid,
        a->>'purpose', (a->>'challenge')::uuid, session_user, 'verify_code', 'metered_denial')
      and r.attempt_id is null
  ) and not exists (
    select 1 from opencharter_private.signing_guest_sessions as s
    where (s.company_id, s.challenge_id) = ((a->>'company')::uuid, (a->>'challenge')::uuid)
  ), 'exactly one failure count, T42 charge and T112 denial with no session');
end;
$$;

begin;
do $denial_families$
declare
  f record;
  args jsonb;
  prepared jsonb;
  result jsonb;
  reply jsonb;
  retry_hint jsonb;
  initial_snapshot jsonb;
  applied_snapshot jsonb;
  prior opencharter_private.signing_code_entry_current;
  invalid constant text := 'Invalid signing code verification denial';
begin
  for f in select * from pg_temp.code_verify_fixture where name in ('verified-first-slot', 'prepare-signing')
  order by name loop
    initial_snapshot := pg_temp.signing_denial_snapshot(f.args);
    select c.* into strict prior from opencharter_private.signing_code_entry_current as c
    where (c.company_id, c.flow_id) = ((f.args->>'company')::uuid, (f.args->>'flow')::uuid);

    begin
      -- Narrow the T155 candidate lifetime independently of the prior
      -- context. T196 still caps the invocation at its short finish window.
      args := f.args || jsonb_build_object('liveUntil', (f.claim->>'expiresAt')::bigint - 500);
      prepared := pg_temp.verification_prepare(args, f.hint, f.claim);
      result := pg_temp.signing_denial_result(prepared, 't212-family-' || prior.generation::text);
      reply := pg_temp.signing_denial_apply(prepared, f.hint, result);
      perform pg_temp.assert_signing_denial_effects(args, prepared, reply, 1);

      retry_hint := f.hint || jsonb_build_object('current', result->'rotation');
      perform pg_temp.assert_signing_claim(pg_temp.code_entry_read(args) = retry_hint
        and pg_temp.code_entry_lock(args, retry_hint, 'verify')->'entry' = retry_hint
        and exists (
          select 1 from opencharter_private.signing_code_entry_current as c
          where (c.company_id, c.flow_id) = (prior.company_id, prior.flow_id)
            and c.retired_at = prior.retired_at and c.pending is null and c.generation = prior.generation + 1
            and c.last_continue_sequence = greatest(prior.last_continue_sequence, c.generation - 2)
            and c.change_transaction_id = pg_current_xact_id()
        ), 'the new generation alone is selected for T195 with unchanged source retirement');

      perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, ''verify'')', args, f.hint),
        '23514', 'the prior proof projection fails in the T195 lock path', 'Invalid signing initial code entry');
      perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_lock(%L, %L, ''continue'')', args, retry_hint),
        '23514', 'successful denial never reopens the retained source', 'Invalid signing initial code entry');
      perform pg_temp.deny_signing_claim(format('select pg_temp.verification_admission_finish(%L, %L, %L)',
        args, retry_hint, gen_random_uuid()), '23514', 'tentative rotation cannot be admitted in the same transaction',
        'Invalid signing code entry transition');

      applied_snapshot := pg_temp.signing_denial_snapshot(args);
      perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(prepared, f.hint, result),
        '23514', 'the exact continuation cannot charge or rotate twice', invalid);
      perform pg_temp.assert_signing_claim(pg_temp.signing_denial_snapshot(args) = applied_snapshot,
        'a duplicate leaves the first tentative effects intact');
      perform pg_temp.deny_signing_claim('set constraints opencharter_private.signing_code_verification_requires_finish immediate',
        '23514', 'all denial effects still require the deferred T198 finish', 'Incomplete signing code verification');
      raise exception 'Roll back denial family fixture' using errcode = 'OC200';
    exception when sqlstate 'OC200' then null;
    end;

    perform pg_temp.assert_signing_claim(pg_temp.signing_denial_snapshot(f.args) = initial_snapshot,
      'rollback restores the previously consumed slot and all verification effects');
  end loop;
end;
$denial_families$;
rollback;

begin;
do $denial_rotation_requires_receipt$
declare
  f record;
  prepared jsonb;
  preparation opencharter_private.signing_code_verification_preparations;
  candidate jsonb;
  prior_retirement timestamptz;
  before_rotation jsonb;
  rotation_sql text;
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-signing';
  prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
  select p.* into strict preparation
  from opencharter_private.signing_code_verification_preparations as p
  where (p.company_id, p.continuation_id) =
    ((f.args->>'company')::uuid, (prepared->>'continuationId')::uuid);
  candidate := pg_temp.signing_denial_result(prepared, 't212-receipt-guard')->'rotation';
  select c.retired_at into strict prior_retirement
  from opencharter_private.signing_code_entry_current as c
  where (c.company_id, c.flow_id, c.generation) =
    (preparation.company_id, preparation.flow_id, preparation.generation)
    and c.retired_at is not null and c.pending is null;

  -- Stage the exact challenge and meter effects once. Both updates below
  -- run on the same preparation and candidate, with only the receipt added.
  update opencharter_private.signing_guest_challenges as h
  set failed_attempts = h.failed_attempts + 1
  where (h.company_id, h.id, h.failed_attempts) =
    (preparation.company_id, preparation.challenge_id, preparation.challenge_failures);
  perform pg_temp.assert_signing_claim(found, 'stage the exact challenge increment');
  perform pg_temp.assert_signing_claim(opencharter_private.meter_signing_guest_limit(
    preparation.company_id, preparation.envelope_id, preparation.review_revision_id,
    preparation.assignment_id, 'record_failure', preparation.operation_id) = 'allowed',
    'stage the exact failure charge without the denial receipt');

  rotation_sql := format($rotation$
    update opencharter_private.signing_code_entry_current as c set
      generation = c.generation + 1,
      last_continue_sequence = greatest(c.last_continue_sequence, c.generation - 1),
      issued_at_ms = %L, retry_expires_at_ms = %L,
      verify_verifier = %L, resend_verifier = %L, continue_verifier = %L, logout_verifier = %L,
      change_transaction_id = %L
    where (c.company_id, c.flow_id, c.generation) = (%L, %L, %L)
  $rotation$, candidate #>> '{context,issuedAt}', candidate #>> '{context,expiresAt}',
    candidate->>'verify', candidate->>'resend', candidate->>'continue', candidate->>'logout',
    preparation.transaction_id, preparation.company_id, preparation.flow_id, preparation.generation);

  before_rotation := pg_temp.signing_denial_snapshot(f.args);
  perform pg_temp.deny_signing_claim(rotation_sql, '23514',
    'retired slot advance requires the matching denial receipt', 'Invalid signing code entry transition');
  perform pg_temp.assert_signing_claim(pg_temp.signing_denial_snapshot(f.args) = before_rotation,
    'rejected advance preserves the retired slot and staged failure effects');

  insert into opencharter_private.signing_guest_code_receipts (
    company_id, envelope_id, review_revision_id, assignment_id, purpose, attempt_id, challenge_id,
    command, operation_id, guest_login, outcome
  ) values (
    preparation.company_id, preparation.envelope_id, preparation.review_revision_id, preparation.assignment_id,
    preparation.purpose, null, preparation.challenge_id, 'verify_code', preparation.operation_id,
    session_user, 'metered_denial'
  );
  execute rotation_sql;
  perform pg_temp.assert_signing_claim(pg_temp.code_entry_read(f.args) =
    f.hint || jsonb_build_object('current', candidate) and exists (
      select 1 from opencharter_private.signing_code_entry_current as c
      where (c.company_id, c.flow_id, c.generation) =
        (preparation.company_id, preparation.flow_id, preparation.generation + 1)
        and c.retired_at = prior_retirement and c.pending is null
    ), 'the matching receipt permits the same advance with source retirement intact');
end;
$denial_rotation_requires_receipt$;
rollback;

begin;
do $denial_budgets$
declare
  f record;
  fixture text;
  prepared jsonb;
  result jsonb;
  reply jsonb;
  expired_event uuid;
  seeded_event uuid;
  expiry timestamptz;
  i integer;
  events integer;
  invalid constant text := 'Invalid signing code verification denial';
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-viewer';
  foreach fixture in array array['individual', 'shared', 'aging'] loop
    begin
      events := case fixture when 'individual' then 4 else 9 end;
      for i in 1..events loop
        seeded_event := gen_random_uuid();
        if i = 1 then
          expired_event := seeded_event;
        end if;
        perform pg_temp.assert_signing_claim(opencharter_private.meter_signing_guest_limit(
          (f.args->>'company')::uuid, (f.args->>'envelope')::uuid, (f.args->>'review')::uuid,
          (f.args->>'assignment')::uuid, 'record_failure', seeded_event) = 'allowed', 'seed the exact T42 budget');
        if i <= 4 and fixture = 'individual' then
          update opencharter_private.signing_guest_challenges as h set failed_attempts = i
          where (h.company_id, h.id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid);
        end if;
      end loop;

      if fixture = 'aging' then
        expiry := clock_timestamp() + interval '300 milliseconds';
        update opencharter_private.signing_guest_limits as m set
          event_times[1] = expiry - interval '30 minutes'
        where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
          ((f.args->>'company')::uuid, (f.args->>'envelope')::uuid, (f.args->>'review')::uuid,
            (f.args->>'assignment')::uuid, 'failure');
      end if;

      prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
      result := pg_temp.signing_denial_result(prepared, 't212-' || fixture);
      perform pg_temp.assert_signing_claim((prepared #>> '{pending,live,assignmentFailures}')::integer = events,
        'prepare sees the original shared failure count');

      if fixture = 'individual' then
        perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(prepared, f.hint, result), '23514',
          'the fifth failure must not offer an individual retry candidate', invalid);
        result := '{"verdict":"unequal","rotation":null}'::jsonb;
      elsif fixture = 'shared' then
        perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(prepared, f.hint,
          '{"verdict":"unequal","rotation":null}'::jsonb), '23514',
          'the shared budget may age so an eligible challenge still requires a candidate', invalid);
      else
        perform pg_sleep(greatest(0, extract(epoch from expiry - clock_timestamp())));
      end if;

      reply := pg_temp.signing_denial_apply(prepared, f.hint, result);
      perform pg_temp.assert_signing_denial_effects(f.args, prepared, reply,
        case fixture when 'aging' then events else events + 1 end);
      if fixture = 'aging' then
        perform pg_temp.assert_signing_claim(pg_temp.code_entry_read(f.args) =
          f.hint || jsonb_build_object('current', result->'rotation') and not exists (
            select 1 from opencharter_private.signing_guest_limits as m
            where m.company_id = (f.args->>'company')::uuid and expired_event = any(m.event_ids)
          ), 'aging drops the old event and permits the exact retry');
      else
        perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_read(%L)', f.args), '23514',
          'an exhausted budget leaves the spent generation unavailable', 'Invalid signing initial code entry');
      end if;
      raise exception 'Roll back denial budget fixture' using errcode = 'OC200';
    exception when sqlstate 'OC200' then null;
    end;
  end loop;
end;
$denial_budgets$;
rollback;

begin;
create function pg_temp.interrupt_signing_denial()
returns trigger language plpgsql as $$
begin
  if current_setting('opencharter_test.denial_interrupt', true) = tg_table_name then
    raise exception 'Synthetic denial interruption';
  end if;
  return null;
end;
$$;

create trigger z_signing_denial_test_interrupt after update on opencharter_private.signing_guest_challenges
  for each row execute function pg_temp.interrupt_signing_denial();
create trigger z_signing_denial_test_interrupt after update on opencharter_private.signing_guest_limits
  for each row execute function pg_temp.interrupt_signing_denial();
create trigger z_signing_denial_test_interrupt after insert on opencharter_private.signing_guest_code_receipts
  for each row execute function pg_temp.interrupt_signing_denial();
create trigger z_signing_denial_test_interrupt after update on opencharter_private.signing_code_entry_current
  for each row execute function pg_temp.interrupt_signing_denial();

do $denial_rejections$
declare
  f record;
  other record;
  prepared jsonb;
  result jsonb;
  before_writes jsonb;
  candidate jsonb;
  relation text;
  invalid constant text := 'Invalid signing code verification denial';
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-viewer';
  select * into strict other from pg_temp.code_verify_fixture where name = 'prepare-signing';
  prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
  result := pg_temp.signing_denial_result(prepared, 't212-rejections');
  before_writes := pg_temp.signing_denial_snapshot(f.args);

  perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(
    jsonb_set(prepared, '{claim,companyId}', other.args->'company'), f.hint, result),
    '23514', 'the continuation cannot cross companies', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(
    prepared || jsonb_build_object('continuationId', gen_random_uuid()), f.hint, result),
    '23514', 'the continuation must match the exact prepare', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(
    jsonb_set(prepared, '{transaction,backendPid}', to_jsonb(pg_backend_pid() + 1)), f.hint, result),
    '23514', 'the comparison cannot cross backends', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(
    jsonb_set(prepared, '{transaction,xid}', to_jsonb('1'::text)), f.hint, result),
    '23514', 'the comparison cannot cross transactions', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(
    jsonb_set(prepared, '{transaction,loginRole}', to_jsonb('synthetic_guest'::text)), f.hint, result),
    '23514', 'the comparison cannot cross authenticated logins', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(prepared, other.hint, result),
    '23514', 'the comparison cannot change its locked scope', invalid);

  for candidate in select v from (values
    (result || '{"verdict":"equal"}'::jsonb),
    (result || '{"verdict":"rejected"}'::jsonb),
    (result || '{"extra":true}'::jsonb),
    (jsonb_set(result, '{rotation,context,challenge,challengeId}', to_jsonb(gen_random_uuid()))),
    (jsonb_set(result, '{rotation,context,expiresAt}', to_jsonb(9007199254740991::bigint))),
    (jsonb_set(result, '{rotation,context,issuedAt}', to_jsonb(1))),
    (jsonb_set(result, '{rotation,context,generation}', to_jsonb(4294967296::bigint))),
    (jsonb_set(result, '{rotation,logout}', result #> '{rotation,verify}')),
    (jsonb_set(result, '{rotation,verify}', f.hint #> '{current,verify}')),
    (jsonb_set(result, '{rotation,resend}', f.hint #> '{binding,tabVerifier}'))
  ) as inputs(v) loop
    perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(prepared, f.hint, candidate),
      '23514', 'a changed result or reused candidate cannot write', invalid);
  end loop;

  foreach relation in array array['signing_guest_challenges', 'signing_guest_limits',
    'signing_guest_code_receipts', 'signing_code_entry_current'] loop
    perform set_config('opencharter_test.denial_interrupt', relation, true);
    perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(prepared, f.hint, result),
      '23514', 'a write interruption aborts the full denial', invalid);
    perform pg_temp.assert_signing_claim(pg_temp.signing_denial_snapshot(f.args) = before_writes,
      'an interrupted denial leaves every prepared row unchanged');
  end loop;
  perform set_config('opencharter_test.denial_interrupt', '', true);

  begin
    update opencharter_private.signing_guest_challenges as h set failed_attempts = 1
    where (h.company_id, h.id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid);
    perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(prepared, f.hint, result),
      '23514', 'a changed lock-time challenge count cannot be charged', invalid);
    raise exception 'Roll back changed challenge count' using errcode = 'OC200';
  exception when sqlstate 'OC200' then null;
  end;

  perform pg_sleep(greatest(0, (prepared->>'finishBefore')::bigint / 1000.0 - extract(epoch from clock_timestamp())));
  perform pg_temp.deny_signing_claim(pg_temp.signing_denial_call(prepared, f.hint, result),
    '23514', 'comparison at or after the finish cutoff cannot charge', invalid);
  perform pg_temp.assert_signing_claim(pg_temp.signing_denial_snapshot(f.args) = before_writes,
    'all rejected comparisons preserve the original slot, challenge, meter and receipts');
end;
$denial_rejections$;
rollback;

begin;
do $denial_commit_guard$
declare
  f record;
  prepared jsonb;
  reply jsonb;
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'verified-first-slot';
  prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
  reply := pg_temp.signing_denial_apply(prepared, f.hint, pg_temp.signing_denial_result(prepared, 't212-commit-guard'));
  perform pg_temp.assert_signing_denial_effects(f.args, prepared, reply, 1);
end;
$denial_commit_guard$;
\set ON_ERROR_STOP off
commit;
\set denial_commit_state :SQLSTATE
\set denial_commit_message :LAST_ERROR_MESSAGE
\set ON_ERROR_STOP on
select pg_temp.assert_signing_claim(:'denial_commit_state' = '23514'
  and :'denial_commit_message' = 'Incomplete signing code verification',
  'the T196 guard rejects commit after a complete tentative denial') is null as denial_commit_rejected \gset

do $denial_rollback_check$
declare
  f record;
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'verified-first-slot';
  perform pg_temp.assert_signing_claim(pg_temp.verification_admission_snapshot(f.args) = f.snapshot
    and not exists (select 1 from opencharter_private.signing_code_verification_preparations)
    and exists (
      select 1 from opencharter_private.signing_code_verification_admissions as a
      join opencharter_private.signing_code_entry_current as c using (company_id, flow_id, generation)
      where a.operation_id = (f.claim->>'operationId')::uuid and c.retired_at is not null and c.pending is null
    ), 'rejected commit leaves the original admission consumed and removes every denial effect');
end;
$denial_rollback_check$;
