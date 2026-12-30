-- SPDX-License-Identifier: AGPL-3.0-or-later
\set VERBOSITY verbose
begin;
do $committed$
declare
  signer signing_receipt_fixture.cases;
  viewer signing_receipt_fixture.cases;
  rolled signing_receipt_fixture.cases;
begin
  select * into strict signer from signing_receipt_fixture.cases where label = 'recovery-signing';
  select * into strict viewer from signing_receipt_fixture.cases where label = 'recovery-viewer';
  select * into strict rolled from signing_receipt_fixture.cases where label = 'recovery-rollback';
  if not exists (
    select 1 from opencharter_private.signing_guest_code_receipts as r
    join opencharter_private.signing_code_verification_finishes as f using (company_id, operation_id)
    join opencharter_private.signing_verified_guest_flows as v using (company_id, operation_id)
    join opencharter_private.signing_guest_sessions as s
      on (v.company_id, v.session_id) = (s.company_id, s.id)
    join opencharter_private.signing_events as e
      on (f.company_id, f.envelope_id, f.event_sequence, f.evidence_id) =
        (e.company_id, e.envelope_id, e.sequence, e.evidence_id)
    where (r.company_id, r.operation_id, r.guest_login, r.outcome) =
      (signer.company_id, signer.operation_id, signer.guest_login, 'session_created')
      and s.revoked_at is null and e.event_type = 'verified'
  ) or not exists (
    select 1 from opencharter_private.signing_guest_code_receipts as r
    join opencharter_private.signing_code_verification_finishes as f using (company_id, operation_id)
    join opencharter_private.signing_guest_challenges as h on (r.company_id, r.challenge_id) = (h.company_id, h.id)
    join opencharter_private.signing_guest_limits as m
      on (r.company_id, r.envelope_id, r.review_revision_id, r.assignment_id) =
        (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id)
    where (r.company_id, r.operation_id, r.guest_login, r.outcome) =
      (viewer.company_id, viewer.operation_id, viewer.guest_login, 'metered_denial')
      and h.failed_attempts = 5 and h.consumed_at is null
      and m.budget = 'failure' and cardinality(m.event_ids) = 5 and m.event_ids[5] = viewer.operation_id
  ) or exists (
    select 1 from opencharter_private.signing_guest_code_receipts
    where (company_id, operation_id) = (rolled.company_id, rolled.operation_id)
  ) or exists (select 1 from signing_receipt_recovery.read_context) then
    raise exception 'Receipt recovery fixtures require a single committed result and no residual context';
  end if;

  update opencharter_private.signing_guest_sessions as s set revoked_at = clock_timestamp()
  from opencharter_private.signing_verified_guest_flows as v
  where (v.company_id, v.operation_id) = (signer.company_id, signer.operation_id)
    and (s.company_id, s.id) = (v.company_id, v.session_id);
  if not found then raise exception 'Fixture must revoke the exact committed session'; end if;

  update opencharter_private.signing_guest_limits as m
  set event_times = array_fill(clock_timestamp() - interval '31 minutes', array[cardinality(m.event_ids)])
  where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
    (viewer.company_id, viewer.envelope_id, viewer.review_revision_id, viewer.assignment_id, 'failure');
  if not found then raise exception 'Fixture must age the exact metered budget'; end if;

  update opencharter_private.signing_guest_challenges as h set revoked_at = clock_timestamp()
  where (h.company_id, h.id) = (viewer.company_id, viewer.challenge_id);
  if not found then raise exception 'Fixture must revoke the exact fifth-failure challenge'; end if;

  insert into opencharter_private.signing_guest_challenges
    (company_id, id, invitation_verifier, verifier, expires_at)
  select h.company_id, gen_random_uuid(), h.invitation_verifier,
    rpad('t213-replacement', 43, 'A'), least(h.expires_at, date_trunc('milliseconds', clock_timestamp()) + interval '1 minute')
  from opencharter_private.signing_guest_challenges as h
  where (h.company_id, h.id) = (viewer.company_id, viewer.challenge_id);
  if not found then raise exception 'Fixture must issue a different challenge'; end if;
end;
$committed$;
commit;

select encode(uuid_send(replacement.id), 'hex') as replacement
from signing_receipt_fixture.cases as f
join opencharter_private.signing_guest_challenges as original
  on (original.company_id, original.id) = (f.company_id, f.challenge_id)
join opencharter_private.signing_guest_challenges as replacement
  on (replacement.company_id, replacement.invitation_verifier) = (original.company_id, original.invitation_verifier)
  and replacement.id <> original.id
where f.label = 'recovery-viewer' \gset

create function pg_temp.recovery_effects()
returns jsonb language sql stable set search_path = pg_catalog, pg_temp
as $effects$
  select jsonb_agg(jsonb_build_array(
    (select jsonb_agg(to_jsonb(r) order by r.operation_id)
      from opencharter_private.signing_guest_code_receipts as r
      where (r.company_id, r.envelope_id) = (f.company_id, f.envelope_id)),
    (select jsonb_agg(to_jsonb(h) order by h.id)
      from opencharter_private.signing_guest_challenges as h
      join opencharter_private.signing_guest_invitations as i
        on (h.company_id, h.invitation_verifier) = (i.company_id, i.verifier)
      where (i.company_id, i.envelope_id) = (f.company_id, f.envelope_id)),
    (select jsonb_agg(to_jsonb(s) order by s.id)
      from opencharter_private.signing_guest_sessions as s
      where (s.company_id, s.challenge_id) = (f.company_id, f.challenge_id)),
    (select jsonb_agg(to_jsonb(m) order by m.budget)
      from opencharter_private.signing_guest_limits as m
      where (m.company_id, m.envelope_id) = (f.company_id, f.envelope_id)),
    (select jsonb_agg(to_jsonb(e) order by e.sequence)
      from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id) = (f.company_id, f.envelope_id)),
    (select jsonb_agg(to_jsonb(x) order by x.operation_id)
      from opencharter_private.signing_code_verification_finishes as x
      where (x.company_id, x.envelope_id) = (f.company_id, f.envelope_id))
  ) order by f.label)
  from signing_receipt_fixture.cases as f;
$effects$;

begin;
create temporary table receipt_before on commit drop as select pg_temp.recovery_effects() as state;
set local session authorization oc_receipt_guest_sign;
select signing_receipt_recovery.recover_sign(decode(:'sign_frame', 'hex')) = 'session_created' as exact \gset
\if :exact
\else
select 1 / 0;
\endif
select signing_receipt_recovery.recover_view(decode(:'sign_frame', 'hex')) is null
  and signing_receipt_recovery.recover_sign(decode(:'view_frame', 'hex')) is null as crossed \gset
\if :crossed
\else
select 1 / 0;
\endif
reset session authorization;

set local session authorization oc_receipt_guest_view;
select signing_receipt_recovery.recover_view(decode(:'view_frame', 'hex')) = 'metered_denial'
  and signing_receipt_recovery.recover_view(decode(:'rollback_frame', 'hex')) is null as exact \gset
\if :exact
\else
select 1 / 0;
\endif
select signing_receipt_recovery.recover_view(
  substring(decode(:'view_frame', 'hex') from 1 for 48) || decode(:'replacement', 'hex')
    || substring(decode(:'view_frame', 'hex') from 65)
) is null as replaced \gset
\if :replaced
\else
select 1 / 0;
\endif

-- Cross each selector separately, including an operation UUID that is
-- absent. Re-run the exact command in the same physical transaction.
with pinned as (select decode(:'view_frame', 'hex') as frame)
select bool_and(signing_receipt_recovery.recover_view(set_byte(frame, pos, get_byte(frame, pos) # 255)) is null)
  as crossed
from pinned cross join unnest(array[0, 16, 32, 48, 64]) as offsets(pos) \gset
\if :crossed
\else
select 1 / 0;
\endif
select signing_receipt_recovery.recover_view(decode(:'view_frame', 'hex')) = 'metered_denial' as clean \gset
\if :clean
\else
select 1 / 0;
\endif
reset session authorization;

do $unchanged$
begin
  if exists (select 1 from signing_receipt_recovery.read_context)
    or pg_temp.recovery_effects() is distinct from (select state from pg_temp.receipt_before)
  then
    raise exception 'Read-only recovery changed a protected effect or left context';
  end if;
end;
$unchanged$;
commit;

-- The authenticated login is independently significant even with an exact
-- receipt and an installer binding to the same tenant. Roll back the test
-- configuration change together with its probe.
begin;
update signing_receipt_recovery.workload as w set company_id = (
  select company_id from signing_receipt_fixture.cases where label = 'recovery-signing'
) where w.guest_login = 'oc_receipt_guest_view';
set local session authorization oc_receipt_guest_view;
select signing_receipt_recovery.recover_sign(decode(:'sign_frame', 'hex')) is null as crossed_login \gset
\if :crossed_login
\else
select 1 / 0;
\endif
rollback;

-- An untrusted caller cannot supply an attempt or a command after the fixed
-- frame. An unavailable profile uses the same bounded diagnostic.
begin isolation level repeatable read;
set local session authorization oc_receipt_guest_view;
\set ON_ERROR_STOP off
select signing_receipt_recovery.recover_view(decode(:'view_frame', 'hex'));
\set profile_state :SQLSTATE
\set profile_error :LAST_ERROR_MESSAGE
\set ON_ERROR_STOP on
rollback;

set session authorization oc_receipt_guest_view;
\set ON_ERROR_STOP off
select signing_receipt_recovery.recover_view(decode(:'view_frame' || repeat('00', 16), 'hex'));
\set frame_state :SQLSTATE
\set frame_error :LAST_ERROR_MESSAGE
\set ON_ERROR_STOP on
reset session authorization;

select :'profile_state' = '42501' and :'frame_state' = '42501'
  and :'profile_error' = 'Signing guest code receipt unavailable'
  and :'frame_error' = 'Signing guest code receipt unavailable'
  and not exists (select 1 from signing_receipt_recovery.read_context) as profile \gset
\if :profile
\else
select 1 / 0;
\endif

-- Probe the context policies against deliberately crossed physical identity.
-- Temporary helper access, data and binding changes all roll back together.
begin;
grant execute on function signing_receipt_recovery.company_in_context(uuid) to oc_receipt_guest_sign;
update signing_receipt_recovery.workload as w set company_id = (
  select company_id from signing_receipt_fixture.cases where label = 'recovery-signing'
) where w.guest_login = 'oc_receipt_guest_view';

select company_id as own_company from signing_receipt_fixture.cases where label = 'recovery-signing' \gset
insert into signing_receipt_recovery.read_context
select f.company_id, fake.login, fake.backend, fake.xid, f.envelope_id, f.review_revision_id,
  f.assignment_id, f.purpose, f.challenge_id, f.operation_id
from signing_receipt_fixture.cases as f
cross join (values
  ('oc_receipt_guest_sign'::name, pg_backend_pid() + 1, pg_current_xact_id()),
  ('oc_receipt_guest_sign'::name, pg_backend_pid(), ((pg_current_xact_id()::text::bigint + 1)::text)::xid8),
  ('oc_receipt_guest_view'::name, pg_backend_pid(), pg_current_xact_id())
) as fake(login, backend, xid)
where f.label = 'recovery-signing';

set local session authorization oc_receipt_guest_sign;
select not signing_receipt_recovery.company_in_context(:'own_company'::uuid) as isolated \gset
\if :isolated
\else
select 1 / 0;
\endif
select signing_receipt_recovery.recover_sign(decode(:'sign_frame', 'hex')) = 'session_created'
  as succeeds_with_fresh_scope \gset
\if :succeeds_with_fresh_scope
\else
select 1 / 0;
\endif
reset session authorization;
do $crossed_context$
begin
  if (select count(*) from signing_receipt_recovery.read_context) <> 3 then
    raise exception 'Recovery touched a different physical context';
  end if;
end;
$crossed_context$;
rollback;

do $cleanup$
begin
  if exists (select 1 from signing_receipt_recovery.read_context)
    or has_function_privilege('oc_receipt_guest_sign',
      'signing_receipt_recovery.company_in_context(uuid)', 'EXECUTE')
  then
    raise exception 'Receipt recovery crossed-context rollback failed';
  end if;
end;
$cleanup$;
