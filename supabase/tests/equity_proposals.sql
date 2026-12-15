create temporary table equity_proposal_test_marker (unused boolean);
select set_config('opencharter.equity_proposal_test', gen_random_uuid()::text, true);

create function pg_temp.proposal_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.equity_proposal_test') || p_label)::uuid;
$$;

create function pg_temp.proposal_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.proposal_denied(p_sql text, p_code text, p_label text, p_message text default null)
returns void language plpgsql as $$
declare
  failure_message text;
  failure_detail text;
begin
  execute p_sql;
  raise exception 'Operation succeeded unexpectedly';
exception when others then
  get stacked diagnostics failure_message = message_text, failure_detail = pg_exception_detail;
  if sqlstate <> p_code or (p_message is not null and (failure_message <> p_message or failure_detail <> '')) then
    raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

insert into auth.users (id, email)
select pg_temp.proposal_id(actor), pg_temp.proposal_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'unscoped', 'counsel', 'finance', 'advisor', 'other-admin', 'guest']) as x(actor);

insert into public.companies (id, name)
select pg_temp.proposal_id(tenant), 'Fictional Equity Proposal Test Company'
from unnest(array['home', 'other']) as x(tenant);

insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
select pg_temp.proposal_id(actor || '-grant'), pg_temp.proposal_id(tenant), pg_temp.proposal_id(actor),
  role, scopes, '2026-01-02T03:04:05.123456Z'
from (values
  ('home', 'admin', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['equity']),
  ('home', 'unscoped', 'member', array['record']),
  ('home', 'counsel', 'counsel', array['equity']),
  ('home', 'finance', 'finance', array['equity']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('other', 'other-admin', 'admin', '{}'::text[])
) as x(tenant, actor, role, scopes);

insert into public.company_keys (company_id, wrapped_key)
select pg_temp.proposal_id(tenant),
  jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
from unnest(array['home', 'other']) as x(tenant);

insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.proposal_id(tenant), pg_temp.proposal_id(doc), 'Fictional evidence', 'equity',
  scope, privileged, pg_temp.proposal_id(actor)
from (values
  ('home', 'instrument', 'equity', false, 'admin'),
  ('home', 'consent', 'equity', false, 'admin'),
  ('home', 'private', 'legal', true, 'admin'),
  ('home', 'wrong-scope', 'record', false, 'admin'),
  ('other', 'foreign', 'equity', false, 'other-admin')
) as x(tenant, doc, scope, privileged, actor);

insert into public.document_versions (
  company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by
)
select company_id, id, pg_temp.proposal_id(doc || '-' || version), version, 'application/pdf', 1, repeat('0', 64),
  jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', 'AA'), created_by
from public.documents
join unnest(array['instrument', 'consent', 'private', 'wrong-scope', 'foreign']) as x(doc)
  on id = pg_temp.proposal_id(doc)
cross join generate_series(1, 2) as v(version);

create function pg_temp.proposal_foundation()
returns jsonb language sql immutable as $$
  select '[
    {"id":"issuer","object_type":"ISSUER","legal_name":"Fictional Issuer","formation_date":"2025-12-01",
      "country_of_formation":"US","initial_shares_authorized":"10000000000000000"},
    {"id":"synthetic-class","object_type":"STOCK_CLASS","name":"Fictional Common Stock","class_type":"COMMON",
      "default_id_prefix":"CS-","initial_shares_authorized":"10000000000000000","votes_per_share":"1","seniority":"1"},
    {"id":"synthetic-holder","object_type":"STAKEHOLDER","name":{"legal_name":"Fictional Holder"},
      "stakeholder_type":"INSTITUTION"}
  ]'::jsonb;
$$;

create function pg_temp.proposal_issuance()
returns jsonb language sql immutable as $$
  select '{"id":" synthetic-β ","object_type":"TX_STOCK_ISSUANCE","security_id":"synthetic-security",
    "custom_id":"synthetic-id","stock_class_id":"synthetic-class","stakeholder_id":"synthetic-holder",
    "date":"2026-01-01","quantity":"9007199254740993","share_price":{"amount":"0.0000000100","currency":"USD"},
    "stock_legend_ids":[],"security_law_exemptions":[]}'::jsonb;
$$;

create function pg_temp.proposal_objects()
returns jsonb language sql immutable as $$
  select pg_temp.proposal_foundation() || jsonb_build_array(pg_temp.proposal_issuance());
$$;

create function pg_temp.proposal_evidence(p_doc text, p_version integer, p_kind text default 'instrument')
returns jsonb language sql stable as $$
  select jsonb_build_object('transaction_id', ' synthetic-β ', 'kind', p_kind,
    'document_id', pg_temp.proposal_id(p_doc), 'document_version_id', pg_temp.proposal_id(p_doc || '-' || p_version));
$$;

create function pg_temp.proposal_context()
returns jsonb language sql immutable as $$
  select jsonb_build_object('ocf_version', '1.2.1', 'issuer_id', 'issuer', 'as_of', '2026-01-01',
    'generated_at', '2026-01-03T04:05:06.0010+02:00', 'package_sha256', repeat('a', 64),
    'comments', jsonb_build_array('Private fictional comment'));
$$;

-- The tests resolve the fixture grant as owner and submit with the worker role, without a user JWT.
create function pg_temp.propose_equity(
  p_submission text, p_actor text default 'member', p_tenant text default 'home',
  p_intent text default 'post_native', p_revision bigint default 0, p_objects jsonb default pg_temp.proposal_objects(),
  p_evidence jsonb default '[]', p_context jsonb default null,
  p_grant uuid default null, p_version timestamptz default null
)
returns jsonb language plpgsql as $$
declare
  receipt jsonb;
  grant_id uuid;
  grant_version timestamptz;
begin
  select id, updated_at into grant_id, grant_version from public.memberships
    where user_id = pg_temp.proposal_id(p_actor) and company_id = pg_temp.proposal_id(p_tenant);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
  set local role service_role;
  receipt := public.record_equity_proposal(pg_temp.proposal_id(p_tenant), pg_temp.proposal_id(p_actor),
    coalesce(p_grant, grant_id, pg_temp.proposal_id(p_actor || '-grant')),
    coalesce(p_version, grant_version, '2026-01-02T03:04:05.123456Z'), pg_temp.proposal_id(p_submission),
    p_intent, p_revision, p_objects, p_evidence, p_context);
  reset role;
  return receipt;
end;
$$;

do $$
declare
  actor text;
  db_role text;
  role_cases text[][] := array[
    ['authenticated', 'admin'], ['authenticated', 'member'], ['authenticated', 'unscoped'],
    ['authenticated', 'counsel'], ['authenticated', 'finance'], ['authenticated', 'advisor'],
    ['authenticated', 'guest'], ['authenticated', 'other-admin'], ['anon', 'guest'], ['service_role', 'admin']
  ];
  role_case text[];
begin
  foreach role_case slice 1 in array role_cases loop
    db_role := role_case[1];
    actor := role_case[2];
    perform set_config('request.jwt.claim.sub', pg_temp.proposal_id(actor)::text, true);
    execute format('set local role %I', db_role);
    perform pg_temp.proposal_denied('select * from public.equity_proposals', '42501', 'select: ' || actor);
    perform pg_temp.proposal_denied('insert into public.equity_proposals default values', '42501', 'insert: ' || actor);
    perform pg_temp.proposal_denied('update public.equity_proposals set id = id', '42501', 'update: ' || actor);
    perform pg_temp.proposal_denied('delete from public.equity_proposals', '42501', 'delete: ' || actor);
    perform pg_temp.proposal_denied('truncate public.equity_proposals', '42501', 'truncate: ' || actor);

    perform pg_temp.proposal_denied('select public.record_equity_proposal(null,null,null,null,null,null,null,null,null,null)',
      case when db_role = 'service_role' then '22023' else '42501' end, 'RPC grant: ' || actor);
    reset role;
  end loop;
  perform pg_temp.proposal_assert(
    (select relrowsecurity from pg_class where oid = 'public.equity_proposals'::regclass)
    and (select count(distinct polcmd) = 4
      and bool_and(case polcmd when 'a' then polqual is null else pg_get_expr(polqual, polrelid) = 'false' end)
      and bool_and(case when polcmd in ('a', 'w') then pg_get_expr(polwithcheck, polrelid) = 'false'
        else polwithcheck is null end)
      from pg_policy where polrelid = 'public.equity_proposals'::regclass)
    and not exists (select 1 from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'opencharter_private' and p.proname in (
        'equity_review_sha256', 'equity_proposal_grant_matches', 'check_equity_proposal_input',
        'lock_active_equity_account'
      ) and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
        or has_function_privilege('service_role', p.oid, 'execute'))),
    'all four operations have RLS policies and private functions are closed');
end;
$$;

do $$
declare
  batch jsonb := pg_temp.proposal_objects();
  links jsonb := jsonb_build_array(pg_temp.proposal_evidence('instrument', 1), pg_temp.proposal_evidence('consent', 1, 'consent'));
  context jsonb := pg_temp.proposal_context();
  receipt jsonb;
  imported jsonb;
  foreign_receipt jsonb;
  r public.equity_proposals;
  actor text;
  bad jsonb;
  account_state record;
begin
  foreach actor in array array['unscoped', 'counsel', 'finance', 'advisor', 'other-admin', 'guest', 'unknown'] loop
    perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''denied'', %L)', actor),
      '42501', 'invalid proposer: ' || actor);
  end loop;
  perform pg_temp.proposal_denied('select pg_temp.propose_equity(''denied'', p_grant => pg_temp.proposal_id(''admin-grant''))',
    '42501', 'another actor grant');
  perform pg_temp.proposal_denied('select pg_temp.propose_equity(''denied'', p_version => ''2026-01-02T03:04:05.123Z'')',
    '42501', 'inexact grant version');
  perform pg_temp.proposal_denied('select pg_temp.propose_equity(''denied'', p_revision => 1)',
    'P0002', 'empty ledger at zero');

  for account_state in select * from (values
    ('active ban', clock_timestamp() + interval '1 day', null::timestamptz, false),
    ('soft deletion', null, clock_timestamp(), false),
    ('anonymous account', null, null, true)
  ) as states(label, banned_until, deleted_at, is_anonymous) loop
    update auth.users set banned_until = account_state.banned_until,
      deleted_at = account_state.deleted_at, is_anonymous = account_state.is_anonymous
    where id = pg_temp.proposal_id('member');
    perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''shared'', p_evidence => %L)', links),
      '42501', account_state.label, 'Equity proposal authority unavailable');
  end loop;
  perform pg_temp.proposal_assert(
    not exists (select 1 from public.equity_proposals where company_id = pg_temp.proposal_id('home'))
    and not exists (select 1 from public.events
      where company_id = pg_temp.proposal_id('home') and kind = 'equity.proposal.submitted')
    and not exists (select 1 from public.audit_log
      where company_id = pg_temp.proposal_id('home') and action = 'equity.proposal.submitted'),
    'inactive proposer wrote no proposal, event or audit');
  update auth.users set is_anonymous = false, banned_until = clock_timestamp() - interval '1 second'
    where id = pg_temp.proposal_id('member');

  receipt := pg_temp.propose_equity('shared', p_evidence => links);
  imported := pg_temp.propose_equity('import', 'admin', p_intent => 'import_ocf', p_evidence => links, p_context => context);
  foreign_receipt := pg_temp.propose_equity('shared', 'other-admin', 'other', 'import_ocf',
    p_context => context - 'comments');
  select * into strict r from public.equity_proposals
    where company_id = pg_temp.proposal_id('home') and id = (receipt ->> 'request_id')::uuid;

  perform pg_temp.proposal_assert(r.objects = batch and r.evidence = links and r.source = 'native' and r.batch_size = 4
    and r.objects #>> '{3,share_price,amount}' = '0.0000000100'
    and r.proposer_membership_id = pg_temp.proposal_id('member-grant')
    and r.proposer_membership_updated_at = '2026-01-02T03:04:05.123456Z'::timestamptz
    and r.batch_sha256 = opencharter_private.equity_batch_sha256(r.company_id, 'post_native', 0, batch)
    and r.review_sha256 = sha256(convert_to(jsonb_build_array(
      'opencharter.equity.review.v1', r.id, r.submission_id, r.proposed_by, r.proposer_membership_id,
      extract(epoch from r.proposer_membership_updated_at), extract(epoch from r.proposed_at),
      encode(r.batch_sha256, 'hex'), links, null
    )::text, 'UTF8'))
    and receipt ->> 'review_sha256' = encode(r.review_sha256, 'hex')
    and receipt ->> 'batch_sha256' = encode(r.batch_sha256, 'hex')
    and receipt -> 'expected_revision' = '"0"'::jsonb
    and receipt ->> 'membership_updated_at' = '2026-01-02T03:04:05.123456+00:00',
    'native proposal and receipt bind exact stored fields and ordered T06 digest');

  perform pg_temp.proposal_assert(
    (select source = 'external' and objects = batch and import_context = context and evidence = links
      from public.equity_proposals
      where company_id = r.company_id and id = (imported ->> 'request_id')::uuid)
    and foreign_receipt ->> 'request_id' <> receipt ->> 'request_id'
    and foreign_receipt ->> 'submission_id' = receipt ->> 'submission_id',
    'import source and exact context survive, submission identity is tenant-local');

  perform set_config('TimeZone', 'America/New_York', true);
  perform pg_temp.proposal_assert(pg_temp.propose_equity('shared', p_evidence => links) = receipt,
    'safe retry preserves original request, digest and timestamp across time zones');
  perform set_config('TimeZone', 'UTC', true);

  perform pg_temp.proposal_denied(format(
    'select pg_temp.propose_equity(''shared'', p_objects => %L, p_evidence => %L)',
    jsonb_build_array(batch -> 0, batch -> 2, batch -> 1, batch -> 3), links), '23505', 'changed object order');
  perform pg_temp.proposal_denied(format(
    'select pg_temp.propose_equity(''shared'', p_objects => %L, p_evidence => %L)',
    jsonb_set(batch, '{3,share_price,amount}', '"0.00000001"'), links), '23505', 'changed exact decimal spelling');
  perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''shared'', ''admin'', p_evidence => %L)', links),
    '23505', 'changed proposer and grant');
  perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''shared'', p_evidence => %L)',
    jsonb_build_array(pg_temp.proposal_evidence('instrument', 2), links -> 1)), '23505', 'changed exact version');
  perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''shared'', p_evidence => %L)',
    jsonb_build_array(links -> 1, links -> 0)), '23505', 'changed evidence order');
  perform pg_temp.proposal_denied(format(
    'select pg_temp.propose_equity(''shared'', p_intent => ''import_ocf'', p_evidence => %L, p_context => %L)',
    links, context), '23505', 'changed operation');

  for bad in
    select value from jsonb_array_elements(jsonb_build_array(
      context - 'as_of', context - 'generated_at', context - 'ocf_version', context || '{"issuer_id":"other"}',
      context || '{"comments":[null]}', context || '{"generated_at":"today"}', context || '{"unexpected":true}',
      context || jsonb_build_object('comments', jsonb_build_array(repeat('a', 65536)))
    )) loop
    perform pg_temp.proposal_denied(format(
      'select pg_temp.propose_equity(''bad'', p_intent => ''import_ocf'', p_context => %L)', bad),
      '22023', 'malformed or oversized import context');
  end loop;
  for bad in
    select value from jsonb_array_elements(jsonb_build_array(
      context || jsonb_build_object('package_sha256', repeat('b', 64)),
      context || '{"as_of":"2026-01-02"}', context || '{"comments":[]}', context - 'comments',
      context || '{"generated_at":"2026-01-03T02:05:06.001Z"}'
    )) loop
    perform pg_temp.proposal_denied(format(
      'select pg_temp.propose_equity(''import'', ''admin'', p_intent => ''import_ocf'', p_context => %L, p_evidence => %L)',
      bad, links), '23505', 'changed exact import context');
  end loop;
  perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''bad'', p_context => %L)', context),
    '22023', 'native operation with import context');
  perform pg_temp.proposal_denied('select pg_temp.propose_equity(''bad'', p_intent => ''import_ocf'')',
    '22023', 'import without context');

  for bad in
    select value from jsonb_array_elements(jsonb_build_array(
      null, 'null'::jsonb, '{}'::jsonb, '[]'::jsonb, '[null]'::jsonb, '[{}]'::jsonb,
      '[{"id":true,"object_type":"ISSUER"}]'::jsonb,
      jsonb_build_array(batch -> 0, batch -> 0)
    )) loop
    perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''bad'', p_objects => %L)', bad),
      '22023', 'malformed or duplicate objects');
  end loop;
  perform pg_temp.proposal_denied(
    $q$select pg_temp.propose_equity('bad', p_objects => (select jsonb_agg('{}'::jsonb) from generate_series(1,4097)))$q$,
    '22023', 'too many objects');
  perform pg_temp.proposal_denied(
    $q$select pg_temp.propose_equity('bad', p_objects => jsonb_build_array(jsonb_build_object('comments', repeat('a',8388608))))$q$,
    '22023', 'oversized objects');
  perform pg_temp.proposal_denied(
    $q$select pg_temp.propose_equity('bad', p_evidence => (select jsonb_agg('{}'::jsonb) from generate_series(1,8193)))$q$,
    '22023', 'too many evidence links');
  perform pg_temp.proposal_denied(
    $q$select pg_temp.propose_equity('bad', p_evidence => jsonb_build_array(jsonb_build_object('data', repeat('a',2097152))))$q$,
    '22023', 'oversized evidence');

  for bad in
    select value from jsonb_array_elements(jsonb_build_array(
      'null'::jsonb, '{}'::jsonb, '[null]'::jsonb, jsonb_build_array(links -> 0, links -> 0),
      jsonb_build_array(links -> 0 || '{"transaction_id":"issuer"}'),
      jsonb_build_array(links -> 0 || '{"transaction_id":"synthetic-β"}'),
      jsonb_build_array(links -> 0 || '{"kind":"approval"}'),
      jsonb_build_array(links -> 0 || '{"document_id":"malformed"}'),
      jsonb_build_array(pg_temp.proposal_evidence('instrument', 3)),
      jsonb_build_array(links -> 0 || jsonb_build_object('document_version_id', (links -> 1) -> 'document_version_id')),
      jsonb_build_array(pg_temp.proposal_evidence('foreign', 1)),
      jsonb_build_array(pg_temp.proposal_evidence('private', 1)),
      jsonb_build_array(pg_temp.proposal_evidence('wrong-scope', 1))
    )) loop
    perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''bad'', p_evidence => %L)', bad),
      '22023', 'malformed, contradictory or unavailable evidence');
  end loop;

  perform pg_temp.proposal_assert(
    (select count(*) = 2 and bool_and(
      payload = jsonb_build_object('record_type', 'equity_proposal', 'record_id', payload -> 'record_id',
        'after', jsonb_build_object('status', 'submitted'))
    ) from public.events where company_id = r.company_id and kind = 'equity.proposal.submitted')
    and (select count(*) = 1 from public.events where company_id = r.company_id and kind = 'equity.proposal.submitted'
      and payload ->> 'record_id' = r.id::text and created_by = r.proposed_by and created_at = r.proposed_at)
    and (select count(*) = 2 and bool_and(details = '{}'::jsonb and resource_type = 'equity_proposal')
      from public.audit_log where company_id = r.company_id and action = 'equity.proposal.submitted')
    and (select count(*) = 1 from public.audit_log where company_id = r.company_id and action = 'equity.proposal.submitted'
      and resource_id = r.id and created_by = r.proposed_by and created_at = r.proposed_at)
    and not exists (select 1 from public.equity_postings where company_id = r.company_id)
    and not exists (select 1 from public.ocf_objects where company_id = r.company_id),
    'proposal and replay record only scoped history and audit metadata and leave the ledger empty');

  perform pg_temp.proposal_denied('update public.equity_proposals set evidence = evidence', '55000', 'owner update');
  perform pg_temp.proposal_denied('delete from public.equity_proposals', '55000', 'owner delete');
  -- Include dependent tables so PostgreSQL reaches the append-only trigger.
  perform pg_temp.proposal_denied('truncate public.equity_proposals, public.equity_decisions', '55000', 'owner truncate');

  update public.memberships set workspace_scopes = array['equity','record']
    where id = pg_temp.proposal_id('member-grant');
  perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''shared'', p_evidence => %L, p_version => %L)',
    links, r.proposer_membership_updated_at), '42501', 'stale version after scope change');
  perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''shared'', p_evidence => %L)', links),
    '23505', 'new grant version cannot reuse old identity');
  update public.memberships set workspace_scopes = array['equity']
    where id = pg_temp.proposal_id('member-grant');
  perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''shared'', p_evidence => %L, p_version => %L)',
    links, r.proposer_membership_updated_at), '42501', 'restored scope cannot revive stale proposal grant');
  delete from public.memberships where id = pg_temp.proposal_id('member-grant');
  perform pg_temp.proposal_denied('select pg_temp.propose_equity(''revoked'')', '42501', 'grant revocation');
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (r.company_id, r.proposed_by, 'member', array['equity'], r.proposer_membership_updated_at);
  perform pg_temp.proposal_denied(format('select pg_temp.propose_equity(''regranted'', p_grant => %L)',
    r.proposer_membership_id), '42501', 'reinstatement with same timestamp still changes the grant identity');
  perform pg_temp.proposal_assert((select count(*) = 1 from public.equity_proposals
    where company_id = r.company_id and id = r.id and proposer_membership_id = r.proposer_membership_id),
    'original grant persists in history after revocation');
end;
$$;

create function pg_temp.fail_proposal_journal()
returns trigger language plpgsql as $$
begin
  if current_setting('opencharter.proposal_failure', true) = tg_table_name then
    if tg_table_name = 'events' then return null; end if;
    raise exception 'Fictional private details' using detail = 'Fictional private details';
  end if;
  return new;
end;
$$;

create trigger proposal_event_failure before insert on public.events for each row execute function pg_temp.fail_proposal_journal();
create trigger proposal_audit_failure before insert on public.audit_log for each row execute function pg_temp.fail_proposal_journal();

do $$
declare
  home uuid := pg_temp.proposal_id('home');
  admin uuid := pg_temp.proposal_id('admin');
  posting uuid := gen_random_uuid();
  foundation jsonb := pg_temp.proposal_foundation();
  issuance_batch jsonb := jsonb_build_array(pg_temp.proposal_issuance());
  fresh_receipt jsonb;
  journal text;
begin
  foreach journal in array array['events', 'audit_log'] loop
    perform set_config('opencharter.proposal_failure', journal, true);
    perform pg_temp.proposal_denied('select pg_temp.propose_equity(''aborted'', ''admin'')', 'P0001',
      'journal insert failure: ' || journal, 'Equity proposal storage unavailable');
    perform pg_temp.proposal_assert(
      (select count(*) = 2 from public.equity_proposals where company_id = home)
      and (select count(*) = 2 from public.events where company_id = home and kind = 'equity.proposal.submitted')
      and (select count(*) = 2 from public.audit_log where company_id = home and action = 'equity.proposal.submitted'),
      'failed write rolls back proposal, event and audit: ' || journal);
  end loop;
  perform set_config('opencharter.proposal_failure', '', true);
  perform pg_temp.propose_equity('aborted', 'admin');

  -- At revision 1, the issuance can resolve its class and holder from the existing ledger.
  set constraints public.equity_postings_complete deferred;
  insert into public.equity_postings (
    company_id, id, ledger_revision, request_id, approval_id, proposed_by, approved_by, proposed_at,
    approved_at, posted_at, intent, batch_size, batch_sha256
  ) values (home, posting, 1, gen_random_uuid(), gen_random_uuid(), admin, admin, '2026-01-01', '2026-01-02', '2026-01-03',
    'post_native', jsonb_array_length(foundation),
    opencharter_private.equity_batch_sha256(home, 'post_native', 0, foundation));
  insert into public.ocf_objects (
    company_id, posting_id, ledger_revision, source, batch_size, position, object_type, ocf_id, payload
  )
  select home, posting, 1, 'native', jsonb_array_length(foundation), position, payload ->> 'object_type',
    payload ->> 'id', payload
  from jsonb_array_elements(foundation) with ordinality as objects(payload, position);
  set constraints public.equity_postings_complete immediate;

  perform pg_temp.proposal_denied('select pg_temp.propose_equity(''aborted'', ''admin'')', 'P0002', 'stale replay');
  perform pg_temp.proposal_denied('select pg_temp.propose_equity(''stale'', ''admin'')', 'P0002', 'stale new submission');
  perform pg_temp.proposal_denied('select pg_temp.propose_equity(''posted-id'', ''admin'', p_revision => 1)',
    '23505', 'existing ledger object ID');
  fresh_receipt := pg_temp.propose_equity('fresh', 'admin', p_revision => 1, p_objects => issuance_batch);
  perform pg_temp.proposal_assert(
    (select objects = issuance_batch and expected_revision = 1 and batch_size = 1
      and batch_sha256 = opencharter_private.equity_batch_sha256(home, 'post_native', 1, issuance_batch)
      from public.equity_proposals where company_id = home and id = (fresh_receipt ->> 'request_id')::uuid)
    and pg_temp.propose_equity('fresh', 'admin', p_revision => 1, p_objects => issuance_batch) = fresh_receipt,
    'proposal at a nonzero head stores the exact issuance and supports an exact retry');
  perform pg_temp.proposal_assert(
    (select count(*) = 1 and max(ledger_revision) = 1 from public.equity_postings where company_id = home)
    and (select jsonb_agg(payload order by position) = foundation from public.ocf_objects where company_id = home),
    'proposal at a nonzero head leaves existing ledger intact');
end;
$$;

drop trigger proposal_event_failure on public.events;
drop trigger proposal_audit_failure on public.audit_log;
