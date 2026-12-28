-- Private outcomes for exact code operations. The qualified T88 writer and
-- outcome-only reader require their own protected context and role policies.
create table opencharter_private.signing_guest_code_receipts (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  assignment_id uuid not null,
  purpose text collate "C" not null,
  attempt_id uuid,
  challenge_id uuid not null,
  command text collate "C" not null check (command = 'verify_code'),
  operation_id uuid not null,
  guest_login name not null,
  outcome text collate "C" not null check (outcome in ('metered_denial', 'session_created')),
  primary key (company_id, operation_id),
  foreign key (company_id, envelope_id, review_revision_id, assignment_id)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id),
  foreign key (company_id, challenge_id)
    references opencharter_private.signing_guest_challenges (company_id, id),
  check (
    (purpose in ('sign', 'view') and attempt_id is null)
    or (purpose = 'final-confirmation' and attempt_id is not null)
  )
);

create unique index signing_guest_code_receipts_success_key
  on opencharter_private.signing_guest_code_receipts (company_id, challenge_id)
  where outcome = 'session_created';

alter table opencharter_private.signing_guest_code_receipts enable row level security;
alter table opencharter_private.signing_guest_code_receipts force row level security;
revoke all on opencharter_private.signing_guest_code_receipts
  from public, anon, authenticated, service_role, authenticator;

create policy signing_guest_code_receipts_read on opencharter_private.signing_guest_code_receipts
  for select using (false);
create policy signing_guest_code_receipts_create on opencharter_private.signing_guest_code_receipts
  for insert with check (false);
create policy signing_guest_code_receipts_change on opencharter_private.signing_guest_code_receipts
  for update using (false) with check (false);
create policy signing_guest_code_receipts_remove on opencharter_private.signing_guest_code_receipts
  for delete using (false);

-- Run after RLS and constraints accept the inserted row. The finishing
-- transaction must already hold the T88 company, assignment, credential
-- and budget locks and bind this row to the exact comparison and writes.
create function opencharter_private.check_signing_guest_code_receipt()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  challenge record;
  charged boolean;
  last_failure_id uuid;
  last_failure_at timestamptz;
  checked_at timestamptz := clock_timestamp();
begin
  if new.guest_login <> session_user then
    raise insufficient_privilege;
  end if;

  select c.issued_at, c.expires_at, c.failed_attempts, c.consumed_at into challenge
  from opencharter_private.signing_guest_challenges as c
  join opencharter_private.signing_guest_invitations as i
    on (i.company_id, i.verifier) = (c.company_id, c.invitation_verifier)
  where (c.company_id, c.id) = (new.company_id, new.challenge_id)
    and (i.envelope_id, i.review_revision_id, i.assignment_id, i.purpose) =
      (new.envelope_id, new.review_revision_id, new.assignment_id, new.purpose)
    and i.attempt_id is not distinct from new.attempt_id
    and i.consumed_at <= c.issued_at and i.superseded_at is null and i.revoked_at is null
    and c.revoked_at is null and checked_at < c.expires_at;
  if not found then
    raise insufficient_privilege;
  end if;

  select new.operation_id = any(m.event_ids),
      m.event_ids[cardinality(m.event_ids)], m.event_times[cardinality(m.event_times)]
    into charged, last_failure_id, last_failure_at
  from opencharter_private.signing_guest_limits as m
  where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
    (new.company_id, new.envelope_id, new.review_revision_id, new.assignment_id, 'failure');

  if new.outcome = 'metered_denial' then
    if challenge.consumed_at is not null or challenge.failed_attempts < 1
      or last_failure_id is distinct from new.operation_id
      or last_failure_at is null
      or last_failure_at < greatest(challenge.issued_at, transaction_timestamp())
      or last_failure_at <= checked_at - interval '30 minutes' or last_failure_at > checked_at
    then
      raise insufficient_privilege;
    end if;
  else
    if charged is true or challenge.consumed_at is null
      or challenge.consumed_at < transaction_timestamp()
      or not exists (
        select 1 from opencharter_private.signing_guest_sessions as s
        where (s.company_id, s.challenge_id) = (new.company_id, new.challenge_id)
          and s.issued_at between challenge.consumed_at and checked_at
          and s.revoked_at is null and checked_at < s.expires_at
      )
    then
      raise insufficient_privilege;
    end if;
  end if;

  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing guest code receipt contention' using errcode = '40001';
  when others then
    raise exception 'Signing guest code receipt unavailable' using errcode = '42501';
end;
$$;

revoke all on function opencharter_private.check_signing_guest_code_receipt()
  from public, anon, authenticated, service_role, authenticator;

create trigger signing_guest_code_receipts_check after insert
  on opencharter_private.signing_guest_code_receipts
  for each row execute function opencharter_private.check_signing_guest_code_receipt();
create trigger signing_guest_code_receipts_keep_history before update or delete
  on opencharter_private.signing_guest_code_receipts
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_guest_code_receipts_keep_history_on_truncate before truncate
  on opencharter_private.signing_guest_code_receipts
  for each statement execute function opencharter_private.reject_history_mutation();

alter table opencharter_private.signing_guest_code_receipts
  enable always trigger signing_guest_code_receipts_check;
alter table opencharter_private.signing_guest_code_receipts
  enable always trigger signing_guest_code_receipts_keep_history;
alter table opencharter_private.signing_guest_code_receipts
  enable always trigger signing_guest_code_receipts_keep_history_on_truncate;
