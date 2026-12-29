# Runs only after the disposable T160 harness commits the synthetic dispatches.
# Install the additional signer starts after T160's original single-start races.
if ! sql first_code_start_fixture >/dev/null 2>&1 <<SQL
with sample as (select floor(extract(epoch from clock_timestamp()) * 1000)::bigint as now_ms)
insert into opencharter_private.signing_guest_starts
  (company_id, flow_id, origin, family, key_generation, binding_generation, command_generation,
    started_at_ms, expires_at_ms, cookie_verifier, tab_verifier, redeem_verifier, continue_verifier, logout_verifier)
select $redemption_company, gen_random_uuid(), 'https://signing.example.test', 'signer', 7, 1, 1,
  now_ms, now_ms + 900000, rpad(to_hex(n * 5 + 1), 43, 'A'), rpad(to_hex(n * 5 + 2), 43, 'A'),
  rpad(to_hex(n * 5 + 3), 43, 'A'), rpad(to_hex(n * 5 + 4), 43, 'A'), rpad(to_hex(n * 5 + 5), 43, 'A')
from sample cross join generate_series(45, 47) as proof(n);
SQL
then
  fail 'Could not commit the first code race starts.'
fi

# Resolve the live fixture before locking its relation so only the function's read waits.
start_projection_flow=$(sql start_projection_fixture 2>/dev/null <<SQL
select s.flow_id from opencharter_private.signing_guest_starts as s
where s.company_id = $redemption_company and s.cookie_verifier = rpad(to_hex(45 * 5 + 1), 43, 'A');
SQL
) || fail 'Could not select the pending start for the contention test.'
[[ -n "$start_projection_flow" ]] || fail 'Missing pending start for the contention test.'

start_writer start_projection_locker \
  'lock table opencharter_private.signing_guest_starts in access exclusive mode;' \
  'Could not lock the pending start relation.'
# The writer holds the incompatible relation lock until the reader finishes.
if ! sql start_projection_reader 3>&- >/dev/null 2>&1 <<SQL
begin isolation level read committed read only;
set local lock_timeout = '1s';
do \$start_projection_contention\$
declare
  tenant constant uuid := $redemption_company;
  message text;
  detail text;
  hint text;
begin
  perform opencharter_private.read_signing_guest_start(
    tenant, 'https://signing.example.test', 7, '$start_projection_flow'
  );
  raise exception 'Pending start projection unexpectedly returned under the relation lock';
exception when serialization_failure then
  get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
  if (message, detail, hint) is distinct from ('Signing guest start contention', '', '') then
    raise exception 'Pending start contention exposed unexpected diagnostics';
  end if;
end;
\$start_projection_contention\$;
rollback;
SQL
then
  fail 'Pending start relation lock timeout did not produce fixed SQLSTATE 40001 diagnostics.'
fi
printf '%s\n' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'Could not release the pending start relation lock.'
writer_pid=''
echo 'Pending start relation lock timeout returned fixed SQLSTATE 40001 with empty detail and hint.'

first_code_calls=$(cat supabase/tests/isolated/signing_guest_first_code_calls.sql)

first_code_run() {
  local invitation=$1 proof_set=$2 verify=$3
  cat <<SQL
do \$first_code_race\$
declare
  tenant uuid := $redemption_company;
  flow uuid;
  a jsonb;
  p jsonb;
  i jsonb;
  pending_hint jsonb;
  denial text;
  detail text;
  hint text;
begin
  select s.flow_id into strict flow from opencharter_private.signing_guest_starts as s
  where s.company_id = tenant and s.cookie_verifier = rpad(to_hex($proof_set * 5 + 1), 43, 'A');
  if not $verify then
    pending_hint := opencharter_private.read_signing_guest_start(tenant, 'https://signing.example.test', 7, flow);
    if pending_hint #>> '{binding,flowId}' is distinct from flow::text then
      raise exception 'Competing first code did not obtain its pending hint';
    end if;
  end if;
  a := pg_temp.first_code_input(tenant, rpad('race' || $invitation, 43, 'A'), flow);
  if a is null then
    raise exception 'Missing first code race fixture';
  end if;
  if $verify then
    p := pg_temp.first_code_prepare(a);
    i := pg_temp.first_code_issue(a, p);
    perform pg_temp.first_code_finish(a, p, pg_temp.first_code_bundle(a, i));
  else
    begin
      perform pg_temp.first_code_prepare(a);
      raise exception 'Competing first code unexpectedly prepared';
    exception when check_violation then
      get stacked diagnostics denial = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
      if (denial, detail, hint) is distinct from ('Invalid signing first code', '', '') then
        raise exception 'Competing first code exposed unexpected diagnostics';
      end if;
    end;
  end if;
end;
\$first_code_race\$;
SQL
}

first_code_race() {
  local winner_invite=$1 winner_start=$2 loser_invite=$3 loser_start=$4 scenario=$5 result
  local winner_session="first_code_winner_$winner_invite" loser_session="first_code_loser_$winner_invite"
  start_writer "$winner_session" "$first_code_calls
$(first_code_run "$winner_invite" "$winner_start" true)" 'Could not stage the winning first code.'

  # The winner holds the company and flow locks and has staged conversion.
  # A plain read still sees the committed pending version and must finish now.
  result=$(sql first_code_observer 3>&- 2>/dev/null <<SQL
begin read only;
set local lock_timeout = '1s';
select opencharter_private.read_signing_guest_start(
    s.company_id, 'https://signing.example.test', 7, s.flow_id
  ) #>> '{binding,cookieVerifier}' = s.cookie_verifier
from opencharter_private.signing_guest_starts as s
where s.company_id = $redemption_company and s.cookie_verifier = rpad(to_hex($winner_start * 5 + 1), 43, 'A');
rollback;
SQL
  ) || fail 'The pending start hint waited on the uncommitted conversion.'
  [[ "$result" == t ]] || fail 'The pending start hint did not see the committed start during conversion.'

  {
    printf '%s\n' 'begin;' "$first_code_calls"
    first_code_run "$loser_invite" "$loser_start" false
    printf '%s\n' 'rollback;'
  } | sql "$loser_session" 3>&- >/dev/null 2>&1 &
  contender_pid=$!
  wait_for_blocker "$loser_session" "$winner_session" 'Competing first code did not wait for the observed writer.'
  result=$(sql first_code_observer 3>&- 2>/dev/null <<SQL
select not exists (select 1 from opencharter_private.signing_guest_invitations
  where company_id = $redemption_company and verifier = rpad('race' || $winner_invite, 43, 'A')
    and consumed_at is not null)
  and not exists (select 1 from opencharter_private.signing_guest_first_code_pending)
  and exists (select 1 from opencharter_private.signing_guest_starts
    where company_id = $redemption_company and cookie_verifier = rpad(to_hex($winner_start * 5 + 1), 43, 'A'));
SQL
  ) || fail 'Could not observe the uncommitted first code.'
  [[ "$result" == t ]] || fail 'Uncommitted first code effects were visible.'
  printf '%s\n' 'commit;' '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail 'Winning first code did not commit.'
  writer_pid=''
  wait "$contender_pid" || fail 'Competing first code did not reject the committed transition.'
  contender_pid=''

  result=$(sql first_code_observer 2>/dev/null <<SQL
with slots as (
  select v.consumed_at, v.verifier, v.issuance_id, v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id,
    v.verifier = rpad('race' || $winner_invite, 43, 'A') as winner
  from opencharter_private.signing_guest_invitations as v
  where v.company_id = $redemption_company
    and v.verifier in (rpad('race' || $winner_invite, 43, 'A'), rpad('race' || $loser_invite, 43, 'A'))
)
select count(*) = case when $winner_invite = $loser_invite then 1 else 2 end
  and count(w.operation_id) = 1 and count(h.id) = 1 and count(f.flow_id) = 1 and count(m.budget) = 1
  and bool_and((s.consumed_at is not null) = s.winner
    and (not s.winner or (m.event_ids = array[w.challenge_id]
      and f.cookie_verifier = rpad(to_hex($winner_start * 5 + 1), 43, 'A'))))
  and not exists (select 1 from opencharter_private.signing_guest_starts
    where company_id = $redemption_company and cookie_verifier = rpad(to_hex($winner_start * 5 + 1), 43, 'A'))
  and (exists (select 1 from opencharter_private.signing_guest_starts
    where company_id = $redemption_company and cookie_verifier = rpad(to_hex($loser_start * 5 + 1), 43, 'A')))
      = ($winner_start <> $loser_start)
  and not exists (select 1 from opencharter_private.signing_guest_first_code_pending)
from slots as s
left join opencharter_private.signing_initial_code_work as w
  on (w.company_id, w.issuance_id) = (s.company_id, s.issuance_id)
left join opencharter_private.signing_guest_challenges as h
  on (h.company_id, h.invitation_verifier) = (s.company_id, s.verifier)
left join opencharter_private.signing_guest_code_flows as f
  on (f.company_id, f.code_operation_id, f.challenge_id) = (w.company_id, w.operation_id, w.challenge_id)
left join opencharter_private.signing_guest_limits as m
  on (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
    (s.company_id, s.envelope_id, s.review_revision_id, s.assignment_id, 'issuance');
SQL
  ) || fail 'Could not inspect the committed first code race.'
  [[ "$result" == t ]] || fail 'Competing redemption altered the winning first code state.'
  if ! sql first_code_observer >/dev/null 2>&1 <<SQL
do \$start_projection_after_commit\$
declare
  tenant uuid := $redemption_company;
  converted_flow uuid;
  message text;
  detail text;
  hint text;
begin
  select f.flow_id into strict converted_flow from opencharter_private.signing_guest_code_flows as f
  where f.company_id = tenant and f.cookie_verifier = rpad(to_hex($winner_start * 5 + 1), 43, 'A');

  begin
    perform opencharter_private.read_signing_guest_start(tenant, 'https://signing.example.test', 7, converted_flow);
    raise exception 'Converted flow unexpectedly returned a pending start projection';
  exception when check_violation then
    get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
    if (message, detail, hint) is distinct from ('Invalid signing guest start', '', '') then
      raise exception 'Converted flow exposed unexpected diagnostics';
    end if;
  end;
end;
\$start_projection_after_commit\$;
SQL
  then
    fail 'Committed conversion did not produce the fixed pending start denial.'
  fi
  echo "$scenario"
}

first_code_race 1 45 1 46 'First code issued once from two admitted starts competing for one invitation.'
first_code_race 2 47 3 47 'First code assigned one start to exactly one of two competing invitations.'
echo 'Pending start hints stayed provisional during first code conversion and were denied after commit.'
