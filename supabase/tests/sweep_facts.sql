-- The database runner rolls back every fixture and audit entry.
create function pg_temp.sweep_fact_assert(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Sweep fact test failed: %', label; end if;
end;
$$;

create function pg_temp.sweep_fact_denied(statement text, expected_code text, label text)
returns void language plpgsql as $$
begin
  execute statement;
  raise sqlstate 'OC057';
exception when others then
  if sqlstate <> expected_code then
    raise exception 'Sweep fact test failed: % (expected %, got %)', label, expected_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.sweep_fact_enroll(grant_row public.memberships, scope text)
returns uuid language sql as $$
  select s.schedule_id from public.change_sweep_schedule(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at, scope,
    case scope when 'equity' then 'record_integrity' else 'compliance_deadlines' end,
    'enroll', 0, 60, true
  ) as s;
$$;

create function pg_temp.sweep_fact_post(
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

create function pg_temp.sweep_fact_claim(
  p_company uuid, p_schedule uuid, p_targets opencharter_private.sweep_target[] default null
)
returns uuid[] language plpgsql as $$
declare
  sweep record;
  claim jsonb;
  token uuid;
  owner_id uuid;
  fence uuid := gen_random_uuid();
begin
  select * into strict sweep from opencharter_private.create_sweep_run_and_job(p_company, p_schedule, 1);
  if p_targets is not null then
    insert into opencharter_private.sweep_run_targets (company_id, run_id, targets)
    values (p_company, sweep.run_id, p_targets);
  end if;

  set local role service_role;
  claim := public.claim_agent_job(p_company);
  perform pg_temp.sweep_fact_assert(claim ->> 'job_id' = sweep.job_id::text, 'exact claim');
  token := (claim ->> 'lease_token')::uuid;
  owner_id := (public.acquire_agent_invocation(p_company, sweep.run_id, fence, null, sweep.job_id, token)
    ->> 'invocation_id')::uuid;
  reset role;
  perform pg_temp.sweep_fact_assert(owner_id is not null, 'exact invocation');
  return array[p_company, sweep.run_id, sweep.job_id, token, owner_id, fence];
end;
$$;

create function pg_temp.sweep_fact_page(
  binding uuid[], start_at integer default 0, page_size integer default 50, revision text default null
)
returns jsonb language sql as $$
  select public.read_sweep_facts(binding[1], binding[2], binding[3], binding[4], binding[5], binding[6],
    start_at, page_size, revision);
$$;

create function pg_temp.sweep_fact_review(binding uuid[], start_at integer, revision text, material text)
returns jsonb language sql as $$
  select public.read_sweep_instrument_review(binding[1], binding[2], binding[3], binding[4], binding[5], binding[6],
    start_at, revision, material);
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  actor_session uuid := gen_random_uuid();
  actor_claims text := jsonb_build_object(
    'sub', actor, 'session_id', actor_session, 'role', 'authenticated', 'is_anonymous', false
  )::text;
  grant_row public.memberships;
  doc uuid := gen_random_uuid();
  version uuid := gen_random_uuid();
  private_doc uuid := gen_random_uuid();
  private_version uuid := gen_random_uuid();
  foreign_doc uuid := gen_random_uuid();
  legal_doc uuid := gen_random_uuid();
  legal_version uuid := gen_random_uuid();
  batch_doc uuid := gen_random_uuid();
  batch_version uuid := gen_random_uuid();
  unselected_doc uuid := gen_random_uuid();
  unselected_version uuid := gen_random_uuid();
  review_doc uuid;
  review_version uuid;
  sealed_doc uuid := gen_random_uuid();
  sealed_version uuid := gen_random_uuid();
  close_doc uuid := gen_random_uuid();
  close_version uuid := gen_random_uuid();
  term_id uuid := gen_random_uuid();
  dismissal_id uuid := gen_random_uuid();
  envelope constant jsonb := '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"QUJDRA","tag":"AAAAAAAAAAAAAAAAAAAAAA"}';
  original constant jsonb := '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"","tag":"AAAAAAAAAAAAAAAAAAAAAA"}';
  first_posting uuid;
  equity_schedule uuid;
  compliance_schedule uuid;
  equity uuid[];
  targeted_equity uuid[];
  targeted_batch uuid[];
  targeted_posting uuid[];
  compliance uuid[];
  targeted_compliance uuid[];
  bad uuid[];
  first_deadline uuid;
  second_deadline uuid;
  foreign_deadline uuid;
  first_page jsonb;
  next_page jsonb;
  scoped_page jsonb;
  projected_row jsonb;
  fact jsonb;
  receipt jsonb;
  material text;
  row_offset integer;
  revision text;
  changed_revision text;
  app_role text;
  sql_role text;
  persona uuid;
  persona_session uuid;
  deny_dimension integer;
begin
  insert into public.companies (id, name) values (home, 'Fictional Sweep Home'), (away, 'Fictional Sweep Away');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (actor_session, actor);
  insert into public.memberships (company_id, user_id, role)
  values (away, actor, 'admin');
  insert into public.memberships (company_id, user_id, role)
  values (home, actor, 'admin') returning * into grant_row;
  insert into public.company_keys (company_id, wrapped_key)
  select ids.company_id, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
  from (values (home), (away)) as ids(company_id);

  perform set_config('request.jwt.claims', actor_claims, true);
  set local role service_role;
  perform public.create_vault_document(home, actor, doc, version, 'Fictional instrument', 'equity',
    'equity', false, 'application/pdf', 0, repeat('0', 64), original);
  perform public.claim_document_extraction_job(home);
  perform public.complete_document_extraction_job(home, doc, version, 1, 'text', 1, 3, envelope, envelope, null);
  perform public.record_document_term_decision(home, actor, doc, version, term_id, 0, 'confirm', envelope);
  for review_doc, review_version in
    select * from (values (batch_doc, batch_version), (unselected_doc, unselected_version)) as v(doc_id, version_id)
  loop
    perform public.create_vault_document(home, actor, review_doc, review_version, 'Fictional reviewed instrument',
      'equity', 'equity', false, 'application/pdf', 0, repeat('0', 64), original);
    perform public.claim_document_extraction_job(home);
    perform public.complete_document_extraction_job(home, review_doc, review_version, 1, 'text', 1, 3, envelope, envelope, null);
    perform public.record_document_term_decision(home, actor, review_doc, review_version, gen_random_uuid(), 0, 'confirm', envelope);
  end loop;
  perform public.create_vault_document(home, actor, private_doc, private_version, 'Fictional privileged source',
    'equity', 'equity', false, 'application/pdf', 0, repeat('0', 64), original);
  perform public.create_vault_document(away, actor, foreign_doc, gen_random_uuid(), 'Fictional foreign source',
    'equity', 'equity', false, 'application/pdf', 0, repeat('0', 64), original);
  perform public.create_vault_document(home, actor, legal_doc, legal_version, 'Fictional legacy source',
    'equity', 'equity', false, 'application/pdf', 0, repeat('0', 64), original);
  perform public.create_vault_document(home, actor, sealed_doc, sealed_version, 'Fictional sealed format',
    'equity', 'equity', false, 'application/octet-stream', 0, repeat('0', 64), original);
  perform public.create_vault_document(home, actor, close_doc, close_version, 'Fictional closure evidence',
    'compliance', 'compliance', false, 'application/pdf', 0, repeat('0', 64), original);
  reset role;

  first_posting := pg_temp.sweep_fact_post(grant_row, 0,
    '[{"id":"fictional-issuer","object_type":"ISSUER"},{"id":"fictional-safe","object_type":"TX_CONVERTIBLE_ISSUANCE",
       "investment_amount":{"amount":"9007199254740993.05","currency":"USD"},
       "conversion_triggers":[{"conversion_right":{"conversion_mechanism":{
         "conversion_valuation_cap":{"amount":"100.00","currency":"USD"}}}}]}]',
    jsonb_build_array(jsonb_build_object('transaction_id', 'fictional-safe', 'kind', 'instrument',
      'document_id', doc, 'document_version_id', version)));
  perform pg_temp.sweep_fact_post(grant_row, 1,
    '[{"id":"fictional-change","object_type":"CE_STAKEHOLDER_STATUS"},
      {"id":"fictional-sealed-safe","object_type":"TX_CONVERTIBLE_ISSUANCE"},
      {"id":"fictional-private-safe","object_type":"TX_CONVERTIBLE_ISSUANCE"},
      {"id":"fictional-legal-safe","object_type":"TX_CONVERTIBLE_ISSUANCE"},
      {"id":"fictional-batch-safe","object_type":"TX_CONVERTIBLE_ISSUANCE"},
      {"id":"fictional-unselected-safe","object_type":"TX_CONVERTIBLE_ISSUANCE"}]',
    jsonb_build_array(
      jsonb_build_object('transaction_id', 'fictional-sealed-safe', 'kind', 'instrument',
        'document_id', sealed_doc, 'document_version_id', sealed_version),
      jsonb_build_object('transaction_id', 'fictional-sealed-safe', 'kind', 'consent',
        'document_id', private_doc, 'document_version_id', private_version),
      jsonb_build_object('transaction_id', 'fictional-private-safe', 'kind', 'instrument',
        'document_id', private_doc, 'document_version_id', private_version),
      jsonb_build_object('transaction_id', 'fictional-legal-safe', 'kind', 'instrument',
        'document_id', legal_doc, 'document_version_id', legal_version),
      jsonb_build_object('transaction_id', 'fictional-batch-safe', 'kind', 'instrument',
        'document_id', batch_doc, 'document_version_id', batch_version),
      jsonb_build_object('transaction_id', 'fictional-unselected-safe', 'kind', 'instrument',
        'document_id', unselected_doc, 'document_version_id', unselected_version)
    ));
  -- Model legacy links whose sources are no longer within the Equity sweep scope.
  alter table public.documents disable trigger documents_enforce_privilege;
  update public.documents set workspace_scope = 'legal', privileged = (id = private_doc)
  where company_id = home and id in (private_doc, legal_doc);
  alter table public.documents enable trigger documents_enforce_privilege;

  set local role authenticated;
  first_deadline := (public.save_obligation(home, 'Fictional deadline', 'deadline', '2027-04-03', actor,
    'Fictional rule', 'Fictional source', '2027-01-01', null, null, null) ->> 'id')::uuid;
  second_deadline := (public.save_obligation(home, 'Fictional recurrence', 'recurring', '2027-04-05', actor,
    'Fictional recurring rule', 'Fictional recurring source', '2027-01-01', 'monthly', null, null) ->> 'id')::uuid;
  foreign_deadline := (public.save_obligation(away, 'Fictional foreign deadline', 'deadline', '2027-04-08', actor,
    'Fictional foreign rule', 'Fictional foreign source', '2027-01-01', null, null, null) ->> 'id')::uuid;
  equity_schedule := pg_temp.sweep_fact_enroll(grant_row, 'equity');
  compliance_schedule := pg_temp.sweep_fact_enroll(grant_row, 'compliance');
  reset role;

  equity := pg_temp.sweep_fact_claim(home, equity_schedule);
  compliance := pg_temp.sweep_fact_claim(home, compliance_schedule);
  targeted_equity := pg_temp.sweep_fact_claim(home, equity_schedule, array[
    row('evidence_document', doc)::opencharter_private.sweep_target,
    row('evidence_document', private_doc)::opencharter_private.sweep_target,
    row('evidence_document', legal_doc)::opencharter_private.sweep_target,
    row('evidence_document', sealed_doc)::opencharter_private.sweep_target,
    row('evidence_document', foreign_doc)::opencharter_private.sweep_target
  ]);
  targeted_batch := pg_temp.sweep_fact_claim(home, equity_schedule, array[
    row('evidence_document', doc)::opencharter_private.sweep_target,
    row('evidence_document', batch_doc)::opencharter_private.sweep_target
  ]);
  targeted_posting := pg_temp.sweep_fact_claim(home, equity_schedule, array[
    row('equity_posting', first_posting)::opencharter_private.sweep_target
  ]);
  targeted_compliance := pg_temp.sweep_fact_claim(home, compliance_schedule, array[
    row('obligation', first_deadline)::opencharter_private.sweep_target,
    row('obligation', foreign_deadline)::opencharter_private.sweep_target,
    row('evidence_document', close_doc)::opencharter_private.sweep_target
  ]);

  set local role service_role;
  first_page := pg_temp.sweep_fact_page(equity, 0, 2);
  revision := first_page ->> 'revision';
  next_page := pg_temp.sweep_fact_page(equity, 2, 6, revision);
  perform pg_temp.sweep_fact_assert(
    first_page ->> 'actor_id' = actor::text and first_page ->> 'company_id' = home::text
    and first_page ->> 'run_id' = equity[2]::text and first_page ->> 'job_id' = equity[3]::text
    and first_page ->> 'invocation_id' = equity[5]::text and first_page ->> 'attempt' = '1'
    and first_page ->> 'membership_id' = grant_row.id::text
    and (first_page ->> 'membership_updated_at')::timestamptz = grant_row.updated_at
    and first_page ->> 'role' = 'admin' and first_page ->> 'workspace' = 'equity'
    and first_page ->> 'task' = 'record_integrity' and first_page ->> 'job_kind' = 'record_integrity_sweep'
    and first_page ->> 'schedule_id' = equity_schedule::text and first_page ->> 'schedule_version' = '1'
    and not first_page ?| array['lease_token', 'fence', 'session_id']
    and first_page -> 'targets' = 'null'::jsonb and first_page ->> 'ledger_revision' = '2'
    and first_page ->> 'next_offset' = '2' and first_page ->> 'complete' = 'false'
    and next_page ->> 'revision' = revision and next_page ->> 'complete' = 'true'
    and next_page -> 'next_offset' = 'null'::jsonb, 'exact binding and complete immutable ledger paging');
  perform pg_temp.sweep_fact_assert(
    first_page #>> '{items,0,row,payload,id}' = 'fictional-issuer'
    and first_page #> '{items,0,transaction}' = 'null'::jsonb
    and first_page #>> '{items,1,row,payload,investment_amount,amount}' = '9007199254740993.05'
    and first_page #>> '{items,1,row,payload,conversion_triggers,0,conversion_right,conversion_mechanism,conversion_valuation_cap,amount}' = '100.00'
    and first_page #>> '{items,1,transaction,instrument,document_id}' = doc::text
    and first_page #>> '{items,1,transaction,instrument,document_version_id}' = version::text
    and first_page #>> '{items,1,transaction,consent_linked}' = 'false'
    and first_page #>> '{items,1,transaction,review_available}' = 'true'
    and first_page #> '{items,1,transaction,suppress_instrument_finding}' = 'false'::jsonb
    and next_page #>> '{items,0,row,object_type}' = 'CE_STAKEHOLDER_STATUS'
    and next_page #>> '{items,0,transaction,instrument_status}' = 'missing'
    and next_page #> '{items,0,transaction,suppress_instrument_finding}' = 'false'::jsonb
    and next_page #>> '{items,1,transaction,instrument_status}' = 'unavailable'
    and next_page #> '{items,1,transaction,suppress_instrument_finding}' = 'false'::jsonb
    and next_page #> '{items,1,transaction,instrument}' = 'null'::jsonb
    and not (next_page::text like any(array['%' || private_doc || '%', '%' || private_version || '%',
      '%' || sealed_doc || '%', '%' || sealed_version || '%', '%' || legal_doc || '%', '%' || legal_version || '%'])),
    'detector inputs include only exact eligible Vault references and exact OCF amounts');

  for row_offset in 2..3 loop
    projected_row := next_page -> 'items' -> row_offset;
    perform pg_temp.sweep_fact_assert(projected_row -> 'transaction' = jsonb_build_object(
      'selected', true, 'consent_linked', false, 'instrument_status', 'unavailable',
      'suppress_instrument_finding', true, 'instrument', null, 'review_available', false
    ), 'protected and out-of-workspace links share one redacted suppression signal');

    fact := jsonb_build_object('workspace', 'equity', 'source_id', projected_row #>> '{row,id}',
      'kind', 'instrument_evidence_unavailable', 'ledger_revision', next_page ->> 'ledger_revision',
      'fact_key', concat_ws(':', 'equity', home, projected_row #>> '{row,id}', 'instrument_evidence_unavailable'),
      'fact_version', jsonb_build_array(projected_row #>> '{row,ledger_revision}',
        projected_row #> '{row,position}', null, null, null, null));
    perform pg_temp.sweep_fact_denied(format('select public.check_sweep_finding(%L,%L,%L,%L,%L)',
      home, equity[2], equity[3], equity[4], fact), 'P0002', 'T32 denies the suppressed instrument finding');

    -- The separate consent finding on the same selected row can still reach the inbox.
    fact := fact || jsonb_build_object('kind', 'corporate_consent_missing',
      'fact_key', concat_ws(':', 'equity', home, fact ->> 'source_id', 'corporate_consent_missing'));
    perform pg_temp.sweep_fact_assert(public.check_sweep_finding(home, equity[2], equity[3], equity[4], fact) = 'new',
      'suppression leaves the consent finding previewable');
    receipt := public.file_sweep_finding(home, equity[2], equity[3], equity[4], fact, gen_random_uuid());
    perform pg_temp.sweep_fact_assert(receipt ->> 'fact_key' = fact ->> 'fact_key'
      and receipt ->> 'finding_id' is not null
      and public.check_sweep_finding(home, equity[2], equity[3], equity[4], fact) = 'duplicate',
      'suppression leaves the consent finding fileable');
  end loop;

  scoped_page := pg_temp.sweep_fact_page(targeted_equity);
  perform pg_temp.sweep_fact_assert(scoped_page -> 'targets' = jsonb_build_array(
    jsonb_build_object('kind', 'evidence_document', 'id', doc))
    and jsonb_array_length(scoped_page -> 'items') = 8
    and scoped_page #>> '{items,1,transaction,selected}' = 'true'
    and scoped_page #>> '{items,2,transaction,selected}' = 'false'
    and scoped_page #>> '{items,3,transaction,selected}' = 'false'
    and not (scoped_page::text like any(array['%' || private_doc || '%', '%' || sealed_doc || '%',
      '%' || foreign_doc || '%', '%' || legal_doc || '%'])),
    'T72 evidence target retains the complete ledger and does not disclose excluded sources');
  scoped_page := pg_temp.sweep_fact_page(targeted_posting);
  perform pg_temp.sweep_fact_assert(scoped_page -> 'targets' = jsonb_build_array(
    jsonb_build_object('kind', 'equity_posting', 'id', first_posting))
    and scoped_page #>> '{items,1,transaction,selected}' = 'true'
    and scoped_page #>> '{items,2,transaction,selected}' = 'false', 'posting targets select only their transactions');
  scoped_page := pg_temp.sweep_fact_page(targeted_batch);
  perform pg_temp.sweep_fact_assert(scoped_page -> 'targets' = jsonb_build_array(
    jsonb_build_object('kind', 'evidence_document', 'id', least(doc, batch_doc)),
    jsonb_build_object('kind', 'evidence_document', 'id', greatest(doc, batch_doc)))
    and (select array_agg(x.item #>> '{row,ocf_id}' order by x.position)
      from jsonb_array_elements(scoped_page -> 'items') with ordinality as x(item, position)
      where x.item #> '{transaction,selected}' = 'true'::jsonb) = array['fictional-safe', 'fictional-batch-safe']
    and next_page #>> '{items,5,row,ocf_id}' = 'fictional-unselected-safe'
    and next_page #> '{items,5,transaction,review_available}' = 'true'::jsonb
    and scoped_page #> '{items,7,transaction,review_available}' = 'false'::jsonb,
    'multi-target batch selects exactly its own rows and excludes an otherwise reviewable instrument');

  receipt := pg_temp.sweep_fact_review(targeted_batch, 1, scoped_page ->> 'revision', 'decisions');
  perform pg_temp.sweep_fact_assert(receipt #>> '{decisions,0,decision_id}' = term_id::text
    and receipt #> '{decisions,0,decision_envelope}' = envelope
    and pg_temp.sweep_fact_review(targeted_batch, 1, scoped_page ->> 'revision', 'status') ->> 'status' = 'ready'
    and pg_temp.sweep_fact_review(targeted_batch, 1, scoped_page ->> 'revision', 'text') -> 'encrypted_payload' = envelope
    and pg_temp.sweep_fact_review(targeted_batch, 1, scoped_page ->> 'revision', 'suggestions') -> 'encrypted_payload' = envelope
    and pg_temp.sweep_fact_review(targeted_batch, 6, scoped_page ->> 'revision', 'status') ->> 'document_id' = batch_doc::text,
    'return exact audited review material for the selected coordinates');
  foreach material in array array['status', 'text', 'suggestions', 'decisions'] loop
    perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_review(%L,7,%L,%L)',
      targeted_batch, scoped_page ->> 'revision', material), 'P0002', 'unselected reviewed instrument: ' || material);
  end loop;
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_review(%L,3,%L,%L)',
    equity, revision, 'text'), 'P0002', 'unavailable instrument review');
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_review(%L,1,%L,%L)',
    equity, revision, 'pdf'), '22023', 'no PDF or generic resource read');

  first_page := pg_temp.sweep_fact_page(compliance, 0, 1);
  next_page := pg_temp.sweep_fact_page(compliance, 1, 1, first_page ->> 'revision');
  scoped_page := pg_temp.sweep_fact_page(targeted_compliance);
  perform pg_temp.sweep_fact_assert(first_page ->> 'next_offset' = '1' and next_page ->> 'complete' = 'true'
    and (first_page #>> '{items,0,obligationId}')::uuid = least(first_deadline, second_deadline)
    and (next_page #>> '{items,0,obligationId}')::uuid = greatest(first_deadline, second_deadline)
    and scoped_page ->> 'task' = 'compliance_deadlines' and scoped_page -> 'ledger_revision' = 'null'::jsonb
    and jsonb_array_length(scoped_page -> 'targets') = 2 and jsonb_array_length(scoped_page -> 'items') = 1
    and scoped_page #> '{items,0}' = jsonb_build_object('companyId', home, 'obligationId', first_deadline,
      'workspace', 'compliance', 'privileged', false, 'sourceType', 'manual', 'status', 'open',
      'revision', 1, 'dueOn', '2027-04-03', 'reviewerRole', 'admin', 'ruleReference', 'Fictional rule',
      'sourceCitation', 'Fictional source', 'lastReviewedOn', '2027-01-01')
    and position(foreign_deadline::text in scoped_page::text) = 0,
    'complete Compliance page shape, recurrence identity and live target isolation');
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_review(%L,0,%L,%L)',
    compliance, first_page ->> 'revision', 'text'), 'P0002', 'Compliance cannot access Equity review');
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L,0,251)', equity),
    '22023', 'limit bound');
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L,1,1)', equity),
    '22023', 'continuation requires a revision');
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L,0,1,%L)', equity, repeat('z', 64)),
    '22023', 'malformed revision');
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L,8,1,%L)', equity, revision),
    'P0002', 'out of range cursor returns no facts');
  for deny_dimension in 1..6 loop
    bad := equity;
    bad[deny_dimension] := gen_random_uuid();
    perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L)', bad), 'P0002', 'mixed claim binding');
  end loop;
  bad := equity;
  bad[2] := compliance[2];
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L)', bad), 'P0002', 'cross-workspace run');
  bad := equity;
  bad[1] := away;
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L)', bad), 'P0002', 'cross-tenant run');
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L,1,1,%L)', targeted_equity, revision),
    'P0002', 'revision cannot cross invocations');
  reset role;
  perform pg_temp.sweep_fact_assert(not has_function_privilege('service_role',
    'opencharter_private.sweep_review_digest(uuid,uuid,uuid)', 'execute'),
    'service role has no private source primitive');

  perform pg_temp.sweep_fact_assert((select count(*) from public.audit_log as l
    where l.company_id = home and l.action = 'vault.document.read' and l.resource_id = doc
      and l.created_by = actor and l.details ->> 'document_version_id' = version::text) = 3,
    'three selected content reads record three exact enrolled actor audits');
  perform pg_temp.sweep_fact_assert((select count(*) from public.audit_log as l
    where l.company_id = home and l.action = 'vault.document.read') = 3,
    'unselected review denials and status reads append no Vault read audits');

  begin
    -- The unsupported format is already redacted. Changing only source eligibility must still invalidate paging.
    alter table public.documents disable trigger documents_enforce_privilege;
    update public.documents set workspace_scope = 'legal' where company_id = home and id = sealed_doc;
    alter table public.documents enable trigger documents_enforce_privilege;
    set local role service_role;
    perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L,2,2,%L)', equity, revision),
      'P0002', 'suppression change alone invalidates a pinned revision');
    reset role;
    raise sqlstate 'OC057';
  exception when sqlstate 'OC057' then null;
  end;

  set local role service_role;
  perform public.record_document_term_decision(home, actor, doc, version, dismissal_id, 1, 'dismiss', envelope);
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L,2,2,%L)', equity, revision),
    'P0002', 'new review invalidates even another page');
  changed_revision := pg_temp.sweep_fact_page(equity) ->> 'revision';
  receipt := pg_temp.sweep_fact_review(equity, 1, changed_revision, 'decisions');
  perform pg_temp.sweep_fact_assert(receipt #>> '{decisions,1,decision_id}' = dismissal_id::text,
    'new snapshot includes the whole ordered review manifest');
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_review(%L,1,%L,%L)',
    equity, revision, 'decisions'), 'P0002', 'stale review snapshot');
  perform public.append_vault_document_version(home, actor, doc, gen_random_uuid(), version,
    'application/octet-stream', 0, repeat('0', 64), original);
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L,0,1,%L)', equity, changed_revision),
    'P0002', 'protected replacement invalidates pinned ledger evidence');
  scoped_page := pg_temp.sweep_fact_page(targeted_equity);
  perform pg_temp.sweep_fact_assert(scoped_page -> 'targets' = '[]'::jsonb
    and scoped_page #>> '{items,1,transaction,selected}' = 'false'
    and scoped_page #>> '{items,1,transaction,instrument_status}' = 'unavailable'
    and scoped_page #> '{items,1,transaction,suppress_instrument_finding}' = 'false'::jsonb
    and scoped_page #> '{items,1,transaction,instrument}' = 'null'::jsonb
    and position(version::text in scoped_page::text) = 0,
    'withdrawn target becomes empty targeted work without version disclosure');
  changed_revision := pg_temp.sweep_fact_page(equity) ->> 'revision';
  reset role;

  perform pg_temp.sweep_fact_post(grant_row, 2, '[{"id":"fictional-later","object_type":"STAKEHOLDER"}]');
  set local role service_role;
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L,0,1,%L)', equity,
    changed_revision), 'P0002', 'changed ledger head requires a fresh revision');
  perform pg_temp.sweep_fact_assert(pg_temp.sweep_fact_page(equity) ->> 'ledger_revision' = '3',
    'append changes the complete ledger head');
  reset role;

  set local role authenticated;
  perform public.save_obligation(home, 'Fictional deadline', 'deadline', '2027-04-04', actor,
    'Fictional rule', 'Fictional source', '2027-01-01', null, first_deadline, 1);
  reset role;
  set local role service_role;
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L,1,1,%L)',
    compliance, first_page ->> 'revision'), 'P0002', 'edited occurrence invalidates a continuation');
  perform pg_temp.sweep_fact_assert(pg_temp.sweep_fact_page(targeted_compliance)
    #>> '{items,0,revision}' = '2', 'fresh Compliance page uses exact revision');
  reset role;
  set local role authenticated;
  perform public.close_obligation(home, first_deadline, 2, close_doc, close_version);
  reset role;
  set local role service_role;
  scoped_page := pg_temp.sweep_fact_page(targeted_compliance);
  perform pg_temp.sweep_fact_assert(scoped_page -> 'items' = '[]'::jsonb and scoped_page ->> 'complete' = 'true'
    and position(first_deadline::text in scoped_page::text) = 0, 'completed target adds neither facts nor metadata');
  reset role;

  foreach app_role in array array['anon', 'admin', 'member', 'counsel', 'finance', 'advisor', 'guest', 'outsider'] loop
    persona := gen_random_uuid();
    persona_session := gen_random_uuid();
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (persona, persona::text || '@example.test', now(), false);
    if app_role = 'guest' then
      insert into public.invitations (company_id, email, role, token_hash)
      values (home, persona::text || '@example.test', 'guest', repeat(md5(persona::text), 2));
    elsif app_role in ('admin', 'member', 'counsel', 'finance', 'advisor') then
      insert into public.memberships (company_id, user_id, role, workspace_scopes)
      values (home, persona, app_role, opencharter_private.allowed_workspace_scopes(app_role));
    end if;
    if app_role <> 'anon' then
      insert into auth.sessions (id, user_id) values (persona_session, persona);
    end if;
    sql_role := case when app_role = 'anon' then 'anon' else 'authenticated' end;
    perform set_config('request.jwt.claims', jsonb_build_object(
      'role', sql_role, 'sub', persona, 'session_id', persona_session, 'is_anonymous', false)::text, true);
    execute format('set local role %I', sql_role);
    perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L)', equity),
      '42501', app_role || ' fact access');
    perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_review(%L,1,%L,%L)',
      equity, revision, 'decisions'), '42501', app_role || ' review access');
    reset role;
  end loop;
  perform set_config('request.jwt.claims', actor_claims, true);

  begin
    update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = actor;
    set local role service_role;
    perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L)', equity),
      'P0002', 'suspended enrolled account');
    reset role;
    raise sqlstate 'OC057';
  exception when sqlstate 'OC057' then null;
  end;
  begin
    update public.memberships set updated_at = grant_row.updated_at + interval '1 microsecond'
    where company_id = home and id = grant_row.id;
    set local role service_role;
    perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L)', equity),
      'P0002', 'superseded exact grant');
    reset role;
    raise sqlstate 'OC057';
  exception when sqlstate 'OC057' then null;
  end;
  update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp() - interval '1 second'
  where j.company_id = home and j.id = equity[3];
  set local role service_role;
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L)', equity),
    'P0002', 'stale lease');
  reset role;
  update opencharter_private.agent_run_invocations as i set expires_at = clock_timestamp() - interval '1 second'
  where i.company_id = home and i.id = targeted_equity[5];
  set local role service_role;
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L)', targeted_equity),
    'P0002', 'expired invocation under a live lease');
  reset role;

  set local role authenticated;
  perform public.change_sweep_schedule(home, actor, grant_row.id, grant_row.updated_at, 'compliance',
    'compliance_deadlines', 'pause', 1, null, true);
  perform public.change_sweep_schedule(home, actor, grant_row.id, grant_row.updated_at, 'equity',
    'record_integrity', 'pause', 1, null, true);
  reset role;
  set local role service_role;
  perform pg_temp.sweep_fact_denied(format('select pg_temp.sweep_fact_page(%L)', compliance),
    'P0002', 'inactive enrollment');
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
end;
$$;
