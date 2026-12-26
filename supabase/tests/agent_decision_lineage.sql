-- The isolated database runner rolls back these fixtures.
set local timezone to 'UTC';

create function pg_temp.assert_decision_lineage(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Agent decision lineage test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.read_decision_lineage(p_binding uuid[])
returns jsonb language sql as $$
  select public.read_agent_decision_lineage(
    p_binding[1], p_binding[2], p_binding[3], p_binding[4],
    p_binding[5], p_binding[6], p_binding[7], p_binding[8]);
$$;

create function pg_temp.deny_decision_lineage(p_binding uuid[], p_code text, p_label text)
returns void language plpgsql as $$
begin
  perform pg_temp.read_decision_lineage(p_binding);
  raise exception 'Agent decision lineage unexpectedly succeeded' using errcode = 'OC101';
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent decision lineage test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.settle_decision_job(p_binding uuid[], p_outcome text)
returns void language sql as $$
  select public.settle_agent_decision_job(
    p_binding[1], p_binding[2], p_binding[3], p_binding[4],
    p_binding[5], p_binding[6], p_binding[7], p_binding[8], p_outcome);
$$;

create function pg_temp.deny_decision_settlement(
  p_binding uuid[], p_outcome text, p_code text, p_label text
)
returns void language plpgsql as $$
begin
  perform pg_temp.settle_decision_job(p_binding, p_outcome);
  raise exception 'Agent decision settlement unexpectedly succeeded' using errcode = 'OC107';
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent decision settlement test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

-- Inject a T30 failure after the T77 delete on one job in this rollback fixture.
create function pg_temp.fail_decision_job_completion()
returns trigger language plpgsql as $$
begin
  if new.status = 'succeeded' and new.id::text = current_setting('decision_test.fail_job', true) then
    if exists (
      select 1 from opencharter_private.agent_run_invocations as i
      where i.company_id = old.company_id and i.run_id = old.run_id
    ) then
      raise exception 'Expected the invocation to be released before the job write';
    end if;
    raise exception 'Injected job completion failure' using errcode = 'OC108';
  end if;
  return new;
end;
$$;

create trigger fail_decision_job_completion before update on opencharter_private.agent_jobs
for each row execute function pg_temp.fail_decision_job_completion();

do $$
declare
  mode text;
  home uuid;
  away uuid;
  actor uuid;
  reviewer uuid;
  actor_session uuid;
  review_session uuid;
  actor_claims jsonb;
  review_claims jsonb;
  actor_grant public.memberships;
  review_grant public.memberships;
  run uuid;
  target uuid;
  request uuid;
  evidence_documents uuid[];
  evidence_versions uuid[];
  actions uuid[];
  decisions uuid[];
  claim_order integer[];
  evidence_envelope jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', '', 'tag', repeat('A', 22));
  proposal record;
  proposal_time timestamptz;
  historical_review uuid;
  review_id uuid;
  outcome jsonb;
  job uuid;
  token uuid;
  owner uuid;
  fence uuid;
  claim jsonb;
  sibling_claim jsonb;
  binding uuid[];
  invalid uuid[];
  response jsonb;
  resolution jsonb;
  receipt jsonb;
  expected_status text;
  remaining boolean;
  executions_before bigint;
  action_index integer;
  terminal_state text;
  app_role text;
  app_user uuid;
  app_session uuid;
begin
  foreach mode in array array['root-first', 'replacement-first', 'repeated-rejection',
    'undecided', 'expired', 'expired-approval'] loop
    home := gen_random_uuid();
    away := gen_random_uuid();
    actor := gen_random_uuid();
    reviewer := gen_random_uuid();
    actor_session := gen_random_uuid();
    review_session := gen_random_uuid();
    request := gen_random_uuid();
    target := gen_random_uuid();
    evidence_documents := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
    evidence_versions := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
    actions := array[]::uuid[];
    decisions := array[]::uuid[];
    sibling_claim := null;
    actor_claims := jsonb_build_object('role', 'authenticated', 'sub', actor,
      'is_anonymous', false, 'session_id', actor_session);
    review_claims := jsonb_build_object('role', 'authenticated', 'sub', reviewer,
      'is_anonymous', false, 'session_id', review_session);
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (actor, actor::text || '@example.test', now(), false),
      (reviewer, reviewer::text || '@example.test', now(), false);
    insert into auth.sessions (id, user_id) values (actor_session, actor), (review_session, reviewer);
    insert into public.companies (id, name) values (home, 'Fictional Decisions'), (away, 'Fictional Other Tenant');
    insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (home, actor, 'member', array['compliance']), (home, reviewer, 'admin', '{}'),
      (away, reviewer, 'admin', '{}');
    select * into strict actor_grant from public.memberships where company_id = home and user_id = actor;
    select * into strict review_grant from public.memberships where company_id = home and user_id = reviewer;
    insert into public.company_keys (company_id, wrapped_key)
    values (home, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
      'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));
    for i in 1..3 loop
      insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
      values (home, evidence_documents[i], 'Fictional evidence', 'compliance', 'compliance', false, reviewer);
      insert into public.document_versions (company_id, id, document_id, version_number,
        media_type, size_bytes, content_sha256, encrypted_payload, created_by)
      values (home, evidence_versions[i], evidence_documents[i], 1, 'application/pdf', 0, repeat('0', 64), evidence_envelope, reviewer);
    end loop;
    perform set_config('request.jwt.claims', review_claims::text, true);
    insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
      source_citation, last_reviewed_on, created_at, updated_at, created_by)
    values (home, target, 'Fictional filing', 'deadline', date '2028-06-01', reviewer,
      'Example rule 1', 'Fictional handbook', date '2026-01-01', now(), now(), reviewer);

    perform set_config('request.jwt.claims', actor_claims::text, true);
    set local role authenticated;
    select r.run_id into strict run from public.create_agent_run(
      home, actor, actor_grant.id, actor_grant.updated_at, 'compliance', 'compliance_close', gen_random_uuid()) as r;
    reset role;

    if mode in ('expired', 'expired-approval') then
      -- Record historical decisions with the same timestamps and immutable
      -- links T14 would have committed, without changing the database clock.
      proposal_time := clock_timestamp() - interval '48 hours';
      actions := array[gen_random_uuid(), gen_random_uuid()];
      for i in 1..2 loop
        insert into opencharter_private.agent_actions (
          company_id, id, run_id, request_id, actor_id, membership_id, membership_updated_at,
          obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
          proposed_at, expires_at
        ) values (
          home, actions[i], run, case when i = 1 then request else gen_random_uuid() end,
          actor, actor_grant.id, actor_grant.updated_at, target, 1, evidence_documents[i], evidence_versions[i],
          proposal_time + (i - 1) * interval '1 hour', proposal_time + (i + 23) * interval '1 hour'
        );
      end loop;
      for i in 1..(case when mode = 'expired' then 1 else 2 end) loop
        historical_review := gen_random_uuid();
        decisions[i] := gen_random_uuid();
        insert into opencharter_private.agent_action_reviews (
          company_id, action_id, id, actor_id, membership_id, membership_updated_at, session_id, reviewed_at
        ) values (
          home, actions[i], historical_review, reviewer, review_grant.id,
          review_grant.updated_at, review_session, proposal_time + (i - 1) * interval '1 hour'
        );
        insert into opencharter_private.agent_action_decisions (
          company_id, action_id, id, review_id, decided_by, decision, decided_at, replacement_action_id
        ) values (
          home, actions[i], decisions[i], historical_review, reviewer,
          case when i = 1 then 'edit' else 'approve' end, proposal_time + i * interval '1 hour', actions[i + 1]
        );
      end loop;
    else
      set local role service_role;
      select a.* into strict proposal from public.propose_obligation_closure(
        home, actor, actor_grant.id, actor_grant.updated_at, run, actor_claims, request,
        target, 1, evidence_documents[1], evidence_versions[1]) as a;
      reset role;
      actions[1] := proposal.action_id;
      proposal_time := proposal.proposed_at;

      perform set_config('request.jwt.claims', review_claims::text, true);
      set local role authenticated;
      for i in 1..(case when mode = 'repeated-rejection' then 2 else 1 end) loop
        review_id := (public.review_agent_action(home, reviewer, review_grant.id, review_grant.updated_at,
          actions[i]) ->> 'review_id')::uuid;
        outcome := public.decide_agent_action(home, reviewer, review_grant.id, review_grant.updated_at,
          actions[i], review_id, 'edit', evidence_documents[i + 1], evidence_versions[i + 1]);
        decisions[i] := (outcome ->> 'decision_id')::uuid;
        actions[i + 1] := (outcome ->> 'replacement_action_id')::uuid;
      end loop;
      if mode <> 'undecided' then
        action_index := cardinality(actions);
        review_id := (public.review_agent_action(home, reviewer, review_grant.id, review_grant.updated_at,
          actions[action_index]) ->> 'review_id')::uuid;
        outcome := public.decide_agent_action(home, reviewer, review_grant.id, review_grant.updated_at,
          actions[action_index], review_id, case when mode = 'repeated-rejection' then 'reject' else 'approve' end);
        decisions[action_index] := (outcome ->> 'decision_id')::uuid;
      end if;
      reset role;
    end if;

    claim_order := case mode
      when 'replacement-first' then array[2, 1]
      when 'repeated-rejection' then array[3, 1, 2]
      when 'undecided' then array[1]
      when 'expired' then array[1]
      else array[1, 2] end;
    update opencharter_private.agent_jobs as j
    set available_at = clock_timestamp() - interval '1 minute'
      + array_position(claim_order, array_position(decisions, j.decision_id)) * interval '1 second'
    where j.company_id = home and j.run_id = run;
    -- Job authority must outlive both browser sessions.
    delete from auth.sessions where id in (actor_session, review_session);

    for turn in 1..cardinality(claim_order) loop
      action_index := claim_order[turn];
      select count(*) into executions_before
      from opencharter_private.agent_action_executions where company_id = home;
      set local role service_role;
      claim := coalesce(sibling_claim, public.claim_agent_job(home));
      job := (claim ->> 'job_id')::uuid;
      token := (claim ->> 'lease_token')::uuid;
      perform pg_temp.assert_decision_lineage((claim ->> 'decision_id')::uuid = decisions[action_index],
        mode || ' claim order');
      if mode = 'replacement-first' and turn = 1 then
        sibling_claim := public.claim_agent_job(home);
        perform pg_temp.assert_decision_lineage((sibling_claim ->> 'decision_id')::uuid = decisions[1],
          'root is the already-leased sibling');
      end if;
      fence := gen_random_uuid();
      owner := (public.acquire_agent_invocation(home, run, fence, null, job, token) ->> 'invocation_id')::uuid;
      binding := array[home, run, job, token, owner, fence, actions[action_index], decisions[action_index]];
      expected_status := case when action_index < cardinality(actions) then 'edited'
        when mode = 'repeated-rejection' then 'rejected'
        when mode = 'expired-approval' then 'expired'
        else 'approved' end;
      remaining := turn < cardinality(claim_order) or mode = 'undecided';

      response := pg_temp.read_decision_lineage(binding);
      resolution := public.resolve_agent_action_job(home, run, job, token);
      perform pg_temp.assert_decision_lineage(resolution ->> 'status' = expected_status and response = jsonb_build_object(
        'decision', resolution,
        'actor_id', actor, 'membership_id', actor_grant.id,
        'membership_updated_at', actor_grant.updated_at, 'effect', 'close_obligation',
        'obligation_id', target, 'obligation_revision', 1,
        'root', jsonb_build_object('action_id', actions[1], 'request_id', request,
          'evidence_document_id', evidence_documents[1], 'evidence_document_version_id', evidence_versions[1],
          'proposed_at', proposal_time, 'expires_at', proposal_time + interval '24 hours'),
        'evidence_document_id', evidence_documents[action_index], 'evidence_document_version_id', evidence_versions[action_index],
        'has_remaining_decision_work', remaining
      ), mode || ' exact authorized projection and remaining work');
      reset role;
      perform pg_temp.assert_decision_lineage((select count(*) = executions_before
        from opencharter_private.agent_action_executions where company_id = home),
        mode || ' lineage read applies no effect');
      set local role service_role;

      if mode = 'replacement-first' and turn = 1 then
        for field in 1..8 loop
          invalid := binding;
          invalid[field] := case field when 1 then away when 7 then actions[1]
            when 8 then decisions[1] else gen_random_uuid() end;
          perform pg_temp.deny_decision_lineage(invalid, 'P0002', 'substituted binding field ' || field);
          perform pg_temp.deny_decision_settlement(invalid, 'intermediate', 'P0002',
            'substituted binding field ' || field);
        end loop;
        invalid := binding;
        invalid[8] := null;
        perform pg_temp.deny_decision_lineage(invalid, 'P0002', 'decision required');
        perform pg_temp.deny_decision_settlement(invalid, 'intermediate', 'P0002', 'decision required');
        perform pg_temp.deny_decision_settlement(binding, null, '22023', 'outcome required');
        perform pg_temp.deny_decision_settlement(binding, 'retry', '22023', 'outcome must be a success mode');

        reset role;
        set local role anon;
        perform pg_temp.deny_decision_lineage(binding, '42501', 'anonymous caller');
        perform pg_temp.deny_decision_settlement(binding, 'intermediate', '42501', 'anonymous caller');
        reset role;
        foreach app_role in array array['admin', 'member', 'counsel', 'finance', 'advisor', 'guest'] loop
          app_user := case app_role when 'admin' then reviewer when 'member' then actor else gen_random_uuid() end;
          app_session := gen_random_uuid();
          if app_role not in ('admin', 'member') then
            insert into auth.users (id, email, email_confirmed_at, is_anonymous)
            values (app_user, app_user::text || '@example.test', now(), false);
            if app_role <> 'guest' then
              insert into public.memberships (company_id, user_id, role, workspace_scopes)
              values (home, app_user, app_role, case app_role
                when 'finance' then array['compliance'] when 'counsel' then array['legal']
                else array['fundraising'] end);
            end if;
          end if;
          insert into auth.sessions (id, user_id) values (app_session, app_user);
          perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated',
            'sub', app_user, 'is_anonymous', false, 'session_id', app_session)::text, true);
          set local role authenticated;
          perform pg_temp.deny_decision_lineage(binding, '42501', app_role || ' session cannot call worker RPC');
          perform pg_temp.deny_decision_settlement(binding, 'intermediate', '42501',
            app_role || ' session cannot settle a decision job');
          reset role;
        end loop;
        perform pg_temp.deny_decision_lineage(binding, '42501', 'owner without worker role');
        perform pg_temp.deny_decision_settlement(binding, 'intermediate', '42501', 'owner without worker role');

        -- The vault normally makes this classification immutable. Model
        -- withdrawn root evidence without changing the recorded action.
        alter table public.documents disable trigger documents_enforce_privilege;
        update public.documents set workspace_scope = 'legal', privileged = true
        where company_id = home and id = evidence_documents[1];
        alter table public.documents enable trigger documents_enforce_privilege;
        set local role service_role;
        perform pg_temp.deny_decision_lineage(binding, 'P0002', 'ineligible root evidence');
        perform pg_temp.deny_decision_settlement(binding, 'intermediate', 'P0002', 'ineligible root evidence');
        reset role;
        alter table public.documents disable trigger documents_enforce_privilege;
        update public.documents set workspace_scope = 'compliance', privileged = false
        where company_id = home and id = evidence_documents[1];
        alter table public.documents enable trigger documents_enforce_privilege;

        update opencharter_private.agent_run_invocations set expires_at = clock_timestamp() - interval '1 second'
        where company_id = home and run_id = run;
        set local role service_role;
        perform pg_temp.deny_decision_lineage(binding, 'P0002', 'expired invocation');
        perform pg_temp.deny_decision_settlement(binding, 'intermediate', 'P0002', 'expired invocation');
        fence := gen_random_uuid();
        owner := (public.acquire_agent_invocation(home, run, fence, null, job, token) ->> 'invocation_id')::uuid;
        perform pg_temp.deny_decision_lineage(binding, 'P0002', 'expired fence after reacquisition');
        perform pg_temp.deny_decision_settlement(binding, 'intermediate', 'P0002', 'expired fence after reacquisition');
        binding[5] := owner;
        binding[6] := fence;

        reset role;
        update opencharter_private.agent_jobs set lease_expires_at = clock_timestamp() - interval '1 second'
        where company_id = home and id = job;
        set local role service_role;
        perform pg_temp.deny_decision_lineage(binding, 'P0002', 'expired job lease');
        perform pg_temp.deny_decision_settlement(binding, 'intermediate', 'P0002', 'expired job lease');
        reset role;
        update opencharter_private.agent_run_invocations set expires_at = clock_timestamp() - interval '1 second'
        where company_id = home and run_id = run;
        set local role service_role;
        claim := public.claim_agent_job(home);
        token := (claim ->> 'lease_token')::uuid;
        fence := gen_random_uuid();
        owner := (public.acquire_agent_invocation(home, run, fence, null, job, token) ->> 'invocation_id')::uuid;
        perform pg_temp.deny_decision_lineage(binding, 'P0002', 'old job attempt after recovery');
        perform pg_temp.deny_decision_settlement(binding, 'intermediate', 'P0002', 'old job attempt after recovery');
        binding[4] := token;
        binding[5] := owner;
        binding[6] := fence;
      end if;

      if expected_status = 'approved' then
        perform pg_temp.deny_decision_settlement(binding, case when remaining then 'intermediate' else 'succeeded' end,
          '55000', 'an unexecuted approval cannot be completed');
        receipt := public.execute_agent_action_job(home, run, job, token, actions[action_index], decisions[action_index]);
        response := pg_temp.read_decision_lineage(binding);
        perform pg_temp.assert_decision_lineage(response #>> '{decision,status}' = 'executed'
          and response #>> '{decision,execution_id}' = receipt ->> 'execution_id'
          and response #>> '{decision,decided_by}' = receipt ->> 'completed_by'
          and response ->> 'obligation_id' = receipt ->> 'obligation_id'
          and (response ->> 'obligation_revision')::integer + 1 = (receipt ->> 'obligation_revision')::integer
          and response ->> 'evidence_document_id' = receipt ->> 'evidence_document_id'
          and response ->> 'evidence_document_version_id' = receipt ->> 'evidence_document_version_id'
          and (response ->> 'has_remaining_decision_work')::boolean = remaining,
          mode || ' committed receipt does not settle sibling work');
      end if;

      perform pg_temp.deny_decision_settlement(binding, case when remaining then 'succeeded' else 'intermediate' end,
        '55000', mode || ' stale remaining-work expectation');

      if mode = 'root-first' and turn = 1 then
        perform set_config('decision_test.fail_job', job::text, true);
        perform pg_temp.deny_decision_settlement(binding, 'intermediate', 'OC108', 'second write failed');
        perform set_config('decision_test.fail_job', '', true);
        perform pg_temp.assert_decision_lineage(
          (pg_temp.read_decision_lineage(binding) ->> 'has_remaining_decision_work')::boolean,
          'failure restored both the invocation and the lease');
      end if;

      perform pg_temp.settle_decision_job(binding, case when remaining then 'intermediate' else 'succeeded' end);
      perform pg_temp.deny_decision_settlement(binding, case when remaining then 'intermediate' else 'succeeded' end,
        'P0002', 'replay after a lost settlement reply');
      reset role;
      perform pg_temp.assert_decision_lineage((select status = case when remaining then 'running' else 'succeeded' end
        from opencharter_private.agent_runs where company_id = home and id = run),
        mode || ' settled run has expected status');
      perform pg_temp.assert_decision_lineage((select status = 'succeeded' and lease_digest is null
        from opencharter_private.agent_jobs where company_id = home and id = job)
        and not exists (select 1 from opencharter_private.agent_run_invocations where company_id = home and run_id = run),
        mode || ' completed only the current job and released ownership');
    end loop;

    if mode = 'undecided' then
      -- Record the eventual independent rejection after the root was settled.
      insert into auth.sessions (id, user_id) values (review_session, reviewer);
      perform set_config('request.jwt.claims', review_claims::text, true);
      set local role authenticated;
      review_id := (public.review_agent_action(home, reviewer, review_grant.id, review_grant.updated_at,
        actions[2]) ->> 'review_id')::uuid;
      outcome := public.decide_agent_action(home, reviewer, review_grant.id, review_grant.updated_at,
        actions[2], review_id, 'reject');
      decisions[2] := (outcome ->> 'decision_id')::uuid;
      set local role service_role;
      claim := public.claim_agent_job(home);
      job := (claim ->> 'job_id')::uuid;
      token := (claim ->> 'lease_token')::uuid;
      fence := gen_random_uuid();
      owner := (public.acquire_agent_invocation(home, run, fence, null, job, token) ->> 'invocation_id')::uuid;
      binding := array[home, run, job, token, owner, fence, actions[2], decisions[2]];
      response := pg_temp.read_decision_lineage(binding);
      perform pg_temp.assert_decision_lineage(response #>> '{decision,status}' = 'rejected'
        and (response ->> 'has_remaining_decision_work')::boolean = false, 'later rejection has no remaining work');
      reset role;

      foreach terminal_state in array array['succeeded', 'failed', 'cancelled'] loop
        update opencharter_private.agent_runs set status = terminal_state where company_id = home and id = run;
        set local role service_role;
        if terminal_state = 'succeeded' then
          perform pg_temp.assert_decision_lineage(
            public.resolve_agent_action_job(home, run, job, token) ->> 'status' = 'rejected',
            'T68 resolution still works on a succeeded run');
        end if;
        perform pg_temp.deny_decision_lineage(binding, 'P0002', terminal_state || ' run denies lineage');
        reset role;
      end loop;
      update opencharter_private.agent_runs set status = 'running' where company_id = home and id = run;

      begin
        update public.memberships set role = 'finance', workspace_scopes = array['compliance']
        where company_id = home and user_id = actor;
        set local role service_role;
        perform pg_temp.deny_decision_settlement(binding, 'succeeded', 'P0002', 'changed originator grant');
        raise exception 'Restore originator grant fixture' using errcode = 'OC109';
      exception when sqlstate 'OC109' then null;
      end;

      update public.memberships set role = 'member', workspace_scopes = array['compliance']
      where company_id = home and user_id = reviewer;
      set local role service_role;
      perform pg_temp.deny_decision_lineage(binding, 'P0002', 'revoked approver grant');
      perform pg_temp.deny_decision_settlement(binding, 'succeeded', 'P0002', 'revoked approver grant');
      reset role;
    end if;
  end loop;
end;
$$;
