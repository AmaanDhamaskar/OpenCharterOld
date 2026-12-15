create temporary table posting_cases (
  label text primary key,
  proposal jsonb not null,
  decision jsonb not null,
  objects jsonb not null
);
select set_config('opencharter.posting_test', gen_random_uuid()::text, true);

create function pg_temp.post_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.posting_test') || p_label)::uuid;
$$;

create function pg_temp.post_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

insert into auth.users (id, email)
select pg_temp.post_id(actor), pg_temp.post_id(actor)::text || '@example.test'
from unnest(array['admin', 'second-admin', 'member', 'unscoped', 'counsel', 'finance', 'advisor', 'foreign', 'guest'])
  as actors(actor);

insert into public.companies (id, name)
select pg_temp.post_id(tenant), 'Fictional Equity Posting Company'
from unnest(array['home', 'away', 'row-limit', 'byte-limit']) as tenants(tenant);

insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
select pg_temp.post_id(tenant), pg_temp.post_id(actor), role, scopes, '2026-02-03T04:05:06.123456Z'
from (values
  ('home', 'admin', 'admin', '{}'::text[]),
  ('home', 'second-admin', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['equity']),
  ('home', 'unscoped', 'member', array['record']),
  ('home', 'counsel', 'counsel', array['equity']),
  ('home', 'finance', 'finance', array['equity']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('away', 'foreign', 'admin', '{}'::text[]),
  ('row-limit', 'admin', 'admin', '{}'::text[]),
  ('byte-limit', 'admin', 'admin', '{}'::text[])
) as grants(tenant, actor, role, scopes);

insert into public.company_keys (company_id, wrapped_key)
values (pg_temp.post_id('home'), jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
  'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));

insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
values (pg_temp.post_id('home'), pg_temp.post_id('instrument'), 'Fictional instrument', 'equity',
  'equity', pg_temp.post_id('admin'));

insert into public.document_versions (
  company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by
) values (
  pg_temp.post_id('home'), pg_temp.post_id('instrument'), pg_temp.post_id('instrument-v1'), 1,
  'application/pdf', 1, repeat('0', 64),
  jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', 'AA'),
  pg_temp.post_id('admin')
);

create function pg_temp.post_prepare(
  p_label text, p_objects jsonb, p_revision bigint default 0, p_actor text default 'admin',
  p_tenant text default 'home', p_decision text default 'approve', p_evidence jsonb default '[]',
  p_import jsonb default null, p_seed_duplicate boolean default false
)
returns void language plpgsql as $$
declare
  company uuid := pg_temp.post_id(p_tenant);
  decider uuid := pg_temp.post_id(case when p_tenant = 'away' then 'foreign' else 'admin' end);
  decider_grant public.memberships;
  proposer_grant public.memberships;
  proposal jsonb;
  decision jsonb;
begin
  select * into strict proposer_grant from public.memberships
  where company_id = company and user_id = pg_temp.post_id(p_actor);
  select * into strict decider_grant from public.memberships
  where company_id = company and user_id = decider;
  if p_seed_duplicate then
    -- Seed a historical request directly to exercise T23's independent check.
    with seed as (
      select pg_temp.post_id(p_label || '-request') as request_id, pg_temp.post_id(p_label) as submission_id,
        clock_timestamp() as proposed_at,
        opencharter_private.equity_batch_sha256(company, 'post_native', p_revision, p_objects) as batch_digest
    )
    insert into public.equity_proposals (
      company_id, id, submission_id, proposed_by, proposer_membership_id, proposer_membership_updated_at,
      proposed_at, intent, expected_revision, objects, evidence, batch_sha256, review_sha256
    )
    select company, request_id, submission_id, proposer_grant.user_id, proposer_grant.id, proposer_grant.updated_at,
      proposed_at, 'post_native', p_revision, p_objects, '[]', batch_digest,
      opencharter_private.equity_review_sha256(request_id, submission_id, proposer_grant.user_id,
        proposer_grant.id, proposer_grant.updated_at, proposed_at, batch_digest, '[]', null)
    from seed
    returning jsonb_build_object('request_id', id, 'batch_sha256', encode(batch_sha256, 'hex'),
      'review_sha256', encode(review_sha256, 'hex')) into strict proposal;
  else
    set local role service_role;
    proposal := public.record_equity_proposal(company, proposer_grant.user_id, proposer_grant.id,
      proposer_grant.updated_at, pg_temp.post_id(p_label),
      case when p_import is null then 'post_native' else 'import_ocf' end, p_revision, p_objects, p_evidence, p_import);
    reset role;
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', decider,
    'role', 'authenticated', 'is_anonymous', false)::text, true);
  set local role authenticated;
  decision := public.record_equity_decision(company, (proposal ->> 'request_id')::uuid,
    proposal ->> 'review_sha256', p_decision, decider_grant.id, decider_grant.updated_at);
  reset role;
  insert into posting_cases values (p_label, proposal, decision, p_objects);
end;
$$;

create function pg_temp.post_attempt(
  p_label text, p_role text default 'service_role', p_patch jsonb default '{}',
  p_objects jsonb default null, p_recovery boolean default false
)
returns jsonb language plpgsql as $$
declare
  fixture posting_cases;
  args jsonb;
  receipt jsonb;
begin
  select * into strict fixture from posting_cases where label = p_label;
  args := fixture.proposal || fixture.decision || p_patch;
  execute format('set local role %I', p_role);
  receipt := public.commit_equity_posting(
    (args ->> 'company_id')::uuid, (args ->> 'actor_id')::uuid, (args ->> 'membership_id')::uuid,
    (args ->> 'membership_updated_at')::timestamptz, (args ->> 'request_id')::uuid,
    (args ->> 'decision_id')::uuid, (args ->> 'expected_revision')::bigint, args ->> 'intent',
    args ->> 'review_sha256', args ->> 'batch_sha256',
    case when p_recovery then null else coalesce(p_objects, fixture.objects) end
  );
  reset role;
  return receipt;
end;
$$;

create function pg_temp.post_denied(p_sql text, p_code text, p_label text, p_message text default null)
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

create function pg_temp.post_count(p_count bigint, p_objects bigint, p_tenant text default 'home')
returns void language plpgsql as $$
declare
  tenant uuid := pg_temp.post_id(p_tenant);
begin
  perform pg_temp.post_assert(
    (select count(*) from public.equity_postings where company_id = tenant) = p_count
    and (select count(*) from public.ocf_objects where company_id = tenant) = p_objects
    and (select count(*) from public.events where company_id = tenant and kind = 'equity.posting.committed') = p_count
    and (select count(*) from public.audit_log where company_id = tenant and action = 'equity.posting.committed') = p_count,
    'posting consumption, rows, history and audit counts'
  );
end;
$$;

create function pg_temp.post_issuer(p_id text)
returns jsonb language sql immutable as $$
  select jsonb_build_object('id', p_id, 'object_type', 'ISSUER', 'legal_name', 'Fictional Issuer',
    'formation_date', '2025-12-01', 'country_of_formation', 'US', 'initial_shares_authorized', '1000');
$$;

create function pg_temp.post_stakeholders(p_first integer, p_last integer)
returns jsonb language sql immutable as $$
  select jsonb_agg(jsonb_build_object('id', 'holder-' || n, 'object_type', 'STAKEHOLDER',
    'name', jsonb_build_object('legal_name', 'Fictional Holder'), 'stakeholder_type', 'INSTITUTION') order by n)
  from generate_series(p_first, p_last) as series(n);
$$;

select pg_temp.post_prepare('initial', jsonb_build_array(pg_temp.post_issuer('issuer')) ||
  '[{"id":"common","object_type":"STOCK_CLASS","name":"Fictional Common Stock","class_type":"COMMON",
    "default_id_prefix":"CS-","initial_shares_authorized":"1000","votes_per_share":"1","seniority":"1"}]'::jsonb
  || pg_temp.post_stakeholders(1, 1), p_actor => 'member');
select pg_temp.post_prepare('rejected', pg_temp.post_stakeholders(2, 2), p_decision => 'reject');
select pg_temp.post_prepare('stale', pg_temp.post_stakeholders(3, 3));
select pg_temp.post_prepare('foreign', pg_temp.post_stakeholders(4, 4), p_actor => 'foreign', p_tenant => 'away');

do $$
declare
  actor text;
  role_name text;
  table_name text;
  operation text;
  grant_row public.memberships;
begin
  foreach actor in array array['admin','second-admin','member','unscoped','counsel','finance','advisor','foreign','guest','anon','auth-anon','service-role'] loop
    role_name := case actor when 'anon' then 'anon' when 'service-role' then 'service_role' else 'authenticated' end;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.post_id(actor),
      'is_anonymous', actor = 'auth-anon', 'role', role_name)::text, true);
    if role_name <> 'service_role' then
      perform pg_temp.post_denied(format('select pg_temp.post_attempt(%L, %L)', 'initial', role_name),
        '42501', 'posting function denied to ' || actor, 'permission denied for function commit_equity_posting');
      select * into grant_row from public.memberships
      where company_id = pg_temp.post_id(case when actor = 'foreign' then 'away' else 'home' end)
        and user_id = pg_temp.post_id(actor);
      if actor not in ('admin', 'second-admin') then
        perform pg_temp.post_denied(format('select pg_temp.post_attempt(%L, p_patch => %L)', 'initial',
          jsonb_build_object('actor_id', pg_temp.post_id(actor), 'membership_id', coalesce(grant_row.id, gen_random_uuid()),
            'membership_updated_at', coalesce(grant_row.updated_at, now()))),
          '42501', 'worker rejected authority for ' || actor);
      end if;
    end if;
    execute format('set local role %I', role_name);
    foreach table_name in array array['equity_postings', 'ocf_objects'] loop
      foreach operation in array array[
        format('insert into public.%I default values', table_name),
        format('update public.%I set id = null', table_name),
        format('delete from public.%I', table_name),
        format('truncate public.%I', table_name)
      ] loop
        perform pg_temp.post_denied(operation, '42501', 'direct write denied to ' || actor);
      end loop;
    end loop;
    reset role;
  end loop;
end;
$$;

select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_recovery => true)$$,
  'P0002', 'recovery cannot consume an approval');
select pg_temp.post_denied($$select pg_temp.post_attempt('rejected')$$, 'P0002', 'rejected approval');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_patch => jsonb_build_object('company_id', pg_temp.post_id('away')))$$,
  '42501', 'cross-company authority');
select pg_temp.post_denied($$select pg_temp.post_attempt('foreign', p_patch => jsonb_build_object(
  'request_id', (select proposal ->> 'request_id' from posting_cases where label = 'initial')))$$,
  'P0002', 'foreign request with current foreign grant');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_patch => (select jsonb_build_object(
  'actor_id', m.user_id, 'membership_id', m.id, 'membership_updated_at', m.updated_at)
  from public.memberships as m where m.user_id = pg_temp.post_id('second-admin')))$$,
  'P0002', 'another current company admin');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_patch => '{"expected_revision":"1"}')$$,
  'P0002', 'altered prior revision');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_patch => '{"intent":"import_ocf"}')$$,
  'P0002', 'altered intent');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_patch => jsonb_build_object('decision_id', gen_random_uuid()))$$,
  'P0002', 'altered decision ID');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_patch => jsonb_build_object('review_sha256', repeat('0', 64)))$$,
  'P0002', 'altered review digest');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_patch => jsonb_build_object('batch_sha256', repeat('0', 64)))$$,
  'P0002', 'altered batch digest');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_patch => '{"batch_sha256":"00"}')$$,
  '22023', 'malformed digest');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_objects => (
  select jsonb_build_array(objects -> 1, objects -> 0, objects -> 2) from posting_cases where label = 'initial'))$$,
  'P0002', 'reordered batch');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_objects => pg_temp.post_stakeholders(9, 9))$$,
  'P0002', 'different batch');

create function pg_temp.post_inject_failure()
returns trigger language plpgsql as $$
begin
  if current_setting('opencharter.posting_failure', true) = 'skip' then return null; end if;
  raise exception 'Injected posting failure' using detail = 'Fictional failure detail';
end;
$$;

create trigger posting_test_history_failure before insert on public.events
for each row when (new.kind = 'equity.posting.committed') execute function pg_temp.post_inject_failure();
select pg_temp.post_denied($$select pg_temp.post_attempt('initial')$$, 'P0001', 'history insert throws',
  'Equity posting storage unavailable');
select pg_temp.post_count(0, 0);
drop trigger posting_test_history_failure on public.events;

select set_config('opencharter.posting_failure', 'skip', true);
create trigger posting_test_audit_failure before insert on public.audit_log
for each row when (new.action = 'equity.posting.committed') execute function pg_temp.post_inject_failure();
select pg_temp.post_denied($$select pg_temp.post_attempt('initial')$$, 'P0001', 'audit insert is skipped',
  'Equity posting storage unavailable');
select pg_temp.post_count(0, 0);
drop trigger posting_test_audit_failure on public.audit_log;

create function pg_temp.post_alter_payload()
returns trigger language plpgsql as $$
begin
  new.payload := new.payload || '{"comments":["Fictional mutation"]}'::jsonb;
  return new;
end;
$$;

create trigger posting_test_digest_failure before insert on public.ocf_objects
for each row execute function pg_temp.post_alter_payload();
select pg_temp.post_denied($$select pg_temp.post_attempt('initial')$$, 'P0001', 'deferred digest check fails',
  'Equity posting storage unavailable');
select pg_temp.post_count(0, 0);
drop trigger posting_test_digest_failure on public.ocf_objects;

do $$
declare
  actor text;
  account_state record;
begin
  foreach actor in array array['admin', 'member'] loop
    for account_state in select * from (values
      ('active ban', clock_timestamp() + interval '1 day', null::timestamptz, false),
      ('soft deletion', null, clock_timestamp(), false),
      ('anonymous account', null, null, true)
    ) as states(label, banned_until, deleted_at, is_anonymous) loop
      update auth.users set banned_until = account_state.banned_until,
        deleted_at = account_state.deleted_at, is_anonymous = account_state.is_anonymous
      where id = pg_temp.post_id(actor);
      perform pg_temp.post_denied($q$select pg_temp.post_attempt('initial')$q$, '42501',
        actor || ' with ' || account_state.label, 'Equity posting authority unavailable');
    end loop;
    update auth.users set is_anonymous = false, banned_until = clock_timestamp() - interval '1 second'
      where id = pg_temp.post_id(actor);
  end loop;
  perform pg_temp.post_count(0, 0);
end;
$$;

create temporary table posting_receipts as select pg_temp.post_attempt('initial') as receipt;
select pg_temp.post_count(1, 3);
select pg_temp.post_assert((select r.receipt = jsonb_build_object(
  'company_id', p.company_id, 'actor_id', d.decided_by, 'membership_id', d.decider_membership_id,
  'membership_updated_at', d.decider_membership_updated_at, 'intent', p.intent, 'expected_revision', '0',
  'request_id', p.id, 'decision_id', d.id, 'review_sha256', encode(p.review_sha256, 'hex'),
  'batch_sha256', encode(p.batch_sha256, 'hex'), 'posting_id', s.id, 'posted_at', s.posted_at,
  'ledger_revision', '1'
) from posting_receipts as r
join public.equity_postings as s on s.company_id = pg_temp.post_id('home')
join public.equity_proposals as p on p.company_id = s.company_id and p.id = s.request_id
join public.equity_decisions as d on d.company_id = s.company_id and d.id = s.approval_id), 'exact T56 receipt');

select pg_temp.post_assert((select jsonb_agg(o.payload order by o.position) from public.ocf_objects as o
  where company_id = pg_temp.post_id('home')) = (select objects from posting_cases where label = 'initial'),
  'ordered immutable OCF');
select pg_temp.post_assert(exists (
  select 1 from public.equity_postings as s
  join public.events as e on e.company_id = s.company_id and e.kind = 'equity.posting.committed'
  join public.audit_log as a on a.company_id = s.company_id and a.action = e.kind and a.resource_id = s.id
  where s.company_id = pg_temp.post_id('home') and s.approved_by = pg_temp.post_id('admin')
    and s.proposed_by = pg_temp.post_id('member') and e.workspace_scope = 'equity'
    and e.created_at = s.posted_at and a.created_at = s.posted_at and a.resource_type = 'equity_posting'
    and e.created_by = s.approved_by and a.created_by = s.approved_by and a.details = '{}'::jsonb
    and e.payload = jsonb_build_object('record_type', 'equity_posting', 'record_id', s.id,
      'after', jsonb_build_object('ledger_revision', '1'))
), 'metadata-only event and audit evidence');
select pg_temp.post_assert(pg_temp.post_attempt('initial') = (select receipt from posting_receipts),
  'exact replay returns the committed receipt');
update auth.users set deleted_at = clock_timestamp() where id = pg_temp.post_id('member');
select pg_temp.post_assert(pg_temp.post_attempt('initial', p_recovery => true) = (select receipt from posting_receipts),
  'active approver can recover the committed receipt while the proposer is inactive');
update auth.users set deleted_at = null where id = pg_temp.post_id('member');
update auth.users set banned_until = clock_timestamp() + interval '1 day' where id = pg_temp.post_id('admin');
select pg_temp.post_denied($q$select pg_temp.post_attempt('initial', p_recovery => true)$q$, '42501',
  'inactive approver cannot recover the receipt', 'Equity posting authority unavailable');
update auth.users set banned_until = null where id = pg_temp.post_id('admin');
select pg_temp.post_denied($$select pg_temp.post_attempt('stale')$$, 'P0002', 'stale unconsumed approval');
select pg_temp.post_denied($$select pg_temp.post_prepare('duplicate', pg_temp.post_stakeholders(1, 1), 1)$$,
  '23505', 'T47 rejects an already-posted ID');
select pg_temp.post_prepare('duplicate', pg_temp.post_stakeholders(1, 1), 1, p_seed_duplicate => true);
select pg_temp.post_denied($$select pg_temp.post_attempt('duplicate')$$, '23505', 'duplicate stored OCF ID',
  'Equity object ID already used');
select pg_temp.post_denied($$select pg_temp.post_prepare('duplicate-in-batch',
  pg_temp.post_stakeholders(9, 9) || pg_temp.post_stakeholders(9, 9), 1)$$,
  '22023', 'duplicate proposed OCF IDs by batch');
select pg_temp.post_count(1, 3);

select pg_temp.post_prepare('evidence', '[{"id":"issuance","object_type":"TX_STOCK_ISSUANCE","security_id":"security",
  "custom_id":"CS-1","stock_class_id":"common","stakeholder_id":"holder-1",
  "date":"2026-01-01","quantity":"7","share_price":{"amount":"0.01","currency":"USD"},
  "stock_legend_ids":[],"security_law_exemptions":[]}]'::jsonb, 1, p_actor => 'member',
  p_evidence => jsonb_build_array(jsonb_build_object('transaction_id', 'issuance', 'kind', 'instrument',
    'document_id', pg_temp.post_id('instrument'), 'document_version_id', pg_temp.post_id('instrument-v1'))));
-- Simulate stale catalog metadata inside the rollback-only fixture.
alter table public.documents disable trigger documents_enforce_privilege;
update public.documents set workspace_scope = 'record' where id = pg_temp.post_id('instrument');
select pg_temp.post_denied($$select pg_temp.post_attempt('evidence')$$, 'P0002', 'evidence scope changed after approval');
update public.documents set workspace_scope = 'equity' where id = pg_temp.post_id('instrument');
alter table public.documents enable trigger documents_enforce_privilege;
select pg_temp.post_assert((pg_temp.post_attempt('evidence') ->> 'ledger_revision') = '2', 'post with verified evidence');

select pg_temp.post_prepare('stale-proposer', pg_temp.post_stakeholders(5, 5), 2, p_actor => 'member');
update public.memberships set workspace_scopes = array['record'] where user_id = pg_temp.post_id('member');
update public.memberships set workspace_scopes = array['equity'] where user_id = pg_temp.post_id('member');
select pg_temp.post_denied($$select pg_temp.post_attempt('stale-proposer')$$, '42501', 'restored proposer scope has a newer grant version');
select pg_temp.post_assert(pg_temp.post_attempt('initial', p_recovery => true) = (select receipt from posting_receipts),
  'metadata-only recovery after ledger and proposer grant advance');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_objects => pg_temp.post_stakeholders(7, 7))$$,
  'P0002', 'altered batch cannot recover receipt');

select pg_temp.post_prepare('unsafe-number', '[{"id":"number-fixture","object_type":"STAKEHOLDER",
  "name":{"legal_name":"Fictional Holder"},"stakeholder_type":"INSTITUTION","extra":{"nested":[9007199254740993]}}]', 2);
select pg_temp.post_denied($$select pg_temp.post_attempt('unsafe-number')$$, '22023', 'nested number exceeds safe range');
select pg_temp.post_prepare('fraction', '[{"id":"fraction-fixture","object_type":"STAKEHOLDER",
  "name":{"legal_name":"Fictional Holder"},"stakeholder_type":"INSTITUTION","extra":[-1.5]}]', 2);
select pg_temp.post_denied($$select pg_temp.post_attempt('fraction')$$, '22023', 'non-integer numeric token');
select pg_temp.post_prepare('scaled', '[{"id":"scaled-fixture","object_type":"STAKEHOLDER","name":{"legal_name":"Fictional Holder"},
  "stakeholder_type":"INSTITUTION","extra":[1.00]}]', 2);
select pg_temp.post_denied($$select pg_temp.post_attempt('scaled', p_objects =>
  '[{"id":"scaled-fixture","object_type":"STAKEHOLDER","name":{"legal_name":"Fictional Holder"},
    "stakeholder_type":"INSTITUTION","extra":[1]}]')$$, 'P0002', 'JSONB equal number has different digest bytes');

select pg_temp.post_prepare('stale-approver', pg_temp.post_stakeholders(6, 6), 2);
update public.memberships set role = 'member', workspace_scopes = array['equity']
where company_id = pg_temp.post_id('home') and user_id = pg_temp.post_id('admin');
select pg_temp.post_denied($$select pg_temp.post_attempt('stale-approver')$$, '42501', 'revoked approver');
update public.memberships set role = 'admin', workspace_scopes = '{}'
where company_id = pg_temp.post_id('home') and user_id = pg_temp.post_id('admin');
select pg_temp.post_denied($$select pg_temp.post_attempt('stale-approver')$$, '42501', 'restored approver has a newer grant version');
select pg_temp.post_denied($$select pg_temp.post_attempt('initial', p_recovery => true)$$, '42501',
  'historical receipt requires the exact current approval grant');
select pg_temp.post_count(2, 4);

select pg_temp.post_prepare('import', jsonb_build_array(pg_temp.post_issuer('issuer')), p_actor => 'foreign', p_tenant => 'away',
  p_import => jsonb_build_object('ocf_version', '1.2.1', 'issuer_id', 'issuer', 'package_sha256', repeat('a', 64),
    'as_of', '2026-01-01', 'generated_at', '2026-01-02T00:00:00Z'));
select pg_temp.post_assert((pg_temp.post_attempt('import') ->> 'intent') = 'import_ocf', 'approved OCF import');
select pg_temp.post_assert(exists (select 1 from public.ocf_objects where company_id = pg_temp.post_id('away')
  and ledger_revision = 1 and ocf_id = 'issuer' and source = 'external'), 'tenant-qualified ID and import provenance');
select pg_temp.post_count(1, 1, 'away');

select pg_temp.post_prepare('row-first', pg_temp.post_stakeholders(1, 4096), p_tenant => 'row-limit');
select pg_temp.post_assert((pg_temp.post_attempt('row-first') ->> 'ledger_revision') = '1', 'row budget first batch');
select pg_temp.post_prepare('row-fit', pg_temp.post_stakeholders(4097, 5000), 1, p_tenant => 'row-limit');
select pg_temp.post_assert((pg_temp.post_attempt('row-fit') ->> 'ledger_revision') = '2', '5,000 rows fit exactly');
select pg_temp.post_prepare('row-over', pg_temp.post_stakeholders(5001, 5001), 2, p_tenant => 'row-limit');
select pg_temp.post_denied($$select pg_temp.post_attempt('row-over')$$, '54000', 'cumulative row limit');
select pg_temp.post_count(2, 5000, 'row-limit');

select pg_temp.post_prepare('byte-first', jsonb_build_array(pg_temp.post_issuer('issuer-' || repeat('é', 2150000))),
  p_tenant => 'byte-limit');
select pg_temp.post_assert((pg_temp.post_attempt('byte-first') ->> 'ledger_revision') = '1', 'first projected batch fits');
select pg_temp.post_prepare('byte-over', jsonb_build_array(jsonb_build_object(
  'id', 'holder-' || repeat('à', 2150000), 'object_type', 'STAKEHOLDER',
  'name', jsonb_build_object('legal_name', 'Fictional Holder'), 'stakeholder_type', 'INSTITUTION'
)), 1, p_tenant => 'byte-limit');
select pg_temp.post_assert((select sum(octet_length(objects::text)) from posting_cases
  where label in ('byte-first', 'byte-over')) < 16777216, 'payloads alone would both fit');
select pg_temp.post_denied($$select pg_temp.post_attempt('byte-over')$$, '54000',
  'cumulative projected byte limit includes duplicated UTF-8 ID', 'Equity ledger byte limit exceeded');
select pg_temp.post_count(1, 1, 'byte-limit');

-- T24 evidence sources are the exact reviewed vault IDs, even for documents
-- with the same title or when a newer version exists before posting.
insert into public.company_keys (company_id, wrapped_key)
select pg_temp.post_id('away'), wrapped_key from public.company_keys where company_id = pg_temp.post_id('home');

insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.post_id(tenant), pg_temp.post_id(document), 'Fictional instrument', 'equity', scope, privileged,
  pg_temp.post_id(actor)
from (values ('home', 'consent', 'equity', false, 'admin'), ('home', 'privileged', 'legal', true, 'admin'),
  ('home', 'record-doc', 'record', false, 'admin'), ('away', 'foreign-doc', 'equity', false, 'foreign'))
  as documents(tenant, document, scope, privileged, actor);

insert into public.document_versions (
  company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by
)
select pg_temp.post_id(tenant), pg_temp.post_id(document), pg_temp.post_id(document || '-v1'), 1,
  'application/pdf', 1, repeat('0', 64), jsonb_build_object(
    'formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', 'AA'), pg_temp.post_id(actor)
from (values ('home', 'consent', 'admin'), ('home', 'privileged', 'admin'), ('home', 'record-doc', 'admin'),
  ('away', 'foreign-doc', 'foreign')) as versions(tenant, document, actor);

create function pg_temp.post_evidence_link(p_transaction text, p_kind text, p_document text, p_version text)
returns jsonb language sql stable as $$
  select jsonb_build_object('transaction_id', p_transaction, 'kind', p_kind,
    'document_id', pg_temp.post_id(p_document), 'document_version_id', pg_temp.post_id(p_version));
$$;

create temporary table transaction_sources as
select jsonb_agg(o.payload || jsonb_build_object('id', name, 'security_id', name || '-security') order by name) as objects,
  jsonb_build_array(pg_temp.post_evidence_link('both', 'instrument', 'instrument', 'instrument-v1'),
    pg_temp.post_evidence_link('both', 'consent', 'consent', 'consent-v1'),
    pg_temp.post_evidence_link('only-consent', 'consent', 'consent', 'consent-v1')) as evidence
from public.ocf_objects as o cross join unnest(array['both', 'only-consent', 'neither']) as ids(name)
where o.company_id = pg_temp.post_id('home') and o.ocf_id = 'issuance';

do $$
declare
  document text;
begin
  foreach document in array array['foreign-doc', 'privileged', 'record-doc', 'missing-doc'] loop
    perform pg_temp.post_denied(format($sql$select pg_temp.post_prepare('invalid-source',
      (select objects from transaction_sources), 2,
      p_evidence => jsonb_build_array(pg_temp.post_evidence_link('both', 'instrument', %L, %L)))$sql$,
      document, document || '-v1'), '22023', 'unavailable source ' || document);
  end loop;
end;
$$;
select pg_temp.post_denied($$select pg_temp.post_prepare('wrong-version', (select objects from transaction_sources),
  2, p_evidence => jsonb_build_array(pg_temp.post_evidence_link('both', 'instrument', 'instrument', 'consent-v1')))$$,
  '22023', 'version must belong to exact document');
select pg_temp.post_denied($$select pg_temp.post_prepare('wrong-transaction', (select objects from transaction_sources),
  2, p_evidence => jsonb_build_array(pg_temp.post_evidence_link('Both', 'instrument', 'instrument', 'instrument-v1')))$$,
  '22023', 'evidence refers to exact transaction ID');

select pg_temp.post_prepare('exact-sources', objects, 2, p_actor => 'member', p_evidence => evidence)
from transaction_sources;
select pg_temp.post_prepare('stale-sources', objects, 2, p_evidence => evidence) from transaction_sources;
select pg_temp.post_denied($$select pg_temp.post_prepare('exact-sources', (select objects from transaction_sources),
  2, p_actor => 'member', p_evidence => jsonb_build_array(
    pg_temp.post_evidence_link('both', 'instrument', 'consent', 'consent-v1')))$$,
  '23505', 'same-title substitution changes the review digest');

insert into public.document_versions (
  company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by
)
select company_id, document_id, pg_temp.post_id('instrument-v2'), 2, media_type, size_bytes, repeat('1', 64),
  encrypted_payload, created_by
from public.document_versions where company_id = pg_temp.post_id('home') and id = pg_temp.post_id('instrument-v1');
select pg_temp.post_denied($$update public.document_versions set content_sha256 = repeat('2', 64)
  where company_id = pg_temp.post_id('home') and id = pg_temp.post_id('instrument-v1')$$,
  '55000', 'reviewed content is immutable');

create trigger posting_test_source_failure before insert on public.audit_log
for each row when (new.action = 'equity.posting.committed') execute function pg_temp.post_inject_failure();
select pg_temp.post_denied($$select pg_temp.post_attempt('exact-sources')$$, 'P0001', 'evidence batch rolls back with audit');
select pg_temp.post_count(2, 4);
drop trigger posting_test_source_failure on public.audit_log;
select pg_temp.post_assert((pg_temp.post_attempt('exact-sources') ->> 'ledger_revision') = '3', 'retry posts exact evidence');
select pg_temp.post_denied($$select pg_temp.post_attempt('stale-sources')$$, 'P0002', 'stale approval with evidence');
select pg_temp.post_count(3, 7);

select pg_temp.post_prepare('foreign-sources', objects, 1, p_actor => 'foreign', p_tenant => 'away',
  p_evidence => jsonb_build_array(pg_temp.post_evidence_link('both', 'instrument', 'foreign-doc', 'foreign-doc-v1')))
from transaction_sources;
select pg_temp.post_assert((pg_temp.post_attempt('foreign-sources') ->> 'ledger_revision') = '2',
  'foreign company posts its own exact evidence for an identically named OCF transaction');

select pg_temp.post_prepare('stakeholder-change-sources', '[
  {"id":"relationship-with-sources","object_type":"CE_STAKEHOLDER_RELATIONSHIP",
    "stakeholder_id":"holder-1","date":"2026-01-02","relationship_started":"INVESTOR"},
  {"id":"relationship-without-sources","object_type":"CE_STAKEHOLDER_RELATIONSHIP",
    "stakeholder_id":"holder-1","date":"2026-01-03","relationship_ended":"INVESTOR"},
  {"id":"status-with-sources","object_type":"CE_STAKEHOLDER_STATUS",
    "stakeholder_id":"holder-1","date":"2026-01-04","new_status":"ACTIVE"},
  {"id":"status-without-sources","object_type":"CE_STAKEHOLDER_STATUS",
    "stakeholder_id":"holder-1","date":"2026-01-05","new_status":"LEAVE_OF_ABSENCE"}
]'::jsonb, 3, p_actor => 'member', p_evidence => jsonb_build_array(
  pg_temp.post_evidence_link('relationship-with-sources', 'instrument', 'instrument', 'instrument-v1'),
  pg_temp.post_evidence_link('relationship-with-sources', 'consent', 'consent', 'consent-v1'),
  pg_temp.post_evidence_link('status-with-sources', 'instrument', 'instrument', 'instrument-v2'),
  pg_temp.post_evidence_link('status-with-sources', 'consent', 'consent', 'consent-v1')
));
select pg_temp.post_assert((pg_temp.post_attempt('stakeholder-change-sources') ->> 'ledger_revision') = '4',
  'approved stakeholder change events post with or without exact evidence');

create function pg_temp.post_evidence_items(p_actor text, p_ids uuid[], p_tenant text default 'home',
  p_at timestamptz default null, p_database_role text default 'authenticated', p_is_anonymous jsonb default 'false',
  p_grant_actor text default null)
returns jsonb language plpgsql as $$
declare
  company uuid := pg_temp.post_id(p_tenant);
  actor uuid := pg_temp.post_id(p_actor);
  grant_row public.memberships;
  result jsonb;
begin
  select * into grant_row from public.memberships
  where company_id = company and user_id = pg_temp.post_id(coalesce(p_grant_actor, p_actor));
  perform set_config('request.jwt.claims', (jsonb_build_object('sub', actor, 'role', p_database_role)
    || case when p_is_anonymous is null then '{}'::jsonb
      else jsonb_build_object('is_anonymous', p_is_anonymous) end)::text, true);
  execute format('set local role %I', p_database_role);
  result := public.read_posted_equity_evidence(company, coalesce(grant_row.id, gen_random_uuid()),
    coalesce(p_at, grant_row.updated_at, now()), p_ids);
  reset role;
  perform pg_temp.post_assert(result - 'items' = jsonb_build_object('company_id', company, 'actor_id', actor,
    'membership_id', grant_row.id, 'membership_updated_at', grant_row.updated_at), 'read identity');
  return result -> 'items';
end;
$$;

do $$
declare
  home uuid := pg_temp.post_id('home');
  away uuid := pg_temp.post_id('away');
  home_both uuid := (select id from public.ocf_objects where company_id = home and ocf_id = 'both');
  home_consent uuid := (select id from public.ocf_objects where company_id = home and ocf_id = 'only-consent');
  home_neither uuid := (select id from public.ocf_objects where company_id = home and ocf_id = 'neither');
  home_instrument uuid := (select id from public.ocf_objects where company_id = home and ocf_id = 'issuance');
  relationship_with_sources uuid := (select id from public.ocf_objects
    where company_id = home and ocf_id = 'relationship-with-sources');
  relationship_without_sources uuid := (select id from public.ocf_objects
    where company_id = home and ocf_id = 'relationship-without-sources');
  status_with_sources uuid := (select id from public.ocf_objects
    where company_id = home and ocf_id = 'status-with-sources');
  status_without_sources uuid := (select id from public.ocf_objects
    where company_id = home and ocf_id = 'status-without-sources');
  away_both uuid := (select id from public.ocf_objects where company_id = away and ocf_id = 'both');
  issuer uuid := (select id from public.ocf_objects where company_id = home and ocf_id = 'issuer');
  instrument jsonb := pg_temp.post_evidence_link('both', 'instrument', 'instrument', 'instrument-v1')
    - array['transaction_id', 'kind'];
  instrument_v2 jsonb := pg_temp.post_evidence_link('status-with-sources', 'instrument', 'instrument', 'instrument-v2')
    - array['transaction_id', 'kind'];
  consent jsonb := pg_temp.post_evidence_link('both', 'consent', 'consent', 'consent-v1')
    - array['transaction_id', 'kind'];
  actor text;
  role_name text;
  original_grant timestamptz;
  invalid_flag jsonb;
  request uuid[] := array[home_neither, home_both, home_instrument, home_consent];
  expected jsonb := jsonb_build_array(
    jsonb_build_object('transaction_row_id', home_neither, 'instrument', null, 'consent', null),
    jsonb_build_object('transaction_row_id', home_both, 'instrument', instrument, 'consent', consent),
    jsonb_build_object('transaction_row_id', home_instrument, 'instrument', instrument, 'consent', null),
    jsonb_build_object('transaction_row_id', home_consent, 'instrument', null, 'consent', consent)
  );
begin
  foreach actor in array array['admin', 'second-admin', 'member', 'counsel', 'finance'] loop
    perform pg_temp.post_assert(pg_temp.post_evidence_items(actor, request) = expected,
      'exact versions and independent missing states for ' || actor);
  end loop;
  foreach actor in array array['unscoped', 'advisor', 'foreign', 'guest'] loop
    perform pg_temp.post_denied(format('select pg_temp.post_evidence_items(%L, %L)', actor, request),
      '42501', 'Equity read denied to ' || actor);
  end loop;
  foreach role_name in array array['anon', 'service_role'] loop
    perform pg_temp.post_denied(format('select pg_temp.post_evidence_items(%L, %L, p_database_role => %L)',
      'admin', request, role_name), '42501', 'function execution denied to ' || role_name);
  end loop;
  perform pg_temp.post_assert(pg_temp.post_evidence_items('counsel', request, p_is_anonymous => null) = expected,
    'legacy session receives the same exact transaction evidence');
  foreach invalid_flag in array array['true', '"false"', '"true"', '0', '[]', '{}', 'null']::jsonb[] loop
    perform pg_temp.post_denied(
      format('select pg_temp.post_evidence_items(%L, %L, p_is_anonymous => %L)', 'counsel', request, invalid_flag),
      '42501', 'transaction evidence denies flag ' || invalid_flag::text);
  end loop;
  update auth.users set deleted_at = statement_timestamp() where id = pg_temp.post_id('counsel');
  perform pg_temp.post_denied(format(
    'select pg_temp.post_evidence_items(%L, %L, p_is_anonymous => null)', 'counsel', request),
    '42501', 'soft-deleted counsel with the same legacy session and Equity scope');
  update auth.users set deleted_at = null where id = pg_temp.post_id('counsel');
  perform pg_temp.post_assert(pg_temp.post_evidence_items('counsel', request, p_is_anonymous => null) = expected,
    'restoring the Auth account also restores eligible transaction evidence reads');
  perform pg_temp.post_denied(format('select pg_temp.post_evidence_items(%L, %L, p_grant_actor => %L)',
    'counsel', request, 'finance'), '42501', 'eligible reader cannot use another eligible reader''s current grant');

  perform pg_temp.post_assert(pg_temp.post_evidence_items('counsel', array[
    relationship_with_sources, status_without_sources, status_with_sources, relationship_without_sources
  ]) = jsonb_build_array(
    jsonb_build_object('transaction_row_id', relationship_with_sources, 'instrument', instrument, 'consent', consent),
    jsonb_build_object('transaction_row_id', status_without_sources, 'instrument', null, 'consent', null),
    jsonb_build_object('transaction_row_id', status_with_sources, 'instrument', instrument_v2, 'consent', consent),
    jsonb_build_object('transaction_row_id', relationship_without_sources, 'instrument', null, 'consent', null)
  ), 'both stakeholder change types return their exact evidence and independent missing links');

  perform pg_temp.post_denied(format('select pg_temp.post_evidence_items(%L, %L)', 'admin', array[home_both, away_both]),
    'P0002', 'mixed tenant rows fail the entire request');
  perform pg_temp.post_denied(format('select pg_temp.post_evidence_items(%L, %L)', 'admin', array[issuer]),
    'P0002', 'nontransaction row is unavailable');
  perform pg_temp.post_denied(format('select pg_temp.post_evidence_items(%L, %L)', 'admin', array[gen_random_uuid()]),
    'P0002', 'missing transaction row is unavailable');
  perform pg_temp.post_denied(format('select pg_temp.post_evidence_items(%L, %L)', 'admin', array[home_both, home_both]),
    '22023', 'duplicate transaction rows');
  perform pg_temp.post_denied($sql$select pg_temp.post_evidence_items('admin', array[null]::uuid[])$sql$,
    '22023', 'null transaction row');
  perform pg_temp.post_denied($sql$select pg_temp.post_evidence_items('admin', array_fill(gen_random_uuid(), array[251]))$sql$,
    '22023', 'oversized evidence request');
  perform pg_temp.post_assert(pg_temp.post_evidence_items('foreign', array[away_both], 'away') = jsonb_build_array(
    jsonb_build_object('transaction_row_id', away_both, 'consent', null, 'instrument',
      pg_temp.post_evidence_link('both', 'instrument', 'foreign-doc', 'foreign-doc-v1') - array['transaction_id', 'kind'])),
    'same OCF ID resolves by company and posting');

  select updated_at into strict original_grant from public.memberships where company_id = home
    and user_id = pg_temp.post_id('member');
  update public.memberships set workspace_scopes = array['record'] where company_id = home
    and user_id = pg_temp.post_id('member');
  perform pg_temp.post_denied(format('select pg_temp.post_evidence_items(%L, %L)', 'member', request),
    '42501', 'revoked reader scope');
  update public.memberships set workspace_scopes = array['equity'] where company_id = home
    and user_id = pg_temp.post_id('member');
  perform pg_temp.post_denied(format('select pg_temp.post_evidence_items(%L, %L, p_at => %L)',
    'member', request, original_grant), '42501', 'restored reader scope cannot reuse an older grant');
  perform pg_temp.post_assert(pg_temp.post_evidence_items('member', request) = expected,
    'fresh reader grant works without rewriting original posting history');

  -- Simulate post-commit catalog changes only inside this rollback-only fixture.
  alter table public.documents disable trigger documents_enforce_privilege;
  update public.documents set workspace_scope = 'legal', privileged = true
  where company_id = home and id = pg_temp.post_id('consent');
  perform pg_temp.post_assert(pg_temp.post_evidence_items('admin', array[home_both]) = jsonb_build_array(
    jsonb_build_object('transaction_row_id', home_both, 'instrument', instrument, 'consent', null)
  ), 'ineligible consent is suppressed while the exact instrument remains visible');
  update public.documents set workspace_scope = 'equity', privileged = false
  where company_id = home and id = pg_temp.post_id('consent');
  alter table public.documents enable trigger documents_enforce_privilege;

  delete from public.document_extraction_jobs where company_id = home
    and document_version_id = pg_temp.post_id('instrument-v1');
  alter table public.document_versions disable trigger document_versions_append_only;
  delete from public.document_versions where company_id = home and document_id = pg_temp.post_id('instrument')
    and id = pg_temp.post_id('instrument-v1');
  alter table public.document_versions enable trigger document_versions_append_only;
  perform pg_temp.post_assert(pg_temp.post_evidence_items('counsel', array[home_both, status_with_sources]) =
    jsonb_build_array(
      jsonb_build_object('transaction_row_id', home_both, 'instrument', null, 'consent', consent),
      jsonb_build_object('transaction_row_id', status_with_sources, 'instrument', instrument_v2, 'consent', consent)
    ), 'missing instrument version is suppressed without substituting the newer version or hiding consent');
end;
$$;
