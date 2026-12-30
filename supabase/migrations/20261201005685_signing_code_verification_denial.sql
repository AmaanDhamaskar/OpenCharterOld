-- Preserve the exact T155 lifetime when a later live authority deadline
-- shortens the original command bundle without changing the binding.
alter table opencharter_private.signing_code_entry_current
  add column retry_expires_at_ms bigint check (
    retry_expires_at_ms is null or (
      retired_at is not null and generation > 2
      and retry_expires_at_ms between issued_at_ms + 1 and 9007199254740991
    )
  );

-- T184 shares the same resolved projection for reads, locks and admissions.
-- A shorter T212 bundle must govern all three.
create or replace function opencharter_private.resolve_initial_signing_code_entry_slot(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_command text, p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb,
  p_admitted_operation_id uuid, p_admitted_generation bigint, p_admitted_expires_at_ms bigint,
  p_lock boolean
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

  if num_nulls(p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_lock) <> 0
    or octet_length(p_origin) not between 9 and 512
    or p_active_proof_key_generation not between 1 and 4294967295
  then
    raise check_violation;
  end if;

  if not p_lock then
    -- Ordinary hints have no admission coordinates and cannot resolve a consumed slot.
    if num_nonnulls(p_active_credential_key_version, p_service_principal_id, p_purpose, p_command,
      p_challenge_id, p_authority_expires_at_ms, p_hint, p_admitted_operation_id,
      p_admitted_generation, p_admitted_expires_at_ms) <> 0
    then
      raise check_violation;
    end if;
  else
    if num_nulls(p_active_credential_key_version, p_service_principal_id, p_purpose, p_command,
      p_authority_expires_at_ms, p_hint) <> 0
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
    elsif not found or not source_retired or admission.invalidated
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
        'expiresAt', coalesce(c.retry_expires_at_ms, f.bundle_expires_at_ms),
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
    and (a.operation_id is null or (p_lock and a.operation_id = p_admitted_operation_id))
    and (f.binding_generation, f.command_generation, f.last_continue_sequence) = (1, 2, 0)
    and w.issuance_transaction_id is distinct from pg_current_xact_id_if_assigned()
    and (v.purpose, f.family) in (('sign', 'signer'), ('view', 'viewer'))
    and f.family = v.recipient_role and v.format_version = 1 and v.attempt_id is null
    and f.source_expires_at_ms = least(f.bundle_expires_at_ms, times.challenge_expires_at_ms,
      times.invitation_expires_at_ms);

  checked_at := clock_timestamp();
  checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  if checked_at_ms < (projection #>> '{current,context,issuedAt}')::bigint
    or checked_at_ms >= (projection #>> '{current,context,expiresAt}')::bigint
  then
    raise check_violation;
  end if;
  if not p_lock then
    return projection;
  end if;

  if projection is distinct from p_hint
    or (p_command collate "C" = 'continue' and projection->'retained' = 'null'::jsonb)
  then
    raise check_violation;
  end if;

  -- All locks are held. Use wall time and the command's exclusive deadline,
  -- independent of SMTP state, the work dispatch deadline and code custody.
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

create function opencharter_private.check_signing_code_denial_proofs(p_company_id uuid, p_proofs text[])
returns void
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if cardinality(p_proofs) is distinct from 4
    or (select count(distinct proof collate "C") from unnest(p_proofs) as p(proof)
      where octet_length(proof) = 43 and proof collate "C" ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$') <> 4
    or exists (
      select 1 from opencharter_private.signing_guest_starts as s
      where s.company_id = p_company_id and p_proofs collate "C" &&
        array[s.cookie_verifier, s.tab_verifier, s.redeem_verifier, s.continue_verifier, s.logout_verifier]
    ) or exists (
      select 1 from opencharter_private.signing_guest_code_flows as f
      where f.company_id = p_company_id and p_proofs collate "C" &&
        array[f.cookie_verifier, f.tab_verifier, f.verify_verifier, f.resend_verifier, f.continue_verifier,
          f.logout_verifier, f.source_continue_verifier]
    ) or exists (
      select 1 from opencharter_private.signing_verified_guest_flows as v
      where v.company_id = p_company_id and p_proofs collate "C" &&
        array[v.tab_verifier, v.open_notice_verifier, v.logout_verifier]
    ) or opencharter_private.signing_code_entry_proofs_in_use(p_company_id, p_proofs)
  then
    raise check_violation;
  end if;
end;
$$;

create or replace function opencharter_private.guard_signing_code_entry_current()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  live record;
  checked_at timestamptz;
  checked_at_ms bigint;
begin
  if old.retired_at is not null and new.generation = old.generation + 1 then
    -- A retired source can advance only after its own prepared denial.
    -- Keep the original retirement and the T184 sequence high-water mark.
    if (new.company_id, new.flow_id, new.retired_at) is distinct from
        (old.company_id, old.flow_id, old.retired_at)
      or num_nonnulls(old.pending, new.pending) <> 0
      or old.generation >= 4294967295
      or new.change_transaction_id is distinct from pg_current_xact_id_if_assigned()
      or new.change_transaction_id is not distinct from old.change_transaction_id
      or new.last_continue_sequence is distinct from greatest(old.last_continue_sequence, new.generation - 2)
    then
      raise check_violation;
    end if;

    select p.checked_at_ms, p.finish_before_ms, a.expires_at_ms as admission_expires_at_ms,
      f.expires_at_ms as binding_expires_at_ms, h.expires_at as challenge_expires_at,
      least(coalesce(old.retry_expires_at_ms, f.bundle_expires_at_ms),
        p.authority_expires_at_ms) as next_expires_at_ms,
      m.event_times, m.event_times[cardinality(m.event_times)] as charge_at
    into strict live
    from opencharter_private.signing_code_verification_preparations as p
    join opencharter_private.signing_code_verification_admissions as a
      using (company_id, flow_id, challenge_id, generation, operation_id, login_role)
    join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id, challenge_id)
    join opencharter_private.signing_guest_challenges as h
      on (h.company_id, h.id, h.initial_code_operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
    join opencharter_private.signing_guest_code_receipts as r
      on (r.company_id, r.operation_id) = (p.company_id, p.operation_id)
    join opencharter_private.signing_guest_limits as m
      on (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
        (p.company_id, p.envelope_id, p.review_revision_id, p.assignment_id, 'failure')
    where (p.company_id, p.flow_id, p.generation, p.backend_pid, p.transaction_id, p.login_role) =
      (old.company_id, old.flow_id, old.generation, pg_backend_pid(), new.change_transaction_id, session_user)
      and not a.invalidated and a.transaction_id <> p.transaction_id
      and (f.binding_generation, f.key_generation) = (p.binding_generation, p.proof_key_generation)
      and (r.envelope_id, r.review_revision_id, r.assignment_id, r.challenge_id, r.guest_login,
        r.purpose, r.command, r.outcome) =
        (p.envelope_id, p.review_revision_id, p.assignment_id, p.challenge_id, session_user,
          p.purpose, 'verify_code', 'metered_denial')
      and r.attempt_id is null and h.consumed_at is null and h.revoked_at is null
      and h.failed_attempts = p.challenge_failures + 1 and h.failed_attempts < 5
      and m.event_ids[cardinality(m.event_ids)] = p.operation_id;

    checked_at := clock_timestamp();
    checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
    if new.retry_expires_at_ms is distinct from live.next_expires_at_ms
      or new.issued_at_ms not between live.checked_at_ms and checked_at_ms
      or checked_at_ms >= least(live.finish_before_ms, live.admission_expires_at_ms,
        live.binding_expires_at_ms, live.next_expires_at_ms,
        floor(extract(epoch from live.challenge_expires_at) * 1000)::bigint)
      or live.charge_at < greatest(transaction_timestamp(), to_timestamp(live.checked_at_ms / 1000.0))
      or live.charge_at > checked_at
      or (select count(*) from unnest(live.event_times) as e(event_time)
        where e.event_time > checked_at - interval '30 minutes') >= 10
    then
      raise check_violation;
    end if;

    perform opencharter_private.check_signing_code_denial_proofs(new.company_id,
      array[new.verify_verifier, new.resend_verifier, new.continue_verifier, new.logout_verifier]);
    return new;
  end if;

  if new.retry_expires_at_ms is distinct from old.retry_expires_at_ms
    or (new.company_id, new.flow_id) is distinct from (old.company_id, old.flow_id)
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
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code entry transition contention' using errcode = '40001';
  when others then
    raise exception 'Invalid signing code entry transition' using errcode = '23514';
end;
$$;

-- Apply one tentative denial on the T196 connection. The existing
-- verification preparation stays pending, so this operation cannot commit
-- until T198 supplies the paired finish and its deferred checks.
create function opencharter_private.apply_signing_code_verification_denial(
  p_company_id uuid, p_continuation_id uuid, p_transaction jsonb, p_hint jsonb, p_result jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  prepared opencharter_private.signing_code_verification_preparations;
  admission opencharter_private.signing_code_verification_admissions;
  locked jsonb;
  context jsonb;
  candidate jsonb := p_result->'rotation';
  candidate_at_ms bigint;
  candidate_expires_at_ms bigint;
  proofs text[];
  checked_at timestamptz;
  checked_at_ms bigint;
  finish_before_ms bigint;
  assignment_failures integer;
  failure_event_ids uuid[];
  failure_event_times timestamptz[];
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  if p_transaction is distinct from jsonb_build_object(
    'backendPid', pg_backend_pid(), 'xid', pg_current_xact_id_if_assigned()::text, 'loginRole', session_user
  ) or p_result is distinct from jsonb_build_object('verdict', 'unequal', 'rotation', candidate)
    or candidate is null or octet_length(p_result::text) > 2048
  then
    raise check_violation;
  end if;

  select p.* into strict prepared
  from opencharter_private.signing_code_verification_preparations as p
  where (p.company_id, p.continuation_id, p.backend_pid, p.transaction_id, p.login_role) =
    (p_company_id, p_continuation_id, pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user);

  select a.* into strict admission
  from opencharter_private.signing_code_verification_admissions as a
  where (a.company_id, a.flow_id, a.generation, a.challenge_id, a.operation_id, a.login_role) =
    (p_company_id, prepared.flow_id, prepared.generation, prepared.challenge_id, prepared.operation_id, session_user)
    and not a.invalidated and a.transaction_id <> prepared.transaction_id;

  if exists (
    select 1 from opencharter_private.signing_guest_code_receipts as r
    where (r.company_id, r.operation_id) = (p_company_id, prepared.operation_id)
  ) then
    raise check_violation;
  end if;

  -- Reuse the already-held T195 authority and credential locks. The exact
  -- hint contains stored verifiers only and is checked against live rows.
  locked := opencharter_private.lock_admitted_signing_code_verification(
    p_company_id, p_hint #>> '{binding,origin}', prepared.proof_key_generation,
    prepared.flow_id, prepared.credential_key_version, prepared.service_principal_id,
    prepared.purpose, prepared.challenge_id, prepared.authority_expires_at_ms, p_hint,
    prepared.operation_id, prepared.generation, admission.expires_at_ms);
  context := locked #> '{entry,current,context}';
  if context #> '{challenge,scope}' is distinct from jsonb_build_object(
    'companyId', p_company_id, 'envelopeId', prepared.envelope_id,
    'reviewRevisionId', prepared.review_revision_id, 'assignmentId', prepared.assignment_id,
    'purpose', prepared.purpose, 'attemptId', null
  ) or (context #>> '{challenge,invitationId}')::uuid is distinct from prepared.invitation_id
    or (locked #>> '{entry,binding,bindingGeneration}')::bigint is distinct from prepared.binding_generation
  then
    raise check_violation;
  end if;

  finish_before_ms := least(prepared.finish_before_ms, (locked->>'eligibleUntil')::bigint,
    (locked #>> '{entry,binding,expiresAt}')::bigint);
  checked_at := clock_timestamp();
  checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  if checked_at_ms not between prepared.checked_at_ms and finish_before_ms - 1 then
    raise check_violation;
  end if;

  if prepared.challenge_failures = 4 then
    if candidate <> 'null'::jsonb then
      raise check_violation;
    end if;
  else
    candidate_at_ms := (candidate #>> '{context,issuedAt}')::bigint;
    candidate_expires_at_ms := least((context->>'expiresAt')::bigint, prepared.authority_expires_at_ms);
    proofs := array[candidate->>'verify', candidate->>'resend', candidate->>'continue', candidate->>'logout'];
    if prepared.generation >= 4294967295 or candidate_at_ms is null
      or candidate_at_ms not between prepared.checked_at_ms and checked_at_ms
      or candidate is distinct from jsonb_build_object(
        'context', context || jsonb_build_object('generation', prepared.generation + 1,
          'issuedAt', candidate_at_ms, 'expiresAt', candidate_expires_at_ms),
        'verify', proofs[1], 'resend', proofs[2], 'continue', proofs[3], 'logout', proofs[4]
      )
    then
      raise check_violation;
    end if;
    perform opencharter_private.check_signing_code_denial_proofs(p_company_id, proofs);
  end if;

  -- The exact T42 row was locked in prepare. Its rolling eligibility may
  -- improve while the worker compares, even though no writer can enter.
  select m.event_ids, m.event_times into strict failure_event_ids, failure_event_times
  from opencharter_private.signing_guest_limits as m
  where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
    (p_company_id, prepared.envelope_id, prepared.review_revision_id, prepared.assignment_id, 'failure');
  checked_at := clock_timestamp();
  select count(*) into assignment_failures
  from unnest(failure_event_times) as e(event_time)
  where e.event_time > checked_at - interval '30 minutes';

  if assignment_failures > prepared.assignment_failures or assignment_failures >= 10
    or prepared.operation_id = any(failure_event_ids)
    or floor(extract(epoch from checked_at) * 1000) >= finish_before_ms
  then
    raise check_violation;
  end if;

  update opencharter_private.signing_guest_challenges as h
  set failed_attempts = h.failed_attempts + 1
  where (h.company_id, h.id, h.failed_attempts) =
    (p_company_id, prepared.challenge_id, prepared.challenge_failures)
    and h.consumed_at is null and h.revoked_at is null;
  if not found then
    raise check_violation;
  end if;

  if opencharter_private.meter_signing_guest_limit(p_company_id, prepared.envelope_id,
    prepared.review_revision_id, prepared.assignment_id, 'record_failure', prepared.operation_id)
    is distinct from 'allowed'
  then
    raise check_violation;
  end if;

  insert into opencharter_private.signing_guest_code_receipts (
    company_id, envelope_id, review_revision_id, assignment_id, purpose, attempt_id, challenge_id,
    command, operation_id, guest_login, outcome
  ) values (
    p_company_id, prepared.envelope_id, prepared.review_revision_id, prepared.assignment_id,
    prepared.purpose, null, prepared.challenge_id, 'verify_code', prepared.operation_id, session_user, 'metered_denial'
  );

  if candidate <> 'null'::jsonb then
    checked_at := clock_timestamp();
    select count(*) into assignment_failures
    from opencharter_private.signing_guest_limits as m
    cross join lateral unnest(m.event_times) as e(event_time)
    where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
      (p_company_id, prepared.envelope_id, prepared.review_revision_id, prepared.assignment_id, 'failure')
      and e.event_time > checked_at - interval '30 minutes';

    if assignment_failures < 10 then
      update opencharter_private.signing_code_entry_current as c set
        generation = c.generation + 1,
        last_continue_sequence = greatest(c.last_continue_sequence, c.generation - 1),
        issued_at_ms = candidate_at_ms, retry_expires_at_ms = candidate_expires_at_ms,
        verify_verifier = proofs[1], resend_verifier = proofs[2], continue_verifier = proofs[3],
        logout_verifier = proofs[4], change_transaction_id = prepared.transaction_id
      where (c.company_id, c.flow_id, c.generation) = (p_company_id, prepared.flow_id, prepared.generation)
        and c.retired_at is not null and c.pending is null;
      if not found then
        raise check_violation;
      end if;
    end if;
  end if;

  if floor(extract(epoch from clock_timestamp()) * 1000) >= finish_before_ms then
    raise check_violation;
  end if;

  return jsonb_build_object('transaction', p_transaction, 'continuationId', prepared.continuation_id,
    'receipt', jsonb_build_object('outcome', 'metered_denial', 'target', jsonb_build_object(
      'companyId', p_company_id, 'envelopeId', prepared.envelope_id, 'reviewRevisionId', prepared.review_revision_id,
      'assignmentId', prepared.assignment_id, 'purpose', prepared.purpose, 'attemptId', null,
      'challengeId', prepared.challenge_id, 'operationId', prepared.operation_id,
      'command', 'verify_code', 'loginRole', session_user
    )));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code verification denial contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing code verification denial requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing code verification denial' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.check_signing_code_denial_proofs(uuid, text[]),
  opencharter_private.apply_signing_code_verification_denial(uuid, uuid, jsonb, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator;
