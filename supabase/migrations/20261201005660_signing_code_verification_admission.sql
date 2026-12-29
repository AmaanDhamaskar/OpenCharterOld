-- The immutable slot history also prevents reusing a verification operation
-- after a later command generation replaces this one.
alter table opencharter_private.signing_guest_code_flows
  add constraint signing_guest_code_flows_exact_challenge unique (company_id, flow_id, challenge_id);

create table opencharter_private.signing_code_verification_admissions (
  company_id uuid not null,
  flow_id uuid not null,
  challenge_id uuid not null,
  generation bigint not null check (generation between 2 and 4294967295),
  operation_id uuid not null unique
    check (operation_id::text collate "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  login_role name not null,
  transaction_id xid8 not null,
  expires_at_ms bigint not null check (expires_at_ms between 1 and 9007199254740991),
  primary key (company_id, flow_id, generation),
  foreign key (company_id, flow_id, challenge_id)
    references opencharter_private.signing_guest_code_flows (company_id, flow_id, challenge_id)
);

alter table opencharter_private.signing_code_verification_admissions enable row level security;
alter table opencharter_private.signing_code_verification_admissions force row level security;
revoke all on opencharter_private.signing_code_verification_admissions
  from public, anon, authenticated, service_role, authenticator;

create policy signing_code_verification_admissions_read on opencharter_private.signing_code_verification_admissions
  for select using (false);
create policy signing_code_verification_admissions_create on opencharter_private.signing_code_verification_admissions
  for insert with check (false);
create policy signing_code_verification_admissions_change on opencharter_private.signing_code_verification_admissions
  for update using (false) with check (false);
create policy signing_code_verification_admissions_remove on opencharter_private.signing_code_verification_admissions
  for delete using (false);

create trigger signing_code_verification_admissions_keep_history
  before update or delete on opencharter_private.signing_code_verification_admissions
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_code_verification_admissions_keep_history_on_truncate
  before truncate on opencharter_private.signing_code_verification_admissions
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_code_verification_admissions
  enable always trigger signing_code_verification_admissions_keep_history;
alter table opencharter_private.signing_code_verification_admissions
  enable always trigger signing_code_verification_admissions_keep_history_on_truncate;

-- An admitted generation is unavailable on ordinary pending paths.
-- The original correlation remains online only for its exact admitted login and operation.

create function opencharter_private.read_initial_signing_code_entry_projection(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_admitted_operation_id uuid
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
  left join opencharter_private.signing_code_verification_admissions as a
    on (a.company_id, a.flow_id, a.generation) = (f.company_id, f.flow_id, c.generation)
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
    and ((p_admitted_operation_id is null and a.operation_id is null)
      or (p_admitted_operation_id = a.operation_id and a.login_role = session_user
        and a.transaction_id is distinct from pg_current_xact_id_if_assigned()
        and c.retired_at is not null
        and floor(extract(epoch from clock_timestamp()) * 1000) < a.expires_at_ms))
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

create or replace function opencharter_private.read_initial_signing_code_entry(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid
)
returns jsonb
language sql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
  select opencharter_private.read_initial_signing_code_entry_projection(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, null);
$$;

create function opencharter_private.lock_initial_signing_code_entry_slot(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_command text, p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb,
  p_admitted_operation_id uuid, p_admitted_generation bigint, p_admitted_expires_at_ms bigint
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
  entry_generation bigint;
  source_retired boolean;
  admission opencharter_private.signing_code_verification_admissions;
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
    or num_nonnulls(p_admitted_operation_id, p_admitted_generation, p_admitted_expires_at_ms) not in (0, 3)
    or (p_admitted_operation_id is not null and p_command collate "C" <> 'verify')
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

  select c.generation, c.retired_at is not null into strict entry_generation, source_retired
  from opencharter_private.signing_code_entry_current as c
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id)
  for update of c;

  -- This separate statement sees the winner after waiting on the company
  -- or flow. An expired admission still fences its consumed generation.
  select a.* into admission from opencharter_private.signing_code_verification_admissions as a
  where (a.company_id, a.flow_id, a.generation) = (p_company_id, p_flow_id, entry_generation);
  if p_admitted_operation_id is null then
    if found then
      raise check_violation;
    end if;
  elsif not found or not source_retired
    or (admission.operation_id, admission.generation, admission.expires_at_ms, admission.login_role,
      admission.challenge_id) is distinct from
      (p_admitted_operation_id, p_admitted_generation, p_admitted_expires_at_ms, session_user, p_challenge_id)
    or admission.transaction_id = pg_current_xact_id_if_assigned()
  then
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

  projection := opencharter_private.read_initial_signing_code_entry_projection(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_admitted_operation_id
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
    when 'verify' then least(live_until_ms, floor(extract(epoch from credential.expires_at) * 1000)::bigint,
      p_admitted_expires_at_ms)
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

create or replace function opencharter_private.lock_initial_signing_code_entry(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_command text, p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb
)
returns jsonb
language sql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
  select opencharter_private.lock_initial_signing_code_entry_slot(p_company_id, p_origin,
    p_active_proof_key_generation, p_flow_id, p_active_credential_key_version, p_service_principal_id,
    p_purpose, p_command, p_challenge_id, p_authority_expires_at_ms, p_hint, null, null, null);
$$;

-- Preserve the T184 verdict check and retirement in the same transaction
-- as the exclusive verification reservation.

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

  if floor(extract(epoch from clock_timestamp()) * 1000) >= (locked->>'eligibleUntil')::bigint then
    raise check_violation;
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

-- Only the paired verification path may resolve the retired projection.
-- This helper takes the normal T183 locks and has no comparison effects.
create function opencharter_private.lock_admitted_signing_code_verification(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb,
  p_operation_id uuid, p_generation bigint, p_expires_at_ms bigint
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if num_nulls(p_operation_id, p_generation, p_expires_at_ms) <> 0 then
    raise exception 'Invalid signing initial code entry' using errcode = '23514';
  end if;

  return opencharter_private.lock_initial_signing_code_entry_slot(p_company_id, p_origin,
    p_active_proof_key_generation, p_flow_id, p_active_credential_key_version, p_service_principal_id,
    p_purpose, 'verify', p_challenge_id, p_authority_expires_at_ms, p_hint,
    p_operation_id, p_generation, p_expires_at_ms);
end;
$$;

-- The adapter must observe the original admission COMMIT before calling
-- this from another transaction. This projection alone carries no verifier.
create function opencharter_private.confirm_signing_code_verification_admission(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb,
  p_operation_id uuid, p_generation bigint, p_expires_at_ms bigint
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  perform opencharter_private.lock_admitted_signing_code_verification(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, p_challenge_id, p_authority_expires_at_ms, p_hint,
    p_operation_id, p_generation, p_expires_at_ms);

  return jsonb_build_object('claim', jsonb_build_object(
    'companyId', p_company_id, 'origin', p_origin, 'flowId', p_flow_id, 'challengeId', p_challenge_id,
    'generation', p_generation, 'operationId', p_operation_id, 'expiresAt', p_expires_at_ms
  ), 'status', 'committed', 'retainedSource', 'retired');
end;
$$;

revoke all on function opencharter_private.read_initial_signing_code_entry_projection(uuid, text, bigint, uuid, uuid),
  opencharter_private.lock_initial_signing_code_entry_slot(
    uuid, text, bigint, uuid, bigint, uuid, text, text, uuid, bigint, jsonb, uuid, bigint, bigint),
  opencharter_private.lock_admitted_signing_code_verification(
    uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, jsonb, uuid, bigint, bigint),
  opencharter_private.confirm_signing_code_verification_admission(
    uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, jsonb, uuid, bigint, bigint)
from public, anon, authenticated, service_role, authenticator;
