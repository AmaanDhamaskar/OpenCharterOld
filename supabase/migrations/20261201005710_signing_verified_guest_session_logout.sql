-- The credential worker prepares one logout under the T206 locks, then
-- returns its T189 verdict on the same physical transaction.
create function opencharter_private.prepare_verified_signing_guest_session_logout(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_session_id uuid, p_authority_expires_at_ms bigint, p_operation_id uuid
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  locked jsonb;
  proof_check jsonb;
begin
  locked := opencharter_private.lock_verified_signing_guest_session(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, 'session-logout', p_session_id, p_authority_expires_at_ms);

  if p_operation_id is null or p_operation_id = (locked #>> '{state,slot,operationId}')::uuid then
    raise check_violation;
  end if;

  -- T206 includes the other selectors in its projection. Include the
  -- workload and its original deadline even when a tighter deadline wins.
  proof_check := jsonb_build_object(
    'stage', 'verified', 'command', 'session-logout', 'operationId', p_operation_id,
    'backendPid', pg_backend_pid(), 'xid', pg_current_xact_id()::text,
    'loginRole', session_user, 'executionRole', current_user, 'checkedAt', locked->'checkedAt',
    'projection', encode(sha256(convert_to(jsonb_build_array(
      p_service_principal_id, p_authority_expires_at_ms, locked - 'checkedAt')::text, 'UTF8')), 'hex')
  );

  -- Reuse the private T184 transaction-local slot. The existing deferred
  -- check rejects any commit that leaves a preparation in the slot.
  update opencharter_private.signing_code_entry_current as c set pending = proof_check
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id)
    and c.retired_at is not null and c.pending is null;
  if not found then
    raise check_violation;
  end if;
  return locked || jsonb_build_object('proofCheck', proof_check);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing verified guest logout contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing verified guest logout requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing verified guest logout unavailable' using errcode = '42501';
end;
$$;

create function opencharter_private.finish_verified_signing_guest_session_logout(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_session_id uuid, p_authority_expires_at_ms bigint, p_operation_id uuid, p_verdict jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  transaction_id xid8 := pg_current_xact_id_if_assigned();
  proof_check jsonb;
  locked jsonb;
  target_challenge_id uuid;
  verification_operation_id uuid;
  deadline_ms bigint;
  revoked_time timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if transaction_id is null or p_operation_id is null or p_verdict is null
    or octet_length(p_verdict::text) > 2048
  then
    raise check_violation;
  end if;

  -- A plain read is intentional. Only this transaction can see a valid
  -- preparation, and it already holds the company and all T206 row locks.
  select c.pending into strict proof_check
  from opencharter_private.signing_code_entry_current as c
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id)
    and c.retired_at is not null and c.pending is not null;

  if p_verdict is distinct from proof_check || '{"verified":true}'::jsonb
    or (proof_check->>'stage', proof_check->>'command', proof_check->>'operationId',
      proof_check->>'backendPid', proof_check->>'xid', proof_check->>'loginRole', proof_check->>'executionRole')
      is distinct from ('verified', 'session-logout', p_operation_id::text,
        pg_backend_pid()::text, transaction_id::text, session_user::text, current_user::text)
  then
    raise check_violation;
  end if;

  -- T206 requires the retired overlay to have no pending operation. If
  -- revalidation fails, the protected subtransaction restores the slot.
  update opencharter_private.signing_code_entry_current as c set pending = null
  where (c.company_id, c.flow_id, c.pending) = (p_company_id, p_flow_id, proof_check);
  if not found then
    raise check_violation;
  end if;

  locked := opencharter_private.lock_verified_signing_guest_session(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, 'session-logout', p_session_id, p_authority_expires_at_ms);
  if (locked->>'checkedAt')::bigint < (proof_check->>'checkedAt')::bigint
    or proof_check->>'projection' is distinct from encode(sha256(convert_to(jsonb_build_array(
      p_service_principal_id, p_authority_expires_at_ms, locked - 'checkedAt')::text, 'UTF8')), 'hex')
  then
    raise check_violation;
  end if;

  target_challenge_id := (locked #>> '{state,slot,source,challenge,challengeId}')::uuid;
  verification_operation_id := (locked #>> '{state,slot,operationId}')::uuid;
  deadline_ms := least((locked #>> '{state,authorityExpiresAt}')::bigint,
    (locked #>> '{state,session,expiresAt}')::bigint);

  -- Successful verification already retired pending and retained proof
  -- authority. Preserve those rows and invalidate the exact T195 claim
  -- irreversibly, including when another retirement invalidated it first.
  update opencharter_private.signing_code_verification_admissions as a set invalidated = true
  where (a.company_id, a.flow_id, a.challenge_id, a.operation_id, a.generation, a.login_role) =
    (p_company_id, p_flow_id, target_challenge_id, verification_operation_id,
      (locked #>> '{state,slot,source,generation}')::bigint, session_user)
    and not a.invalidated;
  if not found and not exists (
    select 1 from opencharter_private.signing_code_verification_admissions as a
    where (a.company_id, a.operation_id) = (p_company_id, verification_operation_id)
      and a.invalidated
  ) then
    raise check_violation;
  end if;

  revoked_time := clock_timestamp();
  if floor(extract(epoch from revoked_time) * 1000)::bigint not between (locked->>'checkedAt')::bigint and deadline_ms - 1 then
    raise check_violation;
  end if;
  update opencharter_private.signing_guest_sessions as s set revoked_at = revoked_time
  where (s.company_id, s.id, s.challenge_id) = (p_company_id, p_session_id, target_challenge_id)
    and s.revoked_at is null;
  if not found then
    raise check_violation;
  end if;

  -- A session logout changes no recipient, document or envelope disposition.
  -- Keep the original verification event and receipt as recorded.
  set constraints opencharter_private.signing_code_entry_current_no_pending_commit immediate;
  set constraints opencharter_private.signing_code_entry_current_no_pending_commit deferred;
  if floor(extract(epoch from clock_timestamp()) * 1000)::bigint >= deadline_ms then
    raise check_violation;
  end if;
  return '{"status":"revoked"}'::jsonb;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing verified guest logout contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing verified guest logout requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing verified guest logout unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.prepare_verified_signing_guest_session_logout(uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, uuid),
  opencharter_private.finish_verified_signing_guest_session_logout(uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator;
