-- The database runner rolls back these fictional fixtures and the clock override.
create function pg_temp.check_agent_job_claim(claim jsonb)
returns boolean language sql as $$
  select public.verify_agent_job_claim(
    (claim ->> 'company_id')::uuid, (claim ->> 'run_id')::uuid,
    (claim ->> 'job_id')::uuid, (claim ->> 'lease_token')::uuid,
    claim ->> 'kind', (claim ->> 'decision_id')::uuid,
    (claim ->> 'attempt')::integer, (claim ->> 'lease_expires_at')::timestamptz
  );
$$;

create function pg_temp.assert_agent_job_claim(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'Agent job claim test failed: %', label;
  end if;
end;
$$;

create function pg_temp.deny_agent_job_claim(claim jsonb, expected_code text, label text)
returns void language plpgsql as $$
begin
  perform pg_temp.check_agent_job_claim(claim);
  raise exception 'Agent job claim unexpectedly verified' using errcode = 'OC117';
exception when others then
  if sqlstate <> expected_code then
    raise exception 'Agent job claim test failed: % (expected %, got %)', label, expected_code, sqlstate;
  end if;
end;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  admin_session uuid := gen_random_uuid();
  proposer_id uuid := gen_random_uuid();
  action_run uuid := gen_random_uuid();
  action_request uuid := gen_random_uuid();
  action_id uuid := gen_random_uuid();
  obligation_id uuid := gen_random_uuid();
  document_id uuid := gen_random_uuid();
  version_id uuid := gen_random_uuid();
  admin_grant public.memberships;
  proposer_grant public.memberships;
  equity_schedule uuid;
  compliance_schedule uuid;
  review_id uuid;
  decision_id uuid;
  equity_claim jsonb;
  compliance_claim jsonb;
  decision_claim jsonb;
  claim jsonb;
  recovered_claim jsonb;
  deadline timestamptz;
  expired_at timestamptz;
  job_before jsonb;
  run_before jsonb;
  target_job uuid;
  target_run uuid;
  substitution record;
  field_name text;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (admin_id, admin_id::text || '@example.test', now(), false),
    (proposer_id, proposer_id::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (admin_session, admin_id);
  insert into public.companies (id, name)
  values (home, 'Fictional Job Claims'), (away, 'Fictional Other Company');
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
  values (home, admin_id, 'admin', '{}'), (home, proposer_id, 'member', array['compliance']);
  select m.* into strict admin_grant from public.memberships as m
  where m.company_id = home and m.user_id = admin_id;
  select m.* into strict proposer_grant from public.memberships as m
  where m.company_id = home and m.user_id = proposer_id;

  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', admin_id,
    'is_anonymous', false, 'session_id', admin_session)::text, true);
  set local role authenticated;
  select s.schedule_id into strict equity_schedule from public.change_sweep_schedule(
    home, admin_id, admin_grant.id, admin_grant.updated_at, 'equity', 'record_integrity', 'enroll', 0, 10, true
  ) as s;
  select s.schedule_id into strict compliance_schedule from public.change_sweep_schedule(
    home, admin_id, admin_grant.id, admin_grant.updated_at, 'compliance', 'compliance_deadlines', 'enroll', 0, 10, true
  ) as s;
  reset role;

  perform opencharter_private.create_sweep_run_and_job(home, equity_schedule, 1);
  set local role service_role;
  equity_claim := public.claim_agent_job(home);
  reset role;
  perform opencharter_private.create_sweep_run_and_job(home, compliance_schedule, 1);
  set local role service_role;
  compliance_claim := public.claim_agent_job(home);
  reset role;

  insert into public.company_keys (company_id, wrapped_key)
  values (home, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
    'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));
  insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
  values (home, document_id, 'Fictional claim evidence', 'compliance', 'compliance', false, admin_id);
  insert into public.document_versions (company_id, id, document_id, version_number,
    media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  values (home, version_id, document_id, 1, 'application/pdf', 0, repeat('0', 64),
    jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)),
    admin_id);
  insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
    source_citation, last_reviewed_on, created_at, updated_at, created_by)
  values (home, obligation_id, 'Fictional claim obligation', 'deadline', date '2028-06-01', admin_id,
    'Example rule 1', 'Fictional handbook', date '2026-01-01', now(), now(), admin_id);
  insert into opencharter_private.agent_runs (company_id, id, workspace_scope, run_kind, task,
    request_id, actor_id, membership_id, membership_updated_at, status)
  values (home, action_run, 'compliance', 'interactive', 'compliance_close',
    action_request, proposer_id, proposer_grant.id, proposer_grant.updated_at, 'running');
  insert into opencharter_private.agent_actions (company_id, id, run_id, request_id, actor_id, membership_id,
    membership_updated_at, obligation_id, obligation_revision, evidence_document_id,
    evidence_document_version_id, proposed_at, expires_at)
  values (home, action_id, action_run, action_request, proposer_id, proposer_grant.id, proposer_grant.updated_at,
    obligation_id, 1, document_id, version_id, now() - interval '1 hour', now() + interval '23 hours');

  set local role authenticated;
  review_id := (public.review_agent_action(home, admin_id, admin_grant.id, admin_grant.updated_at,
    action_id) ->> 'review_id')::uuid;
  decision_id := (public.decide_agent_action(home, admin_id, admin_grant.id, admin_grant.updated_at,
    action_id, review_id, 'approve') ->> 'decision_id')::uuid;
  reset role;
  set local role service_role;
  decision_claim := public.claim_agent_job(home);
  reset role;

  perform pg_temp.assert_agent_job_claim(
    equity_claim @> '{"kind":"record_integrity_sweep","decision_id":null}'::jsonb
    and compliance_claim @> '{"kind":"compliance_sweep","decision_id":null}'::jsonb
    and decision_id is not null
    and decision_claim @> jsonb_build_object('run_id', action_run, 'kind', 'action_resume', 'decision_id', decision_id),
    'all three kinds were claimed with the expected decision binding');

  set local role anon;
  perform pg_temp.deny_agent_job_claim(equity_claim, '42501', 'anonymous role is denied');
  reset role;
  set local role authenticated;
  perform pg_temp.deny_agent_job_claim(equity_claim, '42501', 'enrolling admin is denied');
  reset role;
  perform pg_temp.deny_agent_job_claim(equity_claim, '42501', 'database owner must also assume the worker role');

  foreach claim in array array[equity_claim, compliance_claim, decision_claim] loop
    target_job := (claim ->> 'job_id')::uuid;
    target_run := (claim ->> 'run_id')::uuid;
    deadline := (claim ->> 'lease_expires_at')::timestamptz;
    select to_jsonb(j) into strict job_before from opencharter_private.agent_jobs as j
    where j.company_id = home and j.id = target_job;
    select to_jsonb(r) into strict run_before from opencharter_private.agent_runs as r
    where r.company_id = home and r.id = target_run;

    set local role service_role;
    perform pg_temp.assert_agent_job_claim(pg_temp.check_agent_job_claim(claim), 'exact ' || (claim ->> 'kind'));
    for substitution in select * from (values
      ('wrong company', 'company_id', to_jsonb(away)),
      ('wrong run', 'run_id', case when claim = compliance_claim then equity_claim -> 'run_id'
        else compliance_claim -> 'run_id' end),
      ('wrong job', 'job_id', case when claim = compliance_claim then equity_claim -> 'job_id'
        else compliance_claim -> 'job_id' end),
      ('wrong token', 'lease_token', to_jsonb(gen_random_uuid())),
      ('wrong kind', 'kind', to_jsonb(case claim ->> 'kind'
        when 'compliance_sweep' then 'record_integrity_sweep'::text else 'compliance_sweep'::text end)),
      ('wrong decision', 'decision_id', to_jsonb(gen_random_uuid())),
      ('wrong attempt', 'attempt', to_jsonb((claim ->> 'attempt')::integer + 1)),
      ('earlier expiry', 'lease_expires_at', to_jsonb(deadline - interval '1 second')),
      ('later expiry', 'lease_expires_at', to_jsonb(deadline + interval '1 second')),
      ('one microsecond earlier', 'lease_expires_at', to_jsonb(deadline - interval '1 microsecond')),
      ('one microsecond later', 'lease_expires_at', to_jsonb(deadline + interval '1 microsecond'))
    ) as replacements(label, field, value) loop
      perform pg_temp.deny_agent_job_claim(claim || jsonb_build_object(substitution.field, substitution.value),
        'P0002', substitution.label);
    end loop;
    foreach field_name in array array['company_id', 'run_id', 'job_id', 'lease_token', 'kind', 'attempt', 'lease_expires_at'] loop
      perform pg_temp.deny_agent_job_claim(claim || jsonb_build_object(field_name, null),
        case when field_name in ('job_id', 'lease_token') then '22023' else 'P0002' end,
        'null ' || field_name);
    end loop;
    reset role;

    perform pg_temp.assert_agent_job_claim(
      (select to_jsonb(j) = job_before from opencharter_private.agent_jobs as j
        where j.company_id = home and j.id = target_job)
      and (select to_jsonb(r) = run_before from opencharter_private.agent_runs as r
        where r.company_id = home and r.id = target_run)
      and not exists (select 1 from opencharter_private.agent_run_invocations as i
        where i.company_id = home and i.run_id = target_run), 'verification leaves the job, run and invocation slot unchanged');
  end loop;

  set local role service_role;
  perform pg_temp.deny_agent_job_claim(decision_claim || '{"decision_id":null}'::jsonb,
    'P0002', 'a decision job requires its exact non-null decision ID');
  reset role;

  -- Let the existing authority helpers use the real clock. Only the final sample sees the cutoff.
  begin
    create schema agent_job_claim_clock_test;
    create sequence agent_job_claim_clock_test.samples;
    create function agent_job_claim_clock_test.clock_timestamp()
    returns timestamptz language plpgsql as $clock$
    begin
      perform pg_catalog.nextval('agent_job_claim_clock_test.samples');
      return pg_catalog.current_setting('opencharter.test_job_claim_cutoff')::timestamptz;
    end;
    $clock$;
    alter function public.verify_agent_job_claim(uuid, uuid, uuid, uuid, text, uuid, integer, timestamptz)
      set search_path = agent_job_claim_clock_test, pg_catalog, pg_temp;
    perform set_config('opencharter.test_job_claim_cutoff', equity_claim ->> 'lease_expires_at', true);
    set local role service_role;
    perform pg_temp.deny_agent_job_claim(equity_claim, 'P0002', 'expires at the final database sample');
    reset role;
    perform pg_temp.assert_agent_job_claim(
      (select is_called from agent_job_claim_clock_test.samples), 'verification reached the post-authority time check');
    raise exception 'Roll back agent job claim clock override' using errcode = 'OC118';
  exception when sqlstate 'OC118' then null;
  end;

  expired_at := clock_timestamp() - interval '1 second';
  update opencharter_private.agent_jobs as j set lease_expires_at = expired_at
  where j.company_id = home and j.id = (equity_claim ->> 'job_id')::uuid;
  set local role service_role;
  perform pg_temp.deny_agent_job_claim(equity_claim || jsonb_build_object('lease_expires_at', expired_at),
    'P0002', 'exact but expired lease is denied');
  recovered_claim := public.claim_agent_job(home);
  perform pg_temp.assert_agent_job_claim(
    recovered_claim @> jsonb_build_object('job_id', equity_claim -> 'job_id', 'attempt', 2)
      and recovered_claim -> 'lease_token' <> equity_claim -> 'lease_token'
      and pg_temp.check_agent_job_claim(recovered_claim), 'only the exact reclaimed lease verifies');
  perform pg_temp.deny_agent_job_claim(recovered_claim || jsonb_build_object('lease_token', equity_claim -> 'lease_token'),
    'P0002', 'previous token cannot verify the reclaimed attempt');
  perform pg_temp.deny_agent_job_claim(recovered_claim || jsonb_build_object('attempt', equity_claim -> 'attempt'),
    'P0002', 'current token cannot verify the previous attempt');
  perform pg_temp.deny_agent_job_claim(equity_claim, 'P0002', 'previous full claim remains denied');
  reset role;

  set local role authenticated;
  perform public.change_sweep_schedule(
    home, admin_id, admin_grant.id, admin_grant.updated_at,
    'compliance', 'compliance_deadlines', 'pause', 1, null, true
  );
  reset role;
  set local role service_role;
  perform pg_temp.deny_agent_job_claim(compliance_claim, 'P0002', 'paused enrollment denies the still-live claim');
  reset role;

  update public.memberships set role = 'member', workspace_scopes = array['compliance']
  where company_id = home and id = admin_grant.id;
  set local role service_role;
  perform pg_temp.deny_agent_job_claim(decision_claim, 'P0002', 'changed reviewer grant denies the still-live claim');
  reset role;
end;
$$;
