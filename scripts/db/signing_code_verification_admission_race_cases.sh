# Race separate backends against a T163 viewer with a committed T184 rotation.
verification_helpers=$(sed '/^begin;$/,$d' supabase/tests/isolated/signing_code_verification_admission.sql)
verification_load=$(entry_read_context racing)
verification_load=${verification_load/t183entry-racing/t195entry-racing}
verification_load+="
  args := jsonb_build_object('company', entry.company_id, 'origin', entry.origin,
    'proofKeyGeneration', entry.key_generation, 'flow', entry.flow_id, 'keyVersion', entry.key_version,
    'principal', entry.service_principal_id, 'purpose', entry.purpose, 'challenge', entry.challenge_id);
"

start_writer verify_admission_winner "$rotation_helpers
$verification_helpers
do \$verify_winner\$
declare
  entry record;
  projection jsonb;
  args jsonb;
  claim jsonb;
begin
$verification_load
  claim := pg_temp.verification_admission_finish(args, projection, gen_random_uuid());
  if claim->>'generation' is distinct from '3' then
    raise exception 'The winner did not reserve the rotated generation';
  end if;
end;
\$verify_winner\$;" 'The verification admission winner did not hold its company.'

verification_contender() {
  local application=$1 command=$2
  sql "$application" 3>&- >/dev/null 2>&1 <<SQL
begin;
$rotation_helpers
do \$verify_contender\$
declare
  entry record;
  projection jsonb;
  args jsonb;
  message text;
  detail text;
  hint text;
begin
$verification_load
  begin
    perform pg_temp.code_rotation_prepare(args, projection, '$command', gen_random_uuid(),
      case when '$command' = 'continue' then 2 end);
    raise exception 'The competing operation reused the verification generation';
  exception when check_violation then
    get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
    if (message, detail, hint) is distinct from ('Invalid signing code entry transition', '', '') then
      raise exception 'The competing operation did not return fixed diagnostics';
    end if;
  end;
end;
\$verify_contender\$;
rollback;
SQL
}

verification_contender verify_admission_second verify &
contender_pid=$!
wait_for_blocker verify_admission_second verify_admission_winner 'The second verify did not wait for the first admission.'
verification_contender verify_admission_continue continue &
verification_second_pid=$contender_pid
contender_pid=$!
# The second verify may hold the tuple lock while it waits on the writer.
for attempt in {1..100}; do
  if [[ $(sql observer 3>&- 2>/dev/null <<'SQL'
select exists (
  select 1 from pg_stat_activity as a
  cross join lateral unnest(pg_blocking_pids(a.pid)) as blocker(pid)
  join pg_stat_activity as b on b.pid = blocker.pid
  where a.application_name = 'verify_admission_continue'
    and b.application_name in ('verify_admission_winner', 'verify_admission_second')
);
SQL
  ) == t ]]; then break; fi
  kill -0 "$contender_pid" 2>/dev/null || fail 'The continuation left before waiting for admission.'
  [[ "$attempt" != 100 ]] || fail 'The continuation did not wait behind the verification admission.'
  sleep 0.05
done
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The first verification admission could not commit.'
writer_pid=''
wait "$verification_second_pid" || fail 'A second verification admission reused the winner generation.'
wait "$contender_pid" || fail 'A continuation reused the admitted generation.'
contender_pid=''

echo 'Verification admission proved an exclusive committed verify slot, continued-source retirement and fixed diagnostics on competing backends.'
