# Sourced after the synthetic redemption fixture has committed both dispatches.
redemption_company="(select c.id from public.companies as c where c.name = 'Fictional redemption signer')"
redemption_invitation="(v.company_id, v.verifier) = ($redemption_company, repeat('a', 42) || 'A')"
short_redemption_flow=d1600000-0000-4000-8000-000000000001

start_redemption_waiter() {
  local session=$1 flow_filter=$2
  sql "$session" 3>&- >/dev/null 2>&1 <<SQL &
begin;
do \$redemption\$
declare
  invitation opencharter_private.signing_guest_invitations;
  flow_id uuid;
  message text;
  detail text;
  hint text;
begin
  select v.* into strict invitation from opencharter_private.signing_guest_invitations as v
  where $redemption_invitation and v.revoked_at is null;
  select s.flow_id into strict flow_id from opencharter_private.signing_guest_starts as s
  where s.company_id = invitation.company_id and s.family = 'signer' and $flow_filter;

  begin
    perform 1 from opencharter_private.lock_initial_signing_guest_redemption(
      invitation.company_id, invitation.company_id, invitation.envelope_id, invitation.review_revision_id,
      invitation.assignment_id, 'sign', null, (extract(epoch from invitation.expires_at) * 1000)::bigint,
      invitation.verifier, 1, 'https://signing.example.test', 'signer', flow_id, 7, 1, 1
    );
    raise exception 'Waiting redemption unexpectedly succeeded';
  exception when check_violation then
    get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
    if (message, detail, hint) is distinct from ('Invalid signing guest redemption', '', '') then
      raise exception 'Waiting redemption exposed unexpected diagnostics';
    end if;
  end;
end;
\$redemption\$;
rollback;
SQL
  contender_pid=$!
}

# Commit the short start before locking only its row in a new transaction.
# Give the observer time to prove the start is still live after the wait begins.
start_writer redemption_flow_holder "
with sampled as (
  select floor(extract(epoch from clock_timestamp()) * 1000)::bigint as current_ms
)
insert into opencharter_private.signing_guest_starts (
  company_id, flow_id, origin, family, key_generation, binding_generation, command_generation,
  started_at_ms, expires_at_ms, cookie_verifier, tab_verifier, redeem_verifier, continue_verifier, logout_verifier
)
select $redemption_company, '$short_redemption_flow', 'https://signing.example.test', 'signer', 7, 1, 1,
  current_ms - 885000, current_ms + 15000, rpad('20', 43, 'A'), rpad('21', 43, 'A'),
  rpad('22', 43, 'A'), rpad('23', 43, 'A'), rpad('24', 43, 'A')
from sampled;
commit;
begin;
select s.expires_at_ms as race_expires_at_ms from opencharter_private.signing_guest_starts as s
where (s.company_id, s.flow_id) = ($redemption_company, '$short_redemption_flow')
for update of s
\gset" 'The expiry fixture did not lock the committed start.'

start_redemption_waiter redemption_expiry_waiter "s.flow_id = '$short_redemption_flow'"
wait_for_blocker redemption_expiry_waiter redemption_flow_holder 'Redemption did not wait for the locked start.'
flow_live=$(sql redemption_observer 3>&- 2>/dev/null <<SQL
select floor(extract(epoch from clock_timestamp()) * 1000) < s.expires_at_ms
from opencharter_private.signing_guest_starts as s
where (s.company_id, s.flow_id) = ($redemption_company, '$short_redemption_flow');
SQL
) || fail 'Could not observe the start deadline during the redemption wait.'
[[ "$flow_live" == t ]] || fail 'The start was already expired when the redemption wait was observed.'

printf '%s\n' "select pg_sleep_until(to_timestamp((:'race_expires_at_ms'::bigint + 1)::double precision / 1000));" \
  'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The flow holder did not release the start after its deadline.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting redemption did not reject the newly expired start.'
contender_pid=''
echo 'Guest redemption rejected a start that expired during the observed flow lock wait.'

# Hold only the invitation, then revoke it while redemption waits on that row.
start_writer redemption_revoker "
select true as invitation_locked from opencharter_private.signing_guest_invitations as v
where $redemption_invitation and v.revoked_at is null for update of v
\gset" 'The revocation fixture did not lock its invitation.'

start_redemption_waiter redemption_revocation_waiter "s.flow_id <> '$short_redemption_flow'"
wait_for_blocker redemption_revocation_waiter redemption_revoker 'Redemption did not wait for the locked invitation.'

# The waiter already holds the assignment. KEY SHARE must succeed and SHARE
# must conflict, distinguishing NO KEY UPDATE from both UPDATE and SHARE.
if ! sql redemption_assignment_probe 3>&- >/dev/null 2>&1 <<SQL
do \$assignment\$
declare
  invitation opencharter_private.signing_guest_invitations;
begin
  select v.* into strict invitation from opencharter_private.signing_guest_invitations as v
  where $redemption_invitation;
  perform 1 from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id) =
    (invitation.company_id, invitation.envelope_id, invitation.review_revision_id, invitation.assignment_id)
  for key share of a nowait;
  if not found then
    raise exception 'Missing exact fixture assignment';
  end if;

  begin
    perform 1 from opencharter_private.signing_envelope_recipients as a
    where (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id) =
      (invitation.company_id, invitation.envelope_id, invitation.review_revision_id, invitation.assignment_id)
    for share of a nowait;
    raise exception 'Assignment SHARE did not conflict with redemption';
  exception when lock_not_available then null;
  end;
end;
\$assignment\$;
SQL
then
  fail 'Redemption did not hold the exact assignment FOR NO KEY UPDATE before the invitation.'
fi

printf '%s\n' "update opencharter_private.signing_guest_invitations as v
set revoked_at = clock_timestamp() where $redemption_invitation;" 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The invitation revocation did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting redemption did not reject the committed revocation.'
contender_pid=''

revoked=$(sql redemption_observer 2>/dev/null <<SQL
select v.revoked_at is not null from opencharter_private.signing_guest_invitations as v
where $redemption_invitation;
SQL
) || fail 'Could not observe the committed revocation.'
[[ "$revoked" == t ]] || fail 'The invitation revocation was absent after commit.'
echo 'Guest redemption held the exact assignment before the invitation and rejected revocation committed during the wait.'
