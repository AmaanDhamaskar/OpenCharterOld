# Block on the exact T42 meter row after the T195 credential locks.
prepare_helpers=$(sed '/^begin;$/,$d' supabase/tests/isolated/signing_code_verification_prepare.sql)
prepare_load=$(entry_read_context prepare-racing)
prepare_load=${prepare_load/t183entry-prepare-racing/t195entry-prepare-racing}

sql prepare_meter_seed >/dev/null 2>&1 <<'SQL' || fail 'Could not seed the isolated verification budget.'
do $seed$
declare
  admitted text;
begin
  select opencharter_private.meter_signing_guest_limit(
    v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id, 'check_verification'
  ) into strict admitted
  from opencharter_private.signing_guest_invitations as v
  where v.verifier = rpad('t195entry-prepare-racing', 43, 'A');
  if admitted is distinct from 'allowed' then
    raise exception 'Invalid verification race fixture budget';
  end if;
end;
$seed$;
SQL

start_writer verify_prepare_budget_holder "
select 1 from opencharter_private.signing_guest_limits as m
join opencharter_private.signing_guest_invitations as v using (company_id, envelope_id, review_revision_id, assignment_id)
where v.verifier = rpad('t195entry-prepare-racing', 43, 'A') and m.budget = 'failure'
for no key update of m;" 'The verification fixture did not acquire its budget lock.'

verification_prepare_waiter() {
  sql verify_prepare_expiry 3>&- >/dev/null 2>&1 <<SQL
begin;
$rotation_helpers
$verification_helpers
$prepare_helpers
create temp table prepare_race_context (args jsonb, hint jsonb, claim jsonb);
do \$admit_race\$
declare
  entry record;
  projection jsonb;
  args jsonb;
  claim jsonb;
begin
$prepare_load
  args := jsonb_build_object('company', entry.company_id, 'origin', entry.origin,
    'proofKeyGeneration', entry.key_generation, 'flow', entry.flow_id, 'keyVersion', entry.key_version,
    'principal', entry.service_principal_id, 'purpose', entry.purpose, 'challenge', entry.challenge_id);
  claim := pg_temp.verification_admission_finish(args, projection, gen_random_uuid());
  insert into pg_temp.prepare_race_context values (args, projection || '{"retained":null}'::jsonb, claim);
end;
\$admit_race\$;
commit;

begin;
do \$shorten_challenge\$
declare
  f record;
  deadline timestamptz := date_trunc('milliseconds', clock_timestamp()) + interval '6 seconds';
  deadline_ms bigint := floor(extract(epoch from deadline) * 1000)::bigint;
begin
  select * into strict f from pg_temp.prepare_race_context;
  if deadline_ms + 6000 >= (f.claim->>'expiresAt')::bigint then
    raise exception 'Verification race requires a longer independent admission';
  end if;
  -- Isolate challenge expiry from the original admission deadline.
  alter table opencharter_private.signing_guest_challenges disable trigger signing_guest_challenges_guard;
  update opencharter_private.signing_guest_challenges as h set expires_at = deadline
  where (h.company_id, h.id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid)
    and h.expires_at > deadline;
  if not found then raise exception 'Verification race fixture challenge is unavailable'; end if;
  alter table opencharter_private.signing_guest_challenges enable trigger signing_guest_challenges_guard;
  alter table opencharter_private.signing_guest_code_flows disable trigger signing_guest_code_flows_keep_history;
  update opencharter_private.signing_guest_code_flows as g
  set source_expires_at_ms = least(g.source_expires_at_ms, deadline_ms)
  where (g.company_id, g.flow_id) = ((f.args->>'company')::uuid, (f.args->>'flow')::uuid);
  alter table opencharter_private.signing_guest_code_flows enable always trigger signing_guest_code_flows_keep_history;
  update pg_temp.prepare_race_context as c
  set hint = jsonb_set(c.hint, '{current,context,challenge,expiresAt}', to_jsonb(deadline_ms));
end;
\$shorten_challenge\$;
commit;

begin;
do \$blocked_prepare\$
declare
  f record;
  message text;
  detail text;
  hint text;
begin
  select * into strict f from pg_temp.prepare_race_context;
  if floor(extract(epoch from clock_timestamp()) * 1000) >= (f.hint #>> '{current,context,challenge,expiresAt}')::bigint then
    raise exception 'Verification race started with a stale challenge';
  end if;
  begin
    perform pg_temp.verification_prepare(f.args, f.hint, f.claim);
    raise exception 'Verification prepare accepted an expired challenge';
  exception when check_violation then
    get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
    if (message, detail, hint) is distinct from ('Invalid signing code verification prepare', '', '') then
      raise exception 'Verification prepare did not return fixed diagnostics';
    end if;
  end;
  if not exists (
    select 1 from opencharter_private.signing_code_verification_admissions as a
    join opencharter_private.signing_code_entry_current as c using (company_id, flow_id, generation)
    join opencharter_private.signing_guest_challenges as h on (h.company_id, h.id) = (a.company_id, a.challenge_id)
    join opencharter_private.signing_guest_invitations as v
      on (v.company_id, v.verifier) = (h.company_id, h.invitation_verifier)
    join opencharter_private.signing_guest_limits as m
      on (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id) =
        (v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id)
    where (a.company_id, a.operation_id) = ((f.args->>'company')::uuid, (f.claim->>'operationId')::uuid)
      and c.retired_at is not null and c.pending is null and h.failed_attempts = 0 and h.consumed_at is null
      and h.expires_at <= clock_timestamp()
      and a.expires_at_ms > floor(extract(epoch from clock_timestamp()) * 1000)
      and m.budget = 'failure' and cardinality(m.event_ids) = 0
  ) or exists (
    select 1 from opencharter_private.signing_guest_code_receipts as r
    where (r.company_id, r.operation_id) = ((f.args->>'company')::uuid, (f.claim->>'operationId')::uuid)
  ) or exists (
    select 1 from opencharter_private.signing_guest_sessions as s
    where (s.company_id, s.challenge_id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid)
  ) or exists (
    select 1 from opencharter_private.signing_code_verification_preparations as p
    where (p.company_id, p.operation_id) = ((f.args->>'company')::uuid, (f.claim->>'operationId')::uuid)
  ) then
    raise exception 'Verification race did not preserve the consumed admission without effects';
  end if;
end;
\$blocked_prepare\$;
rollback;
SQL
}

verification_prepare_waiter &
contender_pid=$!
wait_for_blocker verify_prepare_expiry verify_prepare_budget_holder 'Verification prepare did not wait on its T42 budget.'
printf '%s\n' 'select pg_sleep(6);' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The verification budget holder did not roll back.'
writer_pid=''
wait "$contender_pid" || fail 'Verification prepare did not reject challenge expiry after the budget wait.'
contender_pid=''

echo 'Verification prepare rechecked challenge expiry after the exact assignment budget wait.'
