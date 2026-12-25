-- All fixtures, lease changes and simulated failures are rolled back by the database runner.
create function pg_temp.assert_history_receipt(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Closure history assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_history_receipt(p_sql text, p_case text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Closure history unexpectedly available: %', p_case;
exception when insufficient_privilege then
  null;
end;
$$;

create function pg_temp.history_receipt_call(
  p_grant public.memberships, p_run uuid, p_request uuid, p_action uuid, p_obligation uuid,
  p_revision integer, p_document uuid, p_version uuid, p_claims jsonb
)
returns text language sql as $$
  select format('select public.read_agent_history_action_receipts(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    p_grant.company_id, p_grant.user_id, p_grant.id, p_grant.updated_at, p_run, p_request, p_action,
    p_obligation, p_revision, p_document, p_version, p_claims);
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  proposer uuid := gen_random_uuid();
  first_reviewer uuid := gen_random_uuid();
  second_reviewer uuid := gen_random_uuid();
  counsel uuid := gen_random_uuid();
  original_session uuid := gen_random_uuid();
  viewer_session uuid := gen_random_uuid();
  first_review_session uuid := gen_random_uuid();
  second_review_session uuid := gen_random_uuid();
  counsel_session uuid := gen_random_uuid();
  actor_grant public.memberships;
  revised_grant public.memberships;
  other_grant public.memberships;
  first_grant public.memberships;
  second_grant public.memberships;
  counsel_grant public.memberships;
  original_claims jsonb := jsonb_build_object('sub', proposer, 'session_id', original_session,
    'role', 'authenticated', 'is_anonymous', false);
  viewer_claims jsonb := original_claims || jsonb_build_object('session_id', viewer_session);
  first_claims jsonb := original_claims || jsonb_build_object('sub', first_reviewer, 'session_id', first_review_session);
  second_claims jsonb := original_claims || jsonb_build_object('sub', second_reviewer, 'session_id', second_review_session);
  counsel_claims jsonb := original_claims || jsonb_build_object('sub', counsel, 'session_id', counsel_session);
  documents uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  versions uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  mode text;
  role_name text;
  table_name regclass;
  target uuid;
  run_id uuid;
  wrong_run uuid;
  request_id uuid;
  action_id uuid;
  child_id uuid;
  next_id uuid;
  lineage_ids uuid[];
  review_id uuid;
  child_review_id uuid;
  proposal_time timestamptz;
  prior_time timestamptz;
  next_time timestamptz;
  root_decision jsonb;
  child_decision jsonb;
  claim jsonb;
  execution jsonb;
  receipt jsonb;
  read_sql text;
  paused_sql text;
  statement text;
  expected_status text;
  audit_count bigint;
  snapshot jsonb;
begin
  insert into public.companies (id, name)
    values (home, 'Fictional Action History'), (away, 'Fictional Outside Tenant');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', now(), false
  from unnest(array[proposer, first_reviewer, second_reviewer, counsel]) as users(id);
  insert into auth.sessions (id, user_id) values (original_session, proposer), (viewer_session, proposer),
    (first_review_session, first_reviewer), (second_review_session, second_reviewer), (counsel_session, counsel);
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (home, proposer, 'finance', array['compliance'], '2026-12-01 12:00:00.123456+00')
    returning * into strict actor_grant;
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (away, proposer, 'finance', array['compliance']) returning * into strict other_grant;
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (home, first_reviewer, 'admin', '{}') returning * into strict first_grant;
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (home, second_reviewer, 'admin', '{}') returning * into strict second_grant;
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (home, counsel, 'counsel', array['legal']) returning * into strict counsel_grant;
  insert into public.company_keys (company_id, wrapped_key)
    values (home, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
      'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));
  for i in 1..3 loop
    insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
    values (home, documents[i], 'Fictional evidence', 'compliance',
      case when i = 3 then 'legal' else 'compliance' end, i = 3, first_reviewer);
    insert into public.document_versions (company_id, document_id, id, version_number,
      media_type, size_bytes, content_sha256, encrypted_payload, created_by)
    values (home, documents[i], versions[i], 1, 'application/pdf', 0, repeat('0', 64),
      jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)),
      first_reviewer);
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim', '', true);

  foreach mode in array array['paused', 'expired', 'rejected', 'edited', 'cancelled', 'foreign-run-job', 'full-lineage',
    'executed', 'wrong-version', 'private-child', 'foreign-run-child', 'limit'] loop
    target := gen_random_uuid();
    request_id := gen_random_uuid();
    run_id := gen_random_uuid();
    wrong_run := gen_random_uuid();
    action_id := gen_random_uuid();
    child_id := null;
    root_decision := null;
    child_decision := null;
    perform set_config('request.jwt.claims', first_claims::text, true);
    insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
      source_citation, last_reviewed_on, created_at, updated_at, created_by)
    values (home, target, 'Fictional filing', 'deadline', date '2028-06-01', first_reviewer,
      'Example rule', 'Fictional handbook', date '2026-01-01', now(), now(), first_reviewer);
    insert into opencharter_private.agent_runs (
      company_id, id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind,
      task, request_id, invocation_session_id, status
    ) values (home, run_id, proposer, actor_grant.id, actor_grant.updated_at,
      'compliance', 'interactive', 'compliance_close', request_id, original_session, 'running'),
      (home, wrong_run, proposer, actor_grant.id, actor_grant.updated_at,
        'compliance', 'interactive', 'compliance_close', gen_random_uuid(), original_session, 'running');

    proposal_time := clock_timestamp() - case when mode = 'expired' then interval '25 hours' else interval '5 minutes' end;
    insert into opencharter_private.agent_actions (
      company_id, id, run_id, request_id, actor_id, membership_id, membership_updated_at,
      obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id, proposed_at, expires_at
    ) values (home, action_id, run_id, request_id, proposer, actor_grant.id, actor_grant.updated_at,
      target, 1, documents[1], case when mode = 'wrong-version' then versions[2] else versions[1] end,
      proposal_time, proposal_time + interval '24 hours');

    read_sql := pg_temp.history_receipt_call(actor_grant, run_id, request_id, action_id, target, 1,
      documents[1], case when mode = 'wrong-version' then versions[2] else versions[1] end, viewer_claims);
    if mode = 'paused' then
      paused_sql := read_sql;
      foreach role_name in array array['anon', 'authenticated'] loop
        execute format('set local role %I', role_name);
        perform pg_temp.deny_history_receipt(read_sql, role_name || ' cannot read closure history');
        reset role;
      end loop;

      set local role service_role;
      foreach statement in array array[
        pg_temp.history_receipt_call(other_grant, run_id, request_id, action_id, target, 1, documents[1], versions[1], viewer_claims),
        pg_temp.history_receipt_call(first_grant, run_id, request_id, action_id, target, 1, documents[1], versions[1], first_claims),
        pg_temp.history_receipt_call(counsel_grant, run_id, request_id, action_id, target, 1, documents[1], versions[1], counsel_claims),
        pg_temp.history_receipt_call(actor_grant, wrong_run, request_id, action_id, target, 1, documents[1], versions[1], viewer_claims),
        pg_temp.history_receipt_call(actor_grant, run_id, gen_random_uuid(), action_id, target, 1, documents[1], versions[1], viewer_claims),
        pg_temp.history_receipt_call(actor_grant, run_id, request_id, null, target, 1, documents[1], versions[1], viewer_claims),
        pg_temp.history_receipt_call(actor_grant, run_id, request_id, action_id, gen_random_uuid(), 1, documents[1], versions[1], viewer_claims),
        pg_temp.history_receipt_call(actor_grant, run_id, request_id, action_id, target, 2, documents[1], versions[1], viewer_claims),
        pg_temp.history_receipt_call(actor_grant, run_id, request_id, action_id, target, 1, documents[2], versions[2], viewer_claims),
        pg_temp.history_receipt_call(actor_grant, run_id, request_id, action_id, target, 1, documents[1], versions[1], null),
        pg_temp.history_receipt_call(actor_grant, run_id, request_id, action_id, target, 1, documents[1], versions[1],
          viewer_claims || jsonb_build_object('session_id', first_review_session))
      ] loop
        perform pg_temp.deny_history_receipt(statement, 'incomplete or mismatched binding');
      end loop;
      reset role;
    end if;

    if mode in ('rejected', 'edited', 'cancelled', 'executed', 'foreign-run-job') then
      set local role authenticated;
      review_id := (public.review_agent_action(home, first_reviewer, first_grant.id, first_grant.updated_at,
        action_id) ->> 'review_id')::uuid;
      if mode in ('edited', 'executed') then
        root_decision := public.decide_agent_action(home, first_reviewer, first_grant.id, first_grant.updated_at,
          action_id, review_id, 'edit', documents[2], versions[2]);
        child_id := (root_decision ->> 'replacement_action_id')::uuid;
      else
        root_decision := public.decide_agent_action(home, first_reviewer, first_grant.id, first_grant.updated_at,
          action_id, review_id, case when mode = 'rejected' then 'reject' else 'approve' end);
      end if;
      reset role;
    end if;

    if mode in ('private-child', 'foreign-run-child', 'full-lineage', 'limit') then
      -- Seed replacement chains at both sides of the receipt limit and with ineligible steps.
      child_id := action_id;
      lineage_ids := array[action_id];
      prior_time := proposal_time;
      for i in 1..(case mode when 'full-lineage' then 31 when 'limit' then 32 else 1 end) loop
        next_id := gen_random_uuid();
        next_time := prior_time + interval '1 second';
        insert into opencharter_private.agent_actions (
          company_id, id, run_id, request_id, actor_id, membership_id, membership_updated_at,
          obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id, proposed_at, expires_at
        ) values (home, next_id, case when mode = 'foreign-run-child' then wrong_run else run_id end,
          gen_random_uuid(), proposer, actor_grant.id, actor_grant.updated_at, target, 1,
          documents[case when mode = 'private-child' then 3 else 1 + i % 2 end],
          versions[case when mode = 'private-child' then 3 else 1 + i % 2 end],
          next_time, next_time + interval '24 hours');
        insert into opencharter_private.agent_action_reviews (
          company_id, action_id, actor_id, membership_id, membership_updated_at, session_id, reviewed_at
        ) values (home, child_id, first_reviewer, first_grant.id, first_grant.updated_at, first_review_session, prior_time)
        returning id into strict review_id;
        insert into opencharter_private.agent_action_decisions (
          company_id, action_id, review_id, decided_by, decision, decided_at, replacement_action_id
        ) values (home, child_id, review_id, first_reviewer, 'edit', next_time, next_id);
        child_id := next_id;
        lineage_ids := array_append(lineage_ids, next_id);
        prior_time := next_time;
      end loop;
      child_id := lineage_ids[2];
    end if;

    if mode = 'foreign-run-job' then
      update opencharter_private.agent_jobs as j set run_id = wrong_run
      where j.company_id = home and j.decision_id = (root_decision ->> 'decision_id')::uuid;
    end if;

    if mode in ('wrong-version', 'private-child', 'foreign-run-child', 'foreign-run-job', 'limit') then
      set local role service_role;
      perform pg_temp.deny_history_receipt(read_sql, mode);
      reset role;
      continue;
    end if;

    if mode = 'cancelled' then
      update opencharter_private.agent_jobs as j
      set status = 'cancelled', available_at = null, terminal_code = 'authority_revoked', finished_at = clock_timestamp()
      where j.company_id = home and j.decision_id = (root_decision ->> 'decision_id')::uuid;
      update opencharter_private.agent_runs as r set status = 'cancelled' where r.company_id = home and r.id = run_id;
    end if;

    if mode = 'executed' then
      perform set_config('request.jwt.claims', second_claims::text, true);
      set local role authenticated;
      child_review_id := (public.review_agent_action(home, second_reviewer, second_grant.id, second_grant.updated_at,
        child_id) ->> 'review_id')::uuid;
      child_decision := public.decide_agent_action(home, second_reviewer, second_grant.id, second_grant.updated_at,
        child_id, child_review_id, 'approve');
      reset role;
      update opencharter_private.agent_jobs as j set available_at = clock_timestamp() - interval '1 hour'
      where j.company_id = home and j.decision_id = (child_decision ->> 'decision_id')::uuid;
      set local role service_role;
      claim := public.claim_agent_job(home);
      perform pg_temp.assert_history_receipt(claim ->> 'decision_id' = child_decision ->> 'decision_id', 'exact child job');
      execute read_sql into strict receipt;
      perform pg_temp.assert_history_receipt(receipt #>> '{actions,1,status}' = 'approved'
        and receipt #>> '{actions,1,job_status}' = 'leased'
        and receipt #> '{actions,1,execution_id}' = 'null'::jsonb, 'approval and lease alone are not execution');
      begin
        perform public.execute_agent_action_job(home, run_id, (claim ->> 'job_id')::uuid, (claim ->> 'lease_token')::uuid,
          child_id, (child_decision ->> 'decision_id')::uuid);
        raise sqlstate 'P0123';
      exception when sqlstate 'P0123' then
        null;
      end;
      execute read_sql into strict receipt;
      perform pg_temp.assert_history_receipt(receipt #>> '{actions,1,status}' = 'approved'
        and receipt #> '{actions,1,executed_obligation_revision}' = 'null'::jsonb, 'execution rollback');
      execution := public.execute_agent_action_job(
        home, run_id, (claim ->> 'job_id')::uuid, (claim ->> 'lease_token')::uuid,
        child_id, (child_decision ->> 'decision_id')::uuid);
      perform public.finish_agent_job(home, run_id, (claim ->> 'job_id')::uuid, (claim ->> 'lease_token')::uuid, 'complete');
      reset role;
      update opencharter_private.agent_runs as r set status = 'succeeded' where r.company_id = home and r.id = run_id;
      -- Historical session and reviewer grant no longer authorize anything.
      delete from auth.sessions where id in (original_session, first_review_session, second_review_session);
      delete from public.memberships as m where m.id = second_grant.id;
    end if;

    select count(*) into audit_count from public.audit_log as log where log.company_id = home;
    select to_jsonb(o) into strict snapshot from public.obligations as o where o.company_id = home and o.id = target;
    set local role service_role;
    execute read_sql into strict receipt;
    reset role;
    expected_status := case
      when mode = 'paused' then 'pending'
      when mode in ('executed', 'full-lineage') then 'edited'
      else mode
    end;
    perform pg_temp.assert_history_receipt(receipt ->> 'company_id' = home::text
      and receipt ->> 'run_id' = run_id::text and receipt ->> 'request_id' = request_id::text
      and receipt #>> '{actions,0,action_id}' = action_id::text
      and receipt #>> '{actions,0,status}' = expected_status
      and receipt #>> '{actions,0,obligation_id}' = target::text
      and receipt #>> '{actions,0,obligation_revision}' = '1'
      and receipt #>> '{actions,0,evidence_document_id}' = documents[1]::text
      and receipt #>> '{actions,0,evidence_document_version_id}' = versions[1]::text
      and jsonb_array_length(receipt -> 'actions') = case
        when mode = 'full-lineage' then 32
        when child_id is null then 1
        else 2
      end,
      mode || ' exact original action and receipt count');
    if root_decision is not null then
      perform pg_temp.assert_history_receipt(receipt #>> '{actions,0,review_id}' = review_id::text
        and receipt #>> '{actions,0,decision_id}' = root_decision ->> 'decision_id'
        and receipt #>> '{actions,0,decided_by}' = first_reviewer::text
        and receipt #> '{actions,0,execution_id}' = 'null'::jsonb
        and receipt #>> '{actions,0,job_status}' = case when mode = 'cancelled' then 'cancelled' else 'queued' end,
        mode || ' exact decision and job');
    end if;
    if child_id is not null then
      perform pg_temp.assert_history_receipt(receipt #>> '{actions,0,replacement_action_id}' = child_id::text
        and receipt #>> '{actions,1,action_id}' = child_id::text
        and receipt #>> '{actions,1,evidence_document_version_id}' = versions[2]::text, 'exact replacement evidence');
    end if;
    if mode = 'full-lineage' then
      perform pg_temp.assert_history_receipt((
        select array_agg((entry ->> 'action_id')::uuid order by ordinal) = lineage_ids
          and array_agg((entry ->> 'replacement_action_id')::uuid order by ordinal)
            = array_append(lineage_ids[2:32], null::uuid)
          and array_agg(entry ->> 'status' order by ordinal)
            = array_append(array_fill('edited'::text, array[31]), 'pending')
        from jsonb_array_elements(receipt -> 'actions') with ordinality as actions(entry, ordinal)
      ), 'all 32 actions and replacement links in order through the pending leaf');
    elsif mode = 'edited' then
      perform pg_temp.assert_history_receipt(receipt #>> '{actions,1,status}' = 'pending'
        and receipt #> '{actions,1,decision_id}' = 'null'::jsonb, 'edited action and independent pause');
    elsif mode = 'executed' then
      perform pg_temp.assert_history_receipt(receipt #>> '{actions,1,status}' = 'executed'
        and receipt #>> '{actions,1,review_id}' = child_review_id::text
        and receipt #>> '{actions,1,decided_by}' = second_reviewer::text
        and receipt #>> '{actions,1,decision_id}' = child_decision ->> 'decision_id'
        and receipt #>> '{actions,1,job_id}' = claim ->> 'job_id'
        and receipt #>> '{actions,1,job_status}' = 'succeeded'
        and receipt #>> '{actions,1,execution_id}' = execution ->> 'execution_id'
        and receipt #>> '{actions,1,executed_at}' = execution ->> 'executed_at'
        and receipt #>> '{actions,1,executed_obligation_revision}' = '2',
        'terminal executed replacement binds its own reviewer, decision and effect');
    end if;
    perform pg_temp.assert_history_receipt((
      select array_agg(k order by k) from jsonb_object_keys(receipt -> 'actions' -> 0) as fields(k)
    ) = array['action_id', 'decided_at', 'decided_by', 'decision', 'decision_id', 'effect', 'evidence_document_id',
      'evidence_document_version_id', 'executed_at', 'executed_obligation_revision', 'execution_id', 'expires_at',
      'job_id', 'job_status', 'obligation_id', 'obligation_revision', 'proposed_at', 'replacement_action_id',
      'review_id', 'reviewed_at', 'status'], 'minimal action receipt fields');
    perform pg_temp.assert_history_receipt((select count(*) = audit_count from public.audit_log as log where log.company_id = home)
      and (select to_jsonb(o) = snapshot from public.obligations as o where o.company_id = home and o.id = target),
      'receipt read leaves audit and obligation unchanged');
  end loop;

  foreach table_name in array array[
    'opencharter_private.agent_actions'::regclass, 'opencharter_private.agent_action_reviews'::regclass,
    'opencharter_private.agent_action_decisions'::regclass, 'opencharter_private.agent_action_executions'::regclass,
    'opencharter_private.agent_jobs'::regclass, 'opencharter_private.agent_runs'::regclass
  ] loop
    foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
      perform pg_temp.assert_history_receipt(
        not has_table_privilege(role_name, table_name, 'SELECT, INSERT, UPDATE, DELETE'),
        role_name || ' direct table denial');
    end loop;
  end loop;

  update auth.sessions as s set not_after = clock_timestamp() where s.id = viewer_session;
  set local role service_role;
  perform pg_temp.deny_history_receipt(paused_sql, 'expired viewer');
  reset role;
  update auth.sessions as s set not_after = null where s.id = viewer_session;
  update public.memberships as m set workspace_scopes = array['equity'] where m.id = actor_grant.id;
  set local role service_role;
  perform pg_temp.deny_history_receipt(paused_sql, 'revoked Compliance scope');
  reset role;
  update public.memberships as m set workspace_scopes = actor_grant.workspace_scopes
    where m.id = actor_grant.id returning m.* into strict revised_grant;
  set local role service_role;
  perform pg_temp.deny_history_receipt(paused_sql, 'restored scope does not restore original grant version');
  reset role;
  perform pg_temp.assert_history_receipt(revised_grant.updated_at > actor_grant.updated_at, 'grant version changed');
end;
$$;
