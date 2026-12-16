-- The database runner rolls back all fictional rows and fault injection in this suite.
create temporary sequence decision_job_late_audit_probe;

create function pg_temp.assert_decision_job(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Agent decision job test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.deny_decision_job(p_statement text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_statement;
  raise exception 'Agent decision job unexpectedly succeeded: %', p_label using errcode = 'OC017';
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent decision job test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.decision_job_audit_fault()
returns trigger language plpgsql as $$
declare
  held_job uuid := nullif(current_setting('opencharter.decision_job_late_lease', true), '')::uuid;
  held_until timestamptz;
begin
  if new.action = 'agent.action.reject'
    and current_setting('opencharter.decision_job_decision_fault', true) = 'on' then
    raise exception 'Fictional decision audit fault' using errcode = 'OC018';
  end if;
  if new.action = 'agent.action.execute' and held_job is not null then
    select j.lease_expires_at into strict held_until from opencharter_private.agent_jobs as j
    where j.company_id = new.company_id and j.id = held_job;
    perform nextval('pg_temp.decision_job_late_audit_probe');
    perform pg_sleep_until(held_until + interval '10 milliseconds');
  end if;
  return new;
end;
$$;

create trigger decision_job_audit_fault before insert on public.audit_log
for each row when (new.action in ('agent.action.reject', 'agent.action.execute'))
execute function pg_temp.decision_job_audit_fault();

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  proposer uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  admin_session uuid := gen_random_uuid();
  run_id uuid := gen_random_uuid();
  other_run uuid := gen_random_uuid();
  target_id uuid := gen_random_uuid();
  evidence_id uuid := gen_random_uuid();
  version_id uuid := gen_random_uuid();
  newer_id uuid := gen_random_uuid();
  expired_action uuid := gen_random_uuid();
  rejected_action uuid := gen_random_uuid();
  edited_action uuid := gen_random_uuid();
  expired_review uuid := gen_random_uuid();
  expired_decision uuid := gen_random_uuid();
  old_proposal_time timestamptz := clock_timestamp() - interval '25 hours';
  proposal_time timestamptz := clock_timestamp() - interval '2 hours';
  admin_grant public.memberships;
  review_id uuid;
  decision_id uuid;
  edit_decision uuid;
  replacement_id uuid;
  job_id uuid;
  token uuid;
  old_token uuid;
  claim jsonb;
  resolved jsonb;
  receipt jsonb;
  retry jsonb;
  resolve_call text;
  execute_call text;
  role_name text;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (proposer, proposer::text || '@example.test', now(), false),
    (admin_id, admin_id::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (admin_session, admin_id);
  insert into public.companies (id, name)
  values (home, 'Fictional Decision Jobs'), (away, 'Fictional Other Company');
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
  values (home, proposer, 'member', array['compliance']), (home, admin_id, 'admin', '{}');
  select m.* into strict admin_grant from public.memberships as m where m.company_id = home and m.user_id = admin_id;

  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', admin_id,
    'is_anonymous', false, 'session_id', admin_session)::text, true);
  insert into public.company_keys (company_id, wrapped_key)
  values (home, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
    'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));
  insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
  values (home, evidence_id, 'Fictional filing evidence', 'compliance', 'compliance', false, admin_id);
  insert into public.document_versions (company_id, id, document_id, version_number,
    media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  select home, v.id, evidence_id, v.number, 'application/pdf', 0, repeat('0', 64),
    jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)),
    admin_id
  from (values (version_id, 1), (newer_id, 2)) as v(id, number);
  insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
    source_citation, last_reviewed_on, created_at, updated_at, created_by)
  values (home, target_id, 'Fictional filing', 'deadline', date '2028-06-01', admin_id,
    'Example rule 1', 'Fictional handbook', date '2026-01-01', now(), now(), admin_id);

  insert into opencharter_private.agent_runs (company_id, id, workspace_scope, run_kind, task,
    request_id, actor_id, membership_id, membership_updated_at, status)
  select home, f.id, 'compliance', 'interactive', 'compliance_close', gen_random_uuid(),
    m.user_id, m.id, m.updated_at, f.status
  from public.memberships as m cross join (values (run_id, 'succeeded'), (other_run, 'queued')) as f(id, status)
  where m.company_id = home and m.user_id = proposer;

  insert into opencharter_private.agent_actions (company_id, id, run_id, request_id, actor_id, membership_id,
    membership_updated_at, obligation_id, obligation_revision, evidence_document_id,
    evidence_document_version_id, proposed_at, expires_at)
  select home, f.id, run_id, gen_random_uuid(), proposer, m.id, m.updated_at, target_id, 1,
    evidence_id, version_id, f.proposed_at, f.proposed_at + interval '24 hours'
  from public.memberships as m cross join (values
    (expired_action, old_proposal_time), (rejected_action, proposal_time),
    (edited_action, proposal_time)) as f(id, proposed_at)
  where m.company_id = home and m.user_id = proposer;

  -- An expired proposal with no decision does not appear in the queue.
  set local role service_role;
  perform pg_temp.assert_decision_job(public.claim_agent_job(home) is null, 'pending actions have no queue job');
  reset role;

  -- Construct an approval recorded during the proposal window and discovered after it expired.
  insert into opencharter_private.agent_action_reviews (company_id, action_id, id, actor_id,
    membership_id, membership_updated_at, session_id, reviewed_at)
  values (home, expired_action, expired_review, admin_id, admin_grant.id, admin_grant.updated_at,
    admin_session, old_proposal_time);
  insert into opencharter_private.agent_action_decisions
    (company_id, action_id, id, review_id, decided_by, decision, decided_at)
  values (home, expired_action, expired_decision, expired_review, admin_id, 'approve', old_proposal_time);
  set local role service_role;
  claim := public.claim_agent_job(home);
  job_id := (claim ->> 'job_id')::uuid;
  token := (claim ->> 'lease_token')::uuid;
  resolved := public.resolve_agent_action_job(home, run_id, job_id, token);
  perform pg_temp.assert_decision_job(resolved @> jsonb_build_object('status', 'expired',
    'action_id', expired_action, 'decision_id', expired_decision), 'expired exact approval is terminal');
  perform pg_temp.deny_decision_job(format('select public.execute_agent_action_job(%L,%L,%L,%L,%L,%L)',
    home, run_id, job_id, token, expired_action, expired_decision), 'P0002', 'expired approval cannot execute');
  perform public.finish_agent_job(home, run_id, job_id, token, 'complete');
  reset role;

  set local role authenticated;
  review_id := (public.review_agent_action(home, admin_id, admin_grant.id, admin_grant.updated_at,
    rejected_action) ->> 'review_id')::uuid;
  perform set_config('opencharter.decision_job_decision_fault', 'on', true);
  perform pg_temp.deny_decision_job(format('select public.decide_agent_action(%L,%L,%L,%L,%L,%L,%L)',
    home, admin_id, admin_grant.id, admin_grant.updated_at, rejected_action, review_id, 'reject'),
    'OC018', 'decision audit and enqueue are atomic');
  perform set_config('opencharter.decision_job_decision_fault', '', true);
  reset role;
  perform pg_temp.assert_decision_job(not exists (
    select 1 from opencharter_private.agent_action_decisions as d where d.company_id = home and d.action_id = rejected_action
  ) and (select count(*) = 1 from opencharter_private.agent_jobs as j where j.company_id = home),
    'decision audit rollback leaves no decision or queue row');

  set local role authenticated;
  decision_id := (public.decide_agent_action(home, admin_id, admin_grant.id, admin_grant.updated_at,
    rejected_action, review_id, 'reject') ->> 'decision_id')::uuid;
  set local role service_role;
  claim := public.claim_agent_job(home);
  job_id := (claim ->> 'job_id')::uuid;
  token := (claim ->> 'lease_token')::uuid;
  resolved := public.resolve_agent_action_job(home, run_id, job_id, token);
  perform pg_temp.assert_decision_job(resolved @> jsonb_build_object('status', 'rejected',
    'action_id', rejected_action, 'decision_id', decision_id), 'rejection is discoverable and exact');
  perform pg_temp.deny_decision_job(format('select public.execute_agent_action_job(%L,%L,%L,%L,%L,%L)',
    home, run_id, job_id, token, rejected_action, decision_id), 'P0002', 'rejected action cannot execute');
  perform public.finish_agent_job(home, run_id, job_id, token, 'complete');

  set local role authenticated;
  review_id := (public.review_agent_action(home, admin_id, admin_grant.id, admin_grant.updated_at,
    edited_action) ->> 'review_id')::uuid;
  resolved := public.decide_agent_action(home, admin_id, admin_grant.id, admin_grant.updated_at,
    edited_action, review_id, 'edit', evidence_id, newer_id);
  replacement_id := (resolved ->> 'replacement_action_id')::uuid;
  edit_decision := (resolved ->> 'decision_id')::uuid;
  set local role service_role;
  claim := public.claim_agent_job(home);
  job_id := (claim ->> 'job_id')::uuid;
  token := (claim ->> 'lease_token')::uuid;
  resolved := public.resolve_agent_action_job(home, run_id, job_id, token);
  perform pg_temp.assert_decision_job(resolved @> jsonb_build_object('status', 'edited',
    'action_id', edited_action, 'decision_id', edit_decision, 'replacement_action_id', replacement_id),
    'original edit resolves its own terminal decision and the linked replacement');
  perform pg_temp.deny_decision_job(format('select public.execute_agent_action_job(%L,%L,%L,%L,%L,%L)',
    home, run_id, job_id, token, edited_action, edit_decision), 'P0002', 'edited original cannot execute');
  perform pg_temp.deny_decision_job(format('select public.execute_agent_action_job(%L,%L,%L,%L,%L,%L)',
    home, run_id, job_id, token, replacement_id, edit_decision), 'P0002', 'edit cannot approve pending replacement');
  perform public.finish_agent_job(home, run_id, job_id, token, 'complete');
  perform pg_temp.assert_decision_job(public.claim_agent_job(home) is null, 'replacement has no job before decision');

  set local role authenticated;
  perform pg_temp.deny_decision_job(format('select public.decide_agent_action(%L,%L,%L,%L,%L,%L,%L)',
    home, admin_id, admin_grant.id, admin_grant.updated_at, replacement_id, review_id, 'approve'),
    'P0002', 'replacement needs its own review');
  review_id := (public.review_agent_action(home, admin_id, admin_grant.id, admin_grant.updated_at,
    replacement_id) ->> 'review_id')::uuid;
  decision_id := (public.decide_agent_action(home, admin_id, admin_grant.id, admin_grant.updated_at,
    replacement_id, review_id, 'approve') ->> 'decision_id')::uuid;
  reset role;
  delete from auth.sessions where id = admin_session;

  set local role service_role;
  claim := public.claim_agent_job(home);
  job_id := (claim ->> 'job_id')::uuid;
  token := (claim ->> 'lease_token')::uuid;
  resolve_call := format('select public.resolve_agent_action_job(%L,%L,%L,%L)', home, run_id, job_id, token);
  execute_call := format('select public.execute_agent_action_job(%L,%L,%L,%L,%L,%L)',
    home, run_id, job_id, token, replacement_id, decision_id);
  resolved := public.resolve_agent_action_job(home, run_id, job_id, token);
  perform pg_temp.assert_decision_job(resolved @> jsonb_build_object('company_id', home, 'run_id', run_id,
    'job_id', job_id, 'status', 'approved', 'action_id', replacement_id, 'decision_id', decision_id,
    'review_id', review_id, 'decided_by', admin_id), 'continuation survives the decision response and session loss');

  perform pg_temp.deny_decision_job(format('select public.execute_obligation_closure(%L,%L,%L,%L)',
    home, run_id, replacement_id, decision_id), '42501', 'worker cannot use the unfenced T15 call');
  perform pg_temp.deny_decision_job(format('select public.execute_agent_action_job(%L,%L,%L,%L,%L,%L)',
    away, run_id, job_id, token, replacement_id, decision_id), 'P0002', 'wrong tenant');
  perform pg_temp.deny_decision_job(format('select public.resolve_agent_action_job(%L,%L,%L,%L)',
    home, other_run, job_id, token), 'P0002', 'wrong run');
  perform pg_temp.deny_decision_job(format('select public.resolve_agent_action_job(%L,%L,%L,%L)',
    home, run_id, gen_random_uuid(), token), 'P0002', 'wrong job');
  perform pg_temp.deny_decision_job(format('select public.execute_agent_action_job(%L,%L,%L,%L,%L,%L)',
    home, run_id, job_id, token, edited_action, decision_id), 'P0002', 'wrong action with valid decision');
  perform pg_temp.deny_decision_job(format('select public.execute_agent_action_job(%L,%L,%L,%L,%L,%L)',
    home, run_id, job_id, token, replacement_id, edit_decision), 'P0002', 'wrong decision with valid action');

  foreach role_name in array array['anon', 'authenticated'] loop
    execute format('set local role %I', role_name);
    perform pg_temp.deny_decision_job(resolve_call, '42501', role_name || ' cannot resolve');
    perform pg_temp.deny_decision_job(execute_call, '42501', role_name || ' cannot execute');
  end loop;
  reset role;

  -- Let the lease expire inside T15's final audit, after its effect writes begin.
  update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp() + interval '2 seconds'
  where j.company_id = home and j.id = job_id;
  perform set_config('opencharter.decision_job_late_lease', job_id::text, true);
  set local role service_role;
  perform pg_temp.deny_decision_job(execute_call, 'P0002', 'lease expired during downstream writes');
  reset role;
  perform set_config('opencharter.decision_job_late_lease', '', true);
  perform pg_temp.assert_decision_job((select is_called from pg_temp.decision_job_late_audit_probe),
    'execution reached the downstream audit before expiry');
  perform pg_temp.assert_decision_job(not exists (
    select 1 from opencharter_private.agent_action_executions as e where e.company_id = home
  ) and not exists (
    select 1 from public.audit_log as l where l.company_id = home and l.action = 'agent.action.execute'
  ) and not exists (
    select 1 from public.events as e where e.company_id = home and e.kind = 'compliance.obligation.completed'
  ) and (select o.status = 'open' and o.revision = 1 from public.obligations as o
    where o.company_id = home and o.id = target_id), 'stale execution rolls back closure, receipt, event and audit');

  set local role service_role;
  perform pg_temp.deny_decision_job(resolve_call, 'P0002', 'expired lease cannot resolve');
  claim := public.claim_agent_job(home);
  old_token := token;
  token := (claim ->> 'lease_token')::uuid;
  perform pg_temp.assert_decision_job(claim @> jsonb_build_object('job_id', job_id, 'attempt', 2)
    and token <> old_token, 'recovery issues a fresh fence for the exact decision');
  perform pg_temp.deny_decision_job(execute_call, 'P0002', 'replaced lease cannot execute');
  receipt := public.execute_agent_action_job(home, run_id, job_id, token, replacement_id, decision_id);
  resolved := public.resolve_agent_action_job(home, run_id, job_id, token);
  perform pg_temp.assert_decision_job(receipt @> jsonb_build_object('evidence_document_version_id', newer_id,
    'obligation_revision', 2, 'completed_by', admin_id, 'action_id', replacement_id, 'decision_id', decision_id)
    and resolved @> jsonb_build_object('status', 'executed', 'execution_id', receipt -> 'execution_id'),
    'only the independently approved replacement closes and resolution verifies the receipt');
  retry := public.execute_agent_action_job(home, run_id, job_id, token, replacement_id, decision_id);
  perform pg_temp.assert_decision_job(retry = receipt, 'duplicate delivery returns the identical T15 receipt');
  reset role;

  update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp() - interval '1 second'
  where j.company_id = home and j.id = job_id;
  set local role service_role;
  claim := public.claim_agent_job(home);
  token := (claim ->> 'lease_token')::uuid;
  retry := public.execute_agent_action_job(home, run_id, job_id, token, replacement_id, decision_id);
  perform pg_temp.assert_decision_job(retry = receipt, 'reclaimed delivery recovers the same committed receipt');
  reset role;
  perform pg_temp.assert_decision_job(
    (select count(*) = 1 from opencharter_private.agent_action_executions as e where e.company_id = home)
    and (select count(*) = 1 from public.audit_log as l where l.company_id = home and l.action = 'agent.action.execute')
    and (select count(*) = 1 from public.events as e where e.company_id = home and e.kind = 'compliance.obligation.completed'),
    'delivery retries create exactly one execution, audit and event');

  update public.memberships set role = 'member', workspace_scopes = array['compliance']
  where company_id = home and id = admin_grant.id;
  set local role service_role;
  perform pg_temp.deny_decision_job(format('select public.resolve_agent_action_job(%L,%L,%L,%L)',
    home, run_id, job_id, token), 'P0002', 'changed reviewer grant invalidates a live lease');
  reset role;
  update public.memberships set role = 'admin', workspace_scopes = '{}' where company_id = home and id = admin_grant.id;
  set local role service_role;
  perform pg_temp.deny_decision_job(format('select public.execute_agent_action_job(%L,%L,%L,%L,%L,%L)',
    home, run_id, job_id, token, replacement_id, decision_id), 'P0002', 'restored reviewer grant cannot recover receipt');
  reset role;

  job_id := opencharter_private.enqueue_agent_job(home, other_run, 'interactive');
  set local role service_role;
  claim := public.claim_agent_job(home);
  perform pg_temp.deny_decision_job(format('select public.resolve_agent_action_job(%L,%L,%L,%L)',
    home, other_run, job_id, (claim ->> 'lease_token')::uuid), 'P0002', 'interactive job cannot resolve an action');
  reset role;
end;
$$;
