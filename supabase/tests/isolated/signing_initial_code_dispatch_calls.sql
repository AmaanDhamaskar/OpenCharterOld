-- Reuse T163 issuance for synthetic committed and tentative work.
create function pg_temp.stage_code_dispatch(
  p_company uuid, p_verifier text, p_flow uuid, p_window interval, p_authority_window interval default null
)
returns jsonb language plpgsql as $$
declare
  a jsonb := pg_temp.first_code_input(p_company, p_verifier, p_flow);
  p jsonb;
  i jsonb;
  deadline timestamptz;
  authority_until_ms bigint := coalesce(
    floor(extract(epoch from (clock_timestamp() + p_authority_window)) * 1000)::bigint, 9007199254740991);
begin
  a := a || jsonb_build_object('custodyExpiry', clock_timestamp() + p_window);
  p := pg_temp.first_code_prepare(a, authority_until_ms);
  i := pg_temp.first_code_issue(a, p);
  perform pg_temp.first_code_finish(a, p, pg_temp.first_code_bundle(a, i));
  select w.dispatch_deadline into strict deadline from opencharter_private.signing_initial_code_work as w
  where (w.company_id, w.operation_id) = (p_company, (a->>'operation')::uuid);
  return a - array['verifier', 'challengeVerifier'] || jsonb_build_object(
    'deadline', deadline, 'generation', 1, 'fence', 1, 'dispatch', gen_random_uuid());
end;
$$;

create function pg_temp.code_dispatch_call(a jsonb, p_recover boolean default false)
returns text language sql immutable as $$
  select format('select * from opencharter_private.%I(%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    case when p_recover then 'find_initial_signing_code_dispatch' else 'record_initial_signing_code_dispatch' end,
    a->>'company', a->>'operation', a->>'command', a->>'challenge', a->>'flow', a->>'principal',
    a->>'worker', a->>'custody', a->>'fence', a->>'generation', a->>'deadline', a->>'dispatch');
$$;

create function pg_temp.assert_code_dispatch(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing invitation claim assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_code_dispatch(p_sql text, p_state text, p_case text, p_message text default null)
returns void language plpgsql as $$
declare
  message text;
  detail text;
  hint text;
begin
  execute p_sql;
  raise exception 'Unexpected code dispatch success' using errcode = 'OC404';
exception when others then
  get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
  perform pg_temp.assert_code_dispatch(sqlstate = p_state and
    (p_message is null or (message = p_message and detail = '' and hint = '')), p_case);
end;
$$;

create function pg_temp.code_dispatch_args(p_verifier text, p_dispatch uuid)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'company', w.company_id, 'operation', w.operation_id, 'command', w.issuance_command_id,
    'challenge', w.challenge_id, 'flow', f.flow_id, 'principal', w.service_principal_id,
    'worker', w.worker_instance_id, 'custody', w.custody_owner_id, 'fence', w.fence, 'generation', w.generation,
    'deadline', w.dispatch_deadline, 'dispatch', p_dispatch
  )
  from opencharter_private.signing_guest_invitations as v
  join opencharter_private.signing_initial_code_work as w using (company_id, issuance_id)
  join opencharter_private.signing_guest_code_flows as f
    on (f.company_id, f.code_operation_id, f.challenge_id) = (w.company_id, w.operation_id, w.challenge_id)
  where v.verifier = p_verifier;
$$;
