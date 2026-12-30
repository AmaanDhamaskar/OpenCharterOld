# Race two complete attempts to finish one committed admission. Hold only the
# company lock until the observer sees the waiter, then start the short T196
# preparation window and finish in a single SQL statement.
finish_prepare_helpers=$(sed '/^begin;$/,$d' supabase/tests/isolated/signing_code_verification_prepare.sql)
finish_helpers=$(sed '/^create function pg_temp.verification_finish_snapshot/,$d' \
  supabase/tests/isolated/signing_code_verification_finish.sql)

start_writer signing_finish_winner "
$finish_prepare_helpers
$finish_helpers
select 1 from public.companies as c
join opencharter_private.signing_finish_race_fixture as f on c.id = (f.args->>'company')::uuid
for update of c;" 'The verification finish winner did not acquire the company lock.'

verification_finish_waiter() {
  sql signing_finish_waiter 3>&- >/dev/null 2>&1 <<SQL
$finish_prepare_helpers
$finish_helpers
begin;
do \$finish_waiter\$
declare
  f record;
  prepared jsonb;
  detail text;
  hint text;
begin
  select * into strict f from opencharter_private.signing_finish_race_fixture;
  begin
    prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
    perform pg_temp.verification_finish_apply(prepared, f.hint, pg_temp.verification_equal_result(prepared, 't198-waiter'));
    raise exception 'The waiting verification produced another finish';
  exception when check_violation then
    get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
    if (sqlerrm, detail, hint) is distinct from ('Invalid signing code verification prepare', '', '') then
      raise exception 'The waiting verification did not fail at prepare';
    end if;
  end;
  if not exists (
    select 1 from opencharter_private.signing_code_verification_finishes as completed
    where (completed.company_id, completed.operation_id, completed.outcome) =
      ((f.args->>'company')::uuid, (f.claim->>'operationId')::uuid, 'session_created')
  ) then
    raise exception 'The waiting verification did not observe the committed finish';
  end if;
end;
\$finish_waiter\$;
rollback;
SQL
}

verification_finish_waiter &
contender_pid=$!
wait_for_blocker signing_finish_waiter signing_finish_winner 'The verification finish waiter did not contend for the same company.'

cat >&3 <<'SQL'
do $finish_winner$
declare
  f record;
  prepared jsonb;
  reply jsonb;
begin
  select * into strict f from opencharter_private.signing_finish_race_fixture;
  prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
  reply := pg_temp.verification_finish_apply(prepared, f.hint, pg_temp.verification_equal_result(prepared, 't198-winner'));
  if reply #>> '{receipt,outcome}' is distinct from 'session_created' then
    raise exception 'The first verification did not produce an exact success';
  end if;
end;
$finish_winner$;
commit;
\q
SQL
exec 3>&-
wait "$writer_pid" || fail 'The isolated verification finish winner did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The isolated verification finish waiter did not reject the duplicate.'
contender_pid=''

sql signing_finish_observer >/dev/null 2>&1 <<'SQL' || fail 'The isolated verification finish did not preserve one committed outcome.'
begin;
do $finish_observe$
declare
  f record;
  prepared opencharter_private.signing_code_verification_preparations;
  binding opencharter_private.signing_verified_guest_flows;
  completed opencharter_private.signing_code_verification_finishes;
begin
  select * into strict f from opencharter_private.signing_finish_race_fixture;
  select p.* into strict prepared from opencharter_private.signing_code_verification_preparations as p
  where (p.company_id, p.operation_id) = ((f.args->>'company')::uuid, (f.claim->>'operationId')::uuid);
  select b.* into strict binding from opencharter_private.signing_verified_guest_flows as b
  where (b.company_id, b.operation_id) = (prepared.company_id, prepared.operation_id);
  select c.* into strict completed from opencharter_private.signing_code_verification_finishes as c
  where (c.company_id, c.continuation_id) = (prepared.company_id, prepared.continuation_id);

  if (select count(*) from opencharter_private.signing_guest_code_receipts as r
    where (r.company_id, r.challenge_id, r.operation_id, r.outcome) =
      (prepared.company_id, prepared.challenge_id, prepared.operation_id, 'session_created')) <> 1
    or (select count(*) from opencharter_private.signing_guest_sessions as s
      where (s.company_id, s.challenge_id, s.id) = (binding.company_id, binding.challenge_id, binding.session_id)) <> 1
    or (select count(*) from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id, e.event_type, e.principal_id) =
        (completed.company_id, completed.envelope_id, 'verified', prepared.assignment_id)) <> 1
  then
    raise exception 'The verification race must produce one receipt session and event';
  end if;

  begin
    perform opencharter_private.finish_signing_code_verification(prepared.company_id, prepared.continuation_id,
      jsonb_build_object('backendPid', prepared.backend_pid, 'xid', prepared.transaction_id::text, 'loginRole', prepared.login_role),
      f.hint, '{"verdict":"unequal","rotation":null}'::jsonb);
    raise exception 'The original continuation crossed backends';
  exception when insufficient_privilege then
    if sqlerrm <> 'Signing code verification finish unavailable' then
      raise exception 'The crossed verification did not use fixed diagnostics';
    end if;
  end;

  update opencharter_private.signing_guest_sessions as s set revoked_at = clock_timestamp()
  where (s.company_id, s.id) = (binding.company_id, binding.session_id);
  if not exists (
    select 1 from opencharter_private.signing_code_verification_finishes as c
    join opencharter_private.signing_events as e
      on (e.company_id, e.envelope_id, e.sequence, e.evidence_id) =
        (c.company_id, c.envelope_id, c.event_sequence, c.evidence_id)
    join opencharter_private.signing_verified_guest_flows as g
      on (g.company_id, g.operation_id) = (c.company_id, c.operation_id)
    join opencharter_private.signing_guest_sessions as s
      on (s.company_id, s.id) = (g.company_id, g.session_id)
    where (c.company_id, c.continuation_id) = (completed.company_id, completed.continuation_id)
      and s.revoked_at is not null
  ) then
    raise exception 'Session revocation did not retain verification evidence';
  end if;
end;
$finish_observe$;
rollback;
SQL

echo 'Competing verification finishes produced one committed session and journal event with durable evidence.'
