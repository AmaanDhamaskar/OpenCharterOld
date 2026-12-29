-- Use the invitation command installed by 05540 before applying 05620.
create function pg_temp.invitation_settlement_input(p_name text, p_outcome text)
returns jsonb language sql volatile as $$
  select f.args || jsonb_build_object(
    'operation', f.intent_operation_id, 'dispatch', a.dispatch_id,
    'worker', (f.closure).worker_instance_id, 'fence', (f.closure).fence,
    'observation', gen_random_uuid(), 'observer', gen_random_uuid(), 'outcome', p_outcome,
    'evidence', gen_random_uuid(), 'receipt', case when p_outcome = 'accepted' then gen_random_uuid() end
  )
  from pg_temp.code_dispatch_fixture as f
  join opencharter_private.signing_invitation_dispatch_attempts as a using (company_id, intent_operation_id)
  where f.name = p_name
$$;

create function pg_temp.invitation_settlement_call(a jsonb, p_recover boolean default false)
returns text language sql immutable as $$
  select format('select opencharter_private.%I(%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    case when p_recover then 'find_initial_signing_invitation_observation' else 'record_initial_signing_invitation_observation' end,
    a->>'company', a->>'operation', a->>'dispatch', a->>'worker', a->>'fence', a->>'generation',
    a->>'observation', a->>'observer', a->>'outcome', a->>'evidence', a->>'receipt')
$$;

create temporary table code_settlement_legacy_invitation (args jsonb not null, recorded_at timestamptz not null);
do $legacy_invitation$
declare
  invitation jsonb := pg_temp.invitation_settlement_input('signer', 'accepted');
  recorded timestamptz;
begin
  execute pg_temp.invitation_settlement_call(invitation) into strict recorded;
  insert into pg_temp.code_settlement_legacy_invitation values (invitation, recorded);
end;
$legacy_invitation$;
