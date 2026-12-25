-- Every finding and source below belongs to rollback-only fictional companies.
create function pg_temp.finding_assert(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Sweep finding test failed: %', label; end if;
end;
$$;

create function pg_temp.finding_denied(statement text, expected_code text, label text)
returns void language plpgsql as $$
begin
  execute statement;
  raise sqlstate 'OC032';
exception when others then
  if sqlstate <> expected_code then
    raise exception 'Sweep finding test failed: % (expected %, got %)', label, expected_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.finding_enroll(grant_row public.memberships, scope text)
returns uuid language sql as $$
  select s.schedule_id from public.change_sweep_schedule(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at, scope,
    case scope when 'equity' then 'record_integrity' else 'compliance_deadlines' end,
    'enroll', 0, 60, true
  ) as s;
$$;

create function pg_temp.finding_post(
  grant_row public.memberships, revision bigint, objects jsonb, evidence jsonb default '[]'
)
returns uuid language plpgsql as $$
declare
  proposal jsonb;
  decision jsonb;
  receipt jsonb;
begin
  set local role service_role;
  proposal := public.record_equity_proposal(grant_row.company_id, grant_row.user_id,
    grant_row.id, grant_row.updated_at, gen_random_uuid(), 'post_native', revision, objects, evidence, null);
  reset role;
  set local role authenticated;
  decision := public.record_equity_decision(grant_row.company_id, (proposal->>'request_id')::uuid,
    proposal->>'review_sha256', 'approve', grant_row.id, grant_row.updated_at);
  reset role;
  set local role service_role;
  receipt := public.commit_equity_posting(grant_row.company_id, grant_row.user_id, grant_row.id,
    grant_row.updated_at, (proposal->>'request_id')::uuid, (decision->>'decision_id')::uuid,
    revision, 'post_native', proposal->>'review_sha256', proposal->>'batch_sha256', objects);
  reset role;
  return (receipt->>'posting_id')::uuid;
end;
$$;

create function pg_temp.finding_deadline(
  tenant uuid, occurrence uuid, revision integer, due_on text, state text default 'approaching'
)
returns jsonb language sql as $$
  select jsonb_build_object('workspace', 'compliance', 'source_id', occurrence, 'kind', 'manual_deadline',
    'fact_key', concat_ws(':', 'compliance', 'manual_deadline', tenant, occurrence),
    'fact_version', revision::text || ':' || due_on, 'deadline_state', state);
$$;

create function pg_temp.finding_integrity(
  tenant uuid, source_id uuid, kind text, row_revision text, ledger_revision text,
  document_id uuid default null, version_id uuid default null
)
returns jsonb language sql as $$
  select jsonb_build_object('workspace', 'equity', 'source_id', source_id, 'kind', kind,
    'fact_key', concat_ws(':', 'equity', tenant, source_id, kind), 'ledger_revision', ledger_revision,
    'fact_version', jsonb_build_array(row_revision, 1, document_id, version_id, null::uuid, null::uuid));
$$;

create function pg_temp.finding_term(
  tenant uuid, source_id uuid, term_field text, row_revision text, ledger_revision text,
  document_id uuid, version_id uuid, review_ids jsonb, citation_ids jsonb
)
returns jsonb language sql as $$
  select pg_temp.finding_integrity(tenant, source_id, 'instrument_term_mismatch',
    row_revision, ledger_revision, document_id, version_id)
    || jsonb_build_object('fact_key', concat_ws(':', 'equity', tenant, source_id, 'instrument_term_mismatch', term_field),
      'term_field', term_field, 'review_decision_ids', review_ids,
      'fact_version', jsonb_build_array(row_revision, 1, document_id, version_id, null::uuid, citation_ids));
$$;

create function pg_temp.finding_page(
  grant_row public.memberships, scope text, page_size integer default 25, after_id uuid default null
)
returns uuid[] language sql as $$
  select coalesce(array_agg(f.finding_id order by f.ordinality), '{}'::uuid[])
  from public.list_workspace_findings(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at, scope, page_size, after_id
  ) with ordinality as f;
$$;

create function pg_temp.dismiss_finding(
  grant_row public.memberships, scope text, finding_id uuid, exact_version integer, reason text default 'reviewed'
)
returns jsonb language sql as $$
  select public.dismiss_workspace_finding(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at, scope, finding_id, exact_version, reason
  );
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  admin_actor uuid := gen_random_uuid();
  admin_session uuid := gen_random_uuid();
  doc uuid := gen_random_uuid();
  doc_v1 uuid := gen_random_uuid();
  doc_v2 uuid := gen_random_uuid();
  cap_doc uuid := gen_random_uuid();
  cap_version uuid := gen_random_uuid();
  cap_term_receipt uuid := gen_random_uuid();
  close_doc uuid := gen_random_uuid();
  close_version uuid := gen_random_uuid();
  term_receipt uuid := gen_random_uuid();
  extra_term_receipt uuid := gen_random_uuid();
  dismissed_term_receipt uuid := gen_random_uuid();
  claims text := jsonb_build_object(
    'sub', admin_actor, 'session_id', admin_session, 'role', 'authenticated', 'is_anonymous', false
  )::text;
  payload constant jsonb := '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"","tag":"AAAAAAAAAAAAAAAAAAAAAA"}';
  envelope constant jsonb := '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"QUJDRA","tag":"AAAAAAAAAAAAAAAAAAAAAA"}';
  grant_row public.memberships;
  equity_schedule uuid;
  compliance_schedule uuid;
  equity record;
  compliance record;
  claim jsonb;
  equity_token uuid;
  compliance_token uuid;
  transaction_id uuid;
  cap_transaction_id uuid;
  obligation uuid;
  other_obligation uuid;
  foreign_obligation uuid;
  initial_deadline jsonb;
  overdue jsonb;
  title_change jsonb;
  changed jsonb;
  missing jsonb;
  signature jsonb;
  terms jsonb;
  refreshed_terms jsonb;
  newer_terms jsonb;
  cap_terms jsonb;
  receipt jsonb;
  replay jsonb;
  filing_id uuid := gen_random_uuid();
  second_id uuid := gen_random_uuid();
  title_filing_id uuid := gen_random_uuid();
  term_filing_id uuid := gen_random_uuid();
  legacy_term_filing_id uuid := gen_random_uuid();
  refreshed_term_filing_id uuid := gen_random_uuid();
  changed_filing_id uuid := gen_random_uuid();
  stable_id uuid;
  sql_role text;
  app_role text;
  persona uuid;
  persona_session uuid;
  table_name text;
  operation text;
  sql text;
  affected bigint;
  away_grant public.memberships;
  persona_grant public.memberships;
  dismissal jsonb;
  legacy_dismissed_at timestamptz;
  reason_input text;
  term_dismissal jsonb;
  consent_id uuid;
  signature_id uuid;
  term_id uuid;
  cap_id uuid;
  unavailable_id uuid;
  first_page uuid[];
  equity_ids uuid[];
  workspace text;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (admin_actor, admin_actor::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (admin_session, admin_actor);
  insert into public.companies (id, name) values (home, 'Fictional Finding Home'), (away, 'Fictional Finding Away');
  insert into public.memberships (company_id, user_id, role)
  values (home, admin_actor, 'admin') returning * into grant_row;
  insert into public.memberships (company_id, user_id, role)
  values (away, admin_actor, 'admin') returning * into away_grant;
  insert into public.company_keys (company_id, wrapped_key) values (home, jsonb_build_object(
    'formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)
  ));
  perform set_config('request.jwt.claims', claims, true);
  set local role service_role;
  perform public.create_vault_document(home, admin_actor, doc, doc_v1, 'Fictional instrument',
    'equity', 'equity', false, 'application/pdf', 0, repeat('0', 64), payload);
  perform public.claim_document_extraction_job(home);
  perform public.complete_document_extraction_job(home, doc, doc_v1, 1, 'text', 1, 3, envelope, envelope, null);
  perform public.record_document_term_decision(home, admin_actor, doc, doc_v1, term_receipt, 0, 'confirm', envelope);
  perform public.create_vault_document(home, admin_actor, cap_doc, cap_version, 'Fictional capped instrument',
    'equity', 'equity', false, 'application/pdf', 0, repeat('0', 64), payload);
  perform public.claim_document_extraction_job(home);
  perform public.complete_document_extraction_job(home, cap_doc, cap_version, 1, 'text', 1, 1, envelope, envelope, null);
  perform public.record_document_term_decision(home, admin_actor, cap_doc, cap_version, cap_term_receipt, 0, 'correct', envelope);
  perform public.create_vault_document(home, admin_actor, close_doc, close_version, 'Fictional closure evidence',
    'compliance', 'compliance', false, 'application/pdf', 0, repeat('0', 64), payload);
  reset role;

  perform pg_temp.finding_post(grant_row, 0,
    '[{"id":"fictional-convertible","object_type":"TX_CONVERTIBLE_ISSUANCE",
       "investment_amount":{"amount":"10.00","currency":"USD"},
       "conversion_triggers":[{"conversion_right":{"conversion_mechanism":{"type":"SAFE_CONVERSION"}}}]}]',
    jsonb_build_array(jsonb_build_object('transaction_id', 'fictional-convertible', 'kind', 'instrument',
      'document_id', doc, 'document_version_id', doc_v1)));
  select o.id into strict transaction_id from public.ocf_objects as o
  where o.company_id = home and o.ocf_id = 'fictional-convertible';
  perform pg_temp.finding_post(grant_row, 1,
    '[{"id":"fictional-capped-convertible","object_type":"TX_CONVERTIBLE_ISSUANCE",
       "investment_amount":{"amount":"5.00","currency":"USD"},
       "conversion_triggers":[{"conversion_right":{"conversion_mechanism":{
         "type":"SAFE_CONVERSION","conversion_valuation_cap":{"amount":"100.00","currency":"USD"}}}}]},
      {"id":"fictional-newer-issuer","object_type":"ISSUER"}]',
    jsonb_build_array(jsonb_build_object('transaction_id', 'fictional-capped-convertible', 'kind', 'instrument',
      'document_id', cap_doc, 'document_version_id', cap_version)));
  select o.id into strict cap_transaction_id from public.ocf_objects as o
  where o.company_id = home and o.ocf_id = 'fictional-capped-convertible';

  set local role authenticated;
  obligation := (public.save_obligation(home, 'Fictional deadline', 'deadline', '2027-04-03', admin_actor,
    'Fictional rule', 'Fictional source', '2027-01-01', null, null, null)->>'id')::uuid;
  other_obligation := (public.save_obligation(home, 'Fictional other deadline', 'deadline', '2027-04-05', admin_actor,
    'Fictional rule', 'Fictional source', '2027-01-01', null, null, null)->>'id')::uuid;
  foreign_obligation := (public.save_obligation(away, 'Fictional foreign deadline', 'deadline', '2027-04-05', admin_actor,
    'Fictional rule', 'Fictional source', '2027-01-01', null, null, null)->>'id')::uuid;
  equity_schedule := pg_temp.finding_enroll(grant_row, 'equity');
  compliance_schedule := pg_temp.finding_enroll(grant_row, 'compliance');
  reset role;

  select * into strict equity from opencharter_private.create_sweep_run_and_job(home, equity_schedule, 1);
  select * into strict compliance from opencharter_private.create_sweep_run_and_job(home, compliance_schedule, 1);
  insert into opencharter_private.sweep_run_targets (company_id, run_id, targets)
  values (home, compliance.run_id, array[row('obligation', obligation)::opencharter_private.sweep_target]);
  update opencharter_private.agent_jobs as j set available_at = case j.id
    when equity.job_id then clock_timestamp() - interval '2 minutes' else clock_timestamp() - interval '1 minute' end
  where j.company_id = home;
  set local role service_role;
  claim := public.claim_agent_job(home);
  perform pg_temp.finding_assert(claim->>'job_id' = equity.job_id::text, 'claims Equity job');
  equity_token := (claim->>'lease_token')::uuid;
  claim := public.claim_agent_job(home);
  perform pg_temp.finding_assert(claim->>'job_id' = compliance.job_id::text, 'claims Compliance job');
  compliance_token := (claim->>'lease_token')::uuid;

  initial_deadline := pg_temp.finding_deadline(home, obligation, 1, '2027-04-03');
  overdue := pg_temp.finding_deadline(home, obligation, 1, '2027-04-03', 'overdue');
  perform pg_temp.finding_assert(
    public.check_sweep_finding(home, compliance.run_id, compliance.job_id, compliance_token, initial_deadline) = 'new'
    and public.read_sweep_finding_receipt(
      home, compliance.run_id, compliance.job_id, compliance_token, initial_deadline, filing_id) is null,
    'a preview creates neither a finding nor a receipt');
  begin
    receipt := public.file_sweep_finding(home, compliance.run_id, compliance.job_id, compliance_token, initial_deadline, filing_id);
    raise sqlstate 'OC032';
  exception when sqlstate 'OC032' then null;
  end;
  perform pg_temp.finding_assert(public.read_sweep_finding_receipt(
    home, compliance.run_id, compliance.job_id, compliance_token, initial_deadline, filing_id) is null,
    'receipt from rolled-back filing cannot be verified');

  receipt := public.file_sweep_finding(home, compliance.run_id, compliance.job_id, compliance_token, initial_deadline, filing_id);
  stable_id := (receipt->>'finding_id')::uuid;
  perform pg_temp.finding_assert(stable_id is not null and receipt->>'version' = '1' and receipt->>'severity' = 'medium'
    and receipt = public.read_sweep_finding_receipt(home, compliance.run_id, compliance.job_id, compliance_token,
      initial_deadline, filing_id), 'independently verifies exact filed occurrence');
  replay := public.file_sweep_finding(home, compliance.run_id, compliance.job_id, compliance_token, initial_deadline, filing_id);
  perform pg_temp.finding_assert(replay = receipt and public.check_sweep_finding(
    home, compliance.run_id, compliance.job_id, compliance_token, initial_deadline) = 'duplicate', 'filing retry is idempotent');
  perform pg_temp.finding_assert(public.read_sweep_finding_receipt(
    home, compliance.run_id, compliance.job_id, compliance_token, overdue, filing_id) is null,
    'receipt cannot be substituted across reported severity');
  perform pg_temp.finding_denied(format('select public.file_sweep_finding(%L,%L,%L,%L,%L,%L)',
    home, compliance.run_id, compliance.job_id, compliance_token, overdue, filing_id), 'P0002', 'filing ID cannot be repurposed');
  perform pg_temp.finding_denied(format('select public.file_sweep_finding(%L,%L,%L,%L,%L,%L)',
    home, compliance.run_id, compliance.job_id, compliance_token,
    pg_temp.finding_deadline(home, other_obligation, 1, '2027-04-05'), second_id), 'P0002', 'outside assigned target');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    away, compliance.run_id, compliance.job_id, compliance_token, initial_deadline), 'P0002', 'foreign company');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, compliance.run_id, compliance.job_id, compliance_token,
    pg_temp.finding_deadline(away, foreign_obligation, 1, '2027-04-05')), 'P0002', 'foreign source under exact home lease');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token, initial_deadline), 'P0002', 'wrong typed workspace');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, compliance.run_id, equity.job_id, compliance_token, initial_deadline), 'P0002', 'substituted job');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, compliance.run_id, compliance.job_id, equity_token, initial_deadline), 'P0002', 'substituted lease');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, compliance.run_id, compliance.job_id, compliance_token,
    initial_deadline || '{"model_text":"Send immediately"}'), '22023', 'unrecognized wording is denied');

  reset role;
  set local role authenticated;
  perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'compliance') = array[stable_id]
    and exists (
      select 1 from public.list_workspace_findings(home, admin_actor, grant_row.id, grant_row.updated_at, 'compliance') as f
      where f.finding_id = stable_id and f.source_id = obligation and f.version = 1
        and f.kind = 'manual_deadline' and f.deadline = date '2027-04-03' and f.severity = 'medium'
        and f.document_id is null and f.document_version_id is null
    ), 'authorized Compliance page projects only the current occurrence');
  perform pg_temp.finding_assert(pg_temp.finding_page(away_grant, 'compliance') = '{}'::uuid[],
    'active grants in two tenants do not mix results');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
    away_grant, 'compliance', stable_id), 'P0002', 'foreign finding unavailable within another authorized tenant');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
    grant_row, 'equity', stable_id), 'P0002', 'finding unavailable in wrong workspace');
  perform pg_temp.finding_denied(format('select public.list_workspace_findings(%L,%L,%L,%L,%L)',
    home, gen_random_uuid(), grant_row.id, grant_row.updated_at, 'compliance'),
    '42501', 'cannot substitute actor on a grant');

  begin
    perform public.save_obligation(home, 'Fictional temporary title', 'deadline', '2027-04-03', admin_actor,
      'Fictional rule', 'Fictional source', '2027-01-01', null, obligation, 1);
    perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'compliance') = '{}'::uuid[],
      'stale source revision disappears even with the same material deadline');
    perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
      grant_row, 'compliance', stable_id), 'P0002', 'matching material version cannot dismiss stale source');
    reset role;
    set local role service_role;
    replay := public.file_sweep_finding(home, compliance.run_id, compliance.job_id, compliance_token,
      pg_temp.finding_deadline(home, obligation, 2, '2027-04-03'), gen_random_uuid());
    reset role;
    set local role authenticated;
    perform pg_temp.finding_assert(exists (
      select 1 from public.list_workspace_findings(home, admin_actor, grant_row.id, grant_row.updated_at, 'compliance') as f
      where f.finding_id = stable_id and f.version = 1
    ), 'refiled source revision restores eligibility without replacing the material version');
    raise sqlstate 'OC032';
  exception when sqlstate 'OC032' then null;
  end;

  perform pg_temp.finding_denied(format('select public.dismiss_workspace_finding(%L,%L,%L,%L,%L,%L,1)',
    home, admin_actor, grant_row.id, grant_row.updated_at, 'compliance', stable_id),
    '42501', 'former authenticated signature cannot dismiss without a reason');
  foreach reason_input in array array[null, '', 'Reviewed', 'reviewed ', 'free text', '["reviewed"]'] loop
    perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1,%L)',
      grant_row, 'compliance', stable_id, reason_input), '22023', 'invalid dismissal reason is rejected');
  end loop;
  perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'compliance') = array[stable_id]
    and not exists (select 1 from public.audit_log
      where company_id = home and resource_id = stable_id and action = 'agent.finding.dismissed'),
    'rejected reasons leave the finding and audit untouched');
  reset role;

  begin
    -- Recreate the exact pre-05240 head and audit for an existing dismissal.
    legacy_dismissed_at := clock_timestamp();
    update opencharter_private.agent_findings set dismissed_at = legacy_dismissed_at, dismissed_by = admin_actor
    where company_id = home and id = stable_id;
    insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_by, created_at, updated_at)
    values (home, 'agent.finding.dismissed', 'agent_finding', stable_id,
      '{"workspace":"compliance","version":1}', admin_actor, legacy_dismissed_at, legacy_dismissed_at);
    set local role authenticated;
    foreach reason_input in array array['reviewed', 'tracked'] loop
      perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1,%L)',
        grant_row, 'compliance', stable_id, reason_input), 'P0002', 'legacy dismissal cannot confirm a reason');
    end loop;
    perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'compliance') = '{}'::uuid[]
      and (select count(*) = 1 and bool_and(
        a.details = '{"workspace":"compliance","version":1}'::jsonb and a.created_at = legacy_dismissed_at)
      from public.audit_log as a
      where a.company_id = home and a.resource_id = stable_id and a.action = 'agent.finding.dismissed'),
      'legacy dismissal stays hidden and keeps its original audit');
    raise sqlstate 'OC032';
  exception when sqlstate 'OC032' then null;
  end;

  set local role authenticated;
  dismissal := pg_temp.dismiss_finding(grant_row, 'compliance', stable_id, 1);
  reset role;
  persona := gen_random_uuid();
  persona_session := gen_random_uuid();
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (persona, persona::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (persona_session, persona);
  insert into public.memberships (company_id, user_id, role)
  values (home, persona, 'admin') returning * into persona_grant;

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', persona, 'session_id', persona_session, 'role', 'authenticated', 'is_anonymous', false
  )::text, true);
  set local role authenticated;
  perform pg_temp.finding_assert(pg_temp.finding_page(persona_grant, 'compliance') = '{}'::uuid[],
    'second admin has a live grant in the same workspace');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
    persona_grant, 'compliance', stable_id), 'P0002', 'second admin cannot claim the existing dismissal');
  reset role;

  perform set_config('request.jwt.claims', claims, true);
  set local role authenticated;
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1,%L)',
    grant_row, 'compliance', stable_id, 'tracked'), 'P0002', 'same actor cannot claim a conflicting reason');
  perform pg_temp.finding_assert(dismissal->>'finding_id' = stable_id::text
    and dismissal->>'version' = '1' and dismissal->>'dismissed_by' = admin_actor::text
    and dismissal->>'reason' = 'reviewed'
    and dismissal = pg_temp.dismiss_finding(grant_row, 'compliance', stable_id, 1)
    and pg_temp.finding_page(grant_row, 'compliance') = '{}'::uuid[],
    'original actor still receives the exact receipt');
  perform pg_temp.finding_assert((select count(*) = 1 and bool_and(
      a.details = '{"workspace":"compliance","version":1,"reason":"reviewed"}'::jsonb and a.created_by = admin_actor
      and a.created_at = (dismissal->>'dismissed_at')::timestamptz)
    from public.audit_log as a
    where a.company_id = home and a.resource_id = stable_id and a.action = 'agent.finding.dismissed'),
    'the original dismissal audit is exact and written once');
  reset role;
  perform pg_temp.finding_denied(format('update public.audit_log set details = %L where company_id = %L
    and resource_id = %L and action = %L',
    '{"workspace":"compliance","version":1,"reason":"tracked"}', home, stable_id, 'agent.finding.dismissed'),
    '55000', 'the recorded dismissal reason is immutable');
  set local role service_role;
  perform pg_temp.finding_assert(public.check_sweep_finding(
    home, compliance.run_id, compliance.job_id, compliance_token, overdue) = 'dismissed',
    'deadline phase does not change material identity');
  replay := public.file_sweep_finding(home, compliance.run_id, compliance.job_id, compliance_token, overdue, second_id);
  perform pg_temp.finding_assert(replay->>'version' = '1' and replay->>'finding_id' = stable_id::text
    and replay->>'severity' = 'high', 'nonmaterial escalation reuses dismissed finding');
  reset role;
  set local role authenticated;
  perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'compliance') = '{}'::uuid[],
    'unchanged worker rerun keeps the dismissal off the page');
  reset role;
  perform pg_temp.finding_assert((select dismissed_by = admin_actor and severity = 'high'
    from opencharter_private.agent_findings where company_id = home and id = stable_id), 'dismissal remains stored');
  set local role authenticated;
  perform public.save_obligation(home, 'Fictional renamed deadline', 'deadline', '2027-04-03', admin_actor,
    'Fictional rule', 'Fictional source', '2027-01-01', null, obligation, 1);
  reset role;
  set local role service_role;
  title_change := pg_temp.finding_deadline(home, obligation, 2, '2027-04-03');
  perform pg_temp.finding_assert(public.check_sweep_finding(
    home, compliance.run_id, compliance.job_id, compliance_token, title_change) = 'dismissed',
    'title-only edit preserves dismissal in preview');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, compliance.run_id, compliance.job_id, compliance_token, initial_deadline), 'P0002', 'stale title revision in preview');
  perform pg_temp.finding_denied(format('select public.read_sweep_finding_receipt(%L,%L,%L,%L,%L,%L)',
    home, compliance.run_id, compliance.job_id, compliance_token, initial_deadline, filing_id), 'P0002', 'stale title revision in receipt');
  perform pg_temp.finding_assert(public.read_sweep_finding_receipt(
    home, compliance.run_id, compliance.job_id, compliance_token, title_change, filing_id) is null,
    'current title revision cannot reuse the original receipt');
  replay := public.file_sweep_finding(home, compliance.run_id, compliance.job_id, compliance_token,
    title_change, title_filing_id);
  perform pg_temp.finding_assert(replay->>'version' = '1' and replay->>'finding_id' = stable_id::text
    and replay->'fact_version' = title_change->'fact_version'
    and replay = public.read_sweep_finding_receipt(home, compliance.run_id, compliance.job_id,
      compliance_token, title_change, title_filing_id), 'title-only filing retains material version with exact current receipt');
  reset role;
  perform pg_temp.finding_assert((select f.dismissed_by = admin_actor and f.dismissed_at is not null
    and f.severity = 'high' and f.source_fact_version = title_change->'fact_version'
    and v.fact_version = initial_deadline->'fact_version'
    from opencharter_private.agent_findings as f
    join opencharter_private.agent_finding_versions as v
      on (v.company_id, v.finding_id, v.version) = (f.company_id, f.id, f.version)
    where f.company_id = home and f.id = stable_id), 'head advances source freshness while preserving dismissal and history');

  set local role authenticated;
  perform public.save_obligation(home, 'Fictional renamed deadline', 'deadline', '2027-04-09', admin_actor,
    'Fictional rule', 'Fictional source', '2027-01-01', null, obligation, 2);
  reset role;
  set local role service_role;
  changed := pg_temp.finding_deadline(home, obligation, 3, '2027-04-09');
  perform pg_temp.finding_denied(format('select public.file_sweep_finding(%L,%L,%L,%L,%L,%L)',
    home, compliance.run_id, compliance.job_id, compliance_token, initial_deadline, gen_random_uuid()), 'P0002', 'obsolete backfill');
  perform pg_temp.finding_denied(format('select public.read_sweep_finding_receipt(%L,%L,%L,%L,%L,%L)',
    home, compliance.run_id, compliance.job_id, compliance_token, title_change, title_filing_id), 'P0002', 'stale receipt source');
  perform pg_temp.finding_assert(public.check_sweep_finding(
    home, compliance.run_id, compliance.job_id, compliance_token, changed) = 'new', 'material change is new');
  replay := public.file_sweep_finding(home, compliance.run_id, compliance.job_id, compliance_token,
    changed, changed_filing_id);
  perform pg_temp.finding_assert(replay->>'version' = '2' and replay->>'finding_id' = stable_id::text,
    'material change advances the same head');
  reset role;
  perform pg_temp.finding_assert((select dismissed_at is null and dismissed_by is null and severity = 'medium'
    from opencharter_private.agent_findings where company_id = home and id = stable_id)
    and (select array_agg(v.deadline order by v.version) = array[date '2027-04-03', date '2027-04-09']
      from opencharter_private.agent_finding_versions as v where v.company_id = home and v.finding_id = stable_id)
    and (select count(*) = 4 from public.audit_log where company_id = home
      and resource_id = stable_id and action = 'agent.finding.filed')
    and (select details->>'material_change' = 'false' from public.audit_log where company_id = home
      and resource_id = stable_id and action = 'agent.finding.filed' and details->>'filing_id' = title_filing_id::text),
    'material history and all four audit receipts survive the reopen');

  set local role authenticated;
  perform pg_temp.finding_assert(exists (
    select 1 from public.list_workspace_findings(home, admin_actor, grant_row.id, grant_row.updated_at, 'compliance') as f
    where f.finding_id = stable_id and f.version = 2 and f.deadline = date '2027-04-09'
  ), 'material deadline change reopens the finding in the workspace');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
    grant_row, 'compliance', stable_id), 'P0002', 'stale dismissal cannot affect the reopened version');
  reset role;

  missing := pg_temp.finding_integrity(home, transaction_id, 'corporate_consent_missing', '1', '2');
  signature := pg_temp.finding_integrity(home, transaction_id, 'signature_evidence_missing', '1', '2', doc, doc_v1);
  terms := pg_temp.finding_term(home, transaction_id, 'amount', '1', '2', doc, doc_v1,
    jsonb_build_array(term_receipt), jsonb_build_array(term_receipt));
  cap_terms := pg_temp.finding_term(home, cap_transaction_id, 'valuationCap', '2', '2', cap_doc, cap_version,
    jsonb_build_array(cap_term_receipt), jsonb_build_array(cap_term_receipt));
  set local role service_role;
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token, missing || '{"ledger_revision":"1"}'), 'P0002', 'stale ledger snapshot');
  replay := public.file_sweep_finding(home, equity.run_id, equity.job_id, equity_token, missing, gen_random_uuid());
  consent_id := (replay->>'finding_id')::uuid;
  perform pg_temp.finding_assert(replay->'fact_version' = missing->'fact_version', 'historical transaction under current revision');
  replay := public.file_sweep_finding(home, equity.run_id, equity.job_id, equity_token, signature, gen_random_uuid());
  signature_id := (replay->>'finding_id')::uuid;
  perform pg_temp.finding_assert(replay->'fact_version' = signature->'fact_version', 'uses exact eligible T33 vault head');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token,
    pg_temp.finding_integrity(home, transaction_id, 'instrument_evidence_missing', '1', '2')),
    'P0002', 'immutable manifest rules out the asserted missing instrument');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token, terms || '{"review_decision_ids":[]}'),
    'P0002', 'review manifest must be complete');
  perform pg_temp.finding_denied(format('select public.file_sweep_finding(%L,%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token,
    pg_temp.finding_term(home, transaction_id, 'valuationCap', '1', '2', doc, doc_v1,
      jsonb_build_array(term_receipt), jsonb_build_array(term_receipt)), gen_random_uuid()),
    'P0002', 'a convertible without a recorded cap cannot file a cap mismatch');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token,
    pg_temp.finding_term(home, transaction_id, 'amount', '1', '2', doc, doc_v1,
      jsonb_build_array(term_receipt), jsonb_build_array(term_receipt, cap_term_receipt))),
    'P0002', 'an affirmative decision from another instrument cannot be cited');
  replay := public.file_sweep_finding(home, equity.run_id, equity.job_id, equity_token, cap_terms, gen_random_uuid());
  cap_id := (replay->>'finding_id')::uuid;
  perform pg_temp.finding_assert(replay->'fact_version' = cap_terms->'fact_version'
    and replay->>'severity' = 'high', 'a single recorded cap supports the corrected-term receipt');
  replay := public.file_sweep_finding(home, equity.run_id, equity.job_id, equity_token, terms, term_filing_id);
  perform pg_temp.finding_assert(replay->>'severity' = 'high' and replay->>'version' = '1', 'exact affirmative term receipt');
  term_id := (replay->>'finding_id')::uuid;
  reset role;
  set local role authenticated;
  select array_agg(id order by id) into equity_ids from unnest(array[consent_id, signature_id, term_id, cap_id]) as id;
  first_page := pg_temp.finding_page(grant_row, 'equity', 2);
  perform pg_temp.finding_assert(first_page = equity_ids[1:2]
    and pg_temp.finding_page(grant_row, 'equity', 2, first_page[2]) = equity_ids[3:4]
    and pg_temp.finding_page(grant_row, 'equity', 2, equity_ids[4]) = '{}'::uuid[],
    'bounded pages are exclusive, ordered and exhaustive');
  perform pg_temp.finding_denied(format('select pg_temp.finding_page(%L,%L,51)', grant_row, 'equity'),
    '22023', 'page bound enforced');
  perform pg_temp.finding_denied(format('select pg_temp.finding_page(%L,%L,null)', grant_row, 'equity'),
    '22023', 'null limit rejected');
  perform pg_temp.finding_assert(exists (
    select 1 from public.list_workspace_findings(home, admin_actor, grant_row.id, grant_row.updated_at, 'equity') as f
    where f.finding_id = term_id and f.source_id = transaction_id
      and f.document_id = doc and f.document_version_id = doc_v1
      and f.kind = 'instrument_term_mismatch' and f.term_field = 'amount'
      and not (to_jsonb(f) ?| array['fact_key', 'source_fact_version', 'encrypted_payload', 'review_decision_ids'])
  ), 'current term metadata links only the exact authorized Vault head');
  perform pg_temp.finding_denied(format('select public.read_vault_document_version(%L,%L,%L,%L,%L)',
    home, admin_actor, doc, doc_v1, 'view'), '42501', 'finding access does not grant content reads');
  reset role;

  begin
    -- A head and receipt filed before 04810 lack a verified full manifest.
    update opencharter_private.agent_findings set review_decision_ids = null
    where company_id = home and id = term_id;
    insert into opencharter_private.agent_finding_filings (
      company_id, id, run_id, job_id, attempt, finding_id, version, source_fact_version, reported_severity, recorded_at
    )
    select company_id, legacy_term_filing_id, run_id, job_id, attempt, finding_id, version,
      source_fact_version, reported_severity, recorded_at
    from opencharter_private.agent_finding_filings where company_id = home and id = term_filing_id;
    set local role service_role;
    perform pg_temp.finding_assert(public.read_sweep_finding_receipt(
      home, equity.run_id, equity.job_id, equity_token, terms, legacy_term_filing_id) is null,
      'legacy term receipt cannot prove the complete manifest');
    reset role;
    set local role authenticated;
    perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'equity') = array_remove(equity_ids, term_id),
      'term finding without a verified manifest is hidden');
    perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
      grant_row, 'equity', term_id), 'P0002', 'term finding without a verified manifest cannot be dismissed');
    reset role;
    raise sqlstate 'OC032';
  exception when sqlstate 'OC032' then null;
  end;

  -- Represent a filing made before the clock was corrected backward.
  update opencharter_private.agent_findings set last_detected_at = clock_timestamp() + interval '1 day'
  where company_id = home and id = term_id;
  set local role service_role;
  perform public.record_document_term_decision(home, admin_actor, doc, doc_v1, dismissed_term_receipt, 2, 'dismiss', envelope);
  reset role;
  perform pg_temp.finding_assert(exists (
    select 1 from public.document_term_decisions as d
    join opencharter_private.agent_findings as f on f.company_id = d.company_id
    where d.company_id = home and d.id = dismissed_term_receipt and f.id = term_id
      and d.created_at <= f.last_detected_at
  ), 'new decision has no timestamp later than filing');
  set local role authenticated;
  perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'equity') = array_remove(equity_ids, term_id),
    'a changed manifest with an earlier timestamp withdraws only the stale term finding');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
    grant_row, 'equity', term_id), 'P0002', 'a current material version cannot dismiss a stale manifest');
  reset role;

  refreshed_terms := terms || jsonb_build_object('review_decision_ids', jsonb_build_array(term_receipt, dismissed_term_receipt));
  set local role service_role;
  perform pg_temp.finding_assert(public.check_sweep_finding(
    home, equity.run_id, equity.job_id, equity_token, refreshed_terms) = 'duplicate',
    'a review dismissal changes freshness while preserving material identity');
  perform pg_temp.finding_assert(public.read_sweep_finding_receipt(
    home, equity.run_id, equity.job_id, equity_token, refreshed_terms, term_filing_id) is null,
    'the refreshed manifest cannot verify a receipt for the previous manifest');
  replay := public.file_sweep_finding(home, equity.run_id, equity.job_id, equity_token,
    refreshed_terms, refreshed_term_filing_id);
  perform pg_temp.finding_assert(replay->>'version' = '1' and replay->>'finding_id' = term_id::text
    and replay = public.read_sweep_finding_receipt(home, equity.run_id, equity.job_id, equity_token,
      refreshed_terms, refreshed_term_filing_id), 'fresh manifest restores the same material version');
  reset role;
  set local role authenticated;
  perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'equity') = equity_ids,
    'freshness-only filing restores page eligibility');
  term_dismissal := pg_temp.dismiss_finding(grant_row, 'equity', term_id, 1, 'tracked');
  perform pg_temp.finding_assert(term_dismissal->>'reason' = 'tracked', 'Equity receipt confirms the explicit choice');
  reset role;
  set local role service_role;
  perform public.file_sweep_finding(home, equity.run_id, equity.job_id, equity_token, refreshed_terms, gen_random_uuid());
  reset role;
  set local role authenticated;
  perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'equity') = array_remove(equity_ids, term_id)
    and pg_temp.dismiss_finding(grant_row, 'equity', term_id, 1, 'tracked') = term_dismissal,
    'equivalent term filing preserves the dismissal and its receipt');
  reset role;

  set local role service_role;
  perform public.record_document_term_decision(home, admin_actor, doc, doc_v1, extra_term_receipt, 1, 'confirm', envelope);
  newer_terms := pg_temp.finding_term(home, transaction_id, 'amount', '1', '2', doc, doc_v1,
    jsonb_build_array(term_receipt, extra_term_receipt, dismissed_term_receipt),
    jsonb_build_array(term_receipt, extra_term_receipt));
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token,
    newer_terms || jsonb_build_object('review_decision_ids', jsonb_build_array(extra_term_receipt, term_receipt, dismissed_term_receipt))),
    'P0002', 'the complete review manifest must be in proposal-index order');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token,
    jsonb_set(newer_terms, '{fact_version,5}', jsonb_build_array(extra_term_receipt, term_receipt))),
    'P0002', 'cited affirmative decisions must be in proposal-index order');
  perform pg_temp.finding_denied(format('select public.file_sweep_finding(%L,%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token,
    jsonb_set(newer_terms, '{fact_version,5}', jsonb_build_array(term_receipt, extra_term_receipt, dismissed_term_receipt)),
    gen_random_uuid()), 'P0002', 'a dismissal belongs to the manifest and cannot be cited as affirmative');
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token, terms), 'P0002', 'stale term manifest after review changes');
  replay := public.file_sweep_finding(home, equity.run_id, equity.job_id, equity_token, newer_terms, gen_random_uuid());
  perform pg_temp.finding_assert(replay->>'version' = '2', 'changed citation set advances the term version');
  perform pg_temp.finding_denied(format('select public.file_sweep_finding(%L,%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token, terms ||
      jsonb_build_object('review_decision_ids', newer_terms->'review_decision_ids'), gen_random_uuid()),
    'P0002', 'old citation subset cannot overwrite newer material');
  reset role;
  set local role authenticated;
  perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'equity') = equity_ids,
    'changed citations reopen the dismissed term finding');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
    grant_row, 'equity', term_id), 'P0002', 'the old dismissal cannot apply to changed citations');
  reset role;

  -- An attached document target must be a current, approved link for this transaction.
  insert into opencharter_private.sweep_run_targets (company_id, run_id, targets)
  values (home, equity.run_id, array[row('evidence_document', doc)::opencharter_private.sweep_target]);
  set local role service_role;
  perform pg_temp.finding_assert(public.check_sweep_finding(
    home, equity.run_id, equity.job_id, equity_token, signature) = 'duplicate', 'approved instrument document target');
  reset role;
  update opencharter_private.sweep_run_targets
  set targets = array[row('equity_posting', gen_random_uuid())::opencharter_private.sweep_target]
  where company_id = home and run_id = equity.run_id;
  set local role service_role;
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token, signature), 'P0002', 'unrelated or withdrawn Equity target');
  reset role;
  delete from opencharter_private.sweep_run_targets where company_id = home and run_id = equity.run_id;

  -- Simulate protected or moved metadata without granting any app role the ability to change it.
  alter table public.documents disable trigger documents_enforce_privilege;
  update public.documents set workspace_scope = 'legal', privileged = true where company_id = home and id = doc;
  set local role service_role;
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token, signature), 'P0002', 'privileged evidence cannot be filed');
  reset role;
  set local role authenticated;
  perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'equity') =
    array_remove(array_remove(equity_ids, signature_id), term_id), 'privileged evidence cannot surface in a page');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
    grant_row, 'equity', signature_id), 'P0002', 'privileged source has the generic unavailable response');
  reset role;
  update public.documents set workspace_scope = 'record', privileged = false where company_id = home and id = doc;
  set local role service_role;
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token, signature), 'P0002', 'unprivileged evidence still requires exact workspace');
  reset role;
  set local role authenticated;
  perform pg_temp.finding_assert(not (signature_id = any(pg_temp.finding_page(grant_row, 'equity'))),
    'moved document is hidden even from an admin with both scopes');
  reset role;
  update public.documents set workspace_scope = 'equity' where company_id = home and id = doc;
  alter table public.documents enable trigger documents_enforce_privilege;

  set local role service_role;
  perform public.append_vault_document_version(home, admin_actor, doc, doc_v2, doc_v1,
    'application/pdf', 0, repeat('0', 64), payload);
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token, signature), 'P0002', 'superseded vault evidence');
  missing := pg_temp.finding_integrity(home, transaction_id, 'instrument_evidence_unavailable', '1', '2');
  replay := public.file_sweep_finding(home, equity.run_id, equity.job_id, equity_token, missing, gen_random_uuid());
  perform pg_temp.finding_assert(replay->'fact_version' = missing->'fact_version'
    and replay->'fact_version'->2 = 'null'::jsonb, 'safe unavailable finding carries only ledger identity');
  unavailable_id := (replay->>'finding_id')::uuid;
  perform public.append_vault_document_version(home, admin_actor, cap_doc, gen_random_uuid(), cap_version,
    'application/octet-stream', 0, repeat('0', 64), payload);
  perform pg_temp.finding_denied(format('select pg_temp.finding_page(%L,%L)', grant_row, 'equity'),
    '42501', 'service role cannot read via human RPC even with the actor JWT');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
    grant_row, 'equity', consent_id), '42501', 'service role cannot dismiss via human RPC');
  reset role;
  set local role authenticated;
  perform pg_temp.finding_assert(cardinality(pg_temp.finding_page(grant_row, 'equity')) = 2
    and pg_temp.finding_page(grant_row, 'equity') @> array[consent_id, unavailable_id],
    'superseded and unsupported Vault heads do not contribute findings or cursor entries');
  perform pg_temp.finding_assert(exists (
    select 1 from public.list_workspace_findings(home, admin_actor, grant_row.id, grant_row.updated_at, 'equity') as f
    where f.finding_id = unavailable_id and f.source_id = transaction_id
      and f.document_id is null and f.document_version_id is null
  ), 'unavailable instrument finding describes only the separately eligible ledger row');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
    grant_row, 'equity', cap_id), 'P0002', 'unsupported Vault head cannot be dismissed');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,2)',
    grant_row, 'equity', term_id), 'P0002', 'superseded Vault head cannot be dismissed');
  reset role;

  foreach sql_role in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', sql_role);
    foreach table_name in array array['agent_findings', 'agent_finding_versions', 'agent_finding_filings'] loop
      foreach sql in array array['select * from %s', 'insert into %s default values',
        'update %s set company_id = company_id', 'delete from %s'] loop
        perform pg_temp.finding_denied(format(sql, 'opencharter_private.' || table_name),
          '42501', 'direct table access denied for ' || sql_role || ' on ' || table_name);
      end loop;
    end loop;
    reset role;
  end loop;

  -- Probe RLS itself as well as the deployed ACLs. Rollback removes these grants.
  grant usage on schema opencharter_private to anon;
  grant select, insert, update, delete on opencharter_private.agent_findings,
    opencharter_private.agent_finding_versions, opencharter_private.agent_finding_filings to anon, authenticated;
  foreach app_role in array array['anon', 'admin', 'member', 'counsel', 'finance', 'advisor', 'guest', 'outsider'] loop
    persona := gen_random_uuid();
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (persona, persona::text || '@example.test', now(), false);
    if app_role <> 'anon' then
      persona_session := gen_random_uuid();
      insert into auth.sessions (id, user_id) values (persona_session, persona);
    end if;
    if app_role = 'guest' then
      insert into public.invitations (company_id, email, role, token_hash)
      values (home, persona::text || '@example.test', 'guest', repeat(md5(persona::text), 2));
    elsif app_role in ('admin', 'member', 'counsel', 'finance', 'advisor') then
      insert into public.memberships (company_id, user_id, role, workspace_scopes)
      values (home, persona, app_role, opencharter_private.allowed_workspace_scopes(app_role));
    end if;
    select * into persona_grant from public.memberships as m where m.company_id = home and m.user_id = persona;
    if not found then
      persona_grant.company_id := home;
      persona_grant.user_id := persona;
      persona_grant.id := gen_random_uuid();
      persona_grant.updated_at := now();
    end if;
    sql_role := case app_role when 'anon' then 'anon' else 'authenticated' end;
    perform set_config('request.jwt.claims', jsonb_build_object(
      'role', sql_role, 'sub', persona, 'session_id', persona_session, 'is_anonymous', false)::text, true);
    execute format('set local role %I', sql_role);
    foreach workspace in array array['equity', 'compliance'] loop
      if app_role in ('admin', 'member', 'finance') or (app_role = 'counsel' and workspace = 'equity') then
        perform pg_temp.finding_assert(cardinality(pg_temp.finding_page(persona_grant, workspace)) > 0,
          'page permitted for ' || app_role || ' in ' || workspace);
      else
        perform pg_temp.finding_denied(format('select pg_temp.finding_page(%L,%L)', persona_grant, workspace),
          '42501', 'page denied for ' || app_role || ' in ' || workspace);
      end if;
      if app_role in ('admin', 'member') or (app_role = 'finance' and workspace = 'compliance') then
        begin
          replay := pg_temp.dismiss_finding(persona_grant, workspace,
            case workspace when 'equity' then consent_id else stable_id end,
            case workspace when 'equity' then 1 else 2 end);
          perform pg_temp.finding_assert(replay->>'dismissed_by' = persona::text,
            'dismissal permitted for ' || app_role || ' in ' || workspace);
          raise sqlstate 'OC032';
        exception when sqlstate 'OC032' then null;
        end;
      else
        perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,%L)',
          persona_grant, workspace, case workspace when 'equity' then consent_id else stable_id end,
          case workspace when 'equity' then 1 else 2 end),
          '42501', 'dismissal denied for ' || app_role || ' in ' || workspace);
      end if;
    end loop;
    foreach table_name in array array['agent_findings', 'agent_finding_versions', 'agent_finding_filings'] loop
      execute 'select count(*) from opencharter_private.' || table_name into affected;
      perform pg_temp.finding_assert(affected = 0, 'RLS read for ' || app_role || ' on ' || table_name);
      perform pg_temp.finding_denied('insert into opencharter_private.' || table_name || ' default values',
        '42501', 'RLS insert for ' || app_role || ' on ' || table_name);
      -- UPDATE/DELETE statements also encounter the history immutability trigger on append-only tables.
      if table_name = 'agent_findings' then
        execute 'update opencharter_private.agent_findings set dismissed_at = clock_timestamp()';
        get diagnostics affected = row_count;
        perform pg_temp.finding_assert(affected = 0, 'RLS update for ' || app_role);
        execute 'delete from opencharter_private.agent_findings';
        get diagnostics affected = row_count;
        perform pg_temp.finding_assert(affected = 0, 'RLS delete for ' || app_role);
      else
        perform pg_temp.finding_denied('update opencharter_private.' || table_name || ' set company_id = company_id',
          '55000', 'history update for ' || app_role);
        perform pg_temp.finding_denied('delete from opencharter_private.' || table_name,
          '55000', 'history delete for ' || app_role);
      end if;
    end loop;
    foreach operation in array array['check_sweep_finding', 'file_sweep_finding', 'read_sweep_finding_receipt'] loop
      sql := format('select public.%I(%L,%L,%L,%L,%L', operation,
        home, compliance.run_id, compliance.job_id, compliance_token, changed);
      if operation <> 'check_sweep_finding' then sql := sql || format(',%L', filing_id); end if;
      perform pg_temp.finding_denied(sql || ')', '42501', 'RPC ' || operation || ' denied for ' || app_role);
    end loop;
    reset role;
  end loop;

  perform set_config('request.jwt.claims', claims, true);
  begin
    update auth.sessions set not_after = clock_timestamp() - interval '1 second' where id = admin_session;
    set local role authenticated;
    perform pg_temp.finding_denied(format('select pg_temp.finding_page(%L,%L)', grant_row, 'compliance'),
      '42501', 'expired session cannot read a page');
    perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,2)',
      grant_row, 'compliance', stable_id), '42501', 'expired session cannot dismiss');
    reset role;
    raise sqlstate 'OC032';
  exception when sqlstate 'OC032' then null;
  end;
  begin
    update opencharter_private.agent_jobs set lease_expires_at = clock_timestamp() - interval '1 second'
    where company_id = home and id = compliance.job_id;
    set local role service_role;
    perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
      home, compliance.run_id, compliance.job_id, compliance_token, changed), 'P0002', 'expired lease');
    claim := public.claim_agent_job(home);
    perform pg_temp.finding_assert(claim->>'job_id' = compliance.job_id::text and claim->>'attempt' = '2',
      'the exact job is reclaimed on a new attempt');
    perform pg_temp.finding_assert(public.read_sweep_finding_receipt(home, compliance.run_id, compliance.job_id,
      (claim->>'lease_token')::uuid, changed, changed_filing_id) is null, 'receipt belongs to original attempt');
    replay := public.file_sweep_finding(home, compliance.run_id, compliance.job_id,
      (claim->>'lease_token')::uuid, changed, gen_random_uuid());
    perform pg_temp.finding_assert(replay->>'attempt' = '2' and replay->>'version' = '2',
      'reclaimed attempt can deduplicate with its own receipt');
    reset role;
    raise sqlstate 'OC032';
  exception when sqlstate 'OC032' then null;
  end;

  perform pg_temp.finding_assert((select status = 'open' from public.obligations where company_id = home and id = obligation)
    and not exists (select 1 from opencharter_private.agent_actions where company_id = home),
    'finding filing and dismissal leave the occurrence and approval state untouched');
  begin
    set local role authenticated;
    perform public.close_obligation(home, obligation, 3, close_doc, close_version);
    perform pg_temp.finding_assert(pg_temp.finding_page(grant_row, 'compliance') = '{}'::uuid[],
      'closed source is withdrawn from the workspace');
    perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,2)',
      grant_row, 'compliance', stable_id), 'P0002', 'withdrawn obligation cannot be dismissed');
    reset role;
    set local role service_role;
    perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
      home, compliance.run_id, compliance.job_id, compliance_token,
      pg_temp.finding_deadline(home, obligation, 4, '2027-04-09')), 'P0002', 'completed occurrence cannot be filed');
    reset role;
    raise sqlstate 'OC032';
  exception when sqlstate 'OC032' then null;
  end;

  set local role authenticated;
  perform public.change_sweep_schedule(home, admin_actor, grant_row.id, grant_row.updated_at,
    'compliance', 'compliance_deadlines', 'pause', 1, null, true);
  reset role;
  set local role service_role;
  perform pg_temp.finding_denied(format('select public.file_sweep_finding(%L,%L,%L,%L,%L,%L)',
    home, compliance.run_id, compliance.job_id, compliance_token, changed, gen_random_uuid()), 'P0002', 'pause revokes active lease');
  reset role;

  update public.memberships set role = 'member', workspace_scopes = array['record']
  where company_id = home and user_id = admin_actor
  returning * into persona_grant;
  set local role authenticated;
  perform pg_temp.finding_denied(format('select pg_temp.finding_page(%L,%L)', grant_row, 'compliance'),
    '42501', 'rotated grant cannot list');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,2)',
    grant_row, 'compliance', stable_id), '42501', 'rotated grant cannot dismiss');
  perform pg_temp.finding_denied(format('select pg_temp.finding_page(%L,%L)', persona_grant, 'equity'),
    '42501', 'current grant with removed scope cannot list');
  perform pg_temp.finding_denied(format('select pg_temp.dismiss_finding(%L,%L,%L,1)',
    persona_grant, 'equity', consent_id), '42501', 'current grant with removed scope cannot dismiss');
  reset role;
  set local role service_role;
  perform pg_temp.finding_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
    home, equity.run_id, equity.job_id, equity_token, missing), 'P0002', 'grant version revokes active lease');
  reset role;
  set constraints opencharter_private.agent_findings_current_version_fk immediate;
  raise sqlstate 'OFT32';
exception when sqlstate 'OFT32' then null;
end;
$$;
