-- Keep the issued T162 row immutable. An overlay has at most one live
-- command bundle, continuation sequence, and irreversible retirement per flow.
create table opencharter_private.signing_code_entry_current (
  company_id uuid not null,
  flow_id uuid not null,
  generation bigint not null default 2 check (generation between 2 and 4294967295),
  last_continue_sequence bigint not null default 0 check (last_continue_sequence between 0 and 4294967295),
  issued_at_ms bigint check (issued_at_ms between 0 and 9007199254740991),
  verify_verifier text collate "C",
  resend_verifier text collate "C",
  continue_verifier text collate "C",
  logout_verifier text collate "C",
  retired_at timestamptz check (isfinite(retired_at)),
  change_transaction_id xid8,
  -- Transaction-local preparation evidence. A deferred check bars its commit.
  pending jsonb check (jsonb_typeof(pending) = 'object' and octet_length(pending::text) <= 2048),
  primary key (company_id, flow_id),
  foreign key (company_id, flow_id)
    references opencharter_private.signing_guest_code_flows (company_id, flow_id),
  check (
    (generation = 2 and last_continue_sequence = 0
      and num_nonnulls(issued_at_ms, verify_verifier, resend_verifier, continue_verifier, logout_verifier) = 0)
    or (generation > 2 and last_continue_sequence >= generation - 2
      and num_nulls(issued_at_ms, verify_verifier, resend_verifier, continue_verifier, logout_verifier) = 0)
  ),
  check ((generation > 2 or retired_at is not null) = (change_transaction_id is not null))
);

create index signing_code_entry_current_proofs on opencharter_private.signing_code_entry_current
  using gin ((array[verify_verifier, resend_verifier, continue_verifier, logout_verifier]));

alter table opencharter_private.signing_code_entry_current enable row level security;
alter table opencharter_private.signing_code_entry_current force row level security;
revoke all on opencharter_private.signing_code_entry_current
  from public, anon, authenticated, service_role, authenticator;

create policy signing_code_entry_current_read on opencharter_private.signing_code_entry_current
  for select using (false);
create policy signing_code_entry_current_create on opencharter_private.signing_code_entry_current
  for insert with check (false);
create policy signing_code_entry_current_change on opencharter_private.signing_code_entry_current
  for update using (false) with check (false);
create policy signing_code_entry_current_remove on opencharter_private.signing_code_entry_current
  for delete using (false);

create trigger signing_code_entry_current_keep_history
  before delete on opencharter_private.signing_code_entry_current
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_code_entry_current_keep_history_on_truncate
  before truncate on opencharter_private.signing_code_entry_current
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_code_entry_current enable always trigger signing_code_entry_current_keep_history;
alter table opencharter_private.signing_code_entry_current
  enable always trigger signing_code_entry_current_keep_history_on_truncate;

create function opencharter_private.guard_signing_code_entry_current()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if (new.company_id, new.flow_id) is distinct from (old.company_id, old.flow_id)
    or (old.retired_at is not null and
      (new.retired_at, new.generation, new.change_transaction_id)
      is distinct from (old.retired_at, old.generation, old.change_transaction_id))
    or new.generation not between old.generation and old.generation + 1
    or (new.generation = old.generation and
      (new.last_continue_sequence, new.issued_at_ms, new.verify_verifier, new.resend_verifier,
        new.continue_verifier, new.logout_verifier)
      is distinct from (old.last_continue_sequence, old.issued_at_ms, old.verify_verifier, old.resend_verifier,
        old.continue_verifier, old.logout_verifier))
    or (new.generation > old.generation and (new.last_continue_sequence <= old.last_continue_sequence
      or old.pending is null or old.pending->>'command' <> 'continue'
      or new.last_continue_sequence is distinct from (old.pending->>'sequence')::bigint
      or new.issued_at_ms is distinct from (old.pending->>'checkedAt')::bigint
      or num_nonnulls(new.pending, new.retired_at) <> 0))
    or (old.pending is not null and new.pending is not null)
  then
    raise exception 'Invalid signing code entry transition' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger signing_code_entry_current_guard
  before update on opencharter_private.signing_code_entry_current
  for each row execute function opencharter_private.guard_signing_code_entry_current();
alter table opencharter_private.signing_code_entry_current enable always trigger signing_code_entry_current_guard;

create function opencharter_private.check_signing_code_entry_preparation()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select 1 from opencharter_private.signing_code_entry_current as c
    where (c.company_id, c.flow_id) = (new.company_id, new.flow_id) and c.pending is not null
  ) then
    raise exception 'Invalid signing code entry transition' using errcode = '23514';
  end if;
  return null;
end;
$$;

create constraint trigger signing_code_entry_current_no_pending_commit
  after insert or update on opencharter_private.signing_code_entry_current
  deferrable initially deferred for each row
  when (new.pending is not null)
  execute function opencharter_private.check_signing_code_entry_preparation();
alter table opencharter_private.signing_code_entry_current
  enable always trigger signing_code_entry_current_no_pending_commit;

create function opencharter_private.signing_code_entry_proofs_in_use(p_company_id uuid, p_proofs text[])
returns boolean
language sql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from opencharter_private.signing_code_entry_current as c
    where c.company_id = p_company_id and c.generation > 2
      and p_proofs collate "C" && array[c.verify_verifier, c.resend_verifier, c.continue_verifier, c.logout_verifier]
  );
$$;

-- The existing start and assignment guards acquire the company lock before
-- these AFTER INSERT guards check the same tenant's current rotations.
create function opencharter_private.guard_signing_code_entry_proof_reuse()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  proofs text[];
begin
  proofs := array[new.cookie_verifier, new.tab_verifier, new.continue_verifier, new.logout_verifier];
  if tg_table_name = 'signing_guest_starts' then
    proofs := proofs || array[new.redeem_verifier];
  else
    proofs := proofs || array[new.verify_verifier, new.resend_verifier, new.source_continue_verifier];
  end if;
  if opencharter_private.signing_code_entry_proofs_in_use(new.company_id, proofs) then
    if tg_table_name = 'signing_guest_starts' then
      raise exception 'Signing guest start identity already used' using errcode = '23505';
    end if;
    raise exception 'Signing guest code flow identity already used' using errcode = '23505';
  end if;
  return null;
end;
$$;

create trigger signing_guest_starts_rotation_reuse
  after insert on opencharter_private.signing_guest_starts
  for each row execute function opencharter_private.guard_signing_code_entry_proof_reuse();
alter table opencharter_private.signing_guest_starts enable always trigger signing_guest_starts_rotation_reuse;

create trigger signing_guest_code_flows_rotation_reuse
  after insert on opencharter_private.signing_guest_code_flows
  for each row execute function opencharter_private.guard_signing_code_entry_proof_reuse();
alter table opencharter_private.signing_guest_code_flows enable always trigger signing_guest_code_flows_rotation_reuse;

-- Every assignment owns a current row, so an absent or RLS-hidden
-- projection fails closed. Existing assignments are seeded before exposing
-- the new lookup, with concurrent assignment writers excluded.
create function opencharter_private.seed_signing_code_entry_current()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  insert into opencharter_private.signing_code_entry_current (company_id, flow_id)
  values (new.company_id, new.flow_id);
  return null;
end;
$$;

do $code_entry_backfill$
begin
  lock table opencharter_private.signing_guest_code_flows in share row exclusive mode;
  insert into opencharter_private.signing_code_entry_current (company_id, flow_id)
  select f.company_id, f.flow_id from opencharter_private.signing_guest_code_flows as f;

  create trigger signing_guest_code_flows_rotation_seed
    after insert on opencharter_private.signing_guest_code_flows
    for each row execute function opencharter_private.seed_signing_code_entry_current();
  alter table opencharter_private.signing_guest_code_flows enable always trigger signing_guest_code_flows_rotation_seed;
end;
$code_entry_backfill$;

-- Private metadata for the original assignment. Keep the challenge's
-- comparison verifier and the issuance worker's custody out of this read.
create or replace function opencharter_private.read_initial_signing_code_entry(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  projection jsonb;
  checked_at_ms bigint;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  if num_nulls(p_company_id, p_origin, p_active_proof_key_generation, p_flow_id) <> 0
    or octet_length(p_origin) not between 9 and 512
    or p_active_proof_key_generation not between 1 and 4294967295
  then
    raise check_violation;
  end if;

  select jsonb_build_object(
    'binding', jsonb_build_object(
      'companyId', f.company_id, 'origin', f.origin, 'family', f.family, 'flowId', f.flow_id,
      'keyGeneration', f.key_generation, 'bindingGeneration', f.binding_generation,
      'startedAt', f.started_at_ms, 'expiresAt', f.expires_at_ms,
      'cookieVerifier', f.cookie_verifier, 'tabVerifier', f.tab_verifier
    ),
    'current', jsonb_build_object(
      'context', jsonb_build_object(
        'stage', 'code', 'flowId', f.flow_id, 'generation', c.generation,
        'issuedAt', case c.generation when 2 then times.issued_at_ms else c.issued_at_ms end,
        'expiresAt', f.bundle_expires_at_ms,
        'challenge', jsonb_build_object(
          'scope', jsonb_build_object(
            'companyId', v.company_id, 'envelopeId', v.envelope_id, 'reviewRevisionId', v.review_revision_id,
            'assignmentId', v.assignment_id, 'purpose', v.purpose, 'attemptId', v.attempt_id
          ),
          'invitationId', v.issuance_id, 'invitationVerifier', v.verifier,
          'invitationExpiresAt', times.invitation_expires_at_ms,
          'challengeId', h.id, 'issuedAt', times.issued_at_ms, 'expiresAt', times.challenge_expires_at_ms
        )
      ),
      'verify', case c.generation when 2 then f.verify_verifier else c.verify_verifier end,
      'resend', case c.generation when 2 then f.resend_verifier else c.resend_verifier end,
      'continue', case c.generation when 2 then f.continue_verifier else c.continue_verifier end,
      'logout', case c.generation when 2 then f.logout_verifier else c.logout_verifier end
    ),
    'retained', case when c.retired_at is null then jsonb_build_object(
      'source', jsonb_build_object(
        'stage', 'redeem', 'flowId', f.flow_id, 'generation', 1,
        'issuedAt', f.started_at_ms, 'expiresAt', f.expires_at_ms
      ),
      'verifier', f.source_continue_verifier, 'resultInvitationId', v.issuance_id,
      'resultChallengeId', h.id, 'firstResultGeneration', 2, 'expiresAt', f.source_expires_at_ms
    ) end,
    'correlation', jsonb_build_object(
      'operationId', w.operation_id, 'issuanceCommandId', w.issuance_command_id,
      'credentialKeyVersion', v.key_version
    )
  ) into strict projection
  from opencharter_private.signing_guest_code_flows as f
  join opencharter_private.signing_code_entry_current as c using (company_id, flow_id)
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.id, h.initial_code_operation_id) = (w.company_id, w.challenge_id, w.operation_id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.verifier, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id) =
      (h.company_id, h.invitation_verifier, w.issuance_id, w.intent_operation_id, w.closure_command_id)
  cross join lateral (select
    floor(extract(epoch from h.issued_at) * 1000)::bigint as issued_at_ms,
    floor(extract(epoch from h.expires_at) * 1000)::bigint as challenge_expires_at_ms,
    floor(extract(epoch from v.expires_at) * 1000)::bigint as invitation_expires_at_ms
  ) as times
  where (f.company_id, f.flow_id, f.origin, f.key_generation) =
    (p_company_id, p_flow_id, p_origin collate "C", p_active_proof_key_generation)
    and (f.binding_generation, f.command_generation, f.last_continue_sequence) = (1, 2, 0)
    and w.issuance_transaction_id is distinct from pg_current_xact_id_if_assigned()
    and (v.purpose, f.family) in (('sign', 'signer'), ('view', 'viewer'))
    and f.family = v.recipient_role and v.format_version = 1 and v.attempt_id is null
    and f.source_expires_at_ms = least(f.bundle_expires_at_ms, times.challenge_expires_at_ms,
      times.invitation_expires_at_ms);

  checked_at_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if checked_at_ms < (projection #>> '{current,context,issuedAt}')::bigint
    or checked_at_ms >= (projection #>> '{current,context,expiresAt}')::bigint
  then
    raise check_violation;
  end if;
  return projection;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing initial code entry contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing initial code entry requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing initial code entry' using errcode = '23514';
end;
$$;

-- The qualified caller supplies the route and active configuration from
-- authenticated workload context and binds the bounded, staleable hint.
create or replace function opencharter_private.lock_initial_signing_code_entry(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_command text, p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  work record;
  eligible record;
  credential record;
  projection jsonb;
  checked_at timestamptz;
  checked_at_ms bigint;
  live_until_ms bigint;
  command_until_ms bigint;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  if num_nulls(p_company_id, p_origin, p_active_proof_key_generation, p_flow_id,
    p_active_credential_key_version, p_service_principal_id, p_purpose, p_command,
    p_authority_expires_at_ms, p_hint) <> 0
    or octet_length(p_origin) not between 9 and 512
    or p_active_proof_key_generation not between 1 and 4294967295
    or p_active_credential_key_version not between 1 and 9007199254740991
    or p_authority_expires_at_ms not between 0 and 9007199254740991
    or p_purpose collate "C" not in ('sign', 'view')
    or p_command collate "C" not in ('verify', 'continue', 'resend', 'logout')
    or (p_command collate "C" = 'continue') <> (p_challenge_id is null)
    or octet_length(p_hint::text) > 4096
  then
    raise check_violation;
  end if;

  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  -- The immutable assignment and T161 receipt identify the exact authority
  -- chain. The hint supplies no selectors to these lookups.
  select w.operation_id, w.intent_operation_id, w.closure_command_id, w.issuance_id, w.challenge_id,
    w.issued_at into strict work
  from opencharter_private.signing_guest_code_flows as f
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
  where (f.company_id, f.flow_id, f.origin, f.key_generation) =
    (p_company_id, p_flow_id, p_origin collate "C", p_active_proof_key_generation)
    and w.issuance_transaction_id is distinct from pg_current_xact_id_if_assigned()
    and (w.kind, w.generation, w.fence, w.service_principal_id) = ('code', 1, 1, p_service_principal_id)
    and (p_challenge_id is null or p_challenge_id = w.challenge_id);

  -- T141 locks the exact T51 grant union in membership ID order and
  -- rechecks versions, accounts, approval, review, source and assignment.
  select * into strict eligible
  from opencharter_private.lock_initial_signing_invitation_eligibility(p_company_id, work.intent_operation_id);

  perform 1 from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id) =
    (p_company_id, eligible.envelope_id, eligible.review_revision_id, eligible.review_revision_number,
      eligible.assignment_id)
  for no key update of a;
  if not found then
    raise check_violation;
  end if;

  perform 1 from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id) = (p_company_id, work.issuance_id)
  for update of v;
  if not found then
    raise check_violation;
  end if;

  perform 1 from opencharter_private.signing_guest_challenges as h
  where (h.company_id, h.id, h.initial_code_operation_id) = (p_company_id, work.challenge_id, work.operation_id)
  for update of h;
  if not found then
    raise check_violation;
  end if;

  perform 1 from opencharter_private.signing_guest_code_flows as f
  where (f.company_id, f.flow_id, f.code_operation_id, f.challenge_id) =
    (p_company_id, p_flow_id, work.operation_id, work.challenge_id)
  for update of f;
  if not found then
    raise check_violation;
  end if;

  -- Re-read disposition and versions after lock waits. A consumed original
  -- invitation can outlive its redemption deadline as a code parent.
  select h.issued_at, h.expires_at, h.failed_attempts into strict credential
  from opencharter_private.signing_guest_invitations as v
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.invitation_verifier) = (v.company_id, v.verifier)
  where (v.company_id, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id,
    v.envelope_id, v.review_revision_id, v.assignment_id, v.envelope_purpose, v.mode,
    v.recipient_role, v.purpose, v.format_version, v.key_version) =
    (p_company_id, work.issuance_id, work.intent_operation_id, work.closure_command_id,
      eligible.envelope_id, eligible.review_revision_id, eligible.assignment_id, eligible.purpose, eligible.mode,
      eligible.recipient_role, p_purpose collate "C", 1, p_active_credential_key_version)
    and (v.envelope_purpose, v.recipient_role, v.purpose) in
      (('signing', 'signer', 'sign'), ('secure-send', 'viewer', 'view'))
    and (h.id, h.initial_code_operation_id) = (work.challenge_id, work.operation_id)
    and num_nonnulls(v.attempt_id, v.revoked_at, v.superseded_at, h.consumed_at, h.revoked_at) = 0
    and v.consumed_at >= v.issued_at and v.consumed_at < v.expires_at
    and h.issued_at >= v.consumed_at and work.issued_at >= h.issued_at;

  projection := opencharter_private.read_initial_signing_code_entry(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id
  );
  if projection is distinct from p_hint
    or (p_command collate "C" = 'continue' and projection->'retained' = 'null'::jsonb)
  then
    raise check_violation;
  end if;

  -- All locks are held. Use wall time and the command's exclusive deadline,
  -- independent of SMTP state, the work dispatch deadline and code custody.
  checked_at := clock_timestamp();
  checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  live_until_ms := least((projection #>> '{current,context,expiresAt}')::bigint,
    floor(extract(epoch from eligible.expires_at) * 1000)::bigint, p_authority_expires_at_ms);
  command_until_ms := case p_command collate "C"
    when 'verify' then least(live_until_ms, floor(extract(epoch from credential.expires_at) * 1000)::bigint)
    when 'continue' then least(live_until_ms, (projection #>> '{retained,expiresAt}')::bigint)
    else live_until_ms
  end;
  if checked_at < greatest(eligible.checked_at, work.issued_at)
    or checked_at_ms >= command_until_ms
    or (p_command collate "C" in ('verify', 'continue') and credential.failed_attempts >= 5)
  then
    raise check_violation;
  end if;

  return jsonb_build_object(
    'entry', projection, 'checkedAt', checked_at_ms, 'eligibleUntil', command_until_ms,
    'live', jsonb_build_object(
      'expiresAt', live_until_ms,
      'challenge', jsonb_build_object(
        'id', work.challenge_id,
        'state', case when credential.failed_attempts = 5 then 'exhausted' else 'pending' end
      )
    )
  );
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing initial code entry contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing initial code entry requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing initial code entry' using errcode = '23514';
end;
$$;


-- Bind the worker's future verdict to one exact command, sequence and
-- database clock sample while the T183 lock set remains held.
create function opencharter_private.prepare_signing_code_entry_transition(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_command text, p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb,
  p_operation_id uuid, p_sequence bigint
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  locked jsonb;
  preparation jsonb;
  transaction_id xid8;
  state opencharter_private.signing_code_entry_current;
begin
  if p_operation_id is null
    or (p_command collate "C" = 'continue' and (p_sequence is null or p_sequence not between 1 and 4294967295))
    or (p_command collate "C" <> 'continue' and p_sequence is not null)
  then
    raise check_violation;
  end if;

  locked := opencharter_private.lock_initial_signing_code_entry(p_company_id, p_origin,
    p_active_proof_key_generation, p_flow_id, p_active_credential_key_version, p_service_principal_id,
    p_purpose, p_command, p_challenge_id, p_authority_expires_at_ms, p_hint);
  transaction_id := pg_current_xact_id();

  select c.* into strict state from opencharter_private.signing_code_entry_current as c
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id) for update of c;
  if state.pending is not null or state.change_transaction_id = transaction_id
    or state.generation is distinct from (locked #>> '{entry,current,context,generation}')::bigint
    or (p_command collate "C" = 'continue' and
      (state.generation = 4294967295 or p_sequence <= state.last_continue_sequence))
    or floor(extract(epoch from clock_timestamp()) * 1000) >= (locked->>'eligibleUntil')::bigint
  then
    raise check_violation;
  end if;

  preparation := jsonb_build_object(
    'operationId', p_operation_id, 'command', p_command, 'sourceOrChallengeId', p_challenge_id,
    'sequence', p_sequence, 'transactionId', transaction_id::text,
    'login', session_user, 'role', current_user, 'backend', pg_backend_pid(),
    'companyId', p_company_id, 'origin', p_origin, 'flowId', p_flow_id,
    'purpose', p_purpose, 'proofKeyGeneration', p_active_proof_key_generation,
    'credentialKeyVersion', p_active_credential_key_version, 'servicePrincipalId', p_service_principal_id,
    'authorityExpiresAt', p_authority_expires_at_ms, 'generation', state.generation,
    'checkedAt', locked->'checkedAt', 'eligibleUntil', locked->'eligibleUntil', 'live', locked->'live',
    'correlation', locked #> '{entry,correlation}'
  );
  update opencharter_private.signing_code_entry_current as c set pending = preparation
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id);
  return locked || jsonb_build_object('proofCheck', preparation);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code entry transition contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing code entry transition requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing code entry transition' using errcode = '23514';
end;
$$;

-- The authenticated worker supplies a positive T155 verdict for the exact
-- preparation. This invoker validates durable metadata only.
create function opencharter_private.finish_signing_code_entry_transition(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_command text, p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb,
  p_operation_id uuid, p_sequence bigint, p_verdict jsonb, p_durable jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  locked jsonb;
  state opencharter_private.signing_code_entry_current;
  context jsonb;
  candidate jsonb;
  proofs text[];
  transaction_id xid8;
begin
  if p_verdict is null or octet_length(p_verdict::text) > 2048
    or (p_command collate "C" = 'continue') <> (p_durable is not null)
    or octet_length(p_durable::text) > 4096
  then
    raise check_violation;
  end if;

  locked := opencharter_private.lock_initial_signing_code_entry(p_company_id, p_origin,
    p_active_proof_key_generation, p_flow_id, p_active_credential_key_version, p_service_principal_id,
    p_purpose, p_command, p_challenge_id, p_authority_expires_at_ms, p_hint);
  transaction_id := pg_current_xact_id_if_assigned();

  select c.* into strict state from opencharter_private.signing_code_entry_current as c
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id);
  if state.pending is null or transaction_id is null
    or state.change_transaction_id = transaction_id
    or p_verdict is distinct from state.pending || '{"verified":true}'::jsonb
    or state.pending - 'checkedAt' is distinct from jsonb_build_object(
      'operationId', p_operation_id, 'command', p_command, 'sourceOrChallengeId', p_challenge_id,
      'sequence', p_sequence, 'transactionId', transaction_id::text,
      'login', session_user, 'role', current_user, 'backend', pg_backend_pid(),
      'companyId', p_company_id, 'origin', p_origin, 'flowId', p_flow_id,
      'purpose', p_purpose, 'proofKeyGeneration', p_active_proof_key_generation,
      'credentialKeyVersion', p_active_credential_key_version, 'servicePrincipalId', p_service_principal_id,
      'authorityExpiresAt', p_authority_expires_at_ms, 'generation', state.generation,
      'eligibleUntil', locked->'eligibleUntil', 'live', locked->'live',
      'correlation', locked #> '{entry,correlation}'
    )
    or (locked->>'checkedAt')::bigint < (state.pending->>'checkedAt')::bigint
  then
    raise check_violation;
  end if;

  if p_command collate "C" = 'continue' then
    if state.generation = 4294967295 or p_sequence not between 1 and 4294967295
      or p_sequence <= state.last_continue_sequence
    then
      raise check_violation;
    end if;
    context := (locked #> '{entry,current,context}') || jsonb_build_object(
      'generation', state.generation + 1, 'issuedAt', state.pending->'checkedAt');
    candidate := p_durable->'current';
    proofs := array[candidate->>'verify', candidate->>'resend', candidate->>'continue', candidate->>'logout'];
    if p_durable is distinct from jsonb_build_object('current', jsonb_build_object(
      'context', context, 'verify', proofs[1], 'resend', proofs[2], 'continue', proofs[3], 'logout', proofs[4]
    )) or (select count(distinct proof collate "C") from unnest(proofs) as p(proof)
      where octet_length(proof) = 43 and proof collate "C" ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$') <> 4
    then
      raise check_violation;
    end if;
    if exists (
      select 1 from opencharter_private.signing_guest_starts as s
      where s.company_id = p_company_id and proofs collate "C" &&
        array[s.cookie_verifier, s.tab_verifier, s.redeem_verifier, s.continue_verifier, s.logout_verifier]
    ) or exists (
      select 1 from opencharter_private.signing_guest_code_flows as f
      where f.company_id = p_company_id and proofs collate "C" &&
        array[f.cookie_verifier, f.tab_verifier, f.verify_verifier, f.resend_verifier, f.continue_verifier,
          f.logout_verifier, f.source_continue_verifier]
    ) or opencharter_private.signing_code_entry_proofs_in_use(p_company_id, proofs)
    then
      raise unique_violation;
    end if;

    update opencharter_private.signing_code_entry_current as c set
      generation = state.generation + 1, last_continue_sequence = p_sequence,
      issued_at_ms = (state.pending->>'checkedAt')::bigint,
      verify_verifier = proofs[1], resend_verifier = proofs[2], continue_verifier = proofs[3],
      logout_verifier = proofs[4], change_transaction_id = transaction_id, pending = null
    where (c.company_id, c.flow_id) = (p_company_id, p_flow_id);
  else
    update opencharter_private.signing_code_entry_current as c set
      retired_at = coalesce(c.retired_at, clock_timestamp()),
      change_transaction_id = case when c.retired_at is null then transaction_id else c.change_transaction_id end,
      pending = null
    where (c.company_id, c.flow_id) = (p_company_id, p_flow_id);
  end if;

  if floor(extract(epoch from clock_timestamp()) * 1000) >= (locked->>'eligibleUntil')::bigint then
    raise check_violation;
  end if;
  return opencharter_private.read_initial_signing_code_entry(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code entry transition contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing code entry transition requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing code entry verifier already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing code entry transition' using errcode = '23514';
end;
$$;

-- Retire the source on invalidation of its bound authority, terminal
-- credential state, or expiry. This command grants no entry authority.
create function opencharter_private.retire_invalidated_signing_code_source(
  p_company_id uuid, p_flow_id uuid, p_challenge_id uuid, p_code_operation_id uuid,
  p_issuance_command_id uuid, p_service_principal_id uuid
)
returns void
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  work opencharter_private.signing_initial_code_work;
  bound record;
  required_accounts uuid[];
  review_live boolean;
  checked_at timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  select w.* into strict work
  from opencharter_private.signing_guest_code_flows as f
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
  where (f.company_id, f.flow_id, w.challenge_id, w.operation_id, w.issuance_command_id, w.service_principal_id,
    w.kind, w.generation, w.fence) =
    (p_company_id, p_flow_id, p_challenge_id, p_code_operation_id, p_issuance_command_id, p_service_principal_id,
      'code', 1, 1)
    and w.issuance_transaction_id is distinct from pg_current_xact_id_if_assigned();

  -- Resolve the exact T141 grant union from the issued intent rather than
  -- treating a denied request or a generic eligibility error as invalidation.
  select i.envelope_id, i.review_revision_id, i.review_revision_number, i.assignment_id,
    d.administrator_membership_id, d.administrator_id, d.administrator_membership_updated_at,
    t.reviewer_membership_id, t.reviewer_id, t.assembler_membership_id, t.assembler_id,
    l.reviewer_membership_id as consent_reviewer_membership_id, l.reviewer_id as consent_reviewer_id,
    a.actor_membership_id as consent_author_membership_id, a.actor_id as consent_author_id
  into strict bound
  from opencharter_private.signing_invitation_intents as i
  join opencharter_private.signing_delivery_decisions as d
    on (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.operation_id,
      d.administrator_membership_id, d.action, d.purpose, d.mode, d.initial_invitation_set_version) =
      (i.company_id, i.envelope_id, i.review_revision_id, i.review_revision_number, i.decision_operation_id,
        i.authorizing_membership_id, i.authorizing_action, i.purpose, i.mode, i.decision_invitation_set_version)
  join opencharter_private.signing_review_terms as t
    on (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number, t.purpose, t.mode) =
      (i.company_id, i.envelope_id, i.review_revision_id, i.review_revision_number, i.purpose, i.mode)
    and t.consent_approval_revision_id is not distinct from i.consent_approval_revision_id
  left join opencharter_private.governance_consent_review_links as l
    on (l.company_id, l.envelope_id, l.review_revision_id) = (i.company_id, i.envelope_id, i.review_revision_id)
  left join opencharter_private.governance_consent_approval_revisions as a
    on (a.company_id, a.approval_id, a.subject_id, a.id, a.revision_number) =
      (l.company_id, l.approval_id, l.subject_id, l.approval_revision_id, l.approval_revision_number)
  where (i.company_id, i.operation_id, i.generation) = (work.company_id, work.intent_operation_id, 1);

  -- Follow T51/T141 through the grant and account locks before resolving
  -- the source, review and assignment, and before taking credential locks.
  perform m.id from public.memberships as m where m.company_id = p_company_id and m.id in (
    bound.administrator_membership_id, bound.reviewer_membership_id, bound.assembler_membership_id,
    bound.consent_reviewer_membership_id, bound.consent_author_membership_id
  ) order by m.id for share of m;

  required_accounts := array[bound.administrator_id, bound.reviewer_id, bound.assembler_id,
    bound.consent_reviewer_id, bound.consent_author_id];
  perform u.id from auth.users as u
  where u.id = any(required_accounts) order by u.id for share of u;

  select exists (
    select 1
    from opencharter_private.current_signing_review_terms(
      p_company_id, bound.envelope_id, bound.review_revision_id, bound.review_revision_number, clock_timestamp()
    )
  ) into review_live;

  perform 1 from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id) =
    (p_company_id, bound.envelope_id, bound.review_revision_id, bound.review_revision_number, bound.assignment_id)
  for no key update of a;
  if not found then
    raise check_violation;
  end if;

  perform 1 from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id) = (work.company_id, work.issuance_id) for update of v;
  if not found then
    raise check_violation;
  end if;
  perform 1 from opencharter_private.signing_guest_challenges as h
  where (h.company_id, h.id, h.initial_code_operation_id) =
    (work.company_id, work.challenge_id, work.operation_id) for update of h;
  if not found then
    raise check_violation;
  end if;
  perform 1 from opencharter_private.signing_guest_code_flows as f
  where (f.company_id, f.flow_id, f.code_operation_id, f.challenge_id) =
    (p_company_id, p_flow_id, work.operation_id, work.challenge_id) for update of f;
  if not found then
    raise check_violation;
  end if;

  checked_at := clock_timestamp();
  perform 1 from opencharter_private.signing_guest_invitations as v
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.invitation_verifier) = (v.company_id, v.verifier)
  join opencharter_private.signing_guest_code_flows as f
    on (f.company_id, f.challenge_id, f.code_operation_id) = (h.company_id, h.id, h.initial_code_operation_id)
  where (v.company_id, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id, f.flow_id) =
    (work.company_id, work.issuance_id, work.intent_operation_id, work.closure_command_id, p_flow_id)
    and (num_nonnulls(v.revoked_at, v.superseded_at, h.consumed_at, h.revoked_at) > 0
      or h.failed_attempts >= 5
      or floor(extract(epoch from checked_at) * 1000) >= f.source_expires_at_ms
      or not review_live
      or not exists (
        select 1 from opencharter_private.signing_envelopes as e
        where (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number, e.state) =
          (p_company_id, bound.envelope_id, bound.review_revision_id, bound.review_revision_number, 'reviewed')
      )
      or not exists (
        select 1 from public.memberships as m
        where (m.company_id, m.id, m.user_id, m.updated_at, m.role) =
          (p_company_id, bound.administrator_membership_id, bound.administrator_id,
            bound.administrator_membership_updated_at, 'admin')
      )
      or exists (
        select 1 from unnest(required_accounts) as expected(id)
        where expected.id is not null and not exists (
          select 1 from auth.users as u
          where u.id = expected.id and u.is_anonymous is false and u.deleted_at is null
            and (u.banned_until is null or u.banned_until <= checked_at)
        )
      ));
  if not found then
    raise check_violation;
  end if;

  update opencharter_private.signing_code_entry_current as c set
    retired_at = checked_at, change_transaction_id = pg_current_xact_id()
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id)
    and c.retired_at is null and c.pending is null;
  if not found and not exists (
    select 1 from opencharter_private.signing_code_entry_current as c
    where (c.company_id, c.flow_id) = (p_company_id, p_flow_id) and c.retired_at is not null
  ) then
    raise check_violation;
  end if;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code entry transition contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing code entry transition requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing code entry transition' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.guard_signing_code_entry_current(),
  opencharter_private.check_signing_code_entry_preparation(),
  opencharter_private.signing_code_entry_proofs_in_use(uuid, text[]),
  opencharter_private.guard_signing_code_entry_proof_reuse(),
  opencharter_private.seed_signing_code_entry_current(),
  opencharter_private.prepare_signing_code_entry_transition(
    uuid, text, bigint, uuid, bigint, uuid, text, text, uuid, bigint, jsonb, uuid, bigint),
  opencharter_private.finish_signing_code_entry_transition(
    uuid, text, bigint, uuid, bigint, uuid, text, text, uuid, bigint, jsonb, uuid, bigint, jsonb, jsonb),
  opencharter_private.retire_invalidated_signing_code_source(uuid, uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator;

-- T174 still uses the original operation and custody after rotation.
-- Its existing INSERT guard has already acquired the company and flow
-- locks. A retirement fences new dispatch; historical lookup is unchanged.
create function opencharter_private.fence_retired_signing_code_dispatch()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if not exists (
    select 1 from opencharter_private.signing_code_entry_current as c
    where (c.company_id, c.flow_id) = (new.company_id, new.flow_id) and c.retired_at is null
  ) then
    raise check_violation;
  end if;
  return null;
end;
$$;

create trigger signing_code_dispatch_check_retirement
  after insert on opencharter_private.signing_code_dispatch_attempts
  for each row execute function opencharter_private.fence_retired_signing_code_dispatch();
alter table opencharter_private.signing_code_dispatch_attempts
  enable always trigger signing_code_dispatch_check_retirement;

revoke all on function opencharter_private.fence_retired_signing_code_dispatch()
from public, anon, authenticated, service_role, authenticator;
