-- Shared by the isolated settlement fixtures and the independent contenders.
create function pg_temp.code_settlement_input(a jsonb, p_outcome text)
returns jsonb language sql volatile as $$
  select a || jsonb_build_object(
    'observation', gen_random_uuid(), 'observer', gen_random_uuid(), 'outcome', p_outcome,
    'evidence', gen_random_uuid(), 'receipt', case when p_outcome = 'accepted' then gen_random_uuid() end
  )
$$;

create function pg_temp.code_settlement_call(a jsonb, p_recover boolean default false)
returns text language sql immutable as $$
  select format('select opencharter_private.%I(%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    case when p_recover then 'find_initial_signing_code_observation' else 'record_initial_signing_code_observation' end,
    a->>'company', a->>'operation', a->>'command', a->>'dispatch', a->>'worker', a->>'fence', a->>'generation',
    a->>'observation', a->>'observer', a->>'outcome', a->>'evidence', a->>'receipt')
$$;

create function pg_temp.code_settlement_insert(p_command uuid, p_suffix text default '')
returns text language sql immutable as $$
  select format('insert into opencharter_private.signing_code_observations (
    company_id, operation_id, issuance_command_id, dispatch_id, worker_instance_id, fence, generation,
    command_id, service_principal_id, outcome, evidence_id, handoff_receipt_id,
    envelope_id, event_sequence, event_digest
  )
  select company_id, operation_id, issuance_command_id, dispatch_id, worker_instance_id, fence, generation,
    command_id, service_principal_id, outcome, evidence_id, handoff_receipt_id,
    envelope_id, event_sequence, event_digest
  from opencharter_private.signing_code_observations where command_id = %L %s', p_command, p_suffix)
$$;
