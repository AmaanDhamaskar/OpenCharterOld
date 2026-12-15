create temporary table equity_decision_test_marker (unused boolean);
select set_config('opencharter.equity_decision_test', gen_random_uuid()::text, true);

create function pg_temp.decision_fixture_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.equity_decision_test') || p_label)::uuid;
$$;

create function pg_temp.decision_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.decision_denied(p_sql text, p_code text, p_label text, p_message text default null)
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
select pg_temp.decision_fixture_id(actor), pg_temp.decision_fixture_id(actor)::text || '@example.test'
from unnest(array['admin', 'second-admin', 'member', 'unscoped', 'counsel', 'finance', 'advisor', 'foreign', 'guest'])
  as x(actor);

insert into public.companies (id, name)
select pg_temp.decision_fixture_id(tenant), 'Fictional Equity Decision Company'
from unnest(array['home', 'away']) as x(tenant);

insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
select pg_temp.decision_fixture_id(actor || '-grant'), pg_temp.decision_fixture_id(tenant), pg_temp.decision_fixture_id(actor),
  role, scopes, '2026-02-03T04:05:06.123456Z'
from (values
  ('home', 'admin', 'admin', '{}'::text[]),
  ('home', 'second-admin', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['equity']),
  ('home', 'unscoped', 'member', array['record']),
  ('home', 'counsel', 'counsel', array['equity']),
  ('home', 'finance', 'finance', array['equity']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('away', 'foreign', 'admin', '{}'::text[])
) as x(tenant, actor, role, scopes);

insert into public.company_keys (company_id, wrapped_key)
values (pg_temp.decision_fixture_id('home'),
  jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));

insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
select pg_temp.decision_fixture_id('home'), pg_temp.decision_fixture_id(doc), 'Fictional evidence', 'equity',
  'equity', pg_temp.decision_fixture_id('admin')
from unnest(array['instrument', 'consent']) as x(doc);

insert into public.document_versions (
  company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by
)
select company_id, id, pg_temp.decision_fixture_id(doc || '-v1'), 1, 'application/pdf', 1, repeat('0', 64),
  jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', 'AA'), created_by
from public.documents join unnest(array['instrument', 'consent']) as x(doc)
  on id = pg_temp.decision_fixture_id(doc);

create function pg_temp.decision_foundation()
returns jsonb language sql immutable as $$
  select '[
    {"id":"issuer","object_type":"ISSUER","legal_name":"Fictional Issuer","formation_date":"2025-12-01",
      "country_of_formation":"US","initial_shares_authorized":"1000"},
    {"id":"common","object_type":"STOCK_CLASS","name":"Fictional Common Stock","class_type":"COMMON",
      "default_id_prefix":"CS-","initial_shares_authorized":"1000","votes_per_share":"1","seniority":"1"},
    {"id":"holder","object_type":"STAKEHOLDER","name":{"legal_name":"Fictional Holder"},
      "stakeholder_type":"INSTITUTION"}
  ]'::jsonb;
$$;

create function pg_temp.decision_issuance()
returns jsonb language sql immutable as $$
  select '[{"id":"issuance","object_type":"TX_STOCK_ISSUANCE","security_id":"security",
    "custom_id":"CS-1","stock_class_id":"common","stakeholder_id":"holder",
    "date":"2026-01-01","quantity":"7","share_price":{"amount":"0.01","currency":"USD"},
    "stock_legend_ids":[],"security_law_exemptions":[]}]'::jsonb;
$$;

create function pg_temp.decision_links()
returns jsonb language sql stable as $$
  select jsonb_agg(jsonb_build_object(
    'transaction_id', 'issuance', 'kind', kind,
    'document_id', pg_temp.decision_fixture_id(kind), 'document_version_id', pg_temp.decision_fixture_id(kind || '-v1')
  ) order by kind) from unnest(array['instrument', 'consent']) as x(kind);
$$;

create function pg_temp.decision_propose(
  p_label text, p_actor text, p_tenant text default 'home', p_intent text default 'post_native',
  p_links jsonb default '[]', p_revision bigint default 0
)
returns jsonb language plpgsql as $$
declare
  company uuid := pg_temp.decision_fixture_id(p_tenant);
  proposer public.memberships;
  objects jsonb := pg_temp.decision_issuance();
  context jsonb;
  receipt jsonb;
begin
  select * into strict proposer from public.memberships where company_id = company
    and user_id = pg_temp.decision_fixture_id(p_actor);
  if p_revision = 0 then
    objects := pg_temp.decision_foundation() || objects;
  end if;
  if p_intent = 'import_ocf' then
    context := jsonb_build_object('ocf_version', '1.2.1', 'issuer_id', 'issuer',
      'package_sha256', repeat('a', 64), 'as_of', '2026-01-01', 'generated_at', '2026-01-02T00:00:00Z',
      'comments', jsonb_build_array('Fictional import context'));
  end if;
  set local role service_role;
  receipt := public.record_equity_proposal(company, proposer.user_id, proposer.id, proposer.updated_at,
    pg_temp.decision_fixture_id(p_label), p_intent, p_revision, objects, p_links, context);
  reset role;
  return receipt;
end;
$$;

create function pg_temp.decision_claims(p_actor text, p_is_anonymous boolean default false)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', case when p_actor is not null then pg_temp.decision_fixture_id(p_actor) end,
    'role', 'authenticated', 'is_anonymous', p_is_anonymous
  )::text, true);
end;
$$;

create function pg_temp.decide_fixture(
  p_request jsonb, p_decision text, p_actor text default 'admin',
  p_membership_id uuid default pg_temp.decision_fixture_id('admin-grant'),
  p_version timestamptz default '2026-02-03T04:05:06.123456Z', p_is_anonymous boolean default false
)
returns jsonb language plpgsql as $$
declare
  receipt jsonb;
begin
  perform pg_temp.decision_claims(p_actor, p_is_anonymous);
  set local role authenticated;
  receipt := public.record_equity_decision((p_request ->> 'company_id')::uuid, (p_request ->> 'request_id')::uuid,
    p_request ->> 'review_sha256', p_decision, p_membership_id, p_version);
  reset role;
  return receipt;
end;
$$;

do $$
declare
  role_case text[];
  role_cases text[][] := array[
    ['authenticated', 'admin'], ['authenticated', 'member'], ['authenticated', 'unscoped'],
    ['authenticated', 'counsel'], ['authenticated', 'finance'], ['authenticated', 'advisor'],
    ['authenticated', 'guest'], ['authenticated', 'foreign'], ['anon', 'guest'], ['service_role', 'admin']
  ];
begin
  foreach role_case slice 1 in array role_cases loop
    perform pg_temp.decision_claims(role_case[2]);
    execute format('set local role %I', role_case[1]);
    perform pg_temp.decision_denied('select * from public.equity_decisions', '42501', 'direct select');
    perform pg_temp.decision_denied('insert into public.equity_decisions default values', '42501', 'direct insert');
    perform pg_temp.decision_denied('update public.equity_decisions set decision = decision', '42501', 'direct update');
    perform pg_temp.decision_denied('delete from public.equity_decisions', '42501', 'direct delete');
    perform pg_temp.decision_denied('truncate public.equity_decisions', '42501', 'direct truncate');
    if role_case[1] <> 'authenticated' then
      perform pg_temp.decision_denied('select public.record_equity_decision(null,null,null,null,null,null)',
        '42501', 'decision RPC denied to ' || role_case[1]);
    end if;
    reset role;
  end loop;

  perform pg_temp.decision_assert(
    (select relrowsecurity from pg_class where oid = 'public.equity_decisions'::regclass)
    and (select count(distinct polcmd) = 4
      and bool_and(case polcmd when 'a' then polqual is null else pg_get_expr(polqual, polrelid) = 'false' end)
      and bool_and(case when polcmd in ('a', 'w') then pg_get_expr(polwithcheck, polrelid) = 'false'
        else polwithcheck is null end)
      from pg_policy where polrelid = 'public.equity_decisions'::regclass),
    'all four operations have deny-by-default RLS policies');
end;
$$;

create function pg_temp.fail_equity_decision_journal()
returns trigger language plpgsql as $$
begin
  if current_setting('opencharter.decision_failure', true) = tg_table_name then
    if tg_table_name = 'events' then return null; end if;
    raise exception 'Fictional private details' using detail = 'Fictional private details';
  end if;
  return new;
end;
$$;

create trigger decision_event_failure before insert on public.events
  for each row execute function pg_temp.fail_equity_decision_journal();
create trigger decision_audit_failure before insert on public.audit_log
  for each row execute function pg_temp.fail_equity_decision_journal();

set local timezone = 'UTC';

do $$
declare
  home uuid := pg_temp.decision_fixture_id('home');
  admin uuid := pg_temp.decision_fixture_id('admin');
  grant_version constant timestamptz := '2026-02-03T04:05:06.123456Z';
  native jsonb := pg_temp.decision_propose('native', 'member', p_links => pg_temp.decision_links());
  imported jsonb := pg_temp.decision_propose('import', 'admin', p_intent => 'import_ocf', p_links => pg_temp.decision_links());
  foreign_request jsonb := pg_temp.decision_propose('foreign', 'foreign', 'away', 'import_ocf');
  stale jsonb := pg_temp.decision_propose('stale', 'admin');
  native_id uuid := (native ->> 'request_id')::uuid;
  import_id uuid := (imported ->> 'request_id')::uuid;
  receipt jsonb;
  rejected jsonb;
  actor text;
  choice text;
  account_state record;
  journal text;
  bad_digest text;
  missing_field text;
  foundation jsonb := pg_temp.decision_foundation();
  posting uuid := gen_random_uuid();
  fresh jsonb;
begin
  foreach actor in array array['member', 'unscoped', 'counsel', 'finance', 'advisor', 'guest', 'foreign', null] loop
    foreach choice in array array['approve', 'reject'] loop
      perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, %L, %L, %L)',
        native, choice, actor, pg_temp.decision_fixture_id(coalesce(actor, 'admin') || '-grant')),
        '42501', 'decision denied to ' || coalesce(actor, 'missing subject'));
    end loop;
  end loop;
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'', p_is_anonymous => true)', native),
    '42501', 'anonymous Auth user with membership');
  perform pg_temp.decision_denied(format(
    'select pg_temp.decide_fixture(%L, ''approve'', p_membership_id => pg_temp.decision_fixture_id(''second-admin-grant''))', native),
    '42501', 'cannot supply a different admin grant');
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''reject'', p_version => %L)',
    native, '2026-02-03T04:05:06.123Z'), '42501', 'grant version must preserve microseconds');
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')', foreign_request),
    '42501', 'no current admin grant in target company');
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''reject'')',
    foreign_request || jsonb_build_object('company_id', home)), 'P0002', 'foreign request cannot be relabelled');
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')',
    native || jsonb_build_object('review_sha256', imported -> 'review_sha256')), 'P0002', 'different request digest');
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')',
    native || jsonb_build_object('review_sha256', native -> 'batch_sha256')), 'P0002', 'batch digest cannot approve');

  foreach choice in array array[null, '', 'approved', 'APPROVE', 'reject ', 'true'] loop
    perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, %L)', native, choice),
      '22023', 'decision must be explicit and canonical');
  end loop;
  foreach bad_digest in array array[null, '', repeat('0', 63), repeat('A', 64), repeat('g', 64), repeat('0', 64) || chr(10)] loop
    perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')',
      native || jsonb_build_object('review_sha256', bad_digest)), '22023', 'malformed digest');
  end loop;
  foreach missing_field in array array['company_id', 'request_id'] loop
    perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')', native - missing_field),
      '22023', 'missing ' || missing_field);
  end loop;
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'', p_membership_id => null)', native),
    '22023', 'missing grant id');
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''reject'', p_version => null)', native),
    '22023', 'missing grant timestamp');
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''reject'', p_version => ''infinity'')', native),
    '22023', 'infinite grant timestamp');

  perform pg_temp.decision_denied(format(
    'insert into public.equity_decisions (company_id, request_id, review_sha256, decided_by, decider_membership_id,
      decider_membership_updated_at, decision, decided_at) values (%L, %L, decode(%L, ''hex''), %L, %L, %L, ''approve'', now())',
    home, native_id, imported ->> 'review_sha256', admin, pg_temp.decision_fixture_id('admin-grant'), grant_version),
    '23503', 'database rejects a digest belonging to another request');

  foreach actor in array array['admin', 'member'] loop
    for account_state in select * from (values
      ('active ban', clock_timestamp() + interval '1 day', null::timestamptz, false),
      ('soft deletion', null, clock_timestamp(), false),
      ('anonymous account', null, null, true)
    ) as states(label, banned_until, deleted_at, is_anonymous) loop
      update auth.users set banned_until = account_state.banned_until,
        deleted_at = account_state.deleted_at, is_anonymous = account_state.is_anonymous
      where id = pg_temp.decision_fixture_id(actor);
      foreach choice in array array['approve', 'reject'] loop
        perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, %L)', native, choice),
          '42501', actor || ' with ' || account_state.label, 'Equity decision authority unavailable');
      end loop;
    end loop;
    update auth.users set is_anonymous = false, banned_until = clock_timestamp() - interval '1 second'
      where id = pg_temp.decision_fixture_id(actor);
  end loop;
  perform pg_temp.decision_assert(
    not exists (select 1 from public.equity_decisions where company_id = home)
    and not exists (select 1 from public.events where company_id = home
      and kind in ('equity.proposal.approved', 'equity.proposal.rejected'))
    and not exists (select 1 from public.audit_log where company_id = home
      and action in ('equity.proposal.approved', 'equity.proposal.rejected')),
    'inactive decision participants wrote no decision, event or audit');

  foreach journal in array array['events', 'audit_log'] loop
    perform set_config('opencharter.decision_failure', journal, true);
    perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')', native),
      'P0001', 'journal insert failure: ' || journal, 'Equity decision storage unavailable');
    perform pg_temp.decision_assert(
      not exists (select 1 from public.equity_decisions where company_id = home)
      and not exists (select 1 from public.events where company_id = home and kind = 'equity.proposal.approved')
      and not exists (select 1 from public.audit_log where company_id = home and action = 'equity.proposal.approved'),
      'journal failure rolls back decision, history and audit');
  end loop;
  perform set_config('opencharter.decision_failure', '', true);

  receipt := pg_temp.decide_fixture(native, 'approve');
  rejected := pg_temp.decide_fixture(imported, 'reject');
  perform pg_temp.decision_assert(
    (select receipt = jsonb_build_object(
      'company_id', d.company_id, 'request_id', d.request_id, 'decision_id', d.id,
      'actor_id', d.decided_by, 'membership_id', d.decider_membership_id,
      'membership_updated_at', d.decider_membership_updated_at, 'decision', d.decision,
      'decided_at', d.decided_at, 'intent', p.intent, 'expected_revision', p.expected_revision::text,
      'review_sha256', encode(d.review_sha256, 'hex')
    ) and d.decided_by = admin and d.decider_membership_id = pg_temp.decision_fixture_id('admin-grant')
      and d.decider_membership_updated_at = grant_version and d.decision = 'approve' and d.decided_at >= p.proposed_at
      and d.review_sha256 = p.review_sha256 and p.proposed_by = pg_temp.decision_fixture_id('member')
      and p.evidence = pg_temp.decision_links()
      from public.equity_decisions d join public.equity_proposals p on (p.company_id, p.id) = (d.company_id, d.request_id)
      where d.company_id = home and d.request_id = native_id)
    and (select d.id = (rejected ->> 'decision_id')::uuid and d.decision = 'reject' and d.decided_by = admin
      and p.proposed_by = admin and p.intent = 'import_ocf' and p.import_context ? 'comments'
      and p.evidence = pg_temp.decision_links()
      from public.equity_decisions d join public.equity_proposals p on (p.company_id, p.id) = (d.company_id, d.request_id)
      where d.company_id = home and d.request_id = import_id),
    'approve native and reject import while preserving exact review, grants and evidence');

  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')', native),
    '23505', 'exact replay denied');
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''reject'')', native),
    '23505', 'approval cannot be replaced with rejection');
  perform pg_temp.decision_denied(format(
    'select pg_temp.decide_fixture(%L, ''approve'', ''second-admin'', pg_temp.decision_fixture_id(''second-admin-grant''))',
    imported), '23505', 'second admin cannot replace rejection with approval');

  perform pg_temp.decision_assert(
    (select count(*) = 2 from public.equity_decisions where company_id = home)
    and (select count(*) = 2 from public.equity_decisions d join public.events e on e.company_id = d.company_id
      and e.payload = jsonb_build_object('record_type', 'equity_proposal', 'record_id', d.request_id,
        'after', jsonb_build_object('status', case d.decision when 'approve' then 'approved' else 'rejected' end))
      and e.created_by = d.decided_by and e.created_at = d.decided_at and e.workspace_scope = 'equity'
      and e.kind = 'equity.proposal.' || (e.payload #>> '{after,status}')
      where d.company_id = home)
    and (select count(*) = 2 from public.equity_decisions d join public.audit_log a on a.company_id = d.company_id
      and a.resource_type = 'equity_proposal' and a.resource_id = d.request_id and a.details = '{}'::jsonb
      and a.created_by = d.decided_by and a.created_at = d.decided_at
      and a.action = 'equity.proposal.' || case d.decision when 'approve' then 'approved' else 'rejected' end
      where d.company_id = home)
    and (select count(*) = 2 from public.events where company_id = home
      and kind in ('equity.proposal.approved', 'equity.proposal.rejected'))
    and (select count(*) = 2 from public.audit_log where company_id = home
      and action in ('equity.proposal.approved', 'equity.proposal.rejected'))
    and not exists (select 1 from public.equity_postings where company_id = home)
    and not exists (select 1 from public.ocf_objects where company_id = home),
    'only two decisions with payload-free history and audit, ledger remains empty');

  perform pg_temp.decision_denied('update public.equity_decisions set decision = decision', '55000', 'owner update');
  perform pg_temp.decision_denied('delete from public.equity_decisions', '55000', 'owner delete');
  perform pg_temp.decision_denied('truncate public.equity_decisions', '55000', 'owner truncate');

  -- Simulate a successful independent posting using the complete referenced foundation.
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
  set constraints public.equity_postings_complete deferred;

  foreach choice in array array['approve', 'reject'] loop
    perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, %L)', stale, choice),
      'P0002', 'stale ledger head: ' || choice, 'Equity ledger revision changed');
  end loop;
  fresh := pg_temp.decision_propose('fresh', 'member', p_revision => 1);
  perform pg_temp.decision_assert(
    pg_temp.decide_fixture(fresh, 'approve') -> 'expected_revision' = '"1"'::jsonb,
    'current revision can be decided with class and holder resolved from ledger');
end;
$$;

do $$
declare
  home uuid := pg_temp.decision_fixture_id('home');
  member_user uuid := pg_temp.decision_fixture_id('member');
  admin uuid := pg_temp.decision_fixture_id('admin');
  old_version constant timestamptz := '2026-02-03T04:05:06.123456Z';
  member_grant uuid := pg_temp.decision_fixture_id('member-grant');
  admin_grant uuid := pg_temp.decision_fixture_id('admin-grant');
  pending jsonb := pg_temp.decision_propose('member-pending', 'member', p_revision => 1);
  admin_pending jsonb := pg_temp.decision_propose('admin-pending', 'second-admin', p_revision => 1);
  current_version timestamptz;
begin
  update public.memberships set workspace_scopes = array['equity', 'record'] where id = member_grant;
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')', pending),
    '42501', 'proposer grant edit invalidates review even with retained Equity scope');
  update public.memberships set workspace_scopes = array['equity'] where id = member_grant;
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')', pending),
    '42501', 'restored proposer scope cannot revive stale decision authority');
  delete from public.memberships where id = member_grant;
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''reject'')', pending),
    '42501', 'revoked proposer cannot have request decided');
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (home, member_user, 'member', array['equity'], old_version);
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')', pending),
    '42501', 'proposer replacement grant with identical timestamp is stale');

  update public.memberships set role = 'member', workspace_scopes = array['equity'] where id = admin_grant
    returning updated_at into current_version;
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'', p_version => %L)',
    admin_pending, current_version), '42501', 'current grant version does not confer admin authority');
  update public.memberships set role = 'admin', workspace_scopes = '{}' where id = admin_grant
    returning updated_at into current_version;
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''reject'')', admin_pending),
    '42501', 'restored admin role needs a fresh grant version');
  delete from public.memberships where id = admin_grant;
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'', p_version => %L)',
    admin_pending, current_version), '42501', 'revoked approver denied');
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (home, admin, 'admin', '{}', old_version);
  perform pg_temp.decision_denied(format('select pg_temp.decide_fixture(%L, ''approve'')', admin_pending),
    '42501', 'approver replacement grant with identical timestamp is stale');

  perform pg_temp.decision_assert(
    (select count(*) = 3 from public.equity_decisions where company_id = home
      and decided_by = admin and decider_membership_id = admin_grant and decider_membership_updated_at = old_version)
    and not exists (select 1 from public.equity_decisions where company_id = home
      and request_id in ((pending ->> 'request_id')::uuid, (admin_pending ->> 'request_id')::uuid)),
    'decision grants remain historical after revocation and stale requests remain undecided');
end;
$$;

drop trigger decision_event_failure on public.events;
drop trigger decision_audit_failure on public.audit_log;
