-- The database runner discards all fictional data and access checks in this suite.
create function pg_temp.assert_agent_invocation(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'Agent invocation test failed: %', label;
  end if;
end;
$$;

create function pg_temp.deny_agent_invocation(statement text, expected text, label text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Agent invocation unexpectedly succeeded' using errcode = 'OC077';
exception when others then
  if sqlstate <> expected then
    raise exception 'Agent invocation test failed: % (expected %, got %)', label, expected, sqlstate;
  end if;
end;
$$;

create function pg_temp.assert_timed_agent_invocation(
  company_id uuid, run_id uuid, owner_id uuid, fence uuid, expected jsonb,
  claims jsonb, job_id uuid, lease_token uuid
)
returns void language plpgsql as $$
declare
  before_call timestamptz;
  after_call timestamptz;
  sampled_at timestamptz;
  verified jsonb;
begin
  -- Repeated checks return the same ownership and cutoff with a fresh sample.
  for attempt in 1..2 loop
    before_call := clock_timestamp();
    verified := public.verify_agent_invocation_timed(
      company_id, run_id, owner_id, fence, claims, job_id, lease_token
    );
    after_call := clock_timestamp();
    sampled_at := (verified ->> 'server_now')::timestamptz;
    perform pg_temp.assert_agent_invocation(verified - 'server_now' = expected
      and sampled_at between before_call and after_call
      and sampled_at < (verified ->> 'expires_at')::timestamptz,
      'timed verification preserves the public ownership reply and measures a live deadline');
  end loop;
end;
$$;

do $$
declare
  v_company uuid := gen_random_uuid();
  v_other_company uuid := gen_random_uuid();
  v_actor uuid := gen_random_uuid();
  v_other_actor uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_other_session uuid := gen_random_uuid();
  v_request uuid := gen_random_uuid();
  v_run uuid;
  v_other_run uuid;
  v_grant public.memberships;
  v_claims jsonb := jsonb_build_object('role', 'authenticated', 'sub', v_actor,
    'is_anonymous', false, 'session_id', v_session);
  v_alternate_claims jsonb := v_claims || jsonb_build_object('session_id', v_other_session);
  v_fence uuid := gen_random_uuid();
  v_other_fence uuid := gen_random_uuid();
  v_owner uuid;
  v_next_owner uuid;
  v_acquired jsonb;
  v_verify text;
  v_verify_timed text;
  v_release text;
  v_finish text;
  v_role text;
  v_rows bigint;
  v_job jsonb;
  v_other_job jsonb;
  v_job_id uuid;
  v_other_job_id uuid;
  v_token uuid;
  v_other_token uuid;
  v_action uuid;
  v_decision uuid;
  v_receipt jsonb;
  v_resolved jsonb;
  v_obligation uuid := gen_random_uuid();
  v_document uuid := gen_random_uuid();
  v_version uuid := gen_random_uuid();
  v_cutoff timestamptz;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (v_actor, v_actor::text || '@example.test', now(), false),
    (v_other_actor, v_other_actor::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id)
  values (v_session, v_actor), (v_other_session, v_actor);
  insert into public.companies (id, name)
  values (v_company, 'Fictional Invocations'), (v_other_company, 'Fictional Other Invocations');
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
  values (v_company, v_actor, 'admin', '{}'), (v_company, v_other_actor, 'admin', '{}');
  select m.* into strict v_grant from public.memberships as m
  where m.company_id = v_company and m.user_id = v_actor;

  perform set_config('request.jwt.claims', v_claims::text, true);
  set local role authenticated;
  select r.run_id into strict v_run from public.create_agent_run(
    v_company, v_actor, v_grant.id, v_grant.updated_at, 'compliance', 'compliance_close', v_request
  ) as r;
  select r.run_id into strict v_other_run from public.create_agent_run(
    v_company, v_actor, v_grant.id, v_grant.updated_at, 'compliance', 'compliance_close', gen_random_uuid()
  ) as r;
  perform set_config('request.jwt.claims', v_alternate_claims::text, true);
  perform pg_temp.assert_agent_invocation((select r.run_id from public.create_agent_run(
    v_company, v_actor, v_grant.id, v_grant.updated_at, 'compliance', 'compliance_close', v_request
  ) as r) = v_run, 'run registration retry preserves the original run');
  reset role;
  perform set_config('request.jwt.claims', v_claims::text, true);

  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', v_role);
    perform pg_temp.deny_agent_invocation(
      'select * from opencharter_private.agent_run_invocations', '42501', 'direct select');
    perform pg_temp.deny_agent_invocation(
      'insert into opencharter_private.agent_run_invocations default values', '42501', 'direct insert');
    perform pg_temp.deny_agent_invocation(
      'update opencharter_private.agent_run_invocations set expires_at = now()', '42501', 'direct update');
    perform pg_temp.deny_agent_invocation(
      'delete from opencharter_private.agent_run_invocations', '42501', 'direct delete');
    if v_role <> 'service_role' then
      perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,%L)',
        v_company, v_run, v_fence, v_claims), '42501', 'acquire requires worker role');
      perform pg_temp.deny_agent_invocation('select public.verify_agent_invocation(null,null,null,null)',
        '42501', 'verify requires worker role');
      perform pg_temp.deny_agent_invocation('select public.verify_agent_invocation_timed(null,null,null,null)',
        '42501', 'timed verify requires worker role');
      perform pg_temp.deny_agent_invocation('select public.release_agent_invocation(null,null,null,null)',
        '42501', 'release requires worker role');
      perform pg_temp.deny_agent_invocation('select public.finish_agent_invocation(null,null,null,null,null)',
        '42501', 'finish requires worker role');
    end if;
    reset role;
  end loop;
  perform pg_temp.assert_agent_invocation((select c.relrowsecurity from pg_class as c
    where c.oid = 'opencharter_private.agent_run_invocations'::regclass)
    and (select count(*) = 4 from pg_policies
      where schemaname = 'opencharter_private' and tablename = 'agent_run_invocations'),
    'RLS has policies for all four operations');

  set local role service_role;
  perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,%L)',
    v_company, v_run, v_fence, v_alternate_claims), 'P0002', 'same actor with a different session');
  perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,%L)',
    v_other_company, v_run, v_fence, v_claims), 'P0002', 'foreign tenant');
  perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,%L,%L,%L)',
    v_company, v_run, v_fence, v_claims, gen_random_uuid(), gen_random_uuid()),
    '22023', 'mixed session and job credentials');

  begin
    v_acquired := public.acquire_agent_invocation(v_company, v_run, v_fence, v_claims);
    v_owner := (v_acquired ->> 'invocation_id')::uuid;
    raise exception 'Fictional missing commit' using errcode = 'OC078';
  exception when sqlstate 'OC078' then null;
  end;
  v_verify := format('select public.verify_agent_invocation(%L,%L,%L,%L,%L)',
    v_company, v_run, v_owner, v_fence, v_claims);
  perform pg_temp.deny_agent_invocation(v_verify, 'P0002', 'rolled-back acquisition reply');
  perform pg_temp.deny_agent_invocation(format('select public.verify_agent_invocation_timed(%L,%L,%L,%L,%L)',
    v_company, v_run, v_owner, v_fence, v_claims), 'P0002', 'timed verify rejects a rolled-back acquisition');

  v_acquired := public.acquire_agent_invocation(v_company, v_run, v_fence, v_claims);
  v_owner := (v_acquired ->> 'invocation_id')::uuid;
  v_verify := format('select public.verify_agent_invocation(%L,%L,%L,%L,%L)',
    v_company, v_run, v_owner, v_fence, v_claims);
  v_verify_timed := format('select public.verify_agent_invocation_timed(%L,%L,%L,%L,%L)',
    v_company, v_run, v_owner, v_fence, v_claims);
  v_release := format('select public.release_agent_invocation(%L,%L,%L,%L,%L)',
    v_company, v_run, v_owner, v_fence, v_claims);
  v_finish := format('select public.finish_agent_invocation(%L,%L,%L,%L,%L,%L)',
    v_company, v_run, v_owner, v_fence, 'succeeded', v_claims);

  perform pg_temp.assert_agent_invocation(
    public.acquire_agent_invocation(v_company, v_run, v_fence, v_claims) = v_acquired,
    'retry after a missing response returns the same owner and deadline');
  perform pg_temp.assert_agent_invocation(
    public.verify_agent_invocation(v_company, v_run, v_owner, v_fence, v_claims) = v_acquired,
    'verify an acquired fence in a separate call');
  perform pg_temp.assert_timed_agent_invocation(v_company, v_run, v_owner, v_fence,
    v_acquired, v_claims, null, null);
  perform pg_temp.deny_agent_invocation(format('select public.verify_agent_invocation_timed(%L,%L,%L,%L,%L)',
    v_other_company, v_run, v_owner, v_fence, v_claims), 'P0002', 'timed verify rejects a foreign tenant');
  perform pg_temp.deny_agent_invocation(format('select public.verify_agent_invocation_timed(%L,%L,%L,%L,%L)',
    v_company, v_run, v_owner, v_other_fence, v_claims), 'P0002', 'timed verify rejects a different fence');
  perform pg_temp.deny_agent_invocation(format('select public.verify_agent_invocation_timed(%L,%L,%L,%L,%L)',
    v_company, v_run, v_owner, v_fence, v_alternate_claims), 'P0002', 'timed verify rejects a substituted session');
  perform pg_temp.deny_agent_invocation(format('select public.verify_agent_invocation(%L,%L,%L,%L,%L)',
    v_company, v_other_run, v_owner, v_fence, v_claims), 'P0002', 'same grant and session on the wrong run');
  perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,%L)',
    v_company, v_run, v_other_fence, v_claims), 'P0002', 'competing fence on the same run');

  reset role;

  -- Keep T77 on the real clock and make T85 sample at the acquired deadline.
  -- The sequence records a sample even when the rejected statement rolls back.
  begin
    create schema invocation_time_test;
    create sequence invocation_time_test.samples;
    create function invocation_time_test.clock_timestamp()
    returns timestamptz language plpgsql as $clock$
    begin
      perform pg_catalog.nextval('invocation_time_test.samples');
      return pg_catalog.current_setting('opencharter.test_invocation_sample')::timestamptz;
    end;
    $clock$;
    revoke all on function invocation_time_test.clock_timestamp() from public;
    grant usage on schema invocation_time_test to service_role;
    grant usage on sequence invocation_time_test.samples to service_role;
    grant execute on function invocation_time_test.clock_timestamp() to service_role;
    alter function public.verify_agent_invocation_timed(uuid, uuid, uuid, uuid, jsonb, uuid, uuid)
      set search_path = invocation_time_test, pg_catalog, pg_temp;

    perform set_config('opencharter.test_invocation_sample', v_acquired ->> 'expires_at', true);
    set local role service_role;
    perform pg_temp.deny_agent_invocation(
      v_verify_timed, 'P0002', 'deadline elapsed at the timed verification sample');
    reset role;
    perform pg_temp.assert_agent_invocation(
      (select is_called from invocation_time_test.samples), 'timed verify sampled after T77 accepted the owner');
    raise exception 'Roll back invocation clock override' using errcode = 'OC080';
  exception when sqlstate 'OC080' then null;
  end;

  -- Exercise policy behavior with table access granted inside a rolled-back
  -- subtransaction. service_role has BYPASSRLS and uses the ACL checks above.
  begin
    grant usage on schema opencharter_private to anon, authenticated;
    grant select, insert, update, delete on opencharter_private.agent_run_invocations to anon, authenticated;
    foreach v_role in array array['anon', 'authenticated'] loop
      execute format('set local role %I', v_role);
      perform pg_temp.assert_agent_invocation(
        row_security_active('opencharter_private.agent_run_invocations'::regclass),
        v_role || ' tests have RLS active');
      perform pg_temp.assert_agent_invocation(
        (select count(*) = 0 from opencharter_private.agent_run_invocations), v_role || ' RLS hides the active slot');
      perform pg_temp.deny_agent_invocation(format(
        'insert into opencharter_private.agent_run_invocations (company_id, run_id, fence_digest, expires_at, session_id)
         values (%L, %L, sha256(uuid_send(%L::uuid)), clock_timestamp() + interval ''120 seconds'', %L)',
        v_company, v_other_run, v_other_fence, v_session), '42501', v_role || ' RLS prevents insert');

      -- Avoid column reads and RETURNING so SELECT policy cannot mask writes.
      update opencharter_private.agent_run_invocations set expires_at = clock_timestamp();
      get diagnostics v_rows = row_count;
      perform pg_temp.assert_agent_invocation(v_rows = 0, v_role || ' RLS prevents update');
      delete from opencharter_private.agent_run_invocations;
      get diagnostics v_rows = row_count;
      perform pg_temp.assert_agent_invocation(v_rows = 0, v_role || ' RLS prevents delete');
      reset role;
    end loop;
    raise exception 'Roll back invocation table test grants' using errcode = 'OC079';
  exception when sqlstate 'OC079' then null;
  end;

  perform pg_temp.assert_agent_invocation((select i.fence_digest = sha256(uuid_send(v_fence))
    from opencharter_private.agent_run_invocations as i where i.company_id = v_company and i.run_id = v_run),
    'store a fence digest');
  v_cutoff := (v_acquired ->> 'expires_at')::timestamptz - interval '1 second';
  update auth.sessions set not_after = v_cutoff where id = v_session;
  set local role service_role;
  perform pg_temp.assert_timed_agent_invocation(v_company, v_run, v_owner, v_fence,
    v_acquired || jsonb_build_object('expires_at', v_cutoff), v_claims, null, null);
  reset role;
  perform pg_temp.assert_agent_invocation((select i.expires_at = (v_acquired ->> 'expires_at')::timestamptz
    from opencharter_private.agent_run_invocations as i where i.company_id = v_company and i.run_id = v_run),
    'timed session verification preserves the stored invocation deadline');
  update auth.sessions set not_after = clock_timestamp() - interval '1 second' where id = v_session;
  set local role service_role;
  perform pg_temp.deny_agent_invocation(v_verify, '42501', 'expired session loses verification');
  perform pg_temp.deny_agent_invocation(v_verify_timed, '42501', 'expired session loses timed verification');
  perform pg_temp.deny_agent_invocation(v_release, '42501', 'expired session loses release');
  perform pg_temp.deny_agent_invocation(v_finish, '42501', 'expired session loses terminal transition');
  reset role;

  -- Advance the stored deadline to exercise recovery without waiting 120 seconds.
  update auth.sessions set not_after = null where id = v_session;
  update opencharter_private.agent_run_invocations as i set expires_at = clock_timestamp()
  where i.company_id = v_company and i.run_id = v_run;
  set local role service_role;
  perform pg_temp.deny_agent_invocation(v_verify, 'P0002', 'expired invocation is unavailable');
  perform pg_temp.deny_agent_invocation(v_verify_timed, 'P0002', 'timed verify rejects an expired invocation');
  v_next_owner := (public.acquire_agent_invocation(v_company, v_run, v_fence, v_claims)
    ->> 'invocation_id')::uuid;
  perform pg_temp.assert_agent_invocation(v_next_owner <> v_owner, 'replacement has a fresh owner ID');
  perform pg_temp.deny_agent_invocation(v_verify_timed, 'P0002', 'timed verify rejects a superseded owner');
  perform pg_temp.deny_agent_invocation(v_release, 'P0002', 'superseded owner cannot release');
  perform pg_temp.deny_agent_invocation(v_finish, 'P0002', 'superseded owner cannot finish');
  perform public.release_agent_invocation(v_company, v_run, v_next_owner, v_fence, v_claims);
  reset role;
  perform pg_temp.assert_agent_invocation((select r.status = 'running'
    from opencharter_private.agent_runs as r where r.company_id = v_company and r.id = v_run),
    'release leaves interrupted work resumable');

  -- Two decisions and their T68 jobs share the same original run.
  insert into public.company_keys (company_id, wrapped_key)
  values (v_company, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
    'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));
  insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
  values (v_company, v_document, 'Fictional evidence', 'compliance', 'compliance', false, v_actor);
  insert into public.document_versions (company_id, id, document_id, version_number,
    media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  values (v_company, v_version, v_document, 1, 'application/pdf', 0, repeat('0', 64),
    jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)),
    v_actor);
  insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
    source_citation, last_reviewed_on, created_at, updated_at, created_by)
  values (v_company, v_obligation, 'Fictional filing', 'deadline', date '2028-06-01', v_actor,
    'Example rule 1', 'Fictional handbook', date '2026-01-01', now(), now(), v_actor);
  with proposals as (
    insert into opencharter_private.agent_actions (company_id, run_id, request_id, actor_id,
      membership_id, membership_updated_at, obligation_id, obligation_revision, evidence_document_id,
      evidence_document_version_id, proposed_at, expires_at)
    select v_company, v_run, gen_random_uuid(), v_actor, v_grant.id, v_grant.updated_at,
      v_obligation, 1, v_document, v_version, now(), now() + interval '24 hours'
    from generate_series(1, 2)
    returning id
  ), reviews as (
    insert into opencharter_private.agent_action_reviews (company_id, action_id, actor_id,
      membership_id, membership_updated_at, session_id, reviewed_at)
    select v_company, id, v_actor, v_grant.id, v_grant.updated_at, v_session, now() from proposals
    returning id, action_id
  )
  insert into opencharter_private.agent_action_decisions
    (company_id, action_id, review_id, decided_by, decision, decided_at)
  select v_company, action_id, id, v_actor, 'approve', now() from reviews;

  set local role service_role;
  v_job := public.claim_agent_job(v_company);
  v_other_job := public.claim_agent_job(v_company);
  v_job_id := (v_job ->> 'job_id')::uuid;
  v_other_job_id := (v_other_job ->> 'job_id')::uuid;
  v_token := (v_job ->> 'lease_token')::uuid;
  v_other_token := (v_other_job ->> 'lease_token')::uuid;
  perform pg_temp.assert_agent_invocation(
    v_job_id <> v_other_job_id and v_job ->> 'run_id' = v_other_job ->> 'run_id'
    and v_job ->> 'decision_id' <> v_other_job ->> 'decision_id', 'distinct decision jobs share one run');

  v_acquired := public.acquire_agent_invocation(v_company, v_run, v_fence,
    p_job_id => v_job_id, p_lease_token => v_token);
  v_owner := (v_acquired ->> 'invocation_id')::uuid;
  perform pg_temp.assert_agent_invocation(
    (v_acquired ->> 'expires_at')::timestamptz <= (v_job ->> 'lease_expires_at')::timestamptz
    and public.verify_agent_invocation(v_company, v_run, v_owner, v_fence,
      p_job_id => v_job_id, p_lease_token => v_token) = v_acquired, 'verify the exact lease and cap the deadline');
  perform pg_temp.assert_timed_agent_invocation(v_company, v_run, v_owner, v_fence,
    v_acquired, null, v_job_id, v_token);
  reset role;
  v_cutoff := (v_acquired ->> 'expires_at')::timestamptz - interval '1 second';
  update opencharter_private.agent_jobs as j set lease_expires_at = v_cutoff
  where j.company_id = v_company and j.id = v_job_id;
  set local role service_role;
  perform pg_temp.assert_timed_agent_invocation(v_company, v_run, v_owner, v_fence,
    v_acquired || jsonb_build_object('expires_at', v_cutoff), null, v_job_id, v_token);
  perform pg_temp.deny_agent_invocation(
    format('select public.verify_agent_invocation_timed(%L,%L,%L,%L,null,%L,%L)',
      v_other_company, v_run, v_owner, v_fence, v_job_id, v_token), 'P0002', 'timed lease verify rejects foreign tenant');
  perform pg_temp.deny_agent_invocation(
    format('select public.verify_agent_invocation_timed(%L,%L,%L,%L,null,%L,%L)',
      v_company, v_run, v_owner, v_fence, v_other_job_id, v_other_token), 'P0002', 'timed verify rejects a substituted lease');
  perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,null,%L,%L)',
    v_company, v_run, v_other_fence, v_other_job_id, v_other_token), 'P0002', 'different decision on same run');
  perform pg_temp.deny_agent_invocation(format('select public.verify_agent_invocation(%L,%L,%L,%L,null,%L,%L)',
    v_company, v_run, v_owner, v_fence, v_other_job_id, v_other_token), 'P0002', 'substituted live job');
  perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,%L)',
    v_company, v_run, v_other_fence, v_claims), 'P0002', 'interactive invocation competes with a job');
  perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,null,%L,%L)',
    v_company, v_other_run, v_other_fence, v_other_job_id, v_other_token), 'P0002', 'job for the wrong run');
  perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,null,%L,%L)',
    v_company, v_run, v_other_fence, v_job_id, v_other_token), 'P0002', 'lease token for another job');

  -- The first worker executes its approved effect but loses the response.
  v_resolved := public.resolve_agent_action_job(v_company, v_run, v_job_id, v_token);
  v_action := (v_resolved ->> 'action_id')::uuid;
  v_decision := (v_resolved ->> 'decision_id')::uuid;
  v_receipt := public.execute_agent_action_job(v_company, v_run, v_job_id, v_token, v_action, v_decision);

  reset role;
  perform pg_temp.assert_agent_invocation((select i.expires_at = (v_acquired ->> 'expires_at')::timestamptz
    from opencharter_private.agent_run_invocations as i where i.company_id = v_company and i.run_id = v_run),
    'timed lease verification preserves the stored invocation deadline');
  v_cutoff := clock_timestamp();
  update opencharter_private.agent_jobs as j set lease_expires_at = v_cutoff
  where j.company_id = v_company and j.id = v_job_id;
  set local role service_role;
  perform pg_temp.deny_agent_invocation(format('select public.verify_agent_invocation(%L,%L,%L,%L,null,%L,%L)',
    v_company, v_run, v_owner, v_fence, v_job_id, v_token), 'P0002', 'expired lease loses invocation');
  perform pg_temp.deny_agent_invocation(
    format('select public.verify_agent_invocation_timed(%L,%L,%L,%L,null,%L,%L)',
      v_company, v_run, v_owner, v_fence, v_job_id, v_token), 'P0002', 'expired lease loses timed verification');
  reset role;
  update opencharter_private.agent_run_invocations as i set expires_at = v_cutoff
  where i.company_id = v_company and i.run_id = v_run;
  set local role service_role;

  v_acquired := public.acquire_agent_invocation(v_company, v_run, v_other_fence,
    p_job_id => v_other_job_id, p_lease_token => v_other_token);
  v_next_owner := (v_acquired ->> 'invocation_id')::uuid;
  perform pg_temp.deny_agent_invocation(format('select public.finish_agent_invocation(%L,%L,%L,%L,%L,null,%L,%L)',
    v_company, v_run, v_next_owner, v_other_fence, 'failed', v_other_job_id, v_other_token),
    '55000', 'failure must preserve the expired sibling lease recovery path');
  perform pg_temp.deny_agent_invocation(format('select public.finish_agent_invocation(%L,%L,%L,%L,%L,null,%L,%L)',
    v_company, v_run, v_next_owner, v_other_fence, 'cancelled', v_other_job_id, v_other_token),
    '55000', 'cancellation must preserve the expired sibling lease recovery path');
  perform pg_temp.assert_agent_invocation(public.verify_agent_invocation(v_company, v_run,
    v_next_owner, v_other_fence, p_job_id => v_other_job_id, p_lease_token => v_other_token) = v_acquired,
    'a denied terminal transition leaves the current invocation and job active');

  v_job := public.claim_agent_job(v_company);
  v_token := (v_job ->> 'lease_token')::uuid;
  v_resolved := public.resolve_agent_action_job(v_company, v_run, v_job_id, v_token);
  perform pg_temp.assert_agent_invocation((v_job ->> 'job_id')::uuid = v_job_id
    and (v_job ->> 'attempt')::integer = 2
    and v_resolved ->> 'status' = 'executed' and v_resolved -> 'execution_id' = v_receipt -> 'execution_id'
    and public.execute_agent_action_job(v_company, v_run, v_job_id, v_token, v_action, v_decision) = v_receipt,
    'T68 recovers the original sibling receipt after reclaim');

  -- Lose the recovered lease again to exercise claim after a succeeded run.
  reset role;
  update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp()
  where j.company_id = v_company and j.id = v_job_id;
  set local role service_role;
  perform public.finish_agent_invocation(v_company, v_run, v_next_owner, v_other_fence, 'succeeded',
    p_job_id => v_other_job_id, p_lease_token => v_other_token);
  perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,%L)',
    v_company, v_run, gen_random_uuid(), v_claims), 'P0002', 'terminal run cannot reopen');
  v_job := public.claim_agent_job(v_company);
  v_token := (v_job ->> 'lease_token')::uuid;
  perform pg_temp.assert_agent_invocation((v_job ->> 'job_id')::uuid = v_job_id
    and (v_job ->> 'attempt')::integer = 3
    and public.resolve_agent_action_job(v_company, v_run, v_job_id, v_token) = v_resolved,
    'T68 can still recover an existing job on a succeeded run');
  perform pg_temp.deny_agent_invocation(format('select public.acquire_agent_invocation(%L,%L,%L,null,%L,%L)',
    v_company, v_run, gen_random_uuid(), v_job_id, v_token), 'P0002', 'terminal run cannot dispatch a leased job graph');
  perform public.finish_agent_job(v_company, v_run, v_job_id, v_token, 'complete');

  v_acquired := public.acquire_agent_invocation(v_company, v_other_run, v_fence, v_claims);
  v_owner := (v_acquired ->> 'invocation_id')::uuid;
  reset role;
  perform pg_temp.assert_agent_invocation((select j.status = 'succeeded'
    from opencharter_private.agent_jobs as j where j.company_id = v_company and j.id = v_other_job_id)
    and (select count(*) = 1 from opencharter_private.agent_action_executions as e
      where e.company_id = v_company and e.action_id = v_action and e.id = (v_receipt ->> 'execution_id')::uuid),
    'finish settles the exact job and retains the receipt');

  update public.memberships as m set role = 'member', workspace_scopes = array['compliance']
  where m.company_id = v_company and m.id = v_grant.id;
  set local role service_role;
  perform pg_temp.deny_agent_invocation(format('select public.verify_agent_invocation(%L,%L,%L,%L,%L)',
    v_company, v_other_run, v_owner, v_fence, v_claims), '42501', 'original grant version is required');
  perform pg_temp.deny_agent_invocation(format('select public.verify_agent_invocation_timed(%L,%L,%L,%L,%L)',
    v_company, v_other_run, v_owner, v_fence, v_claims), '42501', 'timed verify requires the original grant');
  reset role;
end;
$$;
