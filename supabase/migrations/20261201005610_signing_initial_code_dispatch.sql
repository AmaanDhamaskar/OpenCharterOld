-- A marker is private historical evidence for one exact first-code operation.
-- The immutable work row owns the issuance and original custody bindings.
create table opencharter_private.signing_code_dispatch_attempts (
  company_id uuid not null,
  operation_id uuid not null,
  challenge_id uuid not null,
  flow_id uuid not null,
  dispatch_id uuid not null,
  attempted_at timestamptz not null check (isfinite(attempted_at)),
  dispatch_transaction_id xid8 not null,
  primary key (company_id, operation_id),
  unique (company_id, operation_id, dispatch_id),
  foreign key (company_id, challenge_id, operation_id)
    references opencharter_private.signing_initial_code_work (company_id, challenge_id, operation_id),
  foreign key (company_id, flow_id)
    references opencharter_private.signing_guest_code_flows (company_id, flow_id)
);

-- One unique index arbitrates both dispatch kinds, including concurrent
-- inserts and future roles whose RLS policies hide the other kind.
create table opencharter_private.signing_dispatch_identities (
  company_id uuid not null,
  dispatch_id uuid not null,
  intent_operation_id uuid,
  code_operation_id uuid,
  primary key (company_id, dispatch_id),
  check (num_nonnulls(intent_operation_id, code_operation_id) = 1),
  foreign key (company_id, intent_operation_id, dispatch_id)
    references opencharter_private.signing_invitation_dispatch_attempts (company_id, intent_operation_id, dispatch_id),
  foreign key (company_id, code_operation_id, dispatch_id)
    references opencharter_private.signing_code_dispatch_attempts (company_id, operation_id, dispatch_id)
);

alter table opencharter_private.signing_code_dispatch_attempts enable row level security;
alter table opencharter_private.signing_code_dispatch_attempts force row level security;
alter table opencharter_private.signing_dispatch_identities enable row level security;
alter table opencharter_private.signing_dispatch_identities force row level security;
revoke all on opencharter_private.signing_code_dispatch_attempts,
  opencharter_private.signing_dispatch_identities from public, anon, authenticated, service_role, authenticator;

create policy signing_code_dispatch_read on opencharter_private.signing_code_dispatch_attempts
  for select using (false);
create policy signing_code_dispatch_create on opencharter_private.signing_code_dispatch_attempts
  for insert with check (false);
create policy signing_code_dispatch_change on opencharter_private.signing_code_dispatch_attempts
  for update using (false) with check (false);
create policy signing_code_dispatch_remove on opencharter_private.signing_code_dispatch_attempts
  for delete using (false);
create policy signing_dispatch_identities_read on opencharter_private.signing_dispatch_identities
  for select using (false);
create policy signing_dispatch_identities_create on opencharter_private.signing_dispatch_identities
  for insert with check (false);
create policy signing_dispatch_identities_change on opencharter_private.signing_dispatch_identities
  for update using (false) with check (false);
create policy signing_dispatch_identities_remove on opencharter_private.signing_dispatch_identities
  for delete using (false);

create trigger signing_code_dispatch_keep_history
  before update or delete on opencharter_private.signing_code_dispatch_attempts
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_code_dispatch_keep_history_on_truncate
  before truncate on opencharter_private.signing_code_dispatch_attempts
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_code_dispatch_attempts
  enable always trigger signing_code_dispatch_keep_history;
alter table opencharter_private.signing_code_dispatch_attempts
  enable always trigger signing_code_dispatch_keep_history_on_truncate;

create trigger signing_dispatch_identities_keep_history
  before update or delete on opencharter_private.signing_dispatch_identities
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_dispatch_identities_keep_history_on_truncate
  before truncate on opencharter_private.signing_dispatch_identities
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_dispatch_identities
  enable always trigger signing_dispatch_identities_keep_history;
alter table opencharter_private.signing_dispatch_identities
  enable always trigger signing_dispatch_identities_keep_history_on_truncate;

create function opencharter_private.reserve_signing_dispatch_identity()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  checked_at timestamptz;
begin
  -- AFTER INSERT avoids an orphan reservation if an insert skips a conflict.
  if tg_table_name = 'signing_invitation_dispatch_attempts' then
    insert into opencharter_private.signing_dispatch_identities (company_id, dispatch_id, intent_operation_id)
    values (new.company_id, new.dispatch_id, new.intent_operation_id);
    -- T147's final statement trigger checks its deadline after this insert.
  else
    insert into opencharter_private.signing_dispatch_identities (company_id, dispatch_id, code_operation_id)
    values (new.company_id, new.dispatch_id, new.operation_id);
    -- This immutable deadline was bounded by every live window under locks.
    -- Sample it again after all immediate keys and the shared identity write.
    checked_at := clock_timestamp();
    if not exists (
      select 1 from opencharter_private.signing_initial_code_work as w
      where (w.company_id, w.operation_id) = (new.company_id, new.operation_id)
        and new.attempted_at <= checked_at and checked_at < w.dispatch_deadline
    ) then
      raise check_violation;
    end if;
  end if;
  return null;
end;
$$;

-- Exclude invitation writers from the backfill through trigger installation.
do $backfill$
begin
  lock table opencharter_private.signing_invitation_dispatch_attempts in share row exclusive mode;
  insert into opencharter_private.signing_dispatch_identities (company_id, dispatch_id, intent_operation_id)
  select company_id, dispatch_id, intent_operation_id
  from opencharter_private.signing_invitation_dispatch_attempts;

  create trigger signing_invitation_dispatch_reserve_identity
    after insert on opencharter_private.signing_invitation_dispatch_attempts
    for each row execute function opencharter_private.reserve_signing_dispatch_identity();
  alter table opencharter_private.signing_invitation_dispatch_attempts
    enable always trigger signing_invitation_dispatch_reserve_identity;
end;
$backfill$;
create trigger signing_code_dispatch_reserve_identity
  after insert on opencharter_private.signing_code_dispatch_attempts
  for each row execute function opencharter_private.reserve_signing_dispatch_identity();
alter table opencharter_private.signing_code_dispatch_attempts
  enable always trigger signing_code_dispatch_reserve_identity;

create function opencharter_private.prepare_signing_code_dispatch()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  work opencharter_private.signing_initial_code_work;
  eligible record;
  invitation record;
  challenge record;
  flow record;
  invitation_dispatched_at timestamptz;
begin
  -- Leave INSERT denial to RLS for an unqualified caller with a table grant.
  if not has_function_privilege(current_user,
    'opencharter_private.lock_initial_signing_invitation_eligibility(uuid, uuid, uuid, bigint)', 'EXECUTE')
  then
    new.attempted_at := null;
    new.dispatch_transaction_id := null;
    return new;
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if num_nulls(new.company_id, new.operation_id, new.challenge_id, new.flow_id, new.dispatch_id) <> 0
    or num_nonnulls(new.attempted_at, new.dispatch_transaction_id) <> 0
  then
    raise check_violation;
  end if;

  perform 1 from public.companies as c where c.id = new.company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  new.dispatch_transaction_id := pg_current_xact_id();
  select w.* into strict work
  from opencharter_private.signing_initial_code_work as w
  where (w.company_id, w.operation_id, w.challenge_id, w.kind, w.generation, w.fence) =
    (new.company_id, new.operation_id, new.challenge_id, 'code', 1, 1)
    and w.issuance_transaction_id <> new.dispatch_transaction_id;

  -- T141 locks the exact authority set in grant order and checks full versions.
  select * into strict eligible
  from opencharter_private.lock_initial_signing_invitation_eligibility(work.company_id, work.intent_operation_id);

  -- In the T88 credential order, hold the invitation, then the challenge,
  -- then the assigned T162 flow. Use fresh statements after any row wait.
  perform 1 from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id) = (work.company_id, work.issuance_id)
  for share of v;
  if not found then
    raise check_violation;
  end if;
  perform 1 from opencharter_private.signing_guest_challenges as h
  where (h.company_id, h.id, h.initial_code_operation_id) = (work.company_id, work.challenge_id, work.operation_id)
  for share of h;
  if not found then
    raise check_violation;
  end if;
  perform 1 from opencharter_private.signing_guest_code_flows as f
  where (f.company_id, f.flow_id, f.code_operation_id, f.challenge_id) =
    (work.company_id, new.flow_id, work.operation_id, work.challenge_id)
  for share of f;
  if not found then
    raise check_violation;
  end if;

  select a.attempted_at into strict invitation_dispatched_at
  from opencharter_private.signing_invitation_closures as c
  join opencharter_private.signing_invitation_dispatch_attempts as a
    using (company_id, intent_operation_id, closure_command_id, issuance_id)
  where (c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id, a.dispatch_id) =
    (work.company_id, work.intent_operation_id, work.closure_command_id, work.issuance_id, work.invitation_dispatch_id)
    and c.outcome = 'issued'
    and c.issuance_transaction_id <> work.issuance_transaction_id
    and a.dispatch_transaction_id <> work.issuance_transaction_id
    and not exists (
      select 1 from opencharter_private.signing_invitation_observations as o
      where (o.company_id, o.intent_operation_id, o.dispatch_id) =
        (a.company_id, a.intent_operation_id, a.dispatch_id) and o.outcome = 'failed'
    );

  select v.verifier, v.issued_at, v.expires_at, v.consumed_at into strict invitation
  from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id) =
    (work.company_id, work.issuance_id, work.intent_operation_id, work.closure_command_id)
    and (v.envelope_id, v.review_revision_id, v.assignment_id, v.envelope_purpose, v.mode, v.recipient_role,
      v.purpose, v.format_version) =
      (eligible.envelope_id, eligible.review_revision_id, eligible.assignment_id, eligible.purpose, eligible.mode,
        eligible.recipient_role, case eligible.purpose when 'signing' then 'sign' else 'view' end, 1)
    and v.consumed_at is not null and num_nonnulls(v.attempt_id, v.revoked_at, v.superseded_at) = 0;
  select h.issued_at, h.expires_at into strict challenge
  from opencharter_private.signing_guest_challenges as h
  where (h.company_id, h.id, h.initial_code_operation_id, h.invitation_verifier) =
    (work.company_id, work.challenge_id, work.operation_id, invitation.verifier)
    and h.failed_attempts < 5 and num_nonnulls(h.consumed_at, h.revoked_at) = 0;
  select f.started_at_ms, f.source_expires_at_ms into strict flow
  from opencharter_private.signing_guest_code_flows as f
  where (f.company_id, f.flow_id, f.code_operation_id, f.challenge_id, f.family, f.binding_generation,
    f.command_generation) = (work.company_id, new.flow_id, work.operation_id, work.challenge_id,
      eligible.recipient_role, 1, 2);

  new.attempted_at := clock_timestamp();
  if invitation.consumed_at < greatest(invitation.issued_at, invitation_dispatched_at)
    or challenge.issued_at < invitation.consumed_at or work.issued_at < challenge.issued_at
    or flow.started_at_ms > floor(extract(epoch from invitation.consumed_at) * 1000)
    or new.attempted_at < greatest(eligible.checked_at, work.issued_at)
    or new.attempted_at >= work.dispatch_deadline
    or work.dispatch_deadline > least(work.custody_expires_at, work.issued_at + interval '30 seconds',
      challenge.issued_at + interval '30 seconds', challenge.expires_at, invitation.expires_at, eligible.expires_at,
      timestamptz 'epoch' + flow.source_expires_at_ms * interval '1 millisecond')
  then
    raise check_violation;
  end if;
  return new;
end;
$$;

create trigger signing_code_dispatch_prepare
  before insert on opencharter_private.signing_code_dispatch_attempts
  for each row execute function opencharter_private.prepare_signing_code_dispatch();
alter table opencharter_private.signing_code_dispatch_attempts enable always trigger signing_code_dispatch_prepare;

-- The qualified T88 worker authenticates the original principal, process
-- instance and live custody before supplying these pinned coordinates.
create function opencharter_private.record_initial_signing_code_dispatch(
  p_company_id uuid, p_operation_id uuid, p_issuance_command_id uuid, p_challenge_id uuid, p_flow_id uuid,
  p_service_principal_id uuid, p_worker_instance_id uuid, p_custody_owner_id uuid, p_fence bigint,
  p_generation integer, p_dispatch_deadline timestamptz, p_dispatch_id uuid
)
returns table (attempted_at timestamptz, dispatch_transaction_id xid8)
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  -- Match the exact operation before entering the locked INSERT guard.
  return query
  insert into opencharter_private.signing_code_dispatch_attempts as a (
    company_id, operation_id, challenge_id, flow_id, dispatch_id
  )
  select w.company_id, w.operation_id, w.challenge_id, p_flow_id, p_dispatch_id
  from opencharter_private.signing_initial_code_work as w
  where (w.company_id, w.operation_id, w.issuance_command_id, w.challenge_id, w.service_principal_id,
    w.worker_instance_id, w.custody_owner_id, w.fence, w.generation, w.dispatch_deadline, w.kind) =
    (p_company_id, p_operation_id, p_issuance_command_id, p_challenge_id, p_service_principal_id,
      p_worker_instance_id, p_custody_owner_id, p_fence, p_generation, p_dispatch_deadline, 'code')
  returning a.attempted_at, a.dispatch_transaction_id;
  if not found then
    raise check_violation;
  end if;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code dispatch contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing code dispatch requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing code dispatch identity already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing code dispatch' using errcode = '23514';
end;
$$;

-- Historical lookup on a fresh qualified session with independent exact
-- read authority. It cannot confirm a marker from this top-level transaction.
create function opencharter_private.find_initial_signing_code_dispatch(
  p_company_id uuid, p_operation_id uuid, p_issuance_command_id uuid, p_challenge_id uuid, p_flow_id uuid,
  p_service_principal_id uuid, p_worker_instance_id uuid, p_custody_owner_id uuid, p_fence bigint,
  p_generation integer, p_dispatch_deadline timestamptz, p_dispatch_id uuid
)
returns table (attempted_at timestamptz, dispatch_transaction_id xid8)
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    return;
  end if;

  return query
  select a.attempted_at, a.dispatch_transaction_id
  from opencharter_private.signing_code_dispatch_attempts as a
  join opencharter_private.signing_initial_code_work as w using (company_id, operation_id, challenge_id)
  where (a.company_id, a.operation_id, w.issuance_command_id, a.challenge_id, a.flow_id, w.service_principal_id,
    w.worker_instance_id, w.custody_owner_id, w.fence, w.generation, w.dispatch_deadline, w.kind, a.dispatch_id) =
    (p_company_id, p_operation_id, p_issuance_command_id, p_challenge_id, p_flow_id, p_service_principal_id,
      p_worker_instance_id, p_custody_owner_id, p_fence, p_generation, p_dispatch_deadline, 'code', p_dispatch_id)
    and a.dispatch_transaction_id is distinct from pg_current_xact_id_if_assigned();
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code dispatch contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing code dispatch requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing code dispatch' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.reserve_signing_dispatch_identity(),
  opencharter_private.prepare_signing_code_dispatch(),
  opencharter_private.record_initial_signing_code_dispatch(
    uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, integer, timestamptz, uuid
  ),
  opencharter_private.find_initial_signing_code_dispatch(
    uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, integer, timestamptz, uuid
  )
from public, anon, authenticated, service_role, authenticator;
