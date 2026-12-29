-- A private hint for proof verification before any credential lookup.
create function opencharter_private.read_signing_guest_start(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  projection jsonb;
  started_at_ms bigint;
  expires_at_ms bigint;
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

  -- The company and flow primary key bounds this read to one unassigned row.
  -- The stored row supplies the family and the already validated verifiers.
  select jsonb_build_object(
    'binding', jsonb_build_object(
      'companyId', s.company_id, 'origin', s.origin, 'family', s.family, 'flowId', s.flow_id,
      'keyGeneration', s.key_generation, 'bindingGeneration', s.binding_generation,
      'startedAt', s.started_at_ms, 'expiresAt', s.expires_at_ms,
      'cookieVerifier', s.cookie_verifier, 'tabVerifier', s.tab_verifier
    ),
    'current', jsonb_build_object(
      'context', jsonb_build_object(
        'stage', 'redeem', 'flowId', s.flow_id, 'generation', s.command_generation,
        'issuedAt', s.started_at_ms, 'expiresAt', s.expires_at_ms
      ),
      'redeem', s.redeem_verifier, 'continue', s.continue_verifier, 'logout', s.logout_verifier
    )
  ), s.started_at_ms, s.expires_at_ms into strict projection, started_at_ms, expires_at_ms
  from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id, s.origin, s.key_generation) =
    (p_company_id, p_flow_id, p_origin collate "C", p_active_proof_key_generation)
    and s.binding_generation = 1 and s.command_generation = 1;

  -- Sample the database clock after reading, including time spent waiting.
  -- T163 still needs a fresh snapshot and its own ordered locks.
  checked_at_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if checked_at_ms < started_at_ms or checked_at_ms >= expires_at_ms then
    raise check_violation;
  end if;
  return projection;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest start contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest start requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing guest start' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.read_signing_guest_start(uuid, text, bigint, uuid)
from public, anon, authenticated, service_role, authenticator;
