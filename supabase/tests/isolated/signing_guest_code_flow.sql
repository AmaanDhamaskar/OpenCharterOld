-- T160 supplies committed initial invitations. T161 supplies compound issuance
-- fixtures. Fresh proof verifiers below are synthetic, fixed-size values.
create function pg_temp.code_flow_projection(p_code jsonb, p_flow uuid)
returns jsonb
language sql volatile as $$
  select jsonb_build_object('current', jsonb_build_object(
    'context', jsonb_build_object(
      'stage', 'code', 'flowId', p_flow, 'generation', 2,
      'issuedAt', floor(extract(epoch from h.issued_at) * 1000)::bigint,
      'expiresAt', least(s.expires_at_ms, floor(extract(epoch from e.expires_at) * 1000)::bigint),
      'challenge', jsonb_build_object(
        'scope', jsonb_build_object(
          'companyId', v.company_id, 'envelopeId', v.envelope_id, 'reviewRevisionId', v.review_revision_id,
          'assignmentId', v.assignment_id, 'purpose', v.purpose, 'attemptId', null
        ),
        'invitationId', v.issuance_id, 'invitationVerifier', v.verifier,
        'invitationExpiresAt', (extract(epoch from v.expires_at) * 1000)::bigint,
        'challengeId', h.id, 'issuedAt', floor(extract(epoch from h.issued_at) * 1000)::bigint,
        'expiresAt', (extract(epoch from h.expires_at) * 1000)::bigint
      )
    ),
    'verify', replace(gen_random_uuid()::text, '-', '') || repeat('A', 11),
    'resend', replace(gen_random_uuid()::text, '-', '') || repeat('B', 10) || 'A',
    'continue', replace(gen_random_uuid()::text, '-', '') || repeat('C', 10) || 'A',
    'logout', replace(gen_random_uuid()::text, '-', '') || repeat('D', 10) || 'A'
  ))
  from opencharter_private.signing_guest_challenges as h
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.verifier) = (h.company_id, h.invitation_verifier)
  join opencharter_private.signing_guest_starts as s
    on (s.company_id, s.flow_id) = (v.company_id, p_flow)
  cross join lateral opencharter_private.lock_initial_signing_invitation_eligibility(v.company_id, v.initial_intent_operation_id) as e
  where (h.company_id, h.id) = ((p_code->>'company')::uuid, (p_code->>'challenge')::uuid);
$$;

create function pg_temp.code_flow_call(p_code jsonb, p_start jsonb, p_durable jsonb)
returns text
language sql immutable as $$
  select format('select opencharter_private.assign_initial_signing_guest_code_flow(
    %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    p_start->>'company', p_start->>'origin', p_start->>'family', p_start->>'flow', p_start->>'proofKeyGeneration',
    p_code->>'issuance', p_code->>'operation', p_code->>'command',
    p_code->>'principal', p_code->>'worker', p_code->>'custody', p_durable);
$$;

create function pg_temp.code_admission_call(p_name text, p_code jsonb, p_patch jsonb default '{}')
returns text
language sql stable as $$
  select format('select opencharter_private.admit_initial_signing_guest_code_flow(
    %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    a->>'company', a->>'scopeCompany', a->>'envelope', a->>'review', a->>'assignment',
    a->>'purpose', a->>'attempt', a->>'expiry', a->>'verifier', a->>'keyVersion',
    a->>'origin', a->>'family', a->>'flow', a->>'proofKeyGeneration', a->>'bindingGeneration', a->>'commandGeneration',
    p_code->>'issuance', p_code->>'operation', p_code->>'command')
  from pg_temp.redemption_inputs as i cross join lateral (select i.args || p_patch as a) as input
  where i.name = p_name;
$$;

create function pg_temp.stage_code_flow(p_name text, p_code jsonb, p_patch jsonb default '{}')
returns void
language plpgsql as $$
begin
  execute pg_temp.code_admission_call(p_name, p_code, p_patch);
  perform pg_temp.consume_initial_code_parent(p_code);
  execute pg_temp.initial_code_sql(p_code);
end;
$$;

-- This short-authority sibling is independent of the signer used by the
-- existing two-session redemption probes. Its start is created per fixture.
update pg_temp.redemption_inputs as r set args = jsonb_build_object(
  'company', v.company_id, 'scopeCompany', v.company_id, 'envelope', v.envelope_id,
  'review', v.review_revision_id, 'assignment', v.assignment_id, 'purpose', v.purpose,
  'attempt', v.attempt_id, 'expiry', (extract(epoch from v.expires_at) * 1000)::bigint,
  'verifier', v.verifier, 'keyVersion', v.key_version, 'origin', 'https://signing.example.test',
  'family', v.recipient_role, 'proofKeyGeneration', 7, 'bindingGeneration', 1, 'commandGeneration', 1
)
from opencharter_private.signing_guest_invitations as v
where r.name = 'code-sibling' and (v.company_id, v.verifier) = ((r.args->>'company')::uuid, r.args->>'verifier');

begin isolation level repeatable read;
do $code_flow_isolation$
begin
  perform pg_temp.deny_signing_claim(pg_temp.code_flow_call('{}', '{}', '{}'),
    '25000', 'code flow requires Read Committed', 'Signing guest code flow requires Read Committed');
end;
$code_flow_isolation$;
rollback;

-- Prove ACL and RLS independently with populated rows in both companies.
create function pg_temp.check_code_flow_rls(table_name text, update_flow text, helper_call text, home uuid, away uuid)
returns void
language plpgsql as $$
declare
  browser uuid := gen_random_uuid();
  role_name text;
  app_role text;
  affected integer;
  delete_flow text := format('delete from %s', table_name);
  rls_denial text := format('new row violates row-level security policy for table "%s"', split_part(table_name, '.', 2));
begin
  execute format('select count(distinct company_id) from %s where company_id in (%L, %L)', table_name, home, away)
    into affected;
  perform pg_temp.assert_signing_claim(affected = 2, 'owner sees protected rows in both companies');
  begin
    grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (browser, browser::text || '@example.test', clock_timestamp(), false);
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', browser)::text, true);
      execute format('set local role %I', role_name);
      perform pg_temp.deny_signing_claim(format('select * from %s where company_id in (%L, %L)', table_name, home, away),
        '42501', role_name || ' ACL select in both tenants');
      perform pg_temp.deny_signing_claim(format('insert into %s (company_id) values (%L)', table_name, home),
        '42501', role_name || ' ACL insert');
      perform pg_temp.deny_signing_claim(update_flow, '42501', role_name || ' ACL update');
      perform pg_temp.deny_signing_claim(delete_flow, '42501', role_name || ' ACL delete');
      perform pg_temp.deny_signing_claim(helper_call,
        '42501', role_name || ' ACL helper');
      set local role none;
    end loop;

    execute format('grant select, insert, update, delete on %s to anon, authenticated, authenticator', table_name);
    foreach role_name in array array['anon', 'authenticated', 'authenticator'] loop
      for app_role in select unnest(case when role_name = 'authenticated'
        then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[role_name] end)
      loop
        if role_name = 'authenticated' and app_role <> 'nonmember' then
          insert into public.memberships (company_id, user_id, role) values (home, browser, app_role)
          on conflict (company_id, user_id) do update set role = excluded.role;
        elsif app_role = 'nonmember' then
          delete from public.memberships where (company_id, user_id) = (home, browser);
        end if;
        perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', browser)::text, true);
        execute format('set local role %I', role_name);
        perform pg_temp.assert_signing_claim(row_security_active(table_name::regclass)
          and has_table_privilege(table_name, 'SELECT') and has_table_privilege(table_name, 'INSERT')
          and has_table_privilege(table_name, 'UPDATE') and has_table_privilege(table_name, 'DELETE'),
          app_role || ' has temporary code flow grants under RLS');
        if role_name = 'authenticated' then
          perform pg_temp.assert_signing_claim(opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
            and not exists (select 1 from public.companies where id = away), app_role || ' code flow membership control');
        end if;
        execute format('select count(*) from %s where company_id in (%L, %L)', table_name, home, away) into affected;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' code flow RLS hides both tenants');
        perform pg_temp.deny_signing_claim(format('insert into %s (company_id) values (%L)', table_name, home),
          '42501', app_role || ' code flow RLS same tenant insert', rls_denial);
        perform pg_temp.deny_signing_claim(format('insert into %s (company_id) values (%L)', table_name, away),
          '42501', app_role || ' code flow RLS other tenant insert', rls_denial);
        execute update_flow;
        get diagnostics affected = row_count;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' code flow constant RLS update');
        execute delete_flow;
        get diagnostics affected = row_count;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' code flow unconditional RLS delete');
        set local role none;
      end loop;
    end loop;
    raise exception 'Roll back code flow ACL fixture' using errcode = 'OC162';
  exception when sqlstate 'OC162' then null;
  end;

  execute format('select count(distinct company_id) from %s where company_id in (%L, %L)', table_name, home, away)
    into affected;
  perform pg_temp.assert_signing_claim(affected = 2 and not exists (select 1 from auth.users where id = browser)
    and not has_table_privilege('anon', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticated', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticator', table_name, 'SELECT, INSERT, UPDATE, DELETE'),
    'code flow ACL block rolls back independently of both populated owner controls');
end;
$$;

begin;
do $code_flow$
declare
  signer jsonb := pg_temp.initial_code_case('signing');
  viewer jsonb := pg_temp.initial_code_case('viewer');
  sibling jsonb := pg_temp.initial_code_case('code-sibling');
  signer_start jsonb := (select args from pg_temp.redemption_inputs where name = 'signing');
  viewer_start jsonb := (select args from pg_temp.redemption_inputs where name = 'viewer');
  sibling_start jsonb := (select args from pg_temp.redemption_inputs where name = 'code-sibling');
  home uuid := (signer_start->>'company')::uuid;
  away uuid := (viewer_start->>'company')::uuid;
  home_flow uuid := (signer_start->>'flow')::uuid;
  away_flow uuid := (viewer_start->>'flow')::uuid;
  sibling_flow uuid;
  original opencharter_private.signing_guest_starts;
  signed_durable jsonb;
  viewed_durable jsonb;
  sibling_durable jsonb;
  before_conversion jsonb;
  variant record;
  deadline timestamptz;
  short_flow uuid;
  short_ms bigint;
  update_flow constant text := 'update opencharter_private.signing_guest_code_flows set last_continue_sequence = 1';
  update_admission constant text := 'update opencharter_private.signing_guest_code_admissions set backend_pid = 1';
  delete_admission constant text := 'delete from opencharter_private.signing_guest_code_admissions';
  delete_flow constant text := 'delete from opencharter_private.signing_guest_code_flows';
  invalid constant text := 'Invalid signing guest code flow';
  duplicate constant text := 'Signing guest code flow identity already used';
  crossed_durable jsonb;
  admitted record;
begin
  before_conversion := pg_temp.redemption_snapshot(array[home, away]);
  select * into strict original from opencharter_private.signing_guest_starts
  where (company_id, flow_id) = (home, home_flow);
  perform pg_temp.deny_signing_claim(format('delete from opencharter_private.signing_guest_starts
    where (company_id, flow_id) = (%L, %L)', home, home_flow), '23514',
    'arbitrary live start deletes remain denied', 'Invalid signing guest start');
  perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(signer, signer_start, '{}'),
    '23514', 'a live start cannot convert without a receipt', invalid);
  execute pg_temp.redemption_call('signing') into strict admitted;
  perform pg_temp.assert_signing_claim(admitted.invitation_id = (signer->>'issuance')::uuid
    and not exists (select 1 from opencharter_private.signing_guest_code_admissions),
    'read only T160 does not grant admission');
  perform pg_temp.deny_signing_claim(format('select pg_temp.consume_initial_code_parent(%L)', signer),
    '23514', 'consumption requires protected admission', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.code_admission_call('signing', signer ||
    jsonb_build_object('issuance', viewer->'issuance')),
    '23514', 'admission rejects a crossed issuance', invalid);

  begin
    deadline := date_trunc('milliseconds', clock_timestamp()) + interval '900 milliseconds';
    perform pg_temp.stage_code_flow('signing', signer || jsonb_build_object(
      'challengeExpiry', deadline, 'dispatchDeadline', deadline));
    signed_durable := pg_temp.code_flow_projection(signer, home_flow);
    perform pg_sleep_until(deadline);
    perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(signer, signer_start, signed_durable),
      '23514', 'code flow rejects an expired challenge and dispatch slot', invalid);
    raise exception 'Roll back delayed code flow probe' using errcode = 'OC162';
  exception when sqlstate 'OC162' then null;
  end;

  begin
    short_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 30000;
    short_flow := pg_temp.redemption_start(home, 'signer', 25, short_ms - 900000);
    perform pg_temp.stage_code_flow('signing', signer, jsonb_build_object('flow', short_flow));
    signed_durable := pg_temp.code_flow_projection(signer, short_flow);
    perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(signer, signer_start ||
      jsonb_build_object('flow', short_flow), signed_durable), '23514',
      'code flow rejects a challenge beyond the bundle deadline', invalid);
    raise exception 'Roll back short binding probe' using errcode = 'OC162';
  exception when sqlstate 'OC162' then null;
  end;
  perform pg_temp.assert_signing_claim(pg_temp.redemption_snapshot(array[home, away]) = before_conversion,
    'deadline probes roll back both starts and credential effects');

  sibling_flow := pg_temp.redemption_start(home, 'signer', 26,
    floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  sibling_start := sibling_start || jsonb_build_object('flow', sibling_flow);
  execute pg_temp.code_admission_call('signing', signer);
  perform pg_temp.deny_signing_claim(pg_temp.code_admission_call('signing', signer ||
    jsonb_build_object('operation', gen_random_uuid()), jsonb_build_object('flow', sibling_flow)),
    '23514', 'one issuance cannot admit another tab', invalid);
  perform pg_temp.consume_initial_code_parent(signer);
  perform pg_temp.deny_signing_claim(pg_temp.initial_code_sql(signer ||
    jsonb_build_object('command', gen_random_uuid())), '23514', 'issuance requires the admitted operation command', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.code_admission_call('signing', signer),
    '23514', 'a consumed invitation cannot admit another flow', invalid);
  execute pg_temp.initial_code_sql(signer);
  perform pg_temp.stage_code_flow('viewer', viewer);
  perform pg_temp.stage_code_flow('code-sibling', sibling, jsonb_build_object('flow', sibling_flow));
  signed_durable := pg_temp.code_flow_projection(signer, home_flow);
  viewed_durable := pg_temp.code_flow_projection(viewer, away_flow);
  sibling_durable := pg_temp.code_flow_projection(sibling, sibling_flow);
  perform pg_temp.assert_signing_claim(signed_durable is not null and viewed_durable is not null and sibling_durable is not null,
    'all code flow projections resolve to exact stored credentials');

  perform pg_temp.deny_signing_claim(update_admission, '55000', 'owner cannot rewrite admission coordinates');
  perform pg_temp.deny_signing_claim(delete_admission, '23514', 'owner cannot clear unfinished admission', invalid);
  perform pg_temp.check_code_flow_rls('opencharter_private.signing_guest_code_admissions', update_admission,
    pg_temp.code_admission_call('signing', signer), home, away);
  perform pg_temp.assert_signing_claim((select count(*) = 3 from opencharter_private.signing_guest_code_admissions as a
    where (a.backend_pid, a.transaction_id, a.login_role) = (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user)),
    'all admissions are bound to the current physical session and transaction');

  crossed_durable := pg_temp.code_flow_projection(signer, sibling_flow);
  perform pg_temp.assert_signing_claim(crossed_durable is not null
    and (crossed_durable#>>'{current,context,flowId}')::uuid = sibling_flow
    and crossed_durable#>'{current,context,challenge}' = signed_durable#>'{current,context,challenge}',
    'crossed projection coherently combines the second live tab and first issuance');
  perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(signer, sibling_start, crossed_durable),
    '23514', 'a coherent second tab cannot replace the first admitted tab before assignment', invalid);

  for variant in select * from (values
    ('tenant', signer, viewer_start, viewed_durable),
    ('issuance', signer || jsonb_build_object('issuance', sibling->'issuance'), signer_start, signed_durable),
    ('operation', signer || jsonb_build_object('operation', sibling->'operation'), signer_start, signed_durable),
    ('command', signer || jsonb_build_object('command', viewer->'command'), signer_start, signed_durable),
    ('worker', signer || jsonb_build_object('worker', viewer->'worker'), signer_start, signed_durable),
    ('principal', signer || jsonb_build_object('principal', sibling->'principal'), signer_start, signed_durable),
    ('custody', signer || jsonb_build_object('custody', sibling->'custody'), signer_start, signed_durable),
    ('origin', signer, signer_start || jsonb_build_object('origin', 'https://other.example.test'), signed_durable),
    ('family', signer, signer_start || jsonb_build_object('family', 'viewer'), signed_durable),
    ('generation', signer, signer_start || jsonb_build_object('proofKeyGeneration', 8), signed_durable),
    ('flow', signer, signer_start || jsonb_build_object('flow', sibling_flow), signed_durable),
    ('missing flow', signer, signer_start || jsonb_build_object('flow', gen_random_uuid()), signed_durable),
    ('projection', signer, signer_start, viewed_durable)
  ) as cases(label, code, start_context, durable)
  loop
    perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(variant.code, variant.start_context, variant.durable),
      '23514', 'code flow rejects crossed ' || variant.label, invalid);
  end loop;

  for variant in select * from (values
    ('extra top level field', signed_durable || '{"unexpected":null}'),
    ('missing continue', signed_durable #- '{current,continue}'),
    ('missing nullable attempt', signed_durable #- '{current,context,challenge,scope,attemptId}'),
    ('string generation', jsonb_set(signed_durable, '{current,context,generation}', '"2"')),
    ('wrong generation', jsonb_set(signed_durable, '{current,context,generation}', '3')),
    ('later issue time', jsonb_set(signed_durable, '{current,context,issuedAt}',
      to_jsonb((signed_durable#>>'{current,context,issuedAt}')::bigint + 1))),
    ('later bundle expiry', jsonb_set(signed_durable, '{current,context,expiresAt}',
      to_jsonb((signed_durable#>>'{current,context,expiresAt}')::bigint + 1))),
    ('later challenge expiry', jsonb_set(signed_durable, '{current,context,challenge,expiresAt}',
      to_jsonb((signed_durable#>>'{current,context,challenge,expiresAt}')::bigint + 1))),
    ('wrong challenge issue time', jsonb_set(signed_durable, '{current,context,challenge,issuedAt}',
      to_jsonb((signed_durable#>>'{current,context,challenge,issuedAt}')::bigint + 1))),
    ('wrong challenge parent', jsonb_set(signed_durable, '{current,context,challenge,challengeId}', sibling->'challenge')),
    ('wrong invitation verifier', jsonb_set(signed_durable, '{current,context,challenge,invitationVerifier}', sibling->'parent')),
    ('crossed assignment', jsonb_set(signed_durable, '{current,context,challenge,scope,assignmentId}',
      sibling_start->'assignment')),
    ('duplicate proof', jsonb_set(signed_durable, '{current,verify}', signed_durable#>'{current,resend}')),
    ('malformed proof', jsonb_set(signed_durable, '{current,verify}', to_jsonb(repeat('B', 43)))),
    ('source proof', jsonb_set(signed_durable, '{current,verify}', to_jsonb(original.continue_verifier))),
    ('retiring redeem proof', jsonb_set(signed_durable, '{current,verify}', to_jsonb(original.redeem_verifier)))
  ) as cases(label, durable)
  loop
    perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(signer, signer_start, variant.durable),
      '23514', 'code flow rejects ' || variant.label, invalid);
  end loop;

  perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(signer, signer_start, jsonb_set(
    signed_durable, '{current,verify}', (select to_jsonb(tab_verifier) from opencharter_private.signing_guest_starts
      where (company_id, flow_id) = (home, sibling_flow)))),
    '23505', 'conversion rejects reusing proof from another pending start', duplicate);

  begin
    execute pg_temp.code_flow_call(signer, signer_start, signed_durable);
    perform pg_temp.assert_signing_claim(not exists (
      select 1 from opencharter_private.signing_guest_starts where (company_id, flow_id) = (home, home_flow)
    ), 'conversion removes the exact start before the transaction finishes');
    raise exception 'Roll back conversion' using errcode = 'OC162';
  exception when sqlstate 'OC162' then null;
  end;
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_guest_starts where (company_id, flow_id) = (home, home_flow)
  ) and not exists (select 1 from opencharter_private.signing_guest_code_flows),
    'rollback after conversion restores the exact pending start');

  execute pg_temp.code_flow_call(signer, signer_start, signed_durable);
  execute pg_temp.code_flow_call(viewer, viewer_start, viewed_durable);
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_guest_code_flows as f
    where (f.company_id, f.flow_id, f.code_operation_id, f.challenge_id, f.origin, f.family, f.key_generation,
      f.binding_generation, f.started_at_ms, f.expires_at_ms, f.cookie_verifier, f.tab_verifier,
      f.source_continue_verifier, f.command_generation, f.last_continue_sequence) =
      (home, home_flow, (signer->>'operation')::uuid, (signer->>'challenge')::uuid, original.origin,
        original.family, original.key_generation, 1, original.started_at_ms, original.expires_at_ms,
        original.cookie_verifier, original.tab_verifier, original.continue_verifier, 2, 0::bigint)
      and f.bundle_expires_at_ms = (signed_durable#>>'{current,context,expiresAt}')::bigint
      and f.source_expires_at_ms = least(f.bundle_expires_at_ms, (signer_start->>'expiry')::bigint,
        (signed_durable#>>'{current,context,challenge,expiresAt}')::bigint)
      and (f.verify_verifier, f.resend_verifier, f.continue_verifier, f.logout_verifier) =
        (signed_durable#>>'{current,verify}', signed_durable#>>'{current,resend}',
          signed_durable#>>'{current,continue}', signed_durable#>>'{current,logout}')
  ) and (select count(*) = 2 from opencharter_private.signing_guest_code_flows where company_id in (home, away))
    and not exists (select 1 from opencharter_private.signing_guest_starts
      where (company_id, flow_id) in ((home, home_flow), (away, away_flow)))
    and exists (select 1 from opencharter_private.signing_guest_starts
      where (company_id, flow_id) = (home, sibling_flow)),
    'both families convert and retain exact proof lineage while other starts remain');
  perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(signer, signer_start, signed_durable),
    '23514', 'the assigned start cannot convert twice', invalid);
  -- Keep the same source work and construct a valid alternate projection.
  perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(signer, sibling_start,
    pg_temp.code_flow_projection(signer, sibling_flow)), '23514', 'a receipt can assign only the admitted flow', invalid);
  perform pg_temp.deny_signing_claim(pg_temp.code_flow_call(sibling, sibling_start,
    jsonb_set(sibling_durable, '{current,resend}', signed_durable#>'{current,verify}')),
    '23505', 'conversion rejects assigned proof reused across slots', duplicate);
  perform pg_temp.deny_signing_claim(update_flow, '55000', 'owner cannot update assigned code flow');
  perform pg_temp.deny_signing_claim(delete_flow, '55000', 'owner cannot delete assigned code flow');

  perform pg_temp.check_code_flow_rls('opencharter_private.signing_guest_code_flows', update_flow,
    pg_temp.code_flow_call(signer, signer_start, signed_durable), home, away);
end;
$code_flow$;
rollback;

do $code_flow_rollback$
begin
  perform pg_temp.assert_signing_claim(
    (select count(*) = 3 from opencharter_private.signing_guest_starts)
    and not exists (select 1 from opencharter_private.signing_guest_code_flows)
    and not exists (select 1 from opencharter_private.signing_guest_code_admissions)
    and not exists (select 1 from opencharter_private.signing_initial_code_work)
    and not exists (select 1 from opencharter_private.signing_guest_challenges)
    and not exists (select 1 from opencharter_private.signing_guest_invitations where consumed_at is not null),
    'full rollback restores original starts and credentials');
end;
$code_flow_rollback$;

-- Prior-commit controls run only in the disposable T160 database. Leave the
-- original signer and its starts available for the existing two-session races.
create temporary table code_flow_commit_cases (
  name text primary key, call_sql text not null, pending jsonb not null, verify_verifier text not null
);
begin;
do $code_flow_commits$
declare
  sibling jsonb := pg_temp.initial_code_case('code-sibling') || jsonb_build_object(
    'challengeExpiry', date_trunc('milliseconds', clock_timestamp() + interval '100 seconds'));
  sibling_start jsonb := (select args from pg_temp.redemption_inputs where name = 'code-sibling');
  tenant uuid := (sibling->>'company')::uuid;
  flow uuid := pg_temp.redemption_start(tenant, 'signer', 27, floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  durable jsonb;
begin
  sibling_start := sibling_start || jsonb_build_object('flow', flow);
  perform pg_temp.stage_code_flow('code-sibling', sibling, jsonb_build_object('flow', flow));
  durable := pg_temp.code_flow_projection(sibling, flow);
  insert into pg_temp.code_flow_commit_cases
  select 'assigned', pg_temp.code_flow_call(sibling, sibling_start, durable), to_jsonb(s), durable#>>'{current,verify}'
  from opencharter_private.signing_guest_starts as s where (s.company_id, s.flow_id) = (tenant, flow);
  execute pg_temp.code_flow_call(sibling, sibling_start, durable);
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_guest_code_flows as f
    where (f.company_id, f.flow_id) = (tenant, flow)
      and f.source_expires_at_ms = (sibling_start->>'expiry')::bigint
      and f.bundle_expires_at_ms > f.source_expires_at_ms
      and (durable#>>'{current,context,challenge,expiresAt}')::bigint > f.source_expires_at_ms
  ), 'source expiry is capped by invitation independently of code entry');

end;
$code_flow_commits$;
commit;

-- A bare commit cannot keep an admitted invitation consumption, challenge or
-- work receipt. Keep only test input in the temporary fixture across rollback.
begin;
do $code_flow_unfinished_input$
declare
  viewer jsonb := pg_temp.initial_code_case('viewer');
  viewer_start jsonb := (select args from pg_temp.redemption_inputs where name = 'viewer');
begin
  insert into pg_temp.code_flow_commit_cases
  select 'unassigned', pg_temp.code_flow_call(viewer, viewer_start, '{}'), to_jsonb(s), ''
  from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id) = ((viewer_start->>'company')::uuid, (viewer_start->>'flow')::uuid);
end;
$code_flow_unfinished_input$;
commit;

begin;
select pg_temp.stage_code_flow('viewer', pg_temp.initial_code_case('viewer'));
\set ON_ERROR_STOP off
commit;
\set early_commit_state :SQLSTATE
\set ON_ERROR_STOP on
select pg_temp.assert_signing_claim(:'early_commit_state' = '23514', 'bare commit rejects an unfinished admission');

begin;
do $code_flow_postcommit$
declare
  assigned record;
  unassigned record;
  start_sql constant text := 'insert into opencharter_private.signing_guest_starts
    select * from jsonb_populate_record(null::opencharter_private.signing_guest_starts, %L)';
  attempted_start jsonb;
begin
  select * into strict assigned from pg_temp.code_flow_commit_cases where name = 'assigned';
  select * into strict unassigned from pg_temp.code_flow_commit_cases where name = 'unassigned';
  perform pg_temp.deny_signing_claim(assigned.call_sql, '23514',
    'postcommit assignment cannot be repeated', 'Invalid signing guest code flow');
  perform pg_temp.deny_signing_claim(unassigned.call_sql, '23514',
    'an unfinished admission cannot convert in a later transaction', 'Invalid signing guest code flow');

  perform pg_temp.assert_signing_claim(exists (select 1 from opencharter_private.signing_guest_code_flows as f
    where (f.company_id, f.flow_id) = ((assigned.pending->>'company_id')::uuid, (assigned.pending->>'flow_id')::uuid))
    and not exists (select 1 from opencharter_private.signing_guest_starts as s
      where (s.company_id, s.flow_id) = ((assigned.pending->>'company_id')::uuid, (assigned.pending->>'flow_id')::uuid))
    and exists (select 1 from opencharter_private.signing_guest_starts as s
      where (s.company_id, s.flow_id) = ((unassigned.pending->>'company_id')::uuid, (unassigned.pending->>'flow_id')::uuid)),
    'confirmed commit preserves only the exact assigned replacement');
  perform pg_temp.assert_signing_claim(
    not exists (select 1 from opencharter_private.signing_guest_code_admissions)
    and not exists (select 1 from opencharter_private.signing_initial_code_work as w
      where w.company_id = (unassigned.pending->>'company_id')::uuid)
    and not exists (select 1 from opencharter_private.signing_guest_challenges as h
      where h.company_id = (unassigned.pending->>'company_id')::uuid)
    and not exists (select 1 from opencharter_private.signing_guest_invitations as v
      where v.company_id = (unassigned.pending->>'company_id')::uuid and v.consumed_at is not null),
    'unfinished commit rolls back admission, work, challenge and consumption');
  perform pg_temp.deny_signing_claim(pg_temp.redemption_call('code-sibling',
    jsonb_build_object('flow', assigned.pending->'flow_id')), '23514',
    'T160 cannot look up a committed assigned start', 'Invalid signing guest redemption');

  attempted_start := assigned.pending || jsonb_build_object(
    'cookie_verifier', repeat('v', 42) || 'A', 'tab_verifier', repeat('w', 42) || 'A',
    'redeem_verifier', repeat('x', 42) || 'A', 'continue_verifier', repeat('y', 42) || 'A',
    'logout_verifier', repeat('z', 42) || 'A');
  perform pg_temp.deny_signing_claim(format(start_sql, attempted_start), '23505',
    'a start cannot reuse a committed assigned flow ID');
  perform pg_temp.deny_signing_claim(format(start_sql, attempted_start || jsonb_build_object(
    'flow_id', gen_random_uuid(), 'redeem_verifier', assigned.verify_verifier)), '23505',
    'a start cannot reuse a committed assigned verifier across slots');
end;
$code_flow_postcommit$;
rollback;
