-- Isolate these fixtures from the older enrollment and scheduler suites.
create function pg_temp.sweep_event_assert(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Sweep event test failed: %', label; end if;
end;
$$;

create function pg_temp.sweep_event_denied(statement text, label text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Sweep event operation unexpectedly succeeded: %', label;
exception when insufficient_privilege then
  null;
end;
$$;

create function pg_temp.sweep_event_obligation(
  company uuid, actor uuid, due_on text, obligation uuid default null, revision integer default null
)
returns uuid language sql as $$
  select (public.save_obligation(company, 'Fictional deadline', 'deadline', due_on, actor,
    'Fictional rule', 'Fictional source', '2026-01-01', null, obligation, revision)->>'id')::uuid;
$$;

create function pg_temp.sweep_event_posting(grant_row public.memberships)
returns uuid language plpgsql as $$
declare
  objects constant jsonb := '[{"id":"issuer","object_type":"ISSUER","legal_name":"Fictional Issuer",
    "formation_date":"2025-12-01","country_of_formation":"US","initial_shares_authorized":"1000"}]';
  proposal jsonb;
  decision jsonb;
  receipt jsonb;
begin
  set local role service_role;
  proposal := public.record_equity_proposal(grant_row.company_id, grant_row.user_id, grant_row.id,
    grant_row.updated_at, gen_random_uuid(), 'post_native', 0, objects, '[]', null);
  reset role;
  set local role authenticated;
  decision := public.record_equity_decision(grant_row.company_id, (proposal->>'request_id')::uuid,
    proposal->>'review_sha256', 'approve', grant_row.id, grant_row.updated_at);
  reset role;
  set local role service_role;
  for attempt in 1..2 loop
    receipt := public.commit_equity_posting(grant_row.company_id, grant_row.user_id, grant_row.id,
      grant_row.updated_at, (proposal->>'request_id')::uuid, (decision->>'decision_id')::uuid,
      0, 'post_native', proposal->>'review_sha256', proposal->>'batch_sha256', objects);
  end loop;
  reset role;
  return (receipt->>'posting_id')::uuid;
end;
$$;

create function pg_temp.sweep_event_enrollment(
  grant_row public.memberships, scope text, operation text, version bigint
)
returns uuid language sql as $$
  select s.schedule_id from public.change_sweep_schedule(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at, scope,
    case scope when 'equity' then 'record_integrity' else 'compliance_deadlines' end,
    operation, version, case when operation <> 'pause' then 60 end, true
  ) as s;
$$;

create function pg_temp.fail_sweep_event_enqueue()
returns trigger language plpgsql as $$
begin
  if new.company_id::text = current_setting('opencharter.sweep_event_test_failure', true) then
    raise exception 'Synthetic event enqueue failure' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger sweep_event_test_enqueue before insert on opencharter_private.agent_jobs
for each row execute function pg_temp.fail_sweep_event_enqueue();

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  guest uuid := gen_random_uuid();
  session_id uuid := gen_random_uuid();
  other_session uuid := gen_random_uuid();
  guest_session uuid := gen_random_uuid();
  guest_email text := guest::text || '@example.test';
  home_grant public.memberships;
  away_grant public.memberships;
  other_grant public.memberships;
  claims text := jsonb_build_object(
    'sub', actor, 'role', 'authenticated', 'is_anonymous', false, 'session_id', session_id
  )::text;
  other_claims text := jsonb_build_object(
    'sub', other, 'role', 'authenticated', 'is_anonymous', false, 'session_id', other_session
  )::text;
  guest_claims text := jsonb_build_object(
    'sub', guest, 'role', 'authenticated', 'is_anonymous', false, 'session_id', guest_session
  )::text;
  payload constant jsonb := '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"","tag":"AAAAAAAAAAAAAAAAAAAAAA"}';
  derivative constant jsonb := payload || '{"ciphertext":"QUJDRA"}';
  sealed_media constant text := 'application/pkcs7-mime';
  equity_schedule uuid;
  compliance_schedule uuid;
  away_schedule uuid;
  posting_id uuid;
  doc uuid := gen_random_uuid();
  doc_v1 uuid := gen_random_uuid();
  doc_v2 uuid := gen_random_uuid();
  legal_doc uuid := gen_random_uuid();
  sealed_doc uuid := gen_random_uuid();
  away_doc uuid := gen_random_uuid();
  evidence uuid := gen_random_uuid();
  evidence_v1 uuid := gen_random_uuid();
  obligation uuid;
  later_obligation uuid;
  equity_run uuid;
  compliance_run uuid;
  next_run uuid;
  due_at timestamptz;
  claim jsonb;
  role_name text;
  app_role text;
  table_name text;
  statement text;
  result_count bigint;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false),
    (other, other::text || '@example.test', now(), false),
    (guest, guest_email, now(), false);
  insert into auth.sessions (id, user_id)
  values (session_id, actor), (other_session, other), (guest_session, guest);
  insert into public.companies (id, name)
  values (home, 'Fictional Event Home'), (away, 'Fictional Event Away');
  insert into public.invitations (company_id, email, role, token_hash)
  values (home, guest_email, 'guest', repeat(md5(guest::text), 2));
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin')
    returning * into home_grant;
  insert into public.memberships (company_id, user_id, role) values (away, actor, 'admin')
    returning * into away_grant;
  insert into public.memberships (company_id, user_id, role) values (home, other, 'admin')
    returning * into other_grant;
  insert into public.company_keys (company_id, wrapped_key)
  select tenant, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
    'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
  from unnest(array[home, away]) as tenants(tenant);

  perform set_config('request.jwt.claims', claims, true);
  set local role authenticated;
  equity_schedule := pg_temp.sweep_event_enrollment(home_grant, 'equity', 'enroll', 0);
  compliance_schedule := pg_temp.sweep_event_enrollment(home_grant, 'compliance', 'enroll', 0);
  away_schedule := pg_temp.sweep_event_enrollment(away_grant, 'equity', 'enroll', 0);
  reset role;

  -- Source transactions must succeed even though the detectors are enrolled under a different actor.
  set local role service_role;
  perform public.create_vault_document(home, other, legal_doc, gen_random_uuid(), 'Fictional privileged',
    'contracts', 'legal', true, 'application/pdf', 0, repeat('0', 64), payload);
  perform public.create_vault_document(home, other, sealed_doc, gen_random_uuid(), 'Fictional sealed',
    'equity', 'equity', false, sealed_media, 0, repeat('0', 64), payload);
  reset role;
  perform pg_temp.sweep_event_assert(not exists (select 1 from opencharter_private.sweep_event_state
    where company_id in (home, away)), 'privileged and sealed sources produce no target');

  begin
    set local role service_role;
    perform public.create_vault_document(home, other, doc, doc_v1, 'Fictional equity evidence',
      'equity', 'equity', false, 'application/pdf', 0, repeat('0', 64), payload);
    reset role;
    perform pg_temp.sweep_event_assert(exists (select 1 from opencharter_private.sweep_event_state
      where company_id = home and schedule_id = equity_schedule), 'source and outbox are in one transaction');
    raise sqlstate 'OC072';
  exception when sqlstate 'OC072' then null;
  end;
  perform pg_temp.sweep_event_assert(not exists (select 1 from opencharter_private.sweep_event_state
    where company_id = home), 'rolled back evidence leaves no work');

  posting_id := pg_temp.sweep_event_posting(home_grant);
  set local role service_role;
  perform public.create_vault_document(home, other, doc, doc_v1, 'Fictional equity evidence',
    'equity', 'equity', false, 'application/pdf', 0, repeat('0', 64), payload);
  perform public.create_vault_document(away, actor, away_doc, gen_random_uuid(), 'Fictional foreign evidence',
    'equity', 'equity', false, 'application/pdf', 0, repeat('0', 64), payload);
  reset role;

  perform set_config('request.jwt.claims', other_claims, true);
  set local role authenticated;
  obligation := pg_temp.sweep_event_obligation(home, other, '2027-01-15');
  perform pg_temp.sweep_event_obligation(home, other, '2027-01-16', obligation, 1);
  reset role;

  perform pg_temp.sweep_event_assert((select cardinality(targets) = 2
    and row('equity_posting', posting_id)::opencharter_private.sweep_target = any(targets)
    and row('evidence_document', doc)::opencharter_private.sweep_target = any(targets)
    from opencharter_private.sweep_event_state where company_id = home and schedule_id = equity_schedule)
    and (select cardinality(targets) = 1 and targets[1] = row('obligation', obligation)::opencharter_private.sweep_target
    from opencharter_private.sweep_event_state where company_id = home and schedule_id = compliance_schedule),
    'posting replay and repeated obligation edits coalesce by typed source');
  perform pg_temp.sweep_event_assert((select cardinality(targets) = 1
    and targets[1] = row('evidence_document', away_doc)::opencharter_private.sweep_target
    from opencharter_private.sweep_event_state where company_id = away and schedule_id = away_schedule),
    'foreign evidence reaches only its tenant');

  begin
    perform pg_temp.sweep_event_assert(opencharter_private.dispatch_due_sweeps() = 3, 'outbox is dispatchable');
    raise sqlstate 'OC072';
  exception when sqlstate 'OC072' then null;
  end;
  perform pg_temp.sweep_event_assert(not exists (select 1 from opencharter_private.agent_runs
    where company_id in (home, away)), 'dispatch rollback leaves no run');
  perform set_config('opencharter.sweep_event_test_failure', away::text, true);
  perform pg_temp.sweep_event_assert(opencharter_private.dispatch_due_sweeps() = 2, 'enqueue failure isolates one tenant');
  perform pg_temp.sweep_event_assert((select retry_at > clock_timestamp() from opencharter_private.sweep_event_state
    where company_id = away and schedule_id = away_schedule), 'failed producer retains its batch with backoff');
  perform set_config('opencharter.sweep_event_test_failure', '', true);
  update opencharter_private.sweep_event_state set retry_at = clock_timestamp() - interval '1 minute'
  where company_id = away and schedule_id = away_schedule;
  perform pg_temp.sweep_event_assert(opencharter_private.dispatch_due_sweeps() = 1
    and opencharter_private.dispatch_due_sweeps() = 0, 'successful retry and repeat tick');
  select id into strict equity_run from opencharter_private.agent_runs
    where company_id = home and sweep_schedule_id = equity_schedule;
  select id into strict compliance_run from opencharter_private.agent_runs
    where company_id = home and sweep_schedule_id = compliance_schedule;
  perform pg_temp.sweep_event_assert(cardinality(opencharter_private.read_sweep_event_targets(home, equity_run)) = 2
    and cardinality(opencharter_private.read_sweep_event_targets(home, compliance_run)) = 1,
    'event-only runs retain the scoped reference batch');
  perform pg_temp.sweep_event_denied(format('select opencharter_private.read_sweep_event_targets(%L,%L)',
    away, equity_run), 'cross-tenant run lookup');
  perform pg_temp.sweep_event_assert(not exists (select 1 from opencharter_private.sweep_tick_state
    where company_id in (home, away)), 'event-only work preserves the periodic cadence');

  -- Reviewing the current Equity evidence changes facts independently of its version.
  set local role service_role;
  perform public.claim_document_extraction_job(home);
  perform public.claim_document_extraction_job(home);
  perform public.complete_document_extraction_job(home, doc, doc_v1, 1, 'text', 1, 3,
    derivative, derivative, null);
  perform public.record_document_term_decision(home, other, doc, doc_v1, gen_random_uuid(), 2, 'dismiss', derivative);
  reset role;
  perform pg_temp.sweep_event_assert(not exists (select 1 from opencharter_private.sweep_event_state
    where company_id = home and schedule_id = equity_schedule), 'dismissed candidates add no detector facts');
  begin
    set local role service_role;
    perform public.record_document_term_decision(home, other, doc, doc_v1, gen_random_uuid(), 0, 'confirm', derivative);
    reset role;
    perform pg_temp.sweep_event_assert(exists (select 1 from opencharter_private.sweep_event_state
      where company_id = home and schedule_id = equity_schedule), 'confirmed terms publish a change');
    raise sqlstate 'OC072';
  exception when sqlstate 'OC072' then null;
  end;
  perform pg_temp.sweep_event_assert(not exists (select 1 from opencharter_private.sweep_event_state
    where company_id = home and schedule_id = equity_schedule), 'review rollback leaves no work');
  set local role service_role;
  perform public.record_document_term_decision(home, other, doc, doc_v1, gen_random_uuid(), 0, 'confirm', derivative);
  perform public.record_document_term_decision(home, other, doc, doc_v1, gen_random_uuid(), 1, 'correct', derivative);
  reset role;
  perform pg_temp.sweep_event_assert((select targets = array[
      row('evidence_document', doc)::opencharter_private.sweep_target
    ] from opencharter_private.sweep_event_state where company_id = home and schedule_id = equity_schedule),
    'confirmed and corrected terms coalesce to the current evidence document');

  -- A new unsupported head removes previously eligible evidence even from a queued run.
  set local role service_role;
  perform public.append_vault_document_version(home, other, doc, doc_v2, doc_v1, sealed_media, 0,
    repeat('0', 64), payload);
  reset role;
  perform pg_temp.sweep_event_assert(
    opencharter_private.read_sweep_event_targets(home, equity_run) =
      array[row('equity_posting', posting_id)::opencharter_private.sweep_target],
    'private read rechecks evidence eligibility');
  perform pg_temp.sweep_event_assert((select full_scope and cardinality(targets) = 0
    from opencharter_private.sweep_event_state where company_id = home and schedule_id = equity_schedule),
    'an exclusion schedules reconciliation without retaining the excluded reference');

  update opencharter_private.sweep_schedules set updated_at = clock_timestamp() - interval '61 minutes'
  where company_id = home and id = equity_schedule returning updated_at + interval '2 hours' into due_at;
  perform pg_temp.sweep_event_assert(opencharter_private.dispatch_due_sweeps() = 0, 'coalesced inputs create no new run');
  perform pg_temp.sweep_event_assert(opencharter_private.read_sweep_event_targets(home, equity_run) is null
    and (select next_attempt_at = due_at from opencharter_private.sweep_tick_state
      where company_id = home and schedule_id = equity_schedule),
    'a due tick and evidence change share the existing queued run');

  -- A change after enqueue but before claim is included in the first lease.
  set local role service_role;
  perform public.create_vault_document(home, other, evidence, evidence_v1, 'Fictional compliance evidence',
    'compliance', 'compliance', false, 'application/pdf', 0, repeat('0', 64), payload);
  claim := public.claim_agent_job(home);
  perform public.finish_agent_job(home, (claim->>'run_id')::uuid, (claim->>'job_id')::uuid,
    (claim->>'lease_token')::uuid, 'complete');
  claim := public.claim_agent_job(home);
  reset role;
  perform pg_temp.sweep_event_assert((claim->>'run_id')::uuid = compliance_run
    and cardinality(opencharter_private.read_sweep_event_targets(home, compliance_run)) = 2
    and not exists (select 1 from opencharter_private.sweep_event_state
      where company_id = home and schedule_id = compliance_schedule), 'first claim folds in committed changes');

  set local role authenticated;
  perform public.close_obligation(home, obligation, 2, evidence, evidence_v1);
  later_obligation := pg_temp.sweep_event_obligation(home, other, '2027-02-01');
  reset role;
  perform pg_temp.sweep_event_assert(opencharter_private.dispatch_due_sweeps() = 0
    and (select cardinality(targets) = 2 from opencharter_private.sweep_event_state
      where company_id = home and schedule_id = compliance_schedule),
    'changes during a lease wait for one follow-up and leave the leased batch stable');
  set local role service_role;
  perform public.finish_agent_job(home, compliance_run, (claim->>'job_id')::uuid,
    (claim->>'lease_token')::uuid, 'retry');
  reset role;
  perform pg_temp.sweep_event_assert(opencharter_private.dispatch_due_sweeps() = 0,
    'a queued retry retains its original detector batch');
  update opencharter_private.agent_jobs set available_at = clock_timestamp() - interval '1 second'
  where company_id = home and run_id = compliance_run;
  set local role service_role;
  claim := public.claim_agent_job(home);
  reset role;
  perform pg_temp.sweep_event_assert((claim->>'run_id')::uuid = compliance_run and claim->>'attempt' = '2'
    and (select cardinality(targets) = 2 from opencharter_private.sweep_event_state
      where company_id = home and schedule_id = compliance_schedule), 'retry does not consume newer events');
  set local role service_role;
  perform public.finish_agent_job(home, compliance_run, (claim->>'job_id')::uuid,
    (claim->>'lease_token')::uuid, 'complete');
  reset role;
  perform pg_temp.sweep_event_assert(opencharter_private.dispatch_due_sweeps() = 1, 'one follow-up after settlement');
  select id into strict next_run from opencharter_private.agent_runs
    where company_id = home and sweep_schedule_id = compliance_schedule and id <> compliance_run;
  perform pg_temp.sweep_event_assert(opencharter_private.read_sweep_event_targets(home, next_run) @> array[
    row('obligation', obligation)::opencharter_private.sweep_target,
    row('obligation', later_obligation)::opencharter_private.sweep_target
  ] and opencharter_private.dispatch_due_sweeps() = 0, 'follow-up includes both changed obligations once');

  perform set_config('request.jwt.claims', claims, true);
  set local role authenticated;
  perform pg_temp.sweep_event_enrollment(home_grant, 'compliance', 'pause', 1);
  perform pg_temp.sweep_event_obligation(home, actor, '2027-03-01');
  reset role;
  perform pg_temp.sweep_event_assert(not exists (select 1 from opencharter_private.sweep_event_state
    where company_id = home and schedule_id = compliance_schedule)
    and opencharter_private.dispatch_due_sweeps() = 0, 'paused schedules do not record or dispatch work');
  perform pg_temp.sweep_event_denied(format('select opencharter_private.read_sweep_event_targets(%L,%L)',
    home, next_run), 'pause invalidates old target read');

  set local role authenticated;
  perform pg_temp.sweep_event_enrollment(home_grant, 'compliance', 'enroll', 2);
  perform pg_temp.sweep_event_obligation(home, actor, '2027-03-02');
  reset role;
  delete from public.memberships where company_id = home and id = home_grant.id;
  perform set_config('request.jwt.claims', other_claims, true);
  set local role authenticated;
  perform pg_temp.sweep_event_obligation(home, other, '2027-03-03');
  reset role;
  perform pg_temp.sweep_event_assert((select schedule_version = 3 and cardinality(targets) = 1
    from opencharter_private.sweep_event_state where company_id = home and schedule_id = compliance_schedule)
    and opencharter_private.dispatch_due_sweeps() = 0, 'revoked grants cannot add or dispatch targets');

  set local role authenticated;
  perform pg_temp.sweep_event_enrollment(other_grant, 'compliance', 'enroll', 3);
  reset role;
  perform pg_temp.sweep_event_assert(opencharter_private.dispatch_due_sweeps() = 0,
    're-enrollment does not dispatch the previous version batch');
  set local role authenticated;
  for n in 1..17 loop
    perform pg_temp.sweep_event_obligation(home, other, '2027-04-01');
  end loop;
  reset role;
  perform pg_temp.sweep_event_assert((select schedule_version = 4 and full_scope and cardinality(targets) = 0
    from opencharter_private.sweep_event_state where company_id = home and schedule_id = compliance_schedule)
    and opencharter_private.dispatch_due_sweeps() = 1 and opencharter_private.dispatch_due_sweeps() = 0,
    'overflow takes one bounded scoped run under the replacement grant');
  perform pg_temp.sweep_event_assert(exists (select 1 from opencharter_private.agent_runs as r
    where r.company_id = home and r.sweep_schedule_id = compliance_schedule and r.sweep_schedule_version = 4
      and r.actor_id = other and not exists (select 1 from opencharter_private.sweep_run_targets as t
        where t.company_id = r.company_id and t.run_id = r.id)), 'no old references transfer to replacement grant');

  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', role_name);
    foreach table_name in array array['sweep_event_state', 'sweep_run_targets'] loop
      foreach statement in array array['select * from %s', 'insert into %s default values',
        'update %s set targets = null', 'delete from %s'] loop
        perform pg_temp.sweep_event_denied(format(statement, 'opencharter_private.' || table_name), role_name);
      end loop;
    end loop;
    perform pg_temp.sweep_event_denied(format('select opencharter_private.read_sweep_event_targets(%L,%L)',
      home, equity_run), role_name || ' cannot call target reader');
    perform pg_temp.sweep_event_denied(format('select opencharter_private.record_sweep_event(%L,''equity'',null)',
      home), role_name || ' cannot publish event');
    reset role;
  end loop;

  set local role authenticated;
  perform pg_temp.sweep_event_obligation(home, other, '2027-04-02');
  reset role;

  -- Exercise RLS apart from ACLs for members, an invited guest, an outsider and anon.
  perform pg_temp.sweep_event_assert(not exists (select 1 from public.memberships
    where user_id = guest), 'invited guest has no company membership');
  grant usage on schema opencharter_private to anon;
  grant select, insert, update, delete on opencharter_private.sweep_event_state,
    opencharter_private.sweep_run_targets to anon, authenticated;
  foreach app_role in array array['anon', 'admin', 'member', 'counsel', 'finance', 'advisor', 'guest', 'outsider'] loop
    if app_role = 'anon' then
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      set local role anon;
    elsif app_role = 'guest' then
      perform set_config('request.jwt.claims', guest_claims, true);
      set local role authenticated;
    elsif app_role = 'outsider' then
      perform set_config('request.jwt.claims', claims, true);
      set local role authenticated;
    else
      update public.memberships set role = app_role where company_id = home and id = other_grant.id;
      perform set_config('request.jwt.claims', other_claims, true);
      set local role authenticated;
    end if;
    foreach table_name in array array['sweep_event_state', 'sweep_run_targets'] loop
      perform pg_temp.sweep_event_assert(row_security_active('opencharter_private.' || table_name),
        app_role || ' RLS active');
      execute format('select count(*) from opencharter_private.%I', table_name) into result_count;
      perform pg_temp.sweep_event_assert(result_count = 0, app_role || ' RLS select');
      perform pg_temp.sweep_event_denied(format('insert into opencharter_private.%I default values', table_name),
        app_role || ' RLS insert');
      execute format('update opencharter_private.%I set targets = null', table_name);
      get diagnostics result_count = row_count;
      perform pg_temp.sweep_event_assert(result_count = 0, app_role || ' RLS update');
      execute format('delete from opencharter_private.%I', table_name);
      get diagnostics result_count = row_count;
      perform pg_temp.sweep_event_assert(result_count = 0, app_role || ' RLS delete');
    end loop;
    reset role;
  end loop;
  raise sqlstate 'OC172';
exception when sqlstate 'OC172' then
  null;
end;
$$;
