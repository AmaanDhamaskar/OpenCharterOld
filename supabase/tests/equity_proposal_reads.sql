create temporary table equity_read_test_marker (unused boolean);
select set_config('opencharter.equity_read_test', gen_random_uuid()::text, true);

create function pg_temp.equity_read_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.equity_read_test') || p_label)::uuid;
$$;

create function pg_temp.equity_read_version()
returns timestamptz language sql immutable as $$
  select '2026-02-03T04:05:06.123456Z'::timestamptz;
$$;

create function pg_temp.equity_read_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.equity_read_denied(p_sql text, p_code text, p_label text, p_message text default null)
returns void language plpgsql as $$
declare
  failure_message text;
  failure_detail text;
  failure_hint text;
begin
  execute p_sql;
  raise exception 'Operation succeeded unexpectedly';
exception when others then
  get stacked diagnostics failure_message = message_text, failure_detail = pg_exception_detail, failure_hint = pg_exception_hint;
  if sqlstate <> p_code or (p_message is not null and (
    failure_message <> p_message or failure_detail <> '' or failure_hint <> ''
  )) then
    raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

insert into auth.users (id, email)
select pg_temp.equity_read_id(actor), pg_temp.equity_read_id(actor)::text || '@example.test'
from unnest(array['admin', 'other-admin', 'member', 'unscoped', 'counsel', 'finance', 'advisor', 'unaffiliated'])
  as u(actor);

insert into public.companies (id, name)
select pg_temp.equity_read_id(tenant), 'Fictional Equity Review Company'
from unnest(array['home', 'away']) as u(tenant);

insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
select pg_temp.equity_read_id(tenant || actor || '-grant'), pg_temp.equity_read_id(tenant), pg_temp.equity_read_id(actor),
  role, scopes, pg_temp.equity_read_version()
from (values
  ('home', 'admin', 'admin', '{}'::text[]),
  ('home', 'other-admin', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['equity']),
  ('home', 'unscoped', 'member', array['record']),
  ('home', 'counsel', 'counsel', array['equity']),
  ('home', 'finance', 'finance', array['equity']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('away', 'admin', 'admin', '{}'::text[])
) as m(tenant, actor, role, scopes);

insert into public.company_keys (company_id, wrapped_key)
values (pg_temp.equity_read_id('home'),
  jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));

insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
select pg_temp.equity_read_id('home'), pg_temp.equity_read_id(kind), 'Fictional equity evidence',
  'equity', 'equity', pg_temp.equity_read_id('admin')
from unnest(array['instrument', 'consent']) as d(kind);

insert into public.document_versions (
  company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by
)
select company_id, id, pg_temp.equity_read_id(kind || '-v' || n), n, 'application/pdf', 1, repeat('0', 64),
  jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', 'AA'), created_by
from public.documents join unnest(array['instrument', 'consent']) as d(kind) on id = pg_temp.equity_read_id(kind)
cross join generate_series(1, 2) as v(n)
order by n;

create function pg_temp.equity_read_foundation()
returns jsonb language sql immutable as $$
  select '[
    {"id":"issuer","object_type":"ISSUER","legal_name":"Fictional Issuer","formation_date":"2025-12-01",
      "country_of_formation":"US","initial_shares_authorized":"9007199254740999"},
    {"id":"common","object_type":"STOCK_CLASS","name":"Fictional Common Stock","class_type":"COMMON",
      "default_id_prefix":"CS-","initial_shares_authorized":"9007199254740999","votes_per_share":"1","seniority":"1"},
    {"id":"holder","object_type":"STAKEHOLDER","name":{"legal_name":"Fictional Holder"},
      "stakeholder_type":"INSTITUTION"}
  ]'::jsonb;
$$;

create function pg_temp.equity_read_objects(p_revision bigint)
returns jsonb language sql immutable as $$
  select (case when p_revision = 0 then pg_temp.equity_read_foundation() else '[]'::jsonb end)
    || '[{"id":"issuance","object_type":"TX_STOCK_ISSUANCE","security_id":"security",
      "custom_id":"CS-1","stock_class_id":"common","stakeholder_id":"holder",
      "date":"2026-01-01","quantity":"7","share_price":{"amount":"0.0100000001","currency":"USD"},
      "stock_legend_ids":[],"security_law_exemptions":[]}]'::jsonb;
$$;

create function pg_temp.equity_read_links()
returns jsonb language sql stable as $$
  select jsonb_agg(jsonb_build_object(
    'transaction_id', 'issuance', 'kind', kind,
    'document_id', pg_temp.equity_read_id(kind), 'document_version_id', pg_temp.equity_read_id(kind || '-v1')
  ) order by kind desc) from unnest(array['instrument', 'consent']) as d(kind);
$$;

create function pg_temp.equity_read_import()
returns jsonb language sql immutable as $$
  select jsonb_build_object('ocf_version', '1.2.1', 'issuer_id', 'issuer',
    'package_sha256', repeat('a', 64), 'as_of', '2026-01-01', 'generated_at', '2026-01-02T00:00:00Z',
    'comments', jsonb_build_array('Fictional import context'));
$$;

create function pg_temp.equity_read_submit(
  p_label text, p_tenant text default 'home', p_actor text default 'member',
  p_revision bigint default 0, p_links jsonb default '[]', p_import jsonb default null
)
returns jsonb language plpgsql as $$
declare
  proposer public.memberships;
  receipt jsonb;
begin
  select * into strict proposer from public.memberships
  where company_id = pg_temp.equity_read_id(p_tenant) and user_id = pg_temp.equity_read_id(p_actor);
  set local role service_role;
  receipt := public.record_equity_proposal(proposer.company_id, proposer.user_id, proposer.id, proposer.updated_at,
    pg_temp.equity_read_id(p_label), case when p_import is null then 'post_native' else 'import_ocf' end,
    p_revision, pg_temp.equity_read_objects(p_revision), p_links, p_import);
  reset role;
  return receipt;
end;
$$;

create function pg_temp.equity_read_claims(p_actor text, p_is_anonymous jsonb default 'false')
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', (jsonb_build_object(
    'sub', case when p_actor is not null then pg_temp.equity_read_id(p_actor) end,
    'role', 'authenticated'
  ) || case when p_is_anonymous is null then '{}'::jsonb
    else jsonb_build_object('is_anonymous', p_is_anonymous) end)::text, true);
end;
$$;

create function pg_temp.equity_read_decide(
  p_request jsonb, p_choice text, p_is_anonymous jsonb default 'false'
)
returns jsonb language plpgsql as $$
declare
  receipt jsonb;
begin
  perform pg_temp.equity_read_claims('admin', p_is_anonymous);
  set local role authenticated;
  receipt := public.record_equity_decision((p_request ->> 'company_id')::uuid, (p_request ->> 'request_id')::uuid,
    p_request ->> 'review_sha256', p_choice, pg_temp.equity_read_id('homeadmin-grant'), pg_temp.equity_read_version());
  reset role;
  return receipt;
end;
$$;

-- Test overrides modify just one part of an otherwise exact RPC request.
create function pg_temp.equity_read_pending(p_request jsonb, p_grant uuid default pg_temp.equity_read_id('homeadmin-grant'))
returns jsonb language sql as $$
  select public.read_pending_equity_proposal((p_request ->> 'company_id')::uuid, p_grant, pg_temp.equity_read_version(),
    (p_request ->> 'request_id')::uuid, (p_request ->> 'expected_revision')::bigint, p_request ->> 'review_sha256');
$$;

create function pg_temp.equity_read_status(
  p_request jsonb, p_grant uuid default pg_temp.equity_read_id('homeadmin-grant'),
  p_version timestamptz default pg_temp.equity_read_version()
)
returns jsonb language sql as $$
  select public.read_equity_decision_status((p_request ->> 'company_id')::uuid, p_grant, p_version,
    (p_request ->> 'request_id')::uuid, (p_request ->> 'expected_revision')::bigint, p_request ->> 'review_sha256');
$$;

create function pg_temp.equity_read_execution(
  p_receipt jsonb, p_version timestamptz default pg_temp.equity_read_version()
)
returns jsonb language sql as $$
  select public.read_approved_equity_proposal((p_receipt ->> 'company_id')::uuid, (p_receipt ->> 'actor_id')::uuid,
    (p_receipt ->> 'membership_id')::uuid, p_version, (p_receipt ->> 'request_id')::uuid,
    (p_receipt ->> 'decision_id')::uuid, (p_receipt ->> 'expected_revision')::bigint, p_receipt ->> 'review_sha256');
$$;

do $$
declare
  actor text;
  role_case text;
  relation_case text;
  home uuid := pg_temp.equity_read_id('home');
  grant_version timestamptz := pg_temp.equity_read_version();
begin
  foreach role_case in array array['anon', 'authenticated', 'service_role'] loop
    perform pg_temp.equity_read_claims('admin');
    execute format('set local role %I', role_case);
    foreach relation_case in array array['equity_proposals', 'equity_decisions', 'equity_postings'] loop
      perform pg_temp.equity_read_denied(format('select * from public.%I', relation_case), '42501', 'private journal select');
      perform pg_temp.equity_read_denied(format('insert into public.%I default values', relation_case),
        '42501', 'private journal insert');
      perform pg_temp.equity_read_denied(format('update public.%I set id = id', relation_case),
        '42501', 'private journal update');
      perform pg_temp.equity_read_denied(format('delete from public.%I', relation_case), '42501', 'private journal delete');
    end loop;
    perform pg_temp.equity_read_assert(
      has_function_privilege('public.read_approved_equity_proposal(uuid,uuid,uuid,timestamptz,uuid,uuid,bigint,text)',
        'EXECUTE') = (role_case = 'service_role'),
      'only service_role can execute the worker read RPC');
    if role_case <> 'authenticated' then
      perform pg_temp.equity_read_denied('select public.list_pending_equity_proposals(null,null,null,null)',
        '42501', 'admin list execute denied');
      perform pg_temp.equity_read_denied('select public.read_pending_equity_proposal(null,null,null,null,null,null)',
        '42501', 'admin detail execute denied');
      perform pg_temp.equity_read_denied('select public.read_equity_decision_status(null,null,null,null,null,null)',
        '42501', 'decision recovery execute denied');
    end if;
    perform pg_temp.equity_read_denied('select opencharter_private.equity_read_head(null)',
      '42501', 'private helper execute denied');
    perform pg_temp.equity_read_denied('select opencharter_private.equity_review_actor()',
      '42501', 'private session actor execute denied');
    reset role;
  end loop;

  foreach actor in array array['member', 'unscoped', 'counsel', 'finance', 'advisor', 'unaffiliated', null] loop
    perform pg_temp.equity_read_claims(actor);
    set local role authenticated;
    perform pg_temp.equity_read_denied(format('select public.list_pending_equity_proposals(%L,%L,%L,0)',
      home, pg_temp.equity_read_id('home' || coalesce(actor, 'guest') || '-grant'), grant_version),
      '42501', 'only current admin may list proposals', 'Equity read authority unavailable');
    perform pg_temp.equity_read_denied(format('select public.read_pending_equity_proposal(%L,%L,%L,%L,0,%L)',
      home, pg_temp.equity_read_id('home' || coalesce(actor, 'guest') || '-grant'), grant_version, gen_random_uuid(), repeat('a',64)),
      '42501', 'only current admin may read proposals', 'Equity read authority unavailable');
    perform pg_temp.equity_read_denied(format('select public.read_equity_decision_status(%L,%L,%L,%L,0,%L)',
      home, pg_temp.equity_read_id('home' || coalesce(actor, 'guest') || '-grant'), grant_version, gen_random_uuid(), repeat('a',64)),
      '42501', 'only current admin may recover a decision', 'Equity read authority unavailable');
    reset role;
  end loop;

end;
$$;

do $$
declare
  home uuid := pg_temp.equity_read_id('home');
  away uuid := pg_temp.equity_read_id('away');
  admin uuid := pg_temp.equity_read_id('admin');
  admin_grant uuid := pg_temp.equity_read_id('homeadmin-grant');
  away_grant uuid := pg_temp.equity_read_id('awayadmin-grant');
  other_grant uuid := pg_temp.equity_read_id('homeother-admin-grant');
  member_grant uuid := pg_temp.equity_read_id('homemember-grant');
  grant_version timestamptz := pg_temp.equity_read_version();
  approve_target jsonb := pg_temp.equity_read_submit('native', p_links => pg_temp.equity_read_links());
  reject_target jsonb := pg_temp.equity_read_submit('reject', p_import => pg_temp.equity_read_import());
  imported jsonb := pg_temp.equity_read_submit('import', p_import => pg_temp.equity_read_import());
  foreign_target jsonb := pg_temp.equity_read_submit('native', 'away', 'admin');
  approval jsonb;
  rejected jsonb;
  import_approval jsonb;
  first_page jsonb;
  last_page jsonb;
  detail jsonb;
  worker_result jsonb;
  changed jsonb;
  initial_audit_count bigint;
  initial_event_count bigint;
  invalid_flag jsonb;
  account_state record;
  invalid_flags constant jsonb[] := array['true', '"false"', '"true"', '0', '[]', '{}', 'null']::jsonb[];
begin
  perform pg_temp.equity_read_claims('admin');
  set local role authenticated;
  first_page := public.list_pending_equity_proposals(home, admin_grant, grant_version, 0, 2);
  last_page := public.list_pending_equity_proposals(home, admin_grant, grant_version, 0, 2,
    (first_page #>> '{items,1,proposed_at}')::timestamptz, (first_page #>> '{items,1,request_id}')::uuid);
  perform pg_temp.equity_read_assert(
    first_page -> 'item_count' = '2'::jsonb and first_page -> 'has_more' = 'true'::jsonb
    and first_page ->> 'company_id' = home::text and first_page ->> 'actor_id' = admin::text
    and first_page ->> 'membership_id' = admin_grant::text
    and first_page ->> 'membership_updated_at' = '2026-02-03T04:05:06.123456+00:00'
    and first_page ->> 'expected_revision' = '0'
    and last_page -> 'item_count' = '1'::jsonb and last_page -> 'has_more' = 'false'::jsonb
    and jsonb_array_length(first_page -> 'items') = 2 and jsonb_array_length(last_page -> 'items') = 1
    and (select count(distinct x ->> 'request_id') = 3 from jsonb_array_elements(
      (first_page -> 'items') || (last_page -> 'items')) as a(x)),
    'bounded pages include all eligible requests once and preserve full reviewer membership version');
  perform pg_temp.equity_read_assert(
    not exists (
      select 1 from jsonb_array_elements((first_page -> 'items') || (last_page -> 'items')) a(item)
      where item ->> 'company_id' <> home::text or item ->> 'proposed_by' <> pg_temp.equity_read_id('member')::text
        or item ->> 'proposer_membership_id' <> member_grant::text or item ?| array['objects', 'evidence', 'import_context']
    ),
    'list exposes bounded summaries scoped to the company');
  perform pg_temp.equity_read_assert(
    public.list_pending_equity_proposals(away, away_grant, grant_version, 0) #>> '{items,0,request_id}'
      = foreign_target ->> 'request_id',
    'same admin must select the other company using its distinct grant');

  detail := pg_temp.equity_read_pending(approve_target);
  perform pg_temp.equity_read_assert(
    detail -> 'objects' = pg_temp.equity_read_objects(0) and detail -> 'batch_size' = '4'::jsonb
    and detail -> 'evidence' = pg_temp.equity_read_links() and detail -> 'evidence_count' = '2'::jsonb
    and detail -> 'import_context' = 'null'::jsonb
    and detail ->> 'source' = 'native' and detail ->> 'intent' = 'post_native'
    and detail ->> 'review_sha256' = approve_target ->> 'review_sha256'
    and detail ->> 'batch_sha256' = approve_target ->> 'batch_sha256'
    and detail ->> 'request_id' = approve_target ->> 'request_id' and detail ->> 'actor_id' = admin::text
    and detail ->> 'membership_id' = admin_grant::text and detail ->> 'expected_revision' = '0'
    and detail ->> 'membership_updated_at' = '2026-02-03T04:05:06.123456+00:00'
    and detail ->> 'proposer_membership_updated_at' = '2026-02-03T04:05:06.123456+00:00',
    'detail preserves exact OCF, old evidence versions, identities, digests and decimals in a single result');
  detail := pg_temp.equity_read_pending(imported);
  perform pg_temp.equity_read_assert(
    detail -> 'import_context' = pg_temp.equity_read_import() and detail ->> 'source' = 'external'
    and detail ->> 'intent' = 'import_ocf' and detail -> 'objects' = pg_temp.equity_read_objects(0)
    and detail -> 'evidence' = '[]'::jsonb and detail -> 'evidence_count' = '0'::jsonb,
    'import details preserve context and an explicit empty evidence list');

  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L)', approve_target),
    'P0002', 'no receipt for a pending request', 'Equity decision status unavailable');
  foreach changed in array array[
    approve_target || jsonb_build_object('request_id', gen_random_uuid()),
    approve_target || jsonb_build_object('request_id', foreign_target -> 'request_id'),
    approve_target || jsonb_build_object('review_sha256', reject_target -> 'review_sha256'),
    approve_target || jsonb_build_object('expected_revision', '1')
  ] loop
    perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_pending(%L)', changed),
      'P0002', 'wrong detail identifier, digest or revision', 'Equity review unavailable');
  end loop;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_pending(%L,%L)',
    approve_target || jsonb_build_object('company_id', away), away_grant),
    'P0002', 'correct away grant cannot read a home proposal', 'Equity review unavailable');
  perform pg_temp.equity_read_denied(format('select public.list_pending_equity_proposals(%L,%L,%L,0)',
    away, admin_grant, grant_version),
    '42501', 'home grant cannot authorize an away read', 'Equity read authority unavailable');
  perform pg_temp.equity_read_denied(format('select public.list_pending_equity_proposals(%L,%L,%L,0)',
    home, admin_grant, grant_version + interval '1 microsecond'),
    '42501', 'list checks the full timestamp including microseconds', 'Equity read authority unavailable');
  perform pg_temp.equity_read_denied(format('select public.list_pending_equity_proposals(%L,%L,%L,0,51)',
    home, admin_grant, grant_version),
    '22023', 'page cap cannot be increased', 'Invalid Equity read');
  perform pg_temp.equity_read_denied(format('select public.list_pending_equity_proposals(%L,%L,%L,0,2,%L)',
    home, admin_grant, grant_version, grant_version),
    '22023', 'cursor requires both components', 'Invalid Equity read');
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_pending(%L)',
    approve_target || jsonb_build_object('review_sha256', repeat('A',64))),
    '22023', 'digest must have canonical syntax', 'Invalid Equity read');
  reset role;

  perform pg_temp.equity_read_claims('admin', null);
  set local role authenticated;
  perform pg_temp.equity_read_assert(
    public.list_pending_equity_proposals(home, admin_grant, grant_version, 0, 2) = first_page
    and pg_temp.equity_read_pending(imported) = detail, 'legacy sessions get the same pending list and exact proposal');
  reset role;

  select count(*) into initial_audit_count from public.audit_log where company_id = home;
  select count(*) into initial_event_count from public.events where company_id = home;
  foreach invalid_flag in array invalid_flags loop
    perform pg_temp.equity_read_claims('admin', invalid_flag);
    set local role authenticated;
    perform pg_temp.equity_read_denied(format('select public.list_pending_equity_proposals(%L,%L,%L,0)',
      home, admin_grant, grant_version), '42501', 'list denies flag ' || invalid_flag::text,
      'Equity read authority unavailable');
    perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_pending(%L)', approve_target),
      '42501', 'exact pending read denies flag ' || invalid_flag::text, 'Equity read authority unavailable');
    reset role;
    perform pg_temp.equity_read_denied(
      format('select pg_temp.equity_read_decide(%L, %L, %L)', approve_target, 'approve', invalid_flag),
      '42501', 'decision denies flag ' || invalid_flag::text, 'Equity decision authority unavailable');
  end loop;
  perform pg_temp.equity_read_assert(
    initial_audit_count = (select count(*) from public.audit_log where company_id = home)
    and initial_event_count = (select count(*) from public.events where company_id = home)
    and not exists (select 1 from public.equity_decisions where company_id = home),
    'denied reads and decisions leave no decision, event or audit');

  approval := pg_temp.equity_read_decide(approve_target, 'approve');
  rejected := pg_temp.equity_read_decide(reject_target, 'reject', null);

  perform pg_temp.equity_read_claims('admin', null);
  for account_state in select * from (values
    ('active ban', statement_timestamp() + interval '1 day', null::timestamptz, false, false),
    ('expired ban', statement_timestamp() - interval '1 day', null::timestamptz, false, true),
    ('soft deletion', null, statement_timestamp(), false, false),
    ('restored account', null, null, false, true),
    ('anonymous Auth user', null, null, true, false)
  ) as states(label, banned_until, deleted_at, is_anonymous, allowed) loop
    update auth.users set banned_until = account_state.banned_until, deleted_at = account_state.deleted_at,
      is_anonymous = account_state.is_anonymous where id = admin;
    set local role authenticated;
    if account_state.allowed then
      perform pg_temp.equity_read_assert(
        public.list_pending_equity_proposals(home, admin_grant, grant_version, 0) -> 'item_count' = '1'::jsonb
        and pg_temp.equity_read_pending(imported) = detail and pg_temp.equity_read_status(approve_target) = approval,
        'legacy admin can list, read and recover after ' || account_state.label);
    else
      perform pg_temp.equity_read_denied(format('select public.list_pending_equity_proposals(%L,%L,%L,0)',
        home, admin_grant, grant_version), '42501', 'list denies ' || account_state.label);
      perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_pending(%L)', imported),
        '42501', 'pending detail denies ' || account_state.label);
      perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L)', approve_target),
        '42501', 'decision receipt denies ' || account_state.label);
    end if;
    reset role;
  end loop;
  update auth.users set is_anonymous = false where id = admin;

  select count(*) into initial_audit_count from public.audit_log where company_id = home;
  select count(*) into initial_event_count from public.events where company_id = home;

  foreach invalid_flag in array invalid_flags loop
    perform pg_temp.equity_read_claims('admin', invalid_flag);
    set local role authenticated;
    perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L)', approve_target),
      '42501', 'recovery denies flag ' || invalid_flag::text, 'Equity read authority unavailable');
    reset role;
  end loop;
  perform pg_temp.equity_read_claims('admin', null);
  set local role authenticated;
  perform pg_temp.equity_read_assert(pg_temp.equity_read_status(reject_target) = rejected,
    'legacy session recovers the exact rejection receipt');
  reset role;

  perform pg_temp.equity_read_claims('admin');
  set local role authenticated;
  perform pg_temp.equity_read_assert(
    pg_temp.equity_read_status(approve_target) = approval and pg_temp.equity_read_status(reject_target) = rejected,
    'the original reviewer recovers the exact approval or rejection receipt');
  foreach changed in array array[
    approve_target || jsonb_build_object('request_id', gen_random_uuid()),
    approve_target || jsonb_build_object('review_sha256', reject_target -> 'review_sha256'),
    approve_target || jsonb_build_object('expected_revision', '1')
  ] loop
    perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L)', changed),
      'P0002', 'recovery requires the original request, digest and revision', 'Equity decision status unavailable');
  end loop;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L,%L)',
    approve_target || jsonb_build_object('company_id', away), away_grant),
    'P0002', 'recovery is company scoped', 'Equity decision status unavailable');
  perform pg_temp.equity_read_assert(
    public.list_pending_equity_proposals(home, admin_grant, grant_version, 0) #>> '{items,0,request_id}'
      = imported ->> 'request_id' and public.list_pending_equity_proposals(home, admin_grant, grant_version, 0)
      -> 'item_count' = '1'::jsonb,
    'decision removes both approvals and rejections from the pending list');
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_pending(%L)', approve_target),
    'P0002', 'approved proposal is no longer a pending review', 'Equity review unavailable');
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_pending(%L)', reject_target),
    'P0002', 'rejected proposal is no longer a pending review', 'Equity review unavailable');
  reset role;

  perform pg_temp.equity_read_claims('other-admin');
  set local role authenticated;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L,%L)', approve_target, other_grant),
    'P0002', 'a different current admin cannot recover the recorded decision', 'Equity decision status unavailable');
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L)', approve_target),
    '42501', 'different admin cannot borrow the original reviewer grant', 'Equity read authority unavailable');
  reset role;

  import_approval := pg_temp.equity_read_decide(imported, 'approve');
  set local role service_role;
  worker_result := pg_temp.equity_read_execution(approval);
  perform pg_temp.equity_read_assert(
    worker_result -> 'approval' = approval and worker_result -> 'objects' = pg_temp.equity_read_objects(0)
    and worker_result -> 'batch_size' = '4'::jsonb and worker_result -> 'evidence' = pg_temp.equity_read_links()
    and worker_result -> 'evidence_count' = '2'::jsonb and worker_result ->> 'source' = 'native'
    and worker_result ->> 'proposer_membership_updated_at' = '2026-02-03T04:05:06.123456+00:00'
    and worker_result ->> 'proposer_membership_id' = member_grant::text
    and worker_result ->> 'company_id' = home::text and worker_result ->> 'expected_revision' = '0'
    and worker_result ->> 'batch_sha256' = approve_target ->> 'batch_sha256'
    and worker_result ->> 'review_sha256' = approve_target ->> 'review_sha256',
    'worker reads complete ordered approved input and both grant versions');
  worker_result := pg_temp.equity_read_execution(import_approval);
  perform pg_temp.equity_read_assert(
    worker_result -> 'approval' = import_approval and worker_result ->> 'source' = 'external'
    and worker_result -> 'import_context' = pg_temp.equity_read_import()
    and worker_result -> 'objects' = pg_temp.equity_read_objects(0),
    'worker receives complete approved external batch and exact import context');
  foreach changed in array array[
    rejected,
    approval || jsonb_build_object('decision_id', rejected -> 'decision_id'),
    approval || jsonb_build_object('request_id', imported -> 'request_id'),
    approval || jsonb_build_object('review_sha256', reject_target -> 'review_sha256'),
    approval || jsonb_build_object('expected_revision', '1'),
    approval || jsonb_build_object('company_id', away, 'membership_id', away_grant),
    approval || jsonb_build_object('actor_id', pg_temp.equity_read_id('other-admin'), 'membership_id', other_grant)
  ] loop
    perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_execution(%L)', changed),
      'P0002', 'worker input rejects substitution and rejection', 'Equity execution input unavailable');
  end loop;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_execution(%L,%L)', approval,
    grant_version + interval '1 microsecond'),
    '42501', 'worker input checks the full current decider grant timestamp', 'Equity read authority unavailable');
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_execution(%L)',
    approval || jsonb_build_object('actor_id', pg_temp.equity_read_id('member'), 'membership_id', member_grant)),
    '42501', 'worker cannot use a scoped member as admin', 'Equity read authority unavailable');
  reset role;

  perform pg_temp.equity_read_assert(
    initial_audit_count + 1 = (select count(*) from public.audit_log where company_id = home)
    and initial_event_count + 1 = (select count(*) from public.events where company_id = home)
    and (select count(*) = 3 from public.equity_decisions where company_id = home)
    and not exists (select 1 from public.equity_postings where company_id = home),
    'reads leave decisions, audit and ledger unchanged');
end;
$$;

do $$
declare
  home uuid := pg_temp.equity_read_id('home');
  admin_grant uuid := pg_temp.equity_read_id('homeadmin-grant');
  member_grant uuid := pg_temp.equity_read_id('homemember-grant');
  member_user uuid := pg_temp.equity_read_id('member');
  grant_version timestamptz := pg_temp.equity_read_version();
  pending jsonb := pg_temp.equity_read_submit('pending-proposer-grant');
  decided jsonb := pg_temp.equity_read_submit('decided-proposer-grant');
  receipt jsonb := pg_temp.equity_read_decide(decided, 'approve');
  incomplete public.equity_proposals;
  incomplete_link jsonb := jsonb_set(pg_temp.equity_read_links(), '{1,document_version_id}', to_jsonb(gen_random_uuid()));
  incomplete_receipt jsonb;
begin
  -- Construct one incomplete journal fixture at the storage boundary. Normal
  -- submission rejects absent evidence before writing any journal row.
  select p.* into strict incomplete from public.equity_proposals as p
    where company_id = home and id = (pending ->> 'request_id')::uuid;
  incomplete.id := gen_random_uuid();
  incomplete.submission_id := gen_random_uuid();
  incomplete.evidence := incomplete_link;
  incomplete.review_sha256 := opencharter_private.equity_review_sha256(
    incomplete.id, incomplete.submission_id, incomplete.proposed_by, incomplete.proposer_membership_id,
    incomplete.proposer_membership_updated_at, incomplete.proposed_at, incomplete.batch_sha256, incomplete.evidence, null
  );
  insert into public.equity_proposals (
    company_id, id, submission_id, proposed_by, proposer_membership_id, proposer_membership_updated_at,
    proposed_at, intent, expected_revision, objects, evidence, batch_sha256, review_sha256
  ) values (
    incomplete.company_id, incomplete.id, incomplete.submission_id, incomplete.proposed_by,
    incomplete.proposer_membership_id, incomplete.proposer_membership_updated_at, incomplete.proposed_at,
    incomplete.intent, incomplete.expected_revision, incomplete.objects, incomplete.evidence,
    incomplete.batch_sha256, incomplete.review_sha256
  );
  set local role authenticated;
  perform pg_temp.equity_read_denied(format('select public.read_pending_equity_proposal(%L,%L,%L,%L,0,%L)',
    home, admin_grant, grant_version, incomplete.id, encode(incomplete.review_sha256, 'hex')),
    'P0002', 'no partial detail when an evidence version is unavailable', 'Equity review unavailable');
  perform pg_temp.equity_read_assert(
    not exists (select 1
      from jsonb_array_elements(public.list_pending_equity_proposals(home, admin_grant, grant_version, 0) -> 'items') as x(item)
      where item ->> 'request_id' = incomplete.id::text),
    'list omits incomplete requests');
  reset role;

  incomplete_receipt := pg_temp.equity_read_decide(jsonb_build_object(
    'company_id', incomplete.company_id, 'request_id', incomplete.id, 'review_sha256', encode(incomplete.review_sha256, 'hex')
  ), 'approve');
  set local role service_role;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_execution(%L)', incomplete_receipt),
    'P0002', 'worker refuses an incomplete approved request', 'Equity execution input unavailable');
  reset role;

  update public.memberships set workspace_scopes = array['equity', 'record'] where id = member_grant;
  set local role authenticated;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_pending(%L)', pending),
    'P0002', 'same proposer ID with changed grant version is stale', 'Equity review unavailable');
  reset role;
  delete from public.memberships where id = member_grant;
  set local role service_role;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_execution(%L)', receipt),
    'P0002', 'worker cannot reload an approval from a revoked proposer grant', 'Equity execution input unavailable');
  reset role;
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (home, member_user, 'member', array['equity'], grant_version);
  set local role service_role;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_execution(%L)', receipt),
    'P0002', 'replacement proposer grant with same timestamp does not revive approval', 'Equity execution input unavailable');
  reset role;
  set local role authenticated;
  perform pg_temp.equity_read_assert(
    public.list_pending_equity_proposals(home, admin_grant, grant_version, 0) ->
      'items' = '[]'::jsonb and pg_temp.equity_read_status(decided) = receipt,
    'stale proposals leave the list while the exact historical receipt is recoverable');
  reset role;
end;
$$;

do $$
declare
  home uuid := pg_temp.equity_read_id('home');
  away uuid := pg_temp.equity_read_id('away');
  admin uuid := pg_temp.equity_read_id('admin');
  admin_grant uuid := pg_temp.equity_read_id('homeadmin-grant');
  away_grant uuid := pg_temp.equity_read_id('awayadmin-grant');
  grant_version timestamptz := pg_temp.equity_read_version();
  pending jsonb := pg_temp.equity_read_submit('pending-old-head');
  decided jsonb := pg_temp.equity_read_submit('approve-old-head');
  receipt jsonb := pg_temp.equity_read_decide(decided, 'approve');
  posting uuid := gen_random_uuid();
  foundation jsonb := pg_temp.equity_read_foundation();
  fresh jsonb;
  fresh_receipt jsonb;
  current_grant uuid;
  current_version timestamptz;
begin
  -- Insert a complete independent fixture posting to advance only this company.
  set constraints public.equity_postings_complete deferred;
  insert into public.equity_postings (
    company_id, id, ledger_revision, request_id, approval_id, proposed_by, approved_by, proposed_at,
    approved_at, posted_at, intent, batch_size, batch_sha256
  ) values (
    home, posting, 1, gen_random_uuid(), gen_random_uuid(), admin, admin, '2026-01-01', '2026-01-02', '2026-01-03',
    'post_native', jsonb_array_length(foundation),
    opencharter_private.equity_batch_sha256(home, 'post_native', 0, foundation)
  );
  insert into public.ocf_objects (
    company_id, posting_id, ledger_revision, source, batch_size, position, object_type, ocf_id, payload
  )
  select home, posting, 1, 'native', jsonb_array_length(foundation), position, payload ->> 'object_type',
    payload ->> 'id', payload
  from jsonb_array_elements(foundation) with ordinality as o(payload, position);
  set constraints public.equity_postings_complete immediate;
  set constraints public.equity_postings_complete deferred;

  set local role authenticated;
  perform pg_temp.equity_read_assert(
    pg_temp.equity_read_status(decided) = receipt
    and public.list_pending_equity_proposals(away, away_grant, grant_version, 0) -> 'item_count' = '1'::jsonb
    and public.list_pending_equity_proposals(home, admin_grant, grant_version, 1) -> 'items' = '[]'::jsonb,
    'revision drift leaves recovery and the other tenant intact and removes old-head pending requests');
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_pending(%L)', pending),
    'P0002', 'detail denies stale ledger revision', 'Equity review unavailable');
  perform pg_temp.equity_read_denied(format('select public.list_pending_equity_proposals(%L,%L,%L,0)',
    home, admin_grant, grant_version),
    'P0002', 'list denies stale ledger revision', 'Equity review unavailable');
  reset role;

  set local role service_role;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_execution(%L)', receipt),
    'P0002', 'worker denies approval when the ledger revision has changed', 'Equity execution input unavailable');
  reset role;

  fresh := pg_temp.equity_read_submit('current-head', p_revision => 1);
  fresh_receipt := pg_temp.equity_read_decide(fresh, 'approve');
  set local role service_role;
  perform pg_temp.equity_read_assert(
    pg_temp.equity_read_execution(fresh_receipt) -> 'objects' = pg_temp.equity_read_objects(1)
    and pg_temp.equity_read_execution(fresh_receipt) ->> 'expected_revision' = '1',
    'current nonzero revision loads with OCF references resolved by the prior ledger');
  reset role;

  update public.memberships set role = 'member', workspace_scopes = array['equity'] where id = admin_grant
    returning updated_at into current_version;
  set local role authenticated;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L,%L,%L)',
    fresh, admin_grant, current_version), '42501', 'downgraded reviewer cannot recover a receipt',
    'Equity read authority unavailable');
  reset role;
  update public.memberships set role = 'admin', workspace_scopes = '{}' where id = admin_grant
    returning updated_at into current_version;
  set local role authenticated;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L,%L,%L)',
    fresh, admin_grant, current_version), 'P0002', 'new reviewer version cannot recover historical receipt',
    'Equity decision status unavailable');
  reset role;
  set local role service_role;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_execution(%L,%L)', fresh_receipt, current_version),
    'P0002', 'restored admin role with same membership ID cannot revive approval', 'Equity execution input unavailable');
  reset role;

  delete from public.memberships where id = admin_grant;
  set local role service_role;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_execution(%L)', fresh_receipt),
    '42501', 'revoked approver cannot load execution input', 'Equity read authority unavailable');
  reset role;
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (home, admin, 'admin', '{}', grant_version) returning id into current_grant;
  set local role authenticated;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L)', fresh),
    '42501', 'reinstated admin with identical timestamp cannot borrow old ID', 'Equity read authority unavailable');
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_status(%L,%L)', fresh, current_grant),
    'P0002', 'reinstated admin cannot recover a receipt from a prior grant', 'Equity decision status unavailable');
  perform pg_temp.equity_read_assert(
    public.list_pending_equity_proposals(home, current_grant, grant_version, 1) -> 'items' = '[]'::jsonb,
    'replacement grant can start a new current review');
  reset role;
  set local role service_role;
  perform pg_temp.equity_read_denied(format('select pg_temp.equity_read_execution(%L)',
    fresh_receipt || jsonb_build_object('membership_id', current_grant)),
    'P0002', 'replacement decider grant does not revive approval', 'Equity execution input unavailable');
  reset role;
end;
$$;
