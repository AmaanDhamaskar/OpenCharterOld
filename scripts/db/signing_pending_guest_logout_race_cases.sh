# Run after the T215 fixture commits on the network-free PostgreSQL runner.
pending_rotation_helpers=$(sed '/^begin;$/,$d' supabase/tests/isolated/signing_code_rotation.sql)
pending_first_code_helpers=$(cat supabase/tests/isolated/signing_guest_first_code_calls.sql)
pending_dispatch_helpers=$(cat supabase/tests/isolated/signing_initial_code_dispatch_calls.sql)

if ! sql pending_logout_rollback >"$work/pending-logout-rollback.out" 2>&1 <<SQL
\set VERBOSITY verbose
$pending_dispatch_helpers
$pending_rotation_helpers
begin;
do \$pending_rollback\$
declare
  f signing_pending_logout_fixture.targets;
  other signing_pending_logout_fixture.targets;
  changed signing_pending_logout_fixture.targets;
  locked jsonb;
  operation uuid;
  before_logout jsonb;
begin
  for f in select * from signing_pending_logout_fixture.targets
    where name in ('redeem-first', 'exit-first', 'initial', 'rotated', 'retry') order by name
  loop
    before_logout := signing_pending_logout_fixture.history(f);
    begin
      operation := gen_random_uuid();
      locked := signing_pending_logout_fixture.prepare(f, operation);
      changed := f;
      changed.args := f.args || jsonb_build_object('principal', gen_random_uuid());
      perform signing_pending_logout_fixture.deny(changed, operation, locked->'proofCheck' || '{"verified":true}');
      perform signing_pending_logout_fixture.deny(f, gen_random_uuid(), locked->'proofCheck' || '{"verified":true}');

      if f.args->>'challenge' is null then
        changed := f;
        changed.family := case when f.family = 'signer' then 'viewer' else 'signer' end;
        perform signing_pending_logout_fixture.deny(changed, operation, locked->'proofCheck' || '{"verified":true}');
        select * into strict other from signing_pending_logout_fixture.targets
        where name = 'independent-start';
        perform signing_pending_logout_fixture.deny(other, operation, locked->'proofCheck' || '{"verified":true}');
      else
        changed := f;
        changed.args := f.args || jsonb_build_object('challenge', gen_random_uuid());
        perform signing_pending_logout_fixture.deny(changed, operation, locked->'proofCheck' || '{"verified":true}');
      end if;

      perform signing_pending_logout_fixture.assert_result(
        signing_pending_logout_fixture.finish(f, operation, locked->'proofCheck' || '{"verified":true}') =
        '{"status":"revoked"}'::jsonb, 'tentative revocation');
      perform signing_pending_logout_fixture.deny(f, operation, locked->'proofCheck' || '{"verified":true}');
      perform signing_pending_logout_fixture.assert_result(
        signing_pending_logout_fixture.history(f) = before_logout, 'rollback case immutable records');
      raise exception 'Roll back tentative pending logout' using errcode = 'OC215';
    exception when sqlstate 'OC215' then null;
    end;

    if f.args->>'challenge' is null then
      perform signing_pending_logout_fixture.assert_result(f.hint = opencharter_private.read_signing_guest_start(
        f.company_id, f.args->>'origin', (f.args->>'proofKeyGeneration')::bigint, f.flow_id), 'restored start');
    else
      perform signing_pending_logout_fixture.assert_result(exists (
        select 1 from opencharter_private.signing_guest_challenges as h
        where (h.company_id, h.id) = (f.company_id, (f.args->>'challenge')::uuid) and h.revoked_at is null
      ), 'restored current challenge');
    end if;
    perform signing_pending_logout_fixture.deny(f, operation, locked->'proofCheck' || '{"verified":true}');
  end loop;

  select * into strict f from signing_pending_logout_fixture.targets where name = 'initial';
  execute pg_temp.code_dispatch_call(f.args);
end;
\$pending_rollback\$;
rollback;
SQL
then
  sed -nE 's/^(psql:<stdin>:[0-9]+: )?ERROR:  ([A-Z0-9]{5}): .*$/Pending logout rollback probe SQLSTATE \2/p;
    s/^(psql:<stdin>:[0-9]+: )?ERROR:  P0001: (Pending guest logout race failed at [a-z ]+)$/\2/p' \
    "$work/pending-logout-rollback.out" >&2
  fail 'Pending logout rollback and exact binding checks failed.'
fi

# Logout wins over a waiting verification for the same initial generation.
start_writer pending_code_exit "
select signing_pending_logout_fixture.accept(t, gen_random_uuid()) from signing_pending_logout_fixture.targets as t
where t.name = 'initial';" 'The first code logout could not stage the exact revocation.'

sql pending_code_verify 3>&- >/dev/null 2>&1 <<SQL &
begin;
$pending_rotation_helpers
do \$pending_code_verify\$
declare
  f signing_pending_logout_fixture.targets;
  detail text;
  hint text;
begin
  select * into strict f from signing_pending_logout_fixture.targets where name = 'initial';
  begin
    perform pg_temp.code_rotation_prepare(f.args, f.hint, 'verify', gen_random_uuid(), null);
    raise exception 'Verification reused a revoked pending generation';
  exception when check_violation then
    get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
    perform signing_pending_logout_fixture.assert_result(
      (sqlerrm, detail, hint) = ('Invalid signing code entry transition', '', ''), 'waiting verification denial');
  end;
end;
\$pending_code_verify\$;
rollback;
SQL
contender_pid=$!
wait_for_blocker pending_code_verify pending_code_exit 'Verification did not wait behind pending code logout.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'Pending code logout did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'Waiting verification reused the revoked challenge.'
contender_pid=''

# Confirm the live T174 control above really lost eligibility on revocation.
# Recovery of a different, already committed attempt is exercised below.
if ! sql pending_dispatch_fence >/dev/null 2>&1 <<SQL
$pending_dispatch_helpers
select pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(t.args), '23514',
  'pending logout fences new T174 admission', 'Invalid signing code dispatch')
from signing_pending_logout_fixture.targets as t where t.name = 'initial';
SQL
then
  fail 'The committed initial logout did not deny the exact new dispatch.'
fi

# A T195 admission wins in the opposite order and consumes the generation.
start_writer pending_verify_wins "
$pending_rotation_helpers
do \$verify_claim\$
declare
  f signing_pending_logout_fixture.targets;
  operation uuid := gen_random_uuid();
  locked jsonb;
  claim jsonb;
begin
  select * into strict f from signing_pending_logout_fixture.targets where name = 'verify-first';
  locked := pg_temp.code_rotation_prepare(f.args, f.hint, 'verify', operation, null);
  claim := pg_temp.code_rotation_finish(f.args, f.hint, 'verify', operation, null,
    locked->'proofCheck' || '{\"verified\":true}'::jsonb, null);
  perform signing_pending_logout_fixture.assert_result(claim->>'generation' = '2', 'exact verification admission');
end;
\$verify_claim\$;" 'The verification admission did not lock its source.'

sql pending_verify_logout 3>&- >/dev/null 2>&1 <<'SQL' &
begin;
select signing_pending_logout_fixture.deny(t, gen_random_uuid()) from signing_pending_logout_fixture.targets as t
where t.name = 'verify-first';
rollback;
SQL
contender_pid=$!
wait_for_blocker pending_verify_logout pending_verify_wins 'Pending logout did not wait behind verification admission.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The verification admission did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting logout reused an admitted verification generation.'
contender_pid=''

if ! sql pending_code_families >"$work/pending-code-families.out" 2>&1 <<SQL
\set VERBOSITY verbose
$pending_dispatch_helpers
$pending_rotation_helpers
begin;
do \$pending_expired_challenge\$
declare
  target signing_pending_logout_fixture.targets;
  challenge uuid;
  expiry timestamptz := date_trunc('milliseconds', clock_timestamp() + interval '250 milliseconds');
  expiry_ms bigint := (extract(epoch from expiry) * 1000)::bigint;
  frozen jsonb;
  phase text := 'age synthetic challenge';
begin
  select * into strict target from signing_pending_logout_fixture.targets where name = 'expired';
  challenge := (target.args->>'challenge')::uuid;

  -- Use the same rollback-only aging as the T183 fixture. T163's normal
  -- challenge lasts ten minutes. Restore the history guards before logout.
  alter table opencharter_private.signing_guest_challenges disable trigger signing_guest_challenges_guard;
  update opencharter_private.signing_guest_challenges as h set expires_at = expiry
  where (h.company_id, h.id) = (target.company_id, challenge)
    and h.issued_at < expiry and expiry < h.expires_at and h.consumed_at is null and h.revoked_at is null;
  perform signing_pending_logout_fixture.assert_result(found, 'aged only the exact unused synthetic challenge');
  alter table opencharter_private.signing_guest_challenges enable trigger signing_guest_challenges_guard;

  alter table opencharter_private.signing_guest_code_flows disable trigger signing_guest_code_flows_keep_history;
  update opencharter_private.signing_guest_code_flows as f set source_expires_at_ms = expiry_ms
  where (f.company_id, f.flow_id, f.challenge_id) = (target.company_id, target.flow_id, challenge)
    and expiry_ms < f.source_expires_at_ms;
  perform signing_pending_logout_fixture.assert_result(found, 'aged only the exact retained source deadline');
  alter table opencharter_private.signing_guest_code_flows enable always trigger signing_guest_code_flows_keep_history;

  phase := 'resolve aged code projection';
  target.hint := opencharter_private.read_initial_signing_code_entry(
    target.company_id, target.args->>'origin', (target.args->>'proofKeyGeneration')::bigint, target.flow_id);
  frozen := signing_pending_logout_fixture.history(target);
  perform pg_sleep_until(expiry);
  perform signing_pending_logout_fixture.assert_result(clock_timestamp() >= expiry
    and floor(extract(epoch from clock_timestamp()) * 1000)::bigint < (target.hint #>> '{current,context,expiresAt}')::bigint,
    'elapsed challenge with live logout bundle');
  phase := 'retire expired challenge';
  perform signing_pending_logout_fixture.accept(target, gen_random_uuid());
  perform signing_pending_logout_fixture.assert_result(signing_pending_logout_fixture.history(target) = frozen and exists (
    select 1 from opencharter_private.signing_guest_challenges as h
    where (h.company_id, h.id) = (target.company_id, challenge)
      and h.revoked_at is not null and h.consumed_at is null
  ), 'expired challenge logout preserves earlier records');
exception when check_violation then
  raise exception 'Pending code logout denied at % for expired', phase using errcode = 'OC215';
end;
\$pending_expired_challenge\$;
rollback;

begin;
do \$pending_code_families\$
declare
  f signing_pending_logout_fixture.targets;
  changed signing_pending_logout_fixture.targets;
  frozen jsonb;
  marker record;
  command_name text;
  num_failures integer;
  phase text := 'load challenge state';
  fixture_name text := 'exhausted';
  locked jsonb;
  operation uuid;
begin
  for f in select * from signing_pending_logout_fixture.targets
    where name in ('rotated', 'retry', 'exhausted') order by name
  loop
    fixture_name := f.name;
    phase := 'load challenge state';
    frozen := signing_pending_logout_fixture.history(f);
    changed := f;
    changed.args := f.args || '{"challenge":null}'::jsonb;
    perform signing_pending_logout_fixture.deny(changed, gen_random_uuid());
    if f.name in ('rotated', 'retry') then
      changed := f;
      changed.hint := f.prior_hint;
      perform signing_pending_logout_fixture.deny(changed, gen_random_uuid());
      perform signing_pending_logout_fixture.assert_result(
        (f.hint #>> '{current,context,generation}')::bigint > (f.prior_hint #>> '{current,context,generation}')::bigint,
        'new proof generation');
    end if;

    select h.failed_attempts into strict num_failures from opencharter_private.signing_guest_challenges as h
    where (h.company_id, h.id) = (f.company_id, (f.args->>'challenge')::uuid);
    perform signing_pending_logout_fixture.assert_result(
      case f.name when 'exhausted' then num_failures = 5 when 'retry' then num_failures = 1 else num_failures = 0 end,
      'exact challenge attempts before logout');
    phase := 'locked pending projection';
    operation := gen_random_uuid();
    locked := signing_pending_logout_fixture.prepare(f, operation);
    perform signing_pending_logout_fixture.assert_result(locked->'entry' = f.hint, 'family proof projection');
    phase := 'apply pending revocation';
    perform signing_pending_logout_fixture.assert_result(signing_pending_logout_fixture.finish(
      f, operation, locked->'proofCheck' || '{"verified":true}'::jsonb) = '{"status":"revoked"}'::jsonb,
      'family revocation result');
    phase := 'compare immutable records';
    perform signing_pending_logout_fixture.assert_result(signing_pending_logout_fixture.history(f) = frozen and exists (
      select 1
      from opencharter_private.signing_guest_challenges as h
      join opencharter_private.signing_guest_code_flows as g
        on (g.company_id, g.challenge_id) = (h.company_id, h.id)
      join opencharter_private.signing_code_entry_current as c on (c.company_id, c.flow_id) = (g.company_id, g.flow_id)
      where (g.company_id, g.flow_id) = (f.company_id, f.flow_id)
        and h.revoked_at is not null and h.consumed_at is null and c.retired_at is not null and c.pending is null
    ), 'exact revocation preserves all recorded history');
    phase := 'deny successors';
    perform signing_pending_logout_fixture.deny(f, gen_random_uuid());
    foreach command_name in array array['verify', 'resend', 'continue'] loop
      begin
        perform pg_temp.code_rotation_prepare(f.args, f.hint, command_name, gen_random_uuid(),
          case when command_name = 'continue' then 10 end);
        raise exception 'A pending successor reused a revoked challenge';
      exception when check_violation then null;
      end;
    end loop;
    if f.name = 'rotated' then
      phase := 'recover historical dispatch';
      execute pg_temp.code_dispatch_call(f.args, true) into strict marker;
      perform signing_pending_logout_fixture.assert_result(marker.attempted_at is not null, 'historical attempt recovery');
    end if;
  end loop;

  fixture_name := 'verified';
  phase := 'retain verified session';
  select * into strict f from signing_pending_logout_fixture.targets where name = 'verified';
  frozen := signing_pending_logout_fixture.history(f);
  perform signing_pending_logout_fixture.deny(f, gen_random_uuid());
  perform signing_pending_logout_fixture.assert_result(signing_pending_logout_fixture.history(f) = frozen and exists (
    select 1 from opencharter_private.signing_guest_sessions as s
    where (s.company_id, s.challenge_id) = (f.company_id, (f.args->>'challenge')::uuid)
      and s.revoked_at is null
  ), 'verified session remains active');
exception when check_violation then
  raise exception 'Pending code logout denied at % for %', phase, fixture_name using errcode = 'OC215';
end;
\$pending_code_families\$;
commit;
SQL
then
  sed -nE 's/^(psql:<stdin>:[0-9]+: )?ERROR:  P0001: (Pending guest logout race failed at [a-z ]+)$/\2/p;
    t;
    s/^(psql:<stdin>:[0-9]+: )?ERROR:  OC215: (Pending code logout denied at [a-z ]+ for (exhausted|expired|retry|rotated|verified))$/\2/p;
    t;
    s/^(psql:<stdin>:[0-9]+: )?ERROR:  ([A-Z0-9]{5}): .*$/Pending code family probe SQLSTATE \2/p' \
    "$work/pending-code-families.out" >&2
  fail 'Pending code logout did not preserve exact authority or historical records.'
fi

# Redemption holds the exact start and converts it. The waiting null
# challenge request only rechecks the unassigned stage.
start_writer pending_redeem_first "
$pending_first_code_helpers
do \$redeem_first\$
declare
  f signing_pending_logout_fixture.targets;
  args jsonb;
  prepared jsonb;
  issued jsonb;
begin
  select * into strict f from signing_pending_logout_fixture.targets where name = 'redeem-first';
  args := pg_temp.first_code_input(f.company_id, f.args->>'verifier', f.flow_id);
  prepared := pg_temp.first_code_prepare(args);
  issued := pg_temp.first_code_issue(args, prepared);
  perform pg_temp.first_code_finish(args, prepared, pg_temp.first_code_bundle(args, issued));
end;
\$redeem_first\$;" 'The competing redemption could not stage the actual T163 assignment.'

sql pending_redeem_logout 3>&- >/dev/null 2>&1 <<'SQL' &
begin;
select signing_pending_logout_fixture.deny(t, gen_random_uuid()) from signing_pending_logout_fixture.targets as t
where t.name = 'redeem-first';
select signing_pending_logout_fixture.assert_result(exists (
  select 1 from signing_pending_logout_fixture.targets as t
  join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id)
  join opencharter_private.signing_guest_challenges as h on (h.company_id, h.id) = (f.company_id, f.challenge_id)
  where t.name = 'redeem-first' and h.revoked_at is null
), 'conversion kept the assigned challenge');
rollback;
SQL
contender_pid=$!
wait_for_blocker pending_redeem_logout pending_redeem_first 'Pending logout did not wait behind redemption.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The original redemption did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The stale logout fell through to the assigned flow.'
contender_pid=''

start_writer pending_start_exit "
select signing_pending_logout_fixture.accept(t, gen_random_uuid()) from signing_pending_logout_fixture.targets as t
where t.name = 'exit-first';" 'The unassigned viewer logout did not prepare and retire its start.'

sql pending_start_redeem 3>&- >/dev/null 2>&1 <<SQL &
begin;
$pending_first_code_helpers
do \$pending_start_redeem\$
declare
  f signing_pending_logout_fixture.targets;
  args jsonb;
  detail text;
  hint text;
begin
  select * into strict f from signing_pending_logout_fixture.targets where name = 'exit-first';
  args := pg_temp.first_code_input(f.company_id, f.args->>'verifier', f.flow_id);
  perform signing_pending_logout_fixture.assert_result(args is not null, 'provisional pending start for redemption');
  begin
    perform pg_temp.first_code_prepare(args);
    raise exception 'Redemption reused a retired pending start';
  exception when check_violation then
    get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
    perform signing_pending_logout_fixture.assert_result(
      (sqlerrm, detail, hint) = ('Invalid signing first code', '', ''), 'waiting redemption denial');
  end;
end;
\$pending_start_redeem\$;
rollback;
SQL
contender_pid=$!
wait_for_blocker pending_start_redeem pending_start_exit 'Redemption did not wait behind pending start logout.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The viewer start logout did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'Waiting redemption did not observe committed pending start logout.'
contender_pid=''

# Wait out an independently supplied workload deadline while the company
# lock is held. The unchanged start can still be checked with live authority.
start_writer pending_expiry_locker "
select c.id is not null from public.companies as c
join signing_pending_logout_fixture.targets as t on t.company_id = c.id
where t.name = 'independent-start' for update of c;" 'The expiry control did not lock its company.'

sql pending_expiry_waiter 3>&- >/dev/null 2>&1 <<'SQL' &
begin;
do $pending_expiry$
declare
  f signing_pending_logout_fixture.targets;
  deadline bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 1200;
begin
  select * into strict f from signing_pending_logout_fixture.targets where name = 'independent-start';
  perform signing_pending_logout_fixture.deny(f, gen_random_uuid(), null, deadline);
  perform signing_pending_logout_fixture.assert_result(
    floor(extract(epoch from clock_timestamp()) * 1000)::bigint >= deadline, 'expired during observed lock wait');
  perform signing_pending_logout_fixture.accept(f, gen_random_uuid());
end;
$pending_expiry$;
rollback;
SQL
contender_pid=$!
wait_for_blocker pending_expiry_waiter pending_expiry_locker 'Pending start logout did not wait on the company lock.'
printf '%s\n' 'select pg_sleep(1.5);' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The pending start expiry blocker did not release.'
writer_pid=''
wait "$contender_pid" || fail 'Pending logout did not check the deadline after waiting.'
contender_pid=''

if ! sql pending_logout_final_state >/dev/null 2>&1 <<'SQL'
begin;
select signing_pending_logout_fixture.accept(t, gen_random_uuid()) from signing_pending_logout_fixture.targets as t
where t.name = 'signer-exit';
commit;

select signing_pending_logout_fixture.assert_result(
  not exists (select 1 from opencharter_private.signing_guest_start_logout_pending)
  and not exists (
    select 1 from signing_pending_logout_fixture.targets as t
    join opencharter_private.signing_guest_starts as s using (company_id, flow_id)
    where t.name in ('redeem-first', 'exit-first', 'signer-exit')
  )
  and exists (
    select 1 from signing_pending_logout_fixture.targets as t
    join opencharter_private.signing_guest_starts as s using (company_id, flow_id)
    where t.name = 'independent-start'
  ), 'committed starts and independent rollback');
SQL
then
  fail 'The pending start exit changed an independent flow or left a preparation.'
fi

echo 'Pending signing logout passed rollback, both guest families and proof stages, preserved records, late expiry, and competing redemption and verification.'
