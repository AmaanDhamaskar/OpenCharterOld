-- The disposable database runner rolls back all fixture and approval changes.
create function pg_temp.assert_history_release(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'History release assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.history_release_args(
  p_grant public.memberships, p_scope text, p_task text, p_run uuid, p_request uuid,
  p_claims jsonb, p_head integer, p_status text, p_audit uuid
)
returns text language sql as $$
  select format('%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L',
    p_grant.company_id, p_grant.user_id, p_grant.id, p_grant.updated_at,
    p_scope, p_task, p_run, p_request, p_claims, p_head, p_status, p_audit);
$$;

create function pg_temp.history_release(p_args text, p_resources jsonb, p_state text default null)
returns jsonb language plpgsql as $$
declare
  result jsonb;
begin
  execute format('select public.verify_agent_history_release(%s, %L, %L)', p_args, p_resources, p_state)
    into strict result;
  return result;
end;
$$;

create function pg_temp.deny_history_release(
  p_args text, p_resources jsonb, p_case text, p_state text default null, p_code text default '42501'
)
returns void language plpgsql as $$
begin
  perform pg_temp.history_release(p_args, p_resources, p_state);
  raise exception 'History release unexpectedly succeeded: %', p_case;
exception when others then
  if sqlstate <> p_code then
    raise;
  end if;
end;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  original_session uuid := gen_random_uuid();
  viewer_session uuid := gen_random_uuid();
  reviewer_session uuid := gen_random_uuid();
  actor_grant public.memberships;
  away_grant public.memberships;
  reviewer_grant public.memberships;
  claims jsonb := jsonb_build_object('sub', actor, 'role', 'authenticated', 'is_anonymous', false,
    'session_id', viewer_session, 'exp', floor(extract(epoch from clock_timestamp()))::bigint + 3600);
  reviewer_claims jsonb := claims || jsonb_build_object('sub', reviewer, 'session_id', reviewer_session);
  runs uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  requests uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  audits uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  scopes text[] := array['legal', 'equity', 'compliance', 'compliance', 'compliance'];
  tasks text[] := array['vault_read', 'equity_cap_table', 'compliance_obligations', 'compliance_close', 'compliance_close'];
  args text[] := '{}'::text[];
  statement text;
  caller text;
  head integer;
  own_audit uuid := gen_random_uuid();
  doc_ids uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  version_ids uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  envelope jsonb := '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","tag":"AAAAAAAAAAAAAAAAAAAAAA","ciphertext":"AAAA"}';
  prefix jsonb := '{"kind":"prefix"}';
  assistant jsonb := '{"kind":"assistant","vault":[],"equity_revision":null,"obligations":null}';
  vault jsonb;
  item jsonb;
  ledger jsonb := assistant || '{"equity_revision":"0"}';
  listed jsonb := assistant || '{"obligations":{"kind":"list","status":"open"}}';
  exact jsonb;
  closure jsonb;
  expired_closure jsonb;
  first_obligation uuid := gen_random_uuid();
  second_obligation uuid := gen_random_uuid();
  root_action uuid := gen_random_uuid();
  expired_action uuid := gen_random_uuid();
  proposed_time timestamptz := clock_timestamp() - interval '5 minutes';
  expired_time timestamptz := clock_timestamp() - interval '25 hours';
  review_id uuid;
  next_action uuid;
  decision jsonb;
  claim jsonb;
  execution jsonb;
  result jsonb;
  initial_state text;
  exact_state text;
  counts integer;
  posting_id uuid := gen_random_uuid();
  ocf_object jsonb := '{"id":"fictional-stakeholder","object_type":"STAKEHOLDER","name":{"legal_name":"Fictional Holder"},"stakeholder_type":"INDIVIDUAL","current_relationship":"OTHER"}';
begin
  insert into public.companies (id, name) values (home, 'Fictional Release Company'), (away, 'Fictional Outside Company');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', now(), false from unnest(array[actor, reviewer]) as users(id);
  insert into auth.sessions (id, user_id) values
    (original_session, actor), (viewer_session, actor), (reviewer_session, reviewer);
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (home, actor, 'admin', '{}', '2026-12-01 12:00:00.123456+00') returning * into strict actor_grant;
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (away, actor, 'admin', '{}') returning * into strict away_grant;
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (home, reviewer, 'admin', '{}') returning * into strict reviewer_grant;

  for i in 1..5 loop
    insert into opencharter_private.agent_runs (
      company_id, id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind,
      task, request_id, invocation_session_id, status
    ) values (home, runs[i], actor, actor_grant.id, actor_grant.updated_at, scopes[i], 'interactive',
      tasks[i], requests[i], original_session, 'running');
    head := 0;
    if i = 1 then
      perform opencharter_private.append_agent_history_event(home, runs[i], 1, gen_random_uuid(), 'input',
        envelope || '{"ciphertext":"AA"}');
      head := 1;
    end if;
    -- Model an audit already committed by a different transaction while keeping
    -- all fixtures in rollback scope. Below, the real writer tests same-transaction denial.
    insert into public.audit_log (id, company_id, action, resource_type, resource_id, details, created_by)
    values (audits[i], home, 'agent.history.read', 'agent_run_history', runs[i], jsonb_build_object(
      'last_sequence', head, 'viewer_session_id', viewer_session, 'transaction_id', '1'), actor);
    args := array_append(args, pg_temp.history_release_args(actor_grant, scopes[i], tasks[i], runs[i],
      requests[i], claims, head, 'running', audits[i]));
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim', '', true);
  perform set_config('request.jwt.claims', reviewer_claims::text, true);

  foreach caller in array array['anon', 'authenticated'] loop
    execute format('set local role %I', caller);
    perform pg_temp.deny_history_release(args[1], prefix, caller || ' cannot execute the release RPC');
    reset role;
  end loop;
  select count(*) into counts from public.audit_log where company_id = home;
  set local role service_role;
  result := pg_temp.history_release(args[1], prefix);
  perform pg_temp.assert_history_release(result = jsonb_build_object(
    'company_id', home, 'run_id', runs[1], 'request_id', requests[1], 'last_sequence', 1,
    'run_status', 'running', 'audit_id', audits[1], 'resource_state', result ->> 'resource_state',
    'closure_receipt', null)
    and (result ->> 'resource_state') ~ '^[0-9a-f]{64}$', 'interrupted prefix is status only');
  perform pg_temp.assert_history_release(pg_temp.history_release(args[4], prefix) -> 'closure_receipt' = 'null',
    'empty closure does not disclose a receipt');
  perform pg_temp.assert_history_release(pg_temp.history_release(args[1], assistant) -> 'closure_receipt' = 'null',
    'assistant with no cited Vault evidence');
  foreach statement in array array[
    pg_temp.history_release_args(away_grant, scopes[1], tasks[1], runs[1], requests[1], claims, 1, 'running', audits[1]),
    pg_temp.history_release_args(reviewer_grant, scopes[1], tasks[1], runs[1], requests[1], reviewer_claims, 1, 'running', audits[1]),
    pg_temp.history_release_args(actor_grant, 'record', tasks[1], runs[1], requests[1], claims, 1, 'running', audits[1]),
    pg_temp.history_release_args(actor_grant, scopes[1], tasks[1], runs[1], requests[2], claims, 1, 'running', audits[1]),
    pg_temp.history_release_args(actor_grant, scopes[1], tasks[1], runs[1], requests[1], claims, 0, 'running', audits[1]),
    pg_temp.history_release_args(actor_grant, scopes[1], tasks[1], runs[1], requests[1], claims, 1, 'succeeded', audits[1]),
    pg_temp.history_release_args(actor_grant, scopes[1], tasks[1], runs[1], requests[1], claims, 1, 'running', audits[2]),
    pg_temp.history_release_args(actor_grant, scopes[1], tasks[1], runs[1], requests[1], claims, 1, 'running', own_audit),
    pg_temp.history_release_args(actor_grant, scopes[1], tasks[1], runs[1], requests[1],
      claims || jsonb_build_object('session_id', original_session), 1, 'running', audits[1]),
    pg_temp.history_release_args(actor_grant, scopes[1], tasks[1], runs[1], requests[1],
      claims || '{"exp":1}', 1, 'running', audits[1])
  ] loop
    perform pg_temp.deny_history_release(statement, prefix, 'wrong binding, head, status, audit or expiry');
  end loop;
  reset role;
  perform pg_temp.assert_history_release((select count(*) from public.audit_log where company_id = home) = counts,
    'release creates no audit entries');
  set local role service_role;
  perform public.record_agent_history_read(home, actor, actor_grant.id, actor_grant.updated_at,
    scopes[1], tasks[1], runs[1], claims, 1, own_audit);
  perform pg_temp.deny_history_release(pg_temp.history_release_args(actor_grant, scopes[1], tasks[1], runs[1],
    requests[1], claims, 1, 'running', own_audit), prefix, 'writer transaction cannot confirm its own audit');
  reset role;

  insert into public.company_keys (company_id, wrapped_key)
  select id, envelope || jsonb_build_object('masterKeyVersion', 1, 'ciphertext', repeat('A', 43))
  from unnest(array[home, away]) as companies(id);
  for i in 1..5 loop
    insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
    values (case when i = 3 then away else home end, doc_ids[i], 'Fictional source ' || i, 'contracts',
      case when i <= 3 then 'legal' else 'compliance' end, i = 2, actor);
    insert into public.document_versions (company_id, document_id, id, version_number, media_type,
      size_bytes, content_sha256, encrypted_payload, created_by)
    select d.company_id, d.id, version_ids[i], 1, 'application/pdf', 3, repeat('0', 64), envelope, actor
    from public.documents as d where d.id = doc_ids[i];
  end loop;
  update public.document_extraction_jobs set status = 'succeeded', attempt = 1, available_at = null,
    finished_at = clock_timestamp() where document_version_id in (version_ids[1], version_ids[3], version_ids[4]);
  insert into public.document_extraction_results (company_id, document_id, document_version_id, created_by,
    text_status, page_count, proposal_count, text_envelope, suggestions_envelope)
  select j.company_id, j.document_id, j.document_version_id, j.created_by, 'text', 1, 1, envelope,
    envelope || '{"nonce":"BBBBBBBBBBBBBBBB"}'
  from public.document_extraction_jobs as j
  where j.document_version_id in (version_ids[1], version_ids[3], version_ids[4]);
  get diagnostics counts = row_count;
  perform pg_temp.assert_history_release(counts = 3, 'ready extraction fixtures include the wrong-workspace version');

  item := jsonb_build_object('document_id', doc_ids[1], 'version_id', version_ids[1]);
  vault := assistant || jsonb_build_object('vault', jsonb_build_array(item));
  set local role service_role;
  initial_state := pg_temp.history_release(args[1], vault) ->> 'resource_state';
  perform pg_temp.assert_history_release(
    pg_temp.history_release(args[1], vault, initial_state) ->> 'resource_state' = initial_state, 'current Vault version');
  perform pg_temp.deny_history_release(args[1], vault || jsonb_build_object('vault', jsonb_build_array(item, item)),
    'duplicates rejected', p_code => '22023');
  perform pg_temp.deny_history_release(args[1], vault || jsonb_build_object('vault', (
    select jsonb_agg(jsonb_build_object('document_id', gen_random_uuid(), 'version_id', gen_random_uuid()))
    from generate_series(1, 9)
  )), 'Vault bound', p_code => '22023');
  perform pg_temp.deny_history_release(args[1], prefix || jsonb_build_object('extra', repeat('a', 2048)),
    'request byte bound', p_code => '22023');
  perform pg_temp.deny_history_release(args[1], vault || '{"text":"fixture"}', 'unknown field', p_code => '22023');
  perform pg_temp.deny_history_release(args[2], vault || '{"equity_revision":"0"}', 'wrong task resource', p_code => '22023');
  for i in 2..3 loop
    perform pg_temp.deny_history_release(args[1], assistant || jsonb_build_object('vault', jsonb_build_array(
      jsonb_build_object('document_id', doc_ids[i], 'version_id', version_ids[i]))),
      'privileged or other company');
  end loop;
  perform pg_temp.deny_history_release(args[1], assistant || jsonb_build_object('vault', jsonb_build_array(
    jsonb_build_object('document_id', doc_ids[4], 'version_id', version_ids[4]))),
    'ready nonprivileged Vault version in the wrong workspace');
  reset role;
  insert into public.document_term_decisions (company_id, id, document_id, document_version_id, proposal_index,
    action, decision_envelope, created_by, created_at, updated_at)
  values (home, gen_random_uuid(), doc_ids[1], version_ids[1], 0, 'confirm', envelope, reviewer, now(), now());
  set local role service_role;
  perform pg_temp.deny_history_release(args[1], vault, 'review changed without a journal append', initial_state);
  initial_state := pg_temp.history_release(args[1], vault) ->> 'resource_state';
  reset role;
  update public.documents set title = 'Renamed fictional source' where id = doc_ids[1];
  set local role service_role;
  perform pg_temp.deny_history_release(args[1], vault, 'title changed without a journal append', initial_state);
  reset role;
  insert into public.document_versions (company_id, document_id, version_number, media_type,
    size_bytes, content_sha256, encrypted_payload, created_by)
  values (home, doc_ids[1], 2, 'application/pdf', 3, repeat('0', 64), envelope, actor);
  set local role service_role;
  perform pg_temp.deny_history_release(args[1], vault, 'superseded Vault version');
  initial_state := pg_temp.history_release(args[2], ledger) ->> 'resource_state';
  reset role;

  insert into public.equity_postings (company_id, id, ledger_revision, request_id, approval_id,
    proposed_by, approved_by, proposed_at, approved_at, intent, batch_size, batch_sha256)
  values (home, posting_id, 1, gen_random_uuid(), gen_random_uuid(), actor, reviewer, now(), now(),
    'import_ocf', 1, opencharter_private.equity_batch_sha256(home, 'import_ocf', 0, jsonb_build_array(ocf_object)));
  insert into public.ocf_objects
    (company_id, posting_id, ledger_revision, source, batch_size, position, object_type, ocf_id, payload)
  values (home, posting_id, 1, 'external', 1, 1, 'STAKEHOLDER', ocf_object ->> 'id', ocf_object);
  set constraints public.equity_postings_complete immediate;
  set constraints public.equity_postings_complete deferred;
  set local role service_role;
  perform pg_temp.deny_history_release(args[2], ledger, 'Equity revision advanced without a journal append', initial_state);
  perform pg_temp.assert_history_release(
    (pg_temp.history_release(args[2], ledger || '{"equity_revision":"1"}') ->> 'resource_state') <> initial_state,
    'current Equity revision');
  initial_state := pg_temp.history_release(args[3], listed) ->> 'resource_state';
  reset role;

  insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
    source_citation, last_reviewed_on, created_at, updated_at, created_by)
  values (home, first_obligation, 'Fictional filing', 'deadline', '2028-06-01', reviewer,
    'Fictional rule', 'Fictional handbook', '2026-01-01', now(), now(), reviewer);
  exact := assistant || jsonb_build_object('obligations', jsonb_build_object(
    'kind', 'exact', 'obligation_id', first_obligation, 'revision', 1, 'status', 'open'));
  set local role service_role;
  perform pg_temp.deny_history_release(args[3], listed, 'list membership changed without a journal append', initial_state);
  exact_state := pg_temp.history_release(args[3], exact) ->> 'resource_state';
  reset role;
  update public.obligations set revision = 2, due_on = '2028-07-01' where company_id = home and id = first_obligation;
  set local role service_role;
  perform pg_temp.deny_history_release(args[3], exact, 'exact obligation changed without a journal append', exact_state);
  reset role;
  insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
    source_citation, last_reviewed_on, created_at, updated_at, created_by)
  select home, gen_random_uuid(), 'Fictional filing ' || i, 'deadline', '2028-06-01', reviewer,
    'Fictional rule', 'Fictional handbook', '2026-01-01', now(), now(), reviewer from generate_series(1, 255) as rows(i);
  set local role service_role;
  perform pg_temp.assert_history_release(pg_temp.history_release(args[3], listed) is not null,
    'bounded list includes all 256 matching obligations');
  reset role;
  insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
    source_citation, last_reviewed_on, created_at, updated_at, created_by)
  values (home, second_obligation, 'Another fictional filing', 'deadline', '2028-06-01', reviewer,
    'Fictional rule', 'Fictional handbook', '2026-01-01', now(), now(), reviewer);
  set local role service_role;
  perform pg_temp.deny_history_release(args[3], listed, 'matching list over the bound is not truncated');
  perform pg_temp.assert_history_release(pg_temp.history_release(args[3], listed || '{"obligations":{"kind":"list","status":"completed"}}')
    is not null, 'bound applies only to matching manual obligations');
  reset role;

  insert into opencharter_private.agent_actions (company_id, id, run_id, request_id, actor_id, membership_id,
    membership_updated_at, obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
    proposed_at, expires_at)
  values
    (home, root_action, runs[4], requests[4], actor, actor_grant.id, actor_grant.updated_at,
      second_obligation, 1, doc_ids[4], version_ids[4], proposed_time, proposed_time + interval '24 hours'),
    (home, expired_action, runs[5], requests[5], actor, actor_grant.id, actor_grant.updated_at,
      first_obligation, 2, doc_ids[4], version_ids[4], expired_time, expired_time + interval '24 hours');
  closure := jsonb_build_object('kind', 'closure', 'action_id', root_action, 'obligation_id', second_obligation,
    'obligation_revision', 1, 'evidence_document_id', doc_ids[4], 'evidence_document_version_id', version_ids[4]);
  expired_closure := closure || jsonb_build_object('action_id', expired_action, 'obligation_id', first_obligation,
    'obligation_revision', 2);
  set local role service_role;
  result := pg_temp.history_release(args[4], closure);
  initial_state := result ->> 'resource_state';
  perform pg_temp.assert_history_release(result #>> '{closure_receipt,actions,0,status}' = 'pending'
    and (pg_temp.history_release(args[5], expired_closure) #>> '{closure_receipt,actions,0,status}') = 'expired',
    'closure checks expiry and returns a complete receipt');
  perform pg_temp.assert_history_release(pg_temp.history_release(args[4], prefix) -> 'closure_receipt' = 'null',
    'unverified proposal does not appear in a status-only prefix');
  perform pg_temp.deny_history_release(args[4], expired_closure, 'cross-run closure substitution');
  reset role;

  set local role authenticated;
  review_id := (public.review_agent_action(home, reviewer, reviewer_grant.id, reviewer_grant.updated_at,
    root_action) ->> 'review_id')::uuid;
  decision := public.decide_agent_action(home, reviewer, reviewer_grant.id, reviewer_grant.updated_at,
    root_action, review_id, 'edit', doc_ids[5], version_ids[5]);
  next_action := (decision ->> 'replacement_action_id')::uuid;
  reset role;
  set local role service_role;
  perform pg_temp.deny_history_release(args[4], closure, 'replacement changed receipt without a journal append', initial_state);
  result := pg_temp.history_release(args[4], closure);
  initial_state := result ->> 'resource_state';
  perform pg_temp.assert_history_release(jsonb_array_length(result #> '{closure_receipt,actions}') = 2
    and result #>> '{closure_receipt,actions,0,replacement_action_id}' = next_action::text
    and result #>> '{closure_receipt,actions,1,action_id}' = next_action::text, 'receipt keeps full edit lineage in order');
  reset role;

  set local role authenticated;
  review_id := (public.review_agent_action(home, reviewer, reviewer_grant.id, reviewer_grant.updated_at,
    next_action) ->> 'review_id')::uuid;
  decision := public.decide_agent_action(home, reviewer, reviewer_grant.id, reviewer_grant.updated_at,
    next_action, review_id, 'approve');
  reset role;
  update opencharter_private.agent_jobs set available_at = clock_timestamp() - interval '1 hour'
    where company_id = home and decision_id = (decision ->> 'decision_id')::uuid;
  set local role service_role;
  claim := public.claim_agent_job(home);
  execution := public.execute_agent_action_job(home, runs[4], (claim ->> 'job_id')::uuid,
    (claim ->> 'lease_token')::uuid, next_action, (decision ->> 'decision_id')::uuid);
  perform public.finish_agent_job(home, runs[4], (claim ->> 'job_id')::uuid, (claim ->> 'lease_token')::uuid, 'complete');
  perform pg_temp.deny_history_release(args[4], closure, 'execution changed receipt without a journal append', initial_state);
  result := pg_temp.history_release(args[4], closure);
  perform pg_temp.assert_history_release(result #>> '{closure_receipt,actions,1,status}' = 'executed'
    and result #>> '{closure_receipt,actions,1,execution_id}' = execution ->> 'execution_id'
    and result #>> '{closure_receipt,actions,1,executed_obligation_revision}' = '2',
    'exact committed execution and incremented obligation revision');
  reset role;

  update auth.sessions set not_after = clock_timestamp() where id = viewer_session;
  set local role service_role;
  perform pg_temp.deny_history_release(args[1], prefix, 'viewer session expired');
  reset role;
  update auth.sessions set not_after = null where id = viewer_session;
  update public.memberships set role = 'member', workspace_scopes = array['record'] where id = actor_grant.id;
  set local role service_role;
  perform pg_temp.deny_history_release(args[1], prefix, 'original grant revoked');
  reset role;
  update public.memberships set role = 'admin', workspace_scopes = '{}' where id = actor_grant.id;
  set local role service_role;
  perform pg_temp.deny_history_release(args[1], prefix, 'restored role does not restore original grant version');
  reset role;
end;
$$;
