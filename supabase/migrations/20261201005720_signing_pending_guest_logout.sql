-- T215 ends only the exact pending stage. No private preparation can
-- survive its transaction, even if a caller stops before checking a proof.
create table opencharter_private.signing_guest_start_logout_pending (
  company_id uuid not null,
  flow_id uuid not null,
  proof_check jsonb not null check (jsonb_typeof(proof_check) = 'object' and octet_length(proof_check::text) <= 2048),
  verified boolean not null default false,
  primary key (company_id, flow_id),
  foreign key (company_id, flow_id) references opencharter_private.signing_guest_starts (company_id, flow_id)
    on delete cascade
);

alter table opencharter_private.signing_guest_start_logout_pending enable row level security;
alter table opencharter_private.signing_guest_start_logout_pending force row level security;
revoke all on opencharter_private.signing_guest_start_logout_pending
  from public, anon, authenticated, service_role, authenticator;

create policy signing_guest_start_logout_pending_read on opencharter_private.signing_guest_start_logout_pending
  for select using (false);
create policy signing_guest_start_logout_pending_create on opencharter_private.signing_guest_start_logout_pending
  for insert with check (false);
create policy signing_guest_start_logout_pending_change on opencharter_private.signing_guest_start_logout_pending
  for update using (false) with check (false);
create policy signing_guest_start_logout_pending_remove on opencharter_private.signing_guest_start_logout_pending
  for delete using (false);

create function opencharter_private.check_signing_guest_start_logout_pending()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if not old.verified then
      raise exception 'Invalid signing guest start logout' using errcode = '23514';
    end if;
    return old;
  end if;

  if exists (
    select 1 from opencharter_private.signing_guest_start_logout_pending as p
    where (p.company_id, p.flow_id) = (new.company_id, new.flow_id)
  ) then
    raise exception 'Invalid signing guest start logout' using errcode = '23514';
  end if;
  return null;
end;
$$;

create constraint trigger signing_guest_start_logout_no_pending_commit
  after insert or update on opencharter_private.signing_guest_start_logout_pending
  deferrable initially deferred for each row
  execute function opencharter_private.check_signing_guest_start_logout_pending();
alter table opencharter_private.signing_guest_start_logout_pending
  enable always trigger signing_guest_start_logout_no_pending_commit;

-- The exact start deletion clears the checked preparation with the FK.
-- A cleanup or conversion cannot clear an unfinished preparation.
create trigger signing_guest_start_logout_require_verdict
  before delete on opencharter_private.signing_guest_start_logout_pending
  for each row execute function opencharter_private.check_signing_guest_start_logout_pending();
alter table opencharter_private.signing_guest_start_logout_pending
  enable always trigger signing_guest_start_logout_require_verdict;

create or replace function opencharter_private.guard_signing_guest_start()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  proofs text[];
  checked_at_ms bigint;
  retained_count integer;
  live_count integer;
begin
  if tg_op = 'DELETE' then
    -- Expiry retirement requires only pending-start privileges. Keep the
    -- assigned-flow and work lookup out of this branch entirely.
    if old.expires_at_ms <= floor(extract(epoch from clock_timestamp()) * 1000) then
      return old;
    end if;

    -- The logout lane needs no assigned-flow or work privileges. Other
    -- callers can still take the original conversion path below.
    begin
      if exists (
        select 1 from opencharter_private.signing_guest_start_logout_pending as p
        where (p.company_id, p.flow_id) = (old.company_id, old.flow_id)
          and p.verified
          and (p.proof_check->>'transactionId', p.proof_check->>'backend',
            p.proof_check->>'login', p.proof_check->>'role') =
            (pg_current_xact_id_if_assigned()::text, pg_backend_pid()::text, session_user::text, current_user::text)
          and floor(extract(epoch from clock_timestamp()) * 1000) < (p.proof_check->>'eligibleUntil')::bigint
      ) then
        return old;
      end if;
    exception when insufficient_privilege then
      null;
    end;
    begin
      if not exists (
        select 1 from opencharter_private.signing_guest_code_flows as f
        join opencharter_private.signing_initial_code_work as w
          on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
        where (f.company_id, f.flow_id, f.origin, f.family, f.key_generation, f.binding_generation,
          f.started_at_ms, f.expires_at_ms, f.cookie_verifier, f.tab_verifier, f.source_continue_verifier) =
          (old.company_id, old.flow_id, old.origin, old.family, old.key_generation, old.binding_generation,
            old.started_at_ms, old.expires_at_ms, old.cookie_verifier, old.tab_verifier, old.continue_verifier)
          and w.issuance_transaction_id = pg_current_xact_id_if_assigned()
      ) then
        raise check_violation;
      end if;
    exception when check_violation or insufficient_privilege then
      raise exception 'Invalid signing guest start' using errcode = '23514';
    end;
    return old;
  end if;

  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  proofs := array[new.cookie_verifier, new.tab_verifier, new.redeem_verifier,
    new.continue_verifier, new.logout_verifier];
  if (select count(distinct proof collate "C") from unnest(proofs) as p(proof)
      where octet_length(proof) = 43 and proof collate "C" ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$') <> 5
  then
    raise exception 'Invalid signing guest start' using errcode = '23514';
  end if;

  -- The company row exists before every start, including the first. All start
  -- state reads occur in fresh statements after this lock has been acquired.
  perform 1 from public.companies as c where c.id = new.company_id for update of c;
  if not found then
    raise exception 'Invalid signing guest start' using errcode = '23514';
  end if;

  checked_at_ms := floor(extract(epoch from clock_timestamp()) * 1000);
  if not coalesce(new.started_at_ms <= checked_at_ms and checked_at_ms < new.expires_at_ms, false) then
    raise exception 'Invalid signing guest start' using errcode = '23514';
  end if;

  select count(*), count(*) filter (where s.expires_at_ms > checked_at_ms)
    into retained_count, live_count
  from opencharter_private.signing_guest_starts as s
  where s.company_id = new.company_id;

  if exists (
    select 1 from opencharter_private.signing_guest_starts as s
    where s.company_id = new.company_id and (
      s.flow_id = new.flow_id or proofs collate "C" && array[s.cookie_verifier, s.tab_verifier,
        s.redeem_verifier, s.continue_verifier, s.logout_verifier]
    )
  ) then
    raise unique_violation;
  end if;

  if exists (
    select 1 from opencharter_private.signing_guest_code_flows as f
    where f.company_id = new.company_id and (f.flow_id = new.flow_id or proofs collate "C" &&
      array[f.cookie_verifier, f.tab_verifier, f.verify_verifier, f.resend_verifier,
        f.continue_verifier, f.logout_verifier, f.source_continue_verifier])
  ) then
    raise unique_violation;
  end if;

  if live_count >= 16 or retained_count >= 32 then
    raise sqlstate 'OC156';
  end if;
  return new;
end;
$$;


create function opencharter_private.lock_signing_guest_start_logout(
  p_company_id uuid, p_origin text, p_family text, p_flow_id uuid, p_active_proof_key_generation bigint,
  p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  entry jsonb;
  checked_at_ms bigint;
  eligible_until_ms bigint;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if num_nulls(p_company_id, p_origin, p_family, p_flow_id, p_active_proof_key_generation,
    p_authority_expires_at_ms, p_hint) <> 0
    or p_challenge_id is not null or p_family collate "C" not in ('signer', 'viewer')
    or octet_length(p_origin) not between 9 and 512
    or p_active_proof_key_generation not between 1 and 4294967295
    or p_authority_expires_at_ms not between 0 and 9007199254740991 or octet_length(p_hint::text) > 4096
  then
    raise check_violation;
  end if;

  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  -- Fresh statements after the company and exact start locks. A converted
  -- start is absent here, even if the caller's original T173 hint was live.
  perform 1 from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id, s.origin, s.family, s.key_generation, s.binding_generation, s.command_generation) =
    (p_company_id, p_flow_id, p_origin collate "C", p_family collate "C", p_active_proof_key_generation, 1, 1)
  for update of s;
  if not found then
    raise check_violation;
  end if;

  entry := opencharter_private.read_signing_guest_start(p_company_id, p_origin, p_active_proof_key_generation, p_flow_id);
  checked_at_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  eligible_until_ms := least(p_authority_expires_at_ms, (entry #>> '{current,context,expiresAt}')::bigint);
  if entry is distinct from p_hint
    or checked_at_ms not between (entry #>> '{current,context,issuedAt}')::bigint and eligible_until_ms - 1
  then
    raise check_violation;
  end if;
  return jsonb_build_object('entry', entry, 'checkedAt', checked_at_ms, 'eligibleUntil', eligible_until_ms);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest start logout contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest start logout requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing guest start logout' using errcode = '23514';
end;
$$;

-- Bind both calls to the authenticated login, effective execution role,
-- physical session, top-level transaction, workload and locked projection.
create function opencharter_private.signing_guest_start_logout_proof_check(
  p_locked jsonb, p_operation_id uuid, p_service_principal_id uuid, p_authority_expires_at_ms bigint
)
returns jsonb
language sql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'stage', 'redeem', 'command', 'logout', 'operationId', p_operation_id, 'sourceOrChallengeId', null::uuid,
    'transactionId', pg_current_xact_id()::text, 'backend', pg_backend_pid(), 'login', session_user, 'role', current_user,
    'checkedAt', p_locked->'checkedAt', 'eligibleUntil', p_locked->'eligibleUntil',
    'projection', encode(sha256(convert_to(jsonb_build_array(
      p_service_principal_id, p_authority_expires_at_ms, p_locked->'entry')::text, 'UTF8')), 'hex')
  );
$$;

create function opencharter_private.prepare_signing_guest_start_logout(
  p_company_id uuid, p_origin text, p_family text, p_flow_id uuid, p_active_proof_key_generation bigint,
  p_service_principal_id uuid, p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb, p_operation_id uuid
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  locked jsonb;
  proof_check jsonb;
begin
  if p_service_principal_id is null or p_operation_id is null
    or p_operation_id::text collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  then
    raise check_violation;
  end if;
  locked := opencharter_private.lock_signing_guest_start_logout(p_company_id, p_origin, p_family, p_flow_id,
    p_active_proof_key_generation, p_challenge_id, p_authority_expires_at_ms, p_hint);
  proof_check := opencharter_private.signing_guest_start_logout_proof_check(
    locked, p_operation_id, p_service_principal_id, p_authority_expires_at_ms);

  insert into opencharter_private.signing_guest_start_logout_pending (company_id, flow_id, proof_check)
  values (p_company_id, p_flow_id, proof_check);
  if floor(extract(epoch from clock_timestamp()) * 1000) >= (locked->>'eligibleUntil')::bigint then
    raise check_violation;
  end if;
  return locked || jsonb_build_object('proofCheck', proof_check);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest start logout contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest start logout requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing guest start logout' using errcode = '23514';
end;
$$;

create function opencharter_private.finish_signing_guest_start_logout(
  p_company_id uuid, p_origin text, p_family text, p_flow_id uuid, p_active_proof_key_generation bigint,
  p_service_principal_id uuid, p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb, p_operation_id uuid,
  p_verdict jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  locked jsonb;
  prepared jsonb;
  expected jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if p_operation_id is null or p_service_principal_id is null or p_verdict is null
    or octet_length(p_verdict::text) > 2048 or pg_current_xact_id_if_assigned() is null
  then
    raise check_violation;
  end if;

  -- A prepared row can only be visible to the transaction that owns the locks.
  select p.proof_check into strict prepared
  from opencharter_private.signing_guest_start_logout_pending as p
  where (p.company_id, p.flow_id) = (p_company_id, p_flow_id) and not p.verified;

  if p_verdict is distinct from prepared || '{"verified":true}'::jsonb
    or (prepared->>'transactionId', prepared->>'backend', prepared->>'login', prepared->>'role') is distinct from
      (pg_current_xact_id_if_assigned()::text, pg_backend_pid()::text, session_user::text, current_user::text)
  then
    raise check_violation;
  end if;

  locked := opencharter_private.lock_signing_guest_start_logout(p_company_id, p_origin, p_family, p_flow_id,
    p_active_proof_key_generation, p_challenge_id, p_authority_expires_at_ms, p_hint);
  expected := opencharter_private.signing_guest_start_logout_proof_check(
    locked, p_operation_id, p_service_principal_id, p_authority_expires_at_ms);
  if prepared - 'checkedAt' is distinct from expected - 'checkedAt'
    or (locked->>'checkedAt')::bigint < (prepared->>'checkedAt')::bigint
  then
    raise check_violation;
  end if;

  update opencharter_private.signing_guest_start_logout_pending as p set verified = true
  where (p.company_id, p.flow_id) = (p_company_id, p_flow_id);
  delete from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id) = (p_company_id, p_flow_id);
  if not found or exists (
    select 1 from opencharter_private.signing_guest_start_logout_pending as p
    where (p.company_id, p.flow_id) = (p_company_id, p_flow_id)
  ) or floor(extract(epoch from clock_timestamp()) * 1000) >= (locked->>'eligibleUntil')::bigint then
    raise check_violation;
  end if;

  return '{"status":"revoked"}'::jsonb;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest start logout contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest start logout requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing guest start logout' using errcode = '23514';
end;
$$;

create or replace function opencharter_private.finish_signing_code_entry_transition(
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
  expires_at_ms bigint;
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
    if p_command collate "C" = 'verify' then
      expires_at_ms := (locked->>'eligibleUntil')::bigint;
      insert into opencharter_private.signing_code_verification_admissions (
        company_id, flow_id, challenge_id, generation, operation_id, login_role, transaction_id, expires_at_ms
      ) values (
        p_company_id, p_flow_id, p_challenge_id, state.generation, p_operation_id, session_user,
        transaction_id, expires_at_ms
      ) on conflict do nothing;
      if not found then
        raise check_violation;
      end if;
    end if;

    update opencharter_private.signing_code_entry_current as c set
      retired_at = coalesce(c.retired_at, clock_timestamp()),
      change_transaction_id = case when c.retired_at is null then transaction_id else c.change_transaction_id end,
      pending = null
    where (c.company_id, c.flow_id) = (p_company_id, p_flow_id);
  end if;

  if p_command collate "C" = 'logout' then
    -- T183 holds this exact open challenge and fences an admitted verification
    -- generation. T35 permits revocation after expiry or exhaustion.
    update opencharter_private.signing_guest_challenges as h set revoked_at = clock_timestamp()
    where (h.company_id, h.id, h.initial_code_operation_id) = (p_company_id, p_challenge_id,
      (locked #>> '{entry,correlation,operationId}')::uuid)
      and h.consumed_at is null and h.revoked_at is null;
    if not found then
      raise check_violation;
    end if;
  end if;

  if floor(extract(epoch from clock_timestamp()) * 1000) >= (locked->>'eligibleUntil')::bigint then
    raise check_violation;
  end if;
  if p_command collate "C" = 'logout' then
    return '{"status":"revoked"}'::jsonb;
  end if;
  if p_command collate "C" = 'verify' then
    -- A tentative claim cannot assert a committed admission.
    return jsonb_build_object('companyId', p_company_id, 'origin', p_origin, 'flowId', p_flow_id,
      'challengeId', p_challenge_id, 'generation', state.generation, 'operationId', p_operation_id,
      'expiresAt', expires_at_ms);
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


revoke all on function
  opencharter_private.check_signing_guest_start_logout_pending(),
  opencharter_private.lock_signing_guest_start_logout(uuid, text, text, uuid, bigint, uuid, bigint, jsonb),
  opencharter_private.signing_guest_start_logout_proof_check(jsonb, uuid, uuid, bigint),
  opencharter_private.prepare_signing_guest_start_logout(uuid, text, text, uuid, bigint, uuid, uuid, bigint, jsonb, uuid),
  opencharter_private.finish_signing_guest_start_logout(uuid, text, text, uuid, bigint, uuid, uuid, bigint, jsonb, uuid, jsonb),
  opencharter_private.finish_signing_code_entry_transition(
    uuid, text, bigint, uuid, bigint, uuid, text, text, uuid, bigint, jsonb, uuid, bigint, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator;
