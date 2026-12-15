-- The database runner rolls back the migration verification and these fictional fixtures.
create temporary table equity_storage_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.equity_storage_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', '', true);
end; $$;

create function pg_temp.equity_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.equity_storage_test') || p_label)::uuid;
$$;

create function pg_temp.equity_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.equity_reject(p_sql text, p_code text, p_label text, p_constraint text default null)
returns void language plpgsql as $$
declare
  failure_constraint text;
begin
  execute p_sql;
  raise exception 'Operation succeeded unexpectedly';
exception when others then
  get stacked diagnostics failure_constraint = constraint_name;
  if sqlstate <> p_code or (p_constraint is not null and failure_constraint <> p_constraint) then
    raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

insert into auth.users (id, email)
select pg_temp.equity_id(actor), pg_temp.equity_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'unscoped', 'counsel', 'counsel-unscoped', 'finance', 'finance-unscoped',
  'advisor', 'foreign-admin', 'nonmember']) as actors(actor);

insert into public.companies (id, name)
select pg_temp.equity_id(tenant), 'Fictional equity storage test company'
from unnest(array['home', 'foreign', 'failed']) as companies(tenant);

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.equity_id(tenant), pg_temp.equity_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', array[]::text[]),
  ('home', 'member', 'member', array['equity']),
  ('home', 'unscoped', 'member', array['record']),
  ('home', 'counsel', 'counsel', array['equity']),
  ('home', 'counsel-unscoped', 'counsel', array['legal']),
  ('home', 'finance', 'finance', array['equity']),
  ('home', 'finance-unscoped', 'finance', array['compliance']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('foreign', 'foreign-admin', 'admin', array[]::text[]),
  ('foreign', 'member', 'member', array['record']),
  ('foreign', 'unscoped', 'member', array['equity']),
  ('failed', 'admin', 'admin', array[]::text[])
) as memberships(tenant, actor, role, scopes);

create function pg_temp.equity_payload(p_id text)
returns jsonb language sql immutable as $$
  select jsonb_build_object('id', p_id, 'object_type', 'STAKEHOLDER', 'stakeholder_type', 'INDIVIDUAL',
    'name', jsonb_build_object('legal_name', 'Fictional Equity Fixture'), 'comments', jsonb_build_array('Fictional'));
$$;

-- Owner-only setup helpers in this connection's temporary schema.
create function pg_temp.equity_journal(p_tenant text, p_label text, p_revision bigint, p_objects jsonb,
  p_proposer text default 'admin', p_approver text default 'admin', p_intent text default 'post_native',
  p_request text default null, p_approval text default null, p_digest bytea default null)
returns void language sql as $$
  insert into public.equity_postings (company_id, id, ledger_revision, request_id, approval_id,
    proposed_by, approved_by, proposed_at, approved_at, posted_at, intent, batch_size, batch_sha256)
  values (pg_temp.equity_id(p_tenant), pg_temp.equity_id(p_label), p_revision,
    pg_temp.equity_id(coalesce(p_request, p_label) || '-request'),
    pg_temp.equity_id(coalesce(p_approval, p_label) || '-approval'),
    pg_temp.equity_id(p_proposer), pg_temp.equity_id(p_approver),
    '2020-01-01T08:00Z', '2020-01-01T09:00Z', '2020-01-01T10:00Z', p_intent, jsonb_array_length(p_objects),
    coalesce(p_digest, opencharter_private.equity_batch_sha256(pg_temp.equity_id(p_tenant), p_intent, p_revision - 1, p_objects)));
$$;

create function pg_temp.equity_object(p_tenant text, p_posting text, p_revision bigint, p_source text,
  p_size integer, p_position integer, p_payload jsonb, p_id text default null,
  p_ocf_id text default null, p_type text default null)
returns void language sql as $$
  insert into public.ocf_objects (company_id, id, posting_id, ledger_revision, source, batch_size,
    position, object_type, ocf_id, payload)
  values (pg_temp.equity_id(p_tenant), pg_temp.equity_id(coalesce(p_id, p_posting || '-' || p_position)),
    pg_temp.equity_id(p_posting), p_revision, p_source, p_size, p_position,
    coalesce(p_type, p_payload ->> 'object_type'), coalesce(p_ocf_id, p_payload ->> 'id'), p_payload);
$$;

do $$
declare
  stakeholder jsonb := pg_temp.equity_payload('Shared Synthetic ID');
  issuance jsonb := '{
    "id":"synthetic-stock-issuance",
    "object_type":"TX_STOCK_ISSUANCE",
    "security_id":"synthetic-security",
    "custom_id":"synthetic-certificate",
    "stock_class_id":"synthetic-class",
    "stakeholder_id":"Shared Synthetic ID",
    "date":"2020-01-01",
    "quantity":"9007199254740993",
    "share_price":{"amount":"0.0000000100","currency":"USD"},
    "stock_legend_ids":[],
    "security_law_exemptions":[]
  }';
  home uuid := pg_temp.equity_id('home');
  other uuid := pg_temp.equity_id('foreign');
  long_id text;
begin
  select ' ' || string_agg(md5(n::text), '' order by n) || ' Ω '
    into long_id from generate_series(1, 200) as n;

  perform pg_temp.equity_journal('home', 'native', 1, jsonb_build_array(stakeholder, issuance), 'member');
  -- Physical insert order differs from reviewed order.
  perform pg_temp.equity_object('home', 'native', 1, 'native', 2, 2, issuance);
  perform pg_temp.equity_object('home', 'native', 1, 'native', 2, 1, stakeholder);

  perform pg_temp.equity_journal('home', 'import', 2,
    jsonb_build_array(pg_temp.equity_payload(lower(stakeholder ->> 'id')), pg_temp.equity_payload(long_id)),
    p_intent => 'import_ocf');
  perform pg_temp.equity_object('home', 'import', 2, 'external', 2, 1, pg_temp.equity_payload(lower(stakeholder ->> 'id')));
  perform pg_temp.equity_object('home', 'import', 2, 'external', 2, 2, pg_temp.equity_payload(long_id));

  -- The same posting, submission, decision, and OCF IDs can exist in two companies.
  perform pg_temp.equity_journal('foreign', 'native', 1, jsonb_build_array(stakeholder),
    'foreign-admin', 'foreign-admin', 'import_ocf');
  perform pg_temp.equity_object('foreign', 'native', 1, 'external', 1, 1, stakeholder);
  perform pg_temp.equity_journal('foreign', 'foreign-only', 2, jsonb_build_array(pg_temp.equity_payload('')),
    'foreign-admin', 'foreign-admin');
  perform pg_temp.equity_object('foreign', 'foreign-only', 2, 'native', 1, 1, pg_temp.equity_payload(''));
  set constraints public.equity_postings_complete immediate;
  set constraints public.equity_postings_complete deferred;

  perform pg_temp.equity_assert(
    (select jsonb_agg(payload order by position) from public.ocf_objects where company_id = home and ledger_revision = 1)
      = jsonb_build_array(stakeholder, issuance), 'complete payloads, exact decimals and approved order');
  perform pg_temp.equity_assert(
    (select ocf_id = long_id and payload = pg_temp.equity_payload(long_id) and source = 'external'
       from public.ocf_objects where company_id = home and ledger_revision = 2 and position = 2),
    'long identifier, Unicode, whitespace and external provenance stay intact');
  perform pg_temp.equity_assert(
    (select approved_by <> proposed_by and approved_at < posted_at and previous_revision is null
       from public.equity_postings where company_id = home and ledger_revision = 1)
    and (select approved_by = proposed_by and previous_revision = 1
       from public.equity_postings where company_id = other and ledger_revision = 2),
    'distinct decision and proposal identities, self-approval and independent revision chains');
end;
$$;

do $$
declare
  actor record;
  session_claim record;
  subject text;
  claims jsonb;
  home_count integer;
  other_count integer;
  target text;
  home uuid := pg_temp.equity_id('home');
  other uuid := pg_temp.equity_id('foreign');
  role_name text;
begin
  for actor in select * from (values
    ('admin', 4, 0), ('member', 4, 0), ('unscoped', 0, 2),
    ('counsel', 4, 0), ('counsel-unscoped', 0, 0),
    ('finance', 4, 0), ('finance-unscoped', 0, 0), ('advisor', 0, 0),
    ('foreign-admin', 0, 2), ('nonmember', 0, 0), ('', 0, 0)
  ) as actors(label, home_count, other_count) loop
    subject := case when actor.label = '' then null else pg_temp.equity_id(actor.label)::text end;
    set local role authenticated;

    for session_claim in select * from (values
      ('legacy subject', true, '{}', true),
      ('legacy JWT', false, '{}', true),
      ('ordinary', false, '{"is_anonymous":false}', true),
      ('anonymous', false, '{"is_anonymous":true}', false),
      ('null flag', false, '{"is_anonymous":null}', false),
      ('false string flag', false, '{"is_anonymous":"false"}', false),
      ('true string flag', false, '{"is_anonymous":"true"}', false),
      ('numeric flag', false, '{"is_anonymous":0}', false),
      ('array flag', false, '{"is_anonymous":[]}', false),
      ('object flag', false, '{"is_anonymous":{}}', false)
    ) as sessions(label, legacy_subject, flags, allowed) loop
      claims := jsonb_build_object('role', 'authenticated') || session_claim.flags::jsonb;
      if not session_claim.legacy_subject and subject is not null then
        claims := claims || jsonb_build_object('sub', subject);
      end if;
      perform set_config('request.jwt.claims', claims::text, true);
      perform set_config('request.jwt.claim.sub',
        case when session_claim.legacy_subject then coalesce(subject, '') else '' end, true);
      home_count := case when session_claim.allowed then actor.home_count else 0 end;
      other_count := case when session_claim.allowed then actor.other_count else 0 end;

      perform pg_temp.equity_assert(
        (select count(*) from (
          select company_id, id, ledger_revision, source, position, object_type, ocf_id, payload
          from public.ocf_objects where company_id = home order by ledger_revision, position
        ) as ledger) = home_count
        and (select count(id) from public.ocf_objects where company_id = other) = other_count
        and (select count(id) from public.ocf_objects) = home_count + other_count,
        'scoped object projection for ' || coalesce(nullif(actor.label, ''), 'missing subject')
          || ' (' || session_claim.label || ')');
    end loop;

    perform set_config('request.jwt.claims', jsonb_build_object(
      'sub', subject, 'role', 'authenticated', 'is_anonymous', false)::text, true);
    perform pg_temp.equity_assert(
      (select count(payload) from public.ocf_objects
       where id = pg_temp.equity_id('native-1') and ocf_id = 'Shared Synthetic ID')
        = case when actor.home_count + actor.other_count > 0 then 1 else 0 end,
      'overlapping IDs do not reveal both companies to ' || actor.label);
    perform pg_temp.equity_reject('select posting_id from public.ocf_objects', '42501',
      'private posting ID for ' || actor.label);
    perform pg_temp.equity_reject('select batch_size from public.ocf_objects', '42501',
      'private batch size for ' || actor.label);
    perform pg_temp.equity_reject('select to_jsonb(o) from public.ocf_objects as o', '42501',
      'whole-row projection for ' || actor.label);
    perform pg_temp.equity_reject('select approval_id, proposed_by, approved_by from public.equity_postings', '42501',
      'journal evidence for ' || actor.label);

    foreach target in array array['ocf_objects', 'equity_postings'] loop
      perform pg_temp.equity_reject(format('insert into public.%I default values', target), '42501',
        'insert denied for ' || actor.label);
      perform pg_temp.equity_reject(format('update public.%I set id = id', target), '42501',
        'update denied for ' || actor.label);
      perform pg_temp.equity_reject(format('delete from public.%I', target), '42501',
        'delete denied for ' || actor.label);
      perform pg_temp.equity_reject(format('truncate public.%I', target), '42501',
        'truncate denied for ' || actor.label);
    end loop;
    reset role;
  end loop;

  foreach role_name in array array['anon', 'service_role'] loop
    -- A spoofed or residual user claim must not make the service or anonymous role a reader.
    perform set_config('request.jwt.claims', jsonb_build_object(
      'sub', pg_temp.equity_id('admin'), 'role', 'authenticated', 'is_anonymous', false)::text, true);
    execute format('set local role %I', role_name);
    perform pg_temp.equity_reject(
      format('select payload from public.ocf_objects where company_id = %L', home), '42501',
      'company-filtered select denied for ' || role_name);
    foreach target in array array['ocf_objects', 'equity_postings'] loop
      perform pg_temp.equity_reject(format('select company_id, id from public.%I', target), '42501',
        'select denied for ' || role_name);
      perform pg_temp.equity_reject(format('insert into public.%I default values', target), '42501',
        'insert denied for ' || role_name);
      perform pg_temp.equity_reject(format('update public.%I set id = id', target), '42501',
        'update denied for ' || role_name);
      perform pg_temp.equity_reject(format('delete from public.%I', target), '42501',
        'delete denied for ' || role_name);
      perform pg_temp.equity_reject(format('truncate public.%I', target), '42501',
        'truncate denied for ' || role_name);
    end loop;
    reset role;
  end loop;

  perform set_config('request.jwt.claims', '{}', true);
  perform pg_temp.equity_assert(
    not exists (
      select 1 from pg_catalog.pg_proc as p
      join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'opencharter_private'
        and p.proname in ('check_equity_posting_actors', 'equity_batch_sha256',
          'check_equity_posting_batch', 'equity_ocf_id_sha256')
        and (has_function_privilege('anon', p.oid, 'execute')
          or has_function_privilege('authenticated', p.oid, 'execute')
          or has_function_privilege('service_role', p.oid, 'execute'))
    ), 'storage helpers are inaccessible');
end;
$$;

-- Mutate only the Auth row while reusing the same JWT and Equity membership.
do $$
declare
  actor_id uuid := pg_temp.equity_id('member');
  home uuid := pg_temp.equity_id('home');
  away uuid := pg_temp.equity_id('foreign');
  account_state record;
  claims jsonb;
  expected_count integer;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  for account_state in select * from (values
    ('active ban', statement_timestamp() + interval '1 day', null::timestamptz, false, false),
    ('expired ban', statement_timestamp() - interval '1 day', null::timestamptz, false, true),
    ('soft deletion', null, statement_timestamp(), false, false),
    ('restored account', null, null, false, true),
    ('anonymous Auth user', null, null, true, false)
  ) as states(label, banned_until, deleted_at, is_anonymous, allowed) loop
    update auth.users set banned_until = account_state.banned_until, deleted_at = account_state.deleted_at,
      is_anonymous = account_state.is_anonymous where id = actor_id;
    expected_count := case when account_state.allowed then 4 else 0 end;

    foreach claims in array array[
      jsonb_build_object('sub', actor_id, 'is_anonymous', false), jsonb_build_object('sub', actor_id)
    ] loop
      perform set_config('request.jwt.claims', claims::text, true);
      set local role authenticated;
      perform pg_temp.equity_assert(
        (select count(id) from public.ocf_objects where company_id = home) = expected_count
        and not exists (select id from public.ocf_objects where company_id = away),
        'direct Equity RLS with unchanged grant and ' || account_state.label);
      reset role;
    end loop;
  end loop;
  update auth.users set is_anonymous = false where id = actor_id;

  -- The membership foreign key prevents an orphaned grant. Check the session gate itself.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid())::text, true);
  set local role authenticated;
  perform pg_temp.equity_assert(not opencharter_private.has_equity_ledger_session(),
    'legacy session with missing Auth user is denied');
  perform pg_temp.equity_reject('select id from auth.users', '42501', 'session helper grants no Auth table read');
  reset role;

  perform set_config('request.jwt.claim.sub', actor_id::text, true);
  perform set_config('request.jwt.claims', '[]', true);
  set local role authenticated;
  perform pg_temp.equity_assert(not exists (select id from public.ocf_objects), 'malformed claims object is denied');
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end;
$$;

create function pg_temp.equity_bad_batch(p_case text)
returns void language plpgsql as $$
declare
  first_object jsonb := pg_temp.equity_payload('synthetic-first');
  second_object jsonb := pg_temp.equity_payload('synthetic-second');
  approved_objects jsonb := jsonb_build_array(first_object, second_object);
  prior_revision bigint := case when p_case = 'wrong revision' then 1 else 0 end;
  reviewed_tenant text := case when p_case = 'wrong tenant' then 'foreign' else 'failed' end;
  reviewed_intent text := case when p_case = 'wrong intent' then 'import_ocf' else 'post_native' end;
begin
  perform pg_temp.equity_journal('failed', 'candidate', 1, approved_objects,
    p_digest => opencharter_private.equity_batch_sha256(
      pg_temp.equity_id(reviewed_tenant), reviewed_intent, prior_revision, approved_objects));

  if p_case = 'changed payload' then
    first_object := jsonb_set(first_object, '{comments}', '["Altered fictional field"]');
  end if;
  if p_case = 'reordered payloads' then
    perform pg_temp.equity_object('failed', 'candidate', 1, 'native', 2, 2, first_object);
    perform pg_temp.equity_object('failed', 'candidate', 1, 'native', 2, 1, second_object);
  elsif p_case <> 'missing all objects' then
    perform pg_temp.equity_object('failed', 'candidate', 1, 'native', 2, 1, first_object);
    if p_case <> 'missing one object' then
      perform pg_temp.equity_object('failed', 'candidate', 1, 'native', 2, 2, second_object);
    end if;
  end if;
  -- Force the deferred constraint inside the expected-failure subtransaction.
  set constraints public.equity_postings_complete immediate;
end;
$$;

do $$
declare
  fixture jsonb := pg_temp.equity_payload('synthetic-new');
  invalid_actor text;
  violation text;
  changed_payload jsonb;
  target text;
  failed_company uuid := pg_temp.equity_id('failed');
  home uuid := pg_temp.equity_id('home');
begin
  foreach invalid_actor in array array['unscoped', 'counsel', 'finance', 'advisor', 'foreign-admin', 'nonmember', 'missing'] loop
    perform pg_temp.equity_reject(format(
      'select pg_temp.equity_journal(''home'', ''candidate'', 3, %L, p_proposer => %L)',
      jsonb_build_array(fixture), invalid_actor), '23514', 'invalid proposer ' || invalid_actor);
  end loop;
  foreach invalid_actor in array array['member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'nonmember', 'missing'] loop
    perform pg_temp.equity_reject(format(
      'select pg_temp.equity_journal(''home'', ''candidate'', 3, %L, p_approver => %L)',
      jsonb_build_array(fixture), invalid_actor), '23514', 'invalid approver ' || invalid_actor);
  end loop;

  perform pg_temp.equity_reject(format('select pg_temp.equity_journal(''home'', ''candidate'', 3, %L, p_request => ''native'')',
    jsonb_build_array(fixture)), '23505', 'request replay', 'equity_postings_company_id_request_id_key');
  perform pg_temp.equity_reject(format('select pg_temp.equity_journal(''home'', ''candidate'', 3, %L, p_approval => ''native'')',
    jsonb_build_array(fixture)), '23505', 'approval replay', 'equity_postings_company_id_approval_id_key');
  perform pg_temp.equity_reject(format('select pg_temp.equity_journal(''home'', ''native'', 3, %L, p_request => ''new'', p_approval => ''new'')',
    jsonb_build_array(fixture)), '23505', 'duplicate journal ID', 'equity_postings_pkey');
  perform pg_temp.equity_reject(format('select pg_temp.equity_journal(''home'', ''candidate'', 2, %L)',
    jsonb_build_array(fixture)), '23505', 'duplicate revision', 'equity_postings_company_id_ledger_revision_key');
  perform pg_temp.equity_reject(format('select pg_temp.equity_journal(''failed'', ''candidate'', 2, %L)',
    jsonb_build_array(fixture)), '23503', 'previous revision exists only in another tenant');
  perform pg_temp.equity_reject(format('select pg_temp.equity_journal(''home'', ''candidate'', 0, %L)',
    jsonb_build_array(fixture)), '23514', 'invalid initial revision');
  perform pg_temp.equity_reject('select pg_temp.equity_journal(''home'', ''candidate'', 3, ''[]'')',
    '23514', 'empty batch');
  perform pg_temp.equity_reject(format(
    'select pg_temp.equity_journal(''home'', ''candidate'', 3, %L, p_digest => decode(''00'', ''hex''))',
    jsonb_build_array(fixture)), '23514', 'invalid digest length');
  perform pg_temp.equity_reject(format(
    'insert into public.equity_postings (company_id, ledger_revision, request_id, approval_id, proposed_by, approved_by,
      proposed_at, approved_at, posted_at, intent, batch_size, batch_sha256)
    select company_id, 3, gen_random_uuid(), gen_random_uuid(), proposed_by, approved_by, approved_at, proposed_at,
      posted_at, intent, batch_size, batch_sha256 from public.equity_postings where company_id = %L and ledger_revision = 1',
    home), '23514', 'approval must follow proposal');

  foreach violation in array array['missing all objects', 'missing one object', 'changed payload', 'reordered payloads',
    'wrong intent', 'wrong tenant', 'wrong revision'] loop
    perform pg_temp.equity_reject(format('select pg_temp.equity_bad_batch(%L)', violation), '23514', violation);
    perform pg_temp.equity_assert(
      not exists (select 1 from public.equity_postings where company_id = failed_company)
      and not exists (select 1 from public.ocf_objects where company_id = failed_company),
      'failed batch leaves no journal or objects');
  end loop;

  perform pg_temp.equity_journal('home', 'candidate', 3, jsonb_build_array(fixture));
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''native'', 1, ''native'', 2, 3, %L)', fixture),
    '23514', 'cannot append a row to a completed batch');
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''foreign-only'', 2, ''native'', 3, 3, %L)', fixture),
    '23503', 'foreign journal ID even when the home revision exists');
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''candidate'', 3, ''external'', 1, 1, %L)', fixture),
    '23503', 'source must match the journal intent');
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''candidate'', 4, ''native'', 1, 1, %L)', fixture),
    '23503', 'object revision must match the journal');
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''candidate'', 3, ''native'', 2, 2, %L)', fixture),
    '23503', 'object cannot claim a different batch size');
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''candidate'', 3, ''native'', 1, 0, %L)', fixture),
    '23514', 'positions start at one');
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''candidate'', 3, ''native'', 1, 1, %L, p_id => ''native-1'')',
    fixture), '23505', 'duplicate internal object ID', 'ocf_objects_pkey');
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''candidate'', 3, ''native'', 1, 1, %L)',
    pg_temp.equity_payload('Shared Synthetic ID')), '23505', 'duplicate OCF ID', 'ocf_objects_company_ocf_id_key');
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''candidate'', 3, ''native'', 1, 1, %L)',
    jsonb_set(pg_temp.equity_payload('Shared Synthetic ID'), '{object_type}', '"STOCK_CLASS"')),
    '23505', 'same OCF ID under another type', 'ocf_objects_company_ocf_id_key');
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''candidate'', 3, ''native'', 1, 1, %L, p_ocf_id => ''wrong'')',
    fixture), '23514', 'payload ID must match exact stored ID');
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''candidate'', 3, ''native'', 1, 1, %L, p_type => ''stakeholder'')',
    fixture), '23514', 'payload type must match exact stored type');
  foreach changed_payload in array array['[]'::jsonb, 'null'::jsonb, fixture - 'id', fixture - 'object_type',
    jsonb_set(fixture, '{id}', '42'), jsonb_set(fixture, '{object_type}', 'false'),
    jsonb_set(fixture, '{id}', 'null'), jsonb_set(fixture, '{object_type}', 'null')] loop
    perform pg_temp.equity_reject(format(
      'select pg_temp.equity_object(''home'', ''candidate'', 3, ''native'', 1, 1, %L, p_ocf_id => %L, p_type => %L)',
      changed_payload, coalesce(changed_payload ->> 'id', fixture ->> 'id'),
      coalesce(changed_payload ->> 'object_type', fixture ->> 'object_type')),
      '23514', 'payload framing rejects missing or wrong-type identity');
  end loop;

  perform pg_temp.equity_object('home', 'candidate', 3, 'native', 1, 1, fixture);
  perform pg_temp.equity_reject(format('select pg_temp.equity_object(''home'', ''candidate'', 3, ''native'', 1, 1, %L, p_id => ''another'')',
    pg_temp.equity_payload('synthetic-new-duplicate-position')),
    '23505', 'duplicate batch position', 'ocf_objects_company_id_ledger_revision_position_key');
  set constraints public.equity_postings_complete immediate;

  foreach target in array array['ocf_objects', 'equity_postings'] loop
    perform pg_temp.equity_reject(format('update public.%I set id = id', target), '55000', 'owner cannot update history');
    perform pg_temp.equity_reject(format('delete from public.%I', target), '55000', 'owner cannot delete history');
  end loop;
  perform pg_temp.equity_reject('truncate public.ocf_objects', '55000', 'owner cannot truncate objects');
  perform pg_temp.equity_reject('truncate public.equity_postings, public.ocf_objects', '55000',
    'owner cannot truncate the journal');

  delete from public.memberships where company_id = home and user_id = pg_temp.equity_id('member');
  perform pg_temp.equity_assert(
    (select proposed_by = pg_temp.equity_id('member') from public.equity_postings where company_id = home and ledger_revision = 1),
    'membership revocation preserves historical actor identity');
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.equity_id('member'), 'role', 'authenticated', 'is_anonymous', false)::text, true);
  set local role authenticated;
  perform pg_temp.equity_assert(
    not exists (select id from public.ocf_objects where company_id = home)
    and not exists (select id from public.ocf_objects),
    'current membership revocation removes object reads');
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
end;
$$;
