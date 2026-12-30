-- The T195 admission is committed by the existing harness. The real T196
-- deferred guard remains active. Each test applies the success writes to
-- the same transaction and rolls them back without providing a finish.
create function pg_temp.verified_flow_insert(candidate jsonb)
returns text language sql immutable as $$
  select format(
    'insert into opencharter_private.signing_verified_guest_flows
     select (jsonb_populate_record(null::opencharter_private.signing_verified_guest_flows, %L)).*', candidate);
$$;

create function pg_temp.verified_flow_session(candidate jsonb, expires_at_ms bigint)
returns void language plpgsql as $$
declare
  binding opencharter_private.signing_verified_guest_flows;
begin
  binding := jsonb_populate_record(null::opencharter_private.signing_verified_guest_flows, candidate);
  update opencharter_private.signing_guest_challenges as h set consumed_at = clock_timestamp()
  where (h.company_id, h.id) = (binding.company_id, binding.challenge_id);
  insert into opencharter_private.signing_guest_sessions (company_id, id, challenge_id, verifier, expires_at)
  values (binding.company_id, binding.session_id, binding.challenge_id,
    rpad('t197session-' || left(binding.session_id::text, 24), 43, 'A'), to_timestamp(expires_at_ms / 1000.0));
end;
$$;

create function pg_temp.verified_flow_receipt(a jsonb, operation uuid, outcome text)
returns void language sql as $$
  insert into opencharter_private.signing_guest_code_receipts (
    company_id, envelope_id, review_revision_id, assignment_id, purpose, challenge_id,
    command, operation_id, guest_login, outcome
  ) values (
    (a->>'company')::uuid, (a->>'envelope')::uuid, (a->>'review')::uuid, (a->>'assignment')::uuid,
    a->>'purpose', (a->>'challenge')::uuid, 'verify_code', operation, session_user, outcome
  );
$$;

create function pg_temp.verified_flow_access(candidate jsonb, other_company uuid)
returns void language plpgsql as $$
declare
  relation constant text := 'opencharter_private.signing_verified_guest_flows';
  worker constant text := 'synthetic_verified_flow_worker';
  company uuid := (candidate->>'company_id')::uuid;
  home_actor uuid;
  away_actor uuid;
  actor uuid;
  role_name text;
  affected integer;
begin
  select user_id into strict home_actor from public.memberships
  where company_id = company and role = 'admin' order by id limit 1;
  select user_id into strict away_actor from public.memberships
  where company_id = other_company and role = 'admin' order by id limit 1;
  perform pg_temp.assert_signing_claim(
    (select count(*) from opencharter_private.signing_verified_guest_flows where company_id = company) = 1
    and (select count(*) from opencharter_private.signing_verified_guest_flows where company_id = other_company) = 0,
    'owner sees the populated verified flow scoped to its tenant');

  create role synthetic_verified_flow_worker nologin;
  perform pg_temp.assert_signing_claim(not has_table_privilege(worker, relation,
    'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
    and not has_any_column_privilege(worker, relation, 'SELECT, INSERT, UPDATE, REFERENCES'),
    'worker has no verified flow table or column privileges');
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator,
    synthetic_verified_flow_worker;

  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator', worker] loop
    foreach actor in array array[home_actor, away_actor] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', actor)::text, true);
      execute format('set local role %I', role_name);
      if role_name = 'authenticated' then
        perform pg_temp.assert_signing_claim(
          opencharter_private.has_role(company, array['admin']) = (actor = home_actor),
          'browser actor has membership only in its tenant');
      end if;
      set local row_security = off;
      perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', relation, company),
        '42501', 'verified flow table ACL read');
      perform pg_temp.deny_signing_claim(pg_temp.verified_flow_insert(candidate), '42501', 'verified flow table ACL insert');
      perform pg_temp.deny_signing_claim(format('update %s set verified_generation = 17', relation),
        '42501', 'verified flow table ACL update');
      perform pg_temp.deny_signing_claim(format('delete from %s', relation), '42501', 'verified flow table ACL delete');
      set local row_security = on;
      set local role none;
    end loop;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_verified_guest_flows
    to anon, authenticated, authenticator, synthetic_verified_flow_worker;
  foreach role_name in array array['anon', 'authenticated', 'authenticator', worker] loop
    perform pg_temp.assert_signing_claim(not exists (
      select 1 from pg_roles as r where r.rolname = role_name and (r.rolbypassrls or r.rolsuper)
    ), 'verified flow RLS roles cannot bypass RLS');
    foreach actor in array array[home_actor, away_actor] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', actor)::text, true);
      execute format('set local role %I', role_name);
      execute format('select count(*) from %s where company_id = %L', relation, company) into affected;
      perform pg_temp.assert_signing_claim(affected = 0, 'verified flow RLS hides populated tenant rows');
      perform pg_temp.deny_signing_claim(pg_temp.verified_flow_insert(candidate), '42501', 'verified flow RLS insert',
        'new row violates row-level security policy for table "signing_verified_guest_flows"');
      execute format('update %s set verified_generation = 17', relation);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_claim(affected = 0, 'verified flow RLS constant update');
      execute format('delete from %s', relation);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_claim(affected = 0, 'verified flow RLS unconditional delete');
      set local role none;
    end loop;
  end loop;
end;
$$;

create function pg_temp.verified_flow_success(
  fixture_name text, authority_control boolean default false, delay_binding boolean default false
)
returns void language plpgsql as $$
declare
  f record;
  other record;
  changed record;
  prepared jsonb;
  candidate jsonb;
  insert_call text;
  verified_at_ms bigint;
  authority_ms bigint;
  expires_at_ms bigint;
  finish_before_ms bigint;
  delayed_at_ms bigint;
  operation uuid;
  company uuid;
  flow uuid;
  session_id uuid := gen_random_uuid();
  rejected constant text := 'Invalid signing verified guest flow';
  relation constant text := 'opencharter_private.signing_verified_guest_flows';
begin
  select * into strict f from pg_temp.code_verify_fixture where name = fixture_name;
  select * into strict other from pg_temp.code_verify_fixture
    where name = case fixture_name when 'prepare-signing' then 'prepare-viewer' else 'prepare-signing' end;
  company := (f.args->>'company')::uuid;
  flow := (f.args->>'flow')::uuid;
  operation := (f.claim->>'operationId')::uuid;
  perform pg_temp.assert_signing_claim(company <> (other.args->>'company')::uuid,
    'verified flow fixtures use different tenants');

  if authority_control then
    f.args := f.args || jsonb_build_object('liveUntil', floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 60000);
  end if;
  prepared := pg_temp.verification_prepare(f.args, f.hint, f.claim);
  verified_at_ms := (prepared->>'checkedAt')::bigint;
  authority_ms := (prepared #>> '{pending,live,authorityExpiresAt}')::bigint;
  expires_at_ms := verified_at_ms + case fixture_name when 'prepare-signing' then 1500 else 840000 end;
  candidate := jsonb_build_object(
    'company_id', company, 'flow_id', flow,
    'envelope_id', f.args->'envelope', 'review_revision_id', f.args->'review', 'assignment_id', f.args->'assignment',
    'challenge_id', f.args->'challenge', 'session_id', session_id, 'operation_id', operation, 'login_role', session_user,
    'finish_transaction_id', prepared #> '{transaction,xid}', 'source_generation', f.claim->'generation',
    'source_issued_at_ms', f.hint #> '{current,context,issuedAt}',
    'verified_generation', (f.claim->>'generation')::bigint + 1, 'verified_at_ms', verified_at_ms,
    'authority_expires_at_ms', authority_ms, 'tab_verifier', rpad('t197verifiedtab', 43, 'A'),
    'open_notice_verifier', rpad('t197verifiednotice', 43, 'A'), 'logout_verifier', rpad('t197verifiedlogout', 43, 'A')
  );
  insert_call := pg_temp.verified_flow_insert(candidate);

  if authority_control then
    perform pg_temp.assert_signing_claim(expires_at_ms > authority_ms and authority_ms = (f.args->>'liveUntil')::bigint,
      'verified flow authority fixture has an independent earlier workload limit');
    perform pg_temp.verified_flow_session(candidate, expires_at_ms);
    perform pg_temp.verified_flow_receipt(f.args, operation, 'session_created');
    perform pg_temp.deny_signing_claim(insert_call, '23514', 'verified flow rejects a session beyond live authority', rejected);
    return;
  end if;

  if delay_binding then
    finish_before_ms := (prepared->>'finishBefore')::bigint;
    perform pg_temp.verified_flow_session(candidate, expires_at_ms);
    perform pg_temp.verified_flow_receipt(f.args, operation, 'session_created');
    -- Verify that these same writes satisfy the binding guard before the deadline.
    begin
      execute insert_call;
      raise exception 'Roll back timely binding control' using errcode = 'OC200';
    exception when sqlstate 'OC200' then null;
    end;

    perform pg_sleep_until(to_timestamp(finish_before_ms / 1000.0));
    delayed_at_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
    perform pg_temp.assert_signing_claim(delayed_at_ms >= finish_before_ms
      and delayed_at_ms < least((f.claim->>'expiresAt')::bigint, authority_ms)
      and exists (
        select 1 from opencharter_private.signing_guest_challenges as h
        join opencharter_private.signing_guest_sessions as s
          on (s.company_id, s.challenge_id) = (h.company_id, h.id)
        where (h.company_id, h.id, s.id) = (company, (f.args->>'challenge')::uuid, session_id)
          and h.revoked_at is null and s.revoked_at is null
          and ceil(extract(epoch from s.issued_at) * 1000)::bigint < finish_before_ms
          and delayed_at_ms < least(floor(extract(epoch from h.expires_at) * 1000)::bigint,
            floor(extract(epoch from s.expires_at) * 1000)::bigint)
      ), 'T196 deadline elapsed after session issuance and before the live credentials expire');
    perform pg_temp.deny_signing_claim(insert_call, '23514', 'verified flow rejects an elapsed T196 deadline', rejected);
    return;
  end if;

  -- Build a valid T112 metered denial before attempting to pair it with a session.
  begin
    update opencharter_private.signing_guest_challenges as h set failed_attempts = 1
    where (h.company_id, h.id) = (company, (f.args->>'challenge')::uuid);
    perform pg_temp.assert_signing_claim(opencharter_private.meter_signing_guest_limit(
      company, (f.args->>'envelope')::uuid, (f.args->>'review')::uuid,
      (f.args->>'assignment')::uuid, 'record_failure', operation) = 'allowed', 'T112 denial has its exact meter charge');
    perform pg_temp.verified_flow_receipt(f.args, operation, 'metered_denial');
    perform pg_temp.verified_flow_session(candidate, expires_at_ms);
    perform pg_temp.deny_signing_claim(insert_call, '23514', 'verified flow requires T112 success', rejected);
    raise exception 'Roll back denial controls' using errcode = 'OC200';
  exception when sqlstate 'OC200' then null;
  end;

  -- T36 allows this expiry relative to issuance. T189 caps it from verification.
  begin
    perform pg_sleep(0.002);
    perform pg_temp.verified_flow_session(candidate, verified_at_ms + 900001);
    perform pg_temp.verified_flow_receipt(f.args, operation, 'session_created');
    perform pg_temp.deny_signing_claim(insert_call, '23514', 'verified flow uses the earlier verification clock', rejected);
    raise exception 'Roll back long session control' using errcode = 'OC200';
  exception when sqlstate 'OC200' then null;
  end;

  perform pg_temp.verified_flow_session(candidate, expires_at_ms);
  perform pg_temp.deny_signing_claim(insert_call, '23503', 'verified flow requires the exact operation receipt');
  perform pg_temp.verified_flow_receipt(f.args, operation, 'session_created');

  for changed in select * from (values
    ('challenge_id', other.args->'challenge', '23503'),
    ('operation_id', other.claim->'operationId', '23503'),
    ('company_id', other.args->'company', '23503'),
    ('assignment_id', other.args->'assignment', '23503'),
    ('login_role', to_jsonb('authenticator'::text), '23503'),
    ('verified_generation', f.claim->'generation', '23514'),
    ('source_issued_at_ms', to_jsonb((candidate->>'source_issued_at_ms')::bigint - 1), '23514'),
    ('verified_at_ms', to_jsonb(verified_at_ms - 1), '23514'),
    ('verified_at_ms', to_jsonb(verified_at_ms + 1000), '23514'),
    ('finish_transaction_id', to_jsonb('1'::text), '23514'),
    ('authority_expires_at_ms', to_jsonb(authority_ms + 1), '23514'),
    ('open_notice_verifier', candidate->'tab_verifier', '23514'),
    ('logout_verifier', f.hint #> '{current,verify}', '23514'),
    ('logout_verifier', to_jsonb(rpad('t197session-' || left(session_id::text, 24), 43, 'A')), '23514')
  ) as changes(field, value, state) loop
    perform pg_temp.deny_signing_claim(
      pg_temp.verified_flow_insert(candidate || jsonb_build_object(changed.field, changed.value)),
      changed.state, 'verified flow rejects a crossed identity, time, generation or proof');
  end loop;

  begin
    update public.memberships as m set updated_at = clock_timestamp()
    from opencharter_private.signing_review_terms as t
    where (m.company_id, m.id) = (t.company_id, t.reviewer_membership_id)
      and (t.company_id, t.envelope_id, t.review_revision_id) =
        (company, (f.args->>'envelope')::uuid, (f.args->>'review')::uuid);
    perform pg_temp.assert_signing_claim(found, 'verified flow control changed the exact reviewer grant');
    perform pg_temp.deny_signing_claim(insert_call, '23514', 'verified flow rechecks live authority after preparation', rejected);
    raise exception 'Roll back authority control' using errcode = 'OC200';
  exception when sqlstate 'OC200' then null;
  end;

  execute insert_call;
  perform pg_temp.deny_signing_claim(insert_call, '23505', 'verified flow duplicate');
  perform pg_temp.deny_signing_claim(format('update %s set verified_generation = 17 where company_id = %L', relation, company),
    '55000', 'owner cannot update verified flow history');
  perform pg_temp.deny_signing_claim(format('delete from %s where company_id = %L', relation, company),
    '55000', 'owner cannot delete verified flow history');

  if fixture_name = 'prepare-signing' then
    perform pg_sleep_until(to_timestamp(expires_at_ms / 1000.0));
  else
    perform pg_temp.assert_signing_claim(expires_at_ms > (f.claim->>'expiresAt')::bigint,
      'verified session lifetime can extend beyond the original verification slot');
  end if;
  update opencharter_private.signing_guest_sessions as s set revoked_at = clock_timestamp()
  where (s.company_id, s.id) = (company, session_id);
  perform pg_temp.assert_signing_claim(exists (
    select 1 from opencharter_private.signing_verified_guest_flows as g
    join opencharter_private.signing_guest_sessions as s on (s.company_id, s.id) = (g.company_id, g.session_id)
    join opencharter_private.signing_code_verification_admissions as a
      on (a.company_id, a.flow_id, a.generation) = (g.company_id, g.flow_id, g.source_generation)
    join opencharter_private.signing_code_entry_current as c
      on (c.company_id, c.flow_id, c.generation) = (g.company_id, g.flow_id, g.source_generation)
    join opencharter_private.signing_guest_challenges as h on (h.company_id, h.id) = (g.company_id, g.challenge_id)
    where (g.company_id, g.flow_id) = (company, flow) and to_jsonb(g) = candidate
      and c.retired_at is not null and c.pending is null
      and case fixture_name when 'verified-first-slot' then
        g.source_generation = 2 and g.verified_generation = 3 and c.issued_at_ms is null
          and g.source_issued_at_ms = floor(extract(epoch from h.issued_at) * 1000)::bigint
      else g.source_generation > 2 and g.source_issued_at_ms = c.issued_at_ms end
      and a.expires_at_ms = (f.claim->>'expiresAt')::bigint and s.revoked_at is not null
      and (fixture_name <> 'prepare-signing' or s.revoked_at >= s.expires_at)
  ), 'exact proof source and historical binding survive session expiry and revocation');
  perform pg_temp.verified_flow_access(candidate, (other.args->>'company')::uuid);
  perform pg_temp.deny_signing_claim('set constraints opencharter_private.signing_code_verification_requires_finish immediate',
    '23514', 'writing the binding cannot bypass the T196 finish guard', 'Incomplete signing code verification');
end;
$$;

begin;
select pg_temp.verified_flow_success('prepare-signing') is null as verified_signer \gset
rollback;

begin;
select pg_temp.verified_flow_success('prepare-viewer') is null as verified_viewer \gset
rollback;

begin;
select pg_temp.verified_flow_success('prepare-viewer', true) is null as limited_viewer \gset
rollback;

begin;
select pg_temp.verified_flow_success('verified-first-slot') is null as verified_first_slot \gset
rollback;

begin;
select pg_temp.verified_flow_success('prepare-viewer', delay_binding => true) is null as late_binding \gset
rollback;

do $verify_rollback$
declare
  f record;
begin
  for f in select * from pg_temp.code_verify_fixture
    where name in ('prepare-signing', 'prepare-viewer', 'verified-first-slot')
  loop
    perform pg_temp.assert_signing_claim(not exists (
      select 1 from opencharter_private.signing_verified_guest_flows as g
      where (g.company_id, g.flow_id) = ((f.args->>'company')::uuid, (f.args->>'flow')::uuid)
    ) and not exists (
      select 1 from opencharter_private.signing_guest_sessions as s
      where (s.company_id, s.challenge_id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid)
    ) and pg_temp.verification_admission_snapshot(f.args) = f.snapshot,
      'rollback removes verified flow, challenge consumption, session and receipt');
  end loop;
  perform pg_temp.assert_signing_claim(not exists (
    select 1 from pg_roles where rolname = 'synthetic_verified_flow_worker'
  ), 'verified flow access fixture rolls back local role and grants');
end;
$verify_rollback$;
