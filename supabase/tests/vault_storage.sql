-- The DB runner wraps these fixtures and checks in a rollback-only transaction.
create temporary table vault_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.vault_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end; $$;

create function pg_temp.vault_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.vault_test') || p_label)::uuid;
$$;

create function pg_temp.vault_require(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.vault_denied(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Failed: % (expected SQLSTATE %)', p_label, p_code;
exception when others then
  if sqlstate <> p_code then raise exception 'Failed: % (expected %, got %)', p_label, p_code, sqlstate; end if;
end;
$$;

-- Encodings only. These fixtures contain no encrypted files or usable keys.
create function pg_temp.vault_payload(p_size integer)
returns jsonb language sql immutable as $$
  select jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22),
    'ciphertext', repeat('A', (4 * p_size + 2) / 3));
$$;

create function pg_temp.vault_insert_version(
  p_company text default 'home', p_document text default 'record', p_version integer default 3,
  p_size integer default 1, p_media_type text default 'application/pdf', p_digest text default repeat('0', 64),
  p_payload jsonb default pg_temp.vault_payload(1)
)
returns void language sql as $$
  insert into public.document_versions (company_id, document_id, version_number, media_type,
    size_bytes, content_sha256, encrypted_payload, created_by)
  values (pg_temp.vault_id(p_company), pg_temp.vault_id(p_document), p_version, p_media_type,
    p_size, p_digest, p_payload, pg_temp.vault_id('admin'));
$$;

insert into auth.users (id, email)
select pg_temp.vault_id(who), pg_temp.vault_id(who)::text || '@example.test'
from unnest(array['admin', 'member', 'counsel', 'counsel-no-legal', 'finance', 'advisor', 'outsider', 'foreign-admin']) as person(who);

insert into public.companies (id, name)
select pg_temp.vault_id(company), 'Fictional vault test company'
from unnest(array['home', 'foreign', 'without-key']) as tenant(company);

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.vault_id(company), pg_temp.vault_id(who), role, scopes
from (values
  ('home', 'admin', 'admin', array[]::text[]),
  ('home', 'member', 'member', array['record', 'legal']),
  ('home', 'counsel', 'counsel', array['legal', 'governance']),
  ('home', 'counsel-no-legal', 'counsel', array['governance']),
  ('home', 'finance', 'finance', array['compliance', 'equity']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('foreign', 'foreign-admin', 'admin', array[]::text[])
) as person(company, who, role, scopes);

-- Exercise the storage constraints as the schema owner. The worker uses the RPCs in vault_writes.sql.
insert into public.company_keys (company_id, wrapped_key, updated_at)
select pg_temp.vault_id(company), pg_temp.vault_payload(32) || '{"masterKeyVersion":1}', '2026-01-01'
from unnest(array['home', 'foreign']) as tenant(company);

insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by, updated_at)
select pg_temp.vault_id(label), pg_temp.vault_id(company), 'Fictional ' || label, 'contracts', scope, privileged,
  pg_temp.vault_id(actor), '2026-01-01'
from (values
  ('record', 'home', 'record', false, 'admin'),
  ('legal', 'home', 'legal', false, 'counsel'),
  ('privileged', 'home', 'legal', true, 'counsel'),
  ('governance', 'home', 'governance', false, 'admin'),
  ('compliance', 'home', 'compliance', false, 'admin'),
  ('equity', 'home', 'equity', false, 'admin'),
  ('fundraising', 'home', 'fundraising', false, 'admin'),
  ('foreign-doc', 'foreign', 'record', false, 'foreign-admin'),
  ('without-key-doc', 'without-key', 'record', false, 'admin')
) as fixture(label, company, scope, privileged, actor);

insert into public.document_versions (company_id, document_id, version_number, media_type, size_bytes,
  content_sha256, encrypted_payload, created_by)
select company_id, id, 1, 'application/pdf', 0, repeat('0', 64), pg_temp.vault_payload(0), created_by
from public.documents where company_id in (pg_temp.vault_id('home'), pg_temp.vault_id('foreign'));

insert into public.document_versions (company_id, document_id, version_number, media_type, size_bytes,
  content_sha256, encrypted_payload, created_by)
values (pg_temp.vault_id('home'), pg_temp.vault_id('record'), 2, 'application/pdf', 8388608,
  repeat('1', 64), pg_temp.vault_payload(8388608), pg_temp.vault_id('admin'));

do $$
declare
  target uuid := pg_temp.vault_id('home');
  wrapped jsonb;
  invalid jsonb;
  label text;
  insert_document text := 'insert into public.documents (company_id, title, folder, workspace_scope, privileged, created_by) ';
begin
  select wrapped_key into strict wrapped from public.company_keys where company_id = target;
  perform pg_temp.vault_require(wrapped = pg_temp.vault_payload(32) || '{"masterKeyVersion":1}', 'stored wrapped key');
  update public.company_keys set wrapped_key = wrapped || '{"masterKeyVersion":2}' where company_id = target;
  perform pg_temp.vault_require((select wrapped_key ->> 'masterKeyVersion' = '2' and updated_at = statement_timestamp()
    from public.company_keys where company_id = target), 'rewrapping touches key timestamp');
  perform pg_temp.vault_denied(format('insert into public.company_keys (company_id, wrapped_key) values (%L, %L)',
    target, wrapped), '23505', 'one wrapped key per company');
  foreach invalid in array array[
    '[]'::jsonb, wrapped - 'tag', wrapped || '{"masterKeyVersion":0}', wrapped || '{"masterKeyVersion":1.5}',
    wrapped || '{"masterKeyVersion":9007199254740992}', wrapped || '{"masterKeyVersion":"1"}',
    wrapped || '{"formatVersion":2}', wrapped || '{"extra":true}', wrapped || '{"ciphertext":null}'
  ] loop
    perform pg_temp.vault_denied(format('update public.company_keys set wrapped_key = %L where company_id = %L',
      invalid, target), '23514', 'invalid wrapped key envelope');
  end loop;

  update public.documents set title = 'Fictional renamed document', folder = 'formation'
  where company_id = target and id = pg_temp.vault_id('record');
  perform pg_temp.vault_require((select title = 'Fictional renamed document' and folder = 'formation'
    and updated_at = statement_timestamp() from public.documents where company_id = target and id = pg_temp.vault_id('record')),
    'editing document metadata touches timestamp');
  for label in select unnest(array['unknown folder', 'unknown scope', 'privilege outside Legal']) loop
    perform pg_temp.vault_denied(insert_document || format('values (%L, ''Fictional invalid document'', %L, %L, %L, %L)',
      target, case when label = 'unknown folder' then 'unknown' else 'formation' end,
      case when label = 'unknown scope' then 'unknown' else 'record' end,
      label = 'privilege outside Legal', pg_temp.vault_id('admin')), '23514', label);
  end loop;

  perform pg_temp.vault_insert_version();
  perform pg_temp.vault_require((select array_agg(version_number order by version_number desc) = array[3, 2, 1]
    from public.document_versions where company_id = target and document_id = pg_temp.vault_id('record')),
    'versions have stable descending order');
  perform pg_temp.vault_require((select encrypted_payload ->> 'ciphertext' = '' and size_bytes = 0
    from public.document_versions where company_id = target and document_id = pg_temp.vault_id('record') and version_number = 1),
    'storage preserves the original encrypted envelope');
  perform pg_temp.vault_denied('select pg_temp.vault_insert_version(p_version => 1)',
    '23505', 'duplicate tenant document version order');
  foreach label in array array[
    'p_version => 0', 'p_version => 4, p_size => -1',
    'p_version => 4, p_size => 8388609, p_payload => pg_temp.vault_payload(8388609)',
    'p_version => 4, p_digest => ''invalid''', 'p_version => 4, p_media_type => ''text/plain; charset=utf-8'''
  ] loop
    perform pg_temp.vault_denied('select pg_temp.vault_insert_version(' || label || ')', '23514', label);
  end loop;
  foreach invalid in array array[
    '"invalid"'::jsonb, pg_temp.vault_payload(0), pg_temp.vault_payload(1) - 'tag',
    pg_temp.vault_payload(1) || '{"plaintext":null}', pg_temp.vault_payload(1) || '{"formatVersion":2}',
    pg_temp.vault_payload(1) || '{"ciphertext":"A="}', pg_temp.vault_payload(1) || '{"ciphertext":"AB"}',
    pg_temp.vault_payload(1) || '{"ciphertext":42}', pg_temp.vault_payload(1) || '{"nonce":null}'
  ] loop
    perform pg_temp.vault_denied(format('select pg_temp.vault_insert_version(p_version => 4, p_payload => %L)', invalid),
      '23514', 'invalid version payload envelope');
  end loop;
  perform pg_temp.vault_denied('select pg_temp.vault_insert_version(p_document => ''foreign-doc'')',
    '23503', 'cross-tenant version link');
  perform pg_temp.vault_denied('select pg_temp.vault_insert_version(p_company => ''without-key'', p_document => ''without-key-doc'')',
    '23503', 'version requires a persisted key for its company');

  set local role service_role;
  perform pg_temp.vault_denied('update public.documents set privileged = false', '42501', 'worker cannot downgrade privilege');
  perform pg_temp.vault_denied('update public.documents set company_id = company_id', '42501', 'worker cannot move document tenant');
  perform pg_temp.vault_denied('update public.company_keys set company_id = company_id', '42501', 'worker cannot move key tenant');
  perform pg_temp.vault_denied('update public.company_keys set wrapped_key = wrapped_key', '42501', 'worker cannot replace a wrapped key');
  perform pg_temp.vault_denied('update public.documents set title = title, folder = folder', '42501', 'worker cannot edit document metadata directly');
  perform pg_temp.vault_denied('update public.document_versions set version_number = version_number', '42501', 'worker cannot update versions');
  foreach label in array array['company_keys', 'documents', 'document_versions'] loop
    perform pg_temp.vault_denied(format('select * from public.%I', label), '42501', 'worker cannot directly read ' || label);
    perform pg_temp.vault_denied(format('insert into public.%I default values', label), '42501', 'worker cannot directly insert ' || label);
    perform pg_temp.vault_denied(format('delete from public.%I', label), '42501', 'worker cannot delete ' || label);
    perform pg_temp.vault_denied(format('truncate public.%I', label), '42501', 'worker cannot truncate ' || label);
  end loop;
end;
$$;

reset role;

do $$
declare
  subject record;
  target record;
  section record;
  actual integer;
  home uuid := pg_temp.vault_id('home');
  foreign_company uuid := pg_temp.vault_id('foreign');
  test_table text;
  visible boolean;
  helper boolean;
begin
  foreach test_table in array array['company_keys', 'documents', 'document_versions'] loop
    perform pg_temp.vault_require((select relrowsecurity from pg_class where oid = ('public.' || test_table)::regclass),
      'RLS enabled on ' || test_table);
    perform pg_temp.vault_require((select array_agg(cmd order by cmd) = array['DELETE', 'INSERT', 'SELECT', 'UPDATE']
      from pg_policies where schemaname = 'public' and tablename = test_table), 'four policies on ' || test_table);
  end loop;

  for subject in select * from (values
    ('admin', true, array['record', 'legal', 'governance', 'compliance', 'equity', 'fundraising']),
    ('member', false, array['record', 'legal']),
    ('counsel', true, array['legal', 'governance']),
    ('counsel-no-legal', true, array['governance']),
    ('finance', false, array['compliance', 'equity']),
    ('advisor', false, array['fundraising']),
    ('foreign-admin', false, array[]::text[]),
    ('outsider', false, array[]::text[]),
    ('guest', false, array[]::text[]),
    ('no-subject', false, array[]::text[]),
    ('anonymous', false, array[]::text[])
  ) as subjects(who, privileged, scopes) loop
    perform set_config('request.jwt.claims', '{}', true);
    perform set_config('request.jwt.claim.sub', case when subject.who = 'no-subject' then ''
      when subject.who = 'anonymous' then pg_temp.vault_id('admin')::text else pg_temp.vault_id(subject.who)::text end, true);
    execute format('set local role %I', case when subject.who = 'anonymous' then 'anon' else 'authenticated' end);

    for target in select * from (values ('company_keys'), ('documents'), ('document_versions')) as targets(table_name) loop
      if target.table_name = 'company_keys' or subject.who = 'anonymous' then
        perform pg_temp.vault_denied(format('select id from public.%I where company_id = %L', target.table_name, home),
          '42501', subject.who || ' denied select on ' || target.table_name);
      end if;
      perform pg_temp.vault_denied(format('insert into public.%I default values', target.table_name),
        '42501', subject.who || ' denied insert on ' || target.table_name);
      perform pg_temp.vault_denied(format('update public.%I set id = id where company_id = %L', target.table_name, home),
        '42501', subject.who || ' denied update on ' || target.table_name);
      perform pg_temp.vault_denied(format('delete from public.%I where company_id = %L', target.table_name, home),
        '42501', subject.who || ' denied delete on ' || target.table_name);
    end loop;
    perform pg_temp.vault_denied('select encrypted_payload from public.document_versions', '42501', subject.who || ' denied ciphertext');
    perform pg_temp.vault_denied('select * from public.document_versions', '42501', subject.who || ' denied version star projection');

    if subject.who = 'anonymous' then
      perform pg_temp.vault_denied(format('select opencharter_private.can_read_document(%L, %L)', home, pg_temp.vault_id('record')),
        '42501', 'anonymous denied access helper');
    else
      for section in select * from (values
        ('record', 'record', false, home, 3), ('legal', 'legal', false, home, 1),
        ('privileged', 'legal', true, home, 1), ('governance', 'governance', false, home, 1),
        ('compliance', 'compliance', false, home, 1), ('equity', 'equity', false, home, 1),
        ('fundraising', 'fundraising', false, home, 1), ('foreign-doc', 'record', false, foreign_company, 1)
      ) as sections(label, scope, privileged, company, versions) loop
        visible := case when section.company = foreign_company then subject.who = 'foreign-admin'
          else section.scope = any(subject.scopes) and (not section.privileged or subject.privileged) end;
        select count(id) into actual from public.documents
        where company_id = section.company and id = pg_temp.vault_id(section.label);
        perform pg_temp.vault_require(actual = visible::integer, subject.who || ' document visibility ' || section.label);
        select count(content_sha256) into actual from public.document_versions
        where company_id = section.company and document_id = pg_temp.vault_id(section.label);
        perform pg_temp.vault_require(actual = visible::integer * section.versions, subject.who || ' version visibility ' || section.label);
        helper := opencharter_private.can_read_document(section.company, pg_temp.vault_id(section.label));
        perform pg_temp.vault_require(helper = visible, subject.who || ' helper visibility ' || section.label);
      end loop;
      perform pg_temp.vault_require(not opencharter_private.can_read_document(home, pg_temp.vault_id('foreign-doc')),
        subject.who || ' helper rejects mismatched tenant and document ID');
      perform pg_temp.vault_require(not opencharter_private.can_access_document_scope(home, 'invalid', false),
        subject.who || ' helper rejects invalid scope');
      perform pg_temp.vault_require(not opencharter_private.can_access_document_scope(home, 'record', true),
        subject.who || ' helper rejects privilege outside Legal');
    end if;
    reset role;
  end loop;

  perform pg_temp.vault_denied(format('update public.documents set privileged = false where company_id = %L and id = %L',
    home, pg_temp.vault_id('privileged')), '23514', 'trigger rejects changing document privilege');
  perform pg_temp.vault_denied(format('update public.documents set workspace_scope = ''legal'' where company_id = %L and id = %L',
    home, pg_temp.vault_id('record')), '23514', 'trigger rejects changing document workspace scope');
  perform pg_temp.vault_denied(format('update public.document_versions set version_number = version_number where company_id = %L',
    home), '55000', 'append-only trigger rejects version updates');
  perform pg_temp.vault_denied(format('delete from public.document_versions where company_id = %L', home),
    '55000', 'append-only trigger rejects version deletion');
  -- Verify the guard independently of tables that reference document versions.
  perform pg_temp.vault_require(exists (
    select 1 from pg_catalog.pg_trigger as t
    where t.tgrelid = 'public.document_versions'::regclass and t.tgname = 'document_versions_append_only'
      and (t.tgtype & 35) = 34 and t.tgenabled = 'O' and not t.tgisinternal
      and t.tgqual is null and t.tgnargs = 0
      and t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
  ), 'versions have an unconditional before truncate guard');

  delete from public.memberships where company_id = home and user_id = pg_temp.vault_id('counsel');
  perform set_config('request.jwt.claim.sub', pg_temp.vault_id('counsel')::text, true);
  set local role authenticated;
  perform pg_temp.vault_require(not opencharter_private.can_read_document(home, pg_temp.vault_id('privileged')),
    'revocation removes privileged access while preserving documents and their history');
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

-- Vault write RPCs use the same synthetic tenants and fixtures.
insert into public.memberships (company_id, user_id, role, workspace_scopes) values
  (pg_temp.vault_id('home'), pg_temp.vault_id('counsel'), 'counsel', array['legal', 'governance', 'equity']),
  (pg_temp.vault_id('without-key'), pg_temp.vault_id('admin'), 'admin', array[]::text[]),
  (pg_temp.vault_id('without-key'), pg_temp.vault_id('member'), 'member', array['record']);

create function pg_temp.vault_key(
  p_company text default 'without-key', p_actor text default 'admin', p_scope text default 'record',
  p_privileged boolean default false, p_candidate jsonb default pg_temp.vault_payload(32) || '{"masterKeyVersion":1}'
)
returns jsonb language sql as $$
  select public.ensure_vault_company_key(
    pg_temp.vault_id(p_company), pg_temp.vault_id(p_actor), p_scope, p_privileged, p_candidate
  );
$$;

create function pg_temp.vault_create(
  p_document text, p_actor text default 'admin', p_company text default 'home', p_scope text default 'record',
  p_privileged boolean default false, p_title text default 'Fictional vault upload', p_folder text default 'contracts',
  p_size integer default 1, p_media_type text default 'application/pdf', p_digest text default repeat('0', 64),
  p_payload jsonb default pg_temp.vault_payload(1)
)
returns jsonb language sql as $$
  select public.create_vault_document(pg_temp.vault_id(p_company), pg_temp.vault_id(p_actor),
    pg_temp.vault_id(p_document), pg_temp.vault_id(p_document || '-v1'), p_title, p_folder, p_scope, p_privileged,
    p_media_type, p_size, p_digest, p_payload);
$$;

create function pg_temp.vault_append(
  p_document text, p_version text, p_expected text, p_actor text default 'admin', p_company text default 'home',
  p_size integer default 1, p_media_type text default 'application/pdf', p_digest text default repeat('1', 64),
  p_payload jsonb default pg_temp.vault_payload(1)
)
returns jsonb language sql as $$
  select public.append_vault_document_version(pg_temp.vault_id(p_company), pg_temp.vault_id(p_actor),
    pg_temp.vault_id(p_document), pg_temp.vault_id(p_version), pg_temp.vault_id(p_expected),
    p_media_type, p_size, p_digest, p_payload);
$$;

do $$
declare
  db_role text;
  call text;
begin
  perform set_config('request.jwt.claim.sub', pg_temp.vault_id('admin')::text, true);
  foreach db_role in array array['anon', 'authenticated'] loop
    execute format('set local role %I', db_role);
    foreach call in array array[
      'pg_temp.vault_key()', 'pg_temp.vault_create(''write-rpc-acl'')',
      'pg_temp.vault_append(''record'', ''write-rpc-acl-v2'', ''record-v1'')'
    ] loop
      perform pg_temp.vault_denied('select ' || call, '42501', db_role || ' cannot execute ' || call);
    end loop;
    reset role;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

do $$
declare
  candidate_one jsonb := pg_temp.vault_payload(32) || '{"masterKeyVersion":1}';
  candidate_two jsonb := pg_temp.vault_payload(32) || '{"masterKeyVersion":2}';
  receipt jsonb;
  third_receipt jsonb;
  privileged_receipt jsonb;
  input text;
  subject record;
  stored_key public.company_keys;
  first_event public.events;
  second_event public.events;
  third_event public.events;
  target uuid := pg_temp.vault_id('write-main');
  home uuid := pg_temp.vault_id('home');
begin
  set local role service_role;
  perform pg_temp.vault_denied('select opencharter_private.lock_vault_actor(null, null)', '42501', 'worker cannot call internal helper');
  perform pg_temp.vault_denied('select * from public.events', '42501', 'worker cannot read vault history directly');
  perform pg_temp.vault_denied('insert into public.events default values', '42501', 'worker cannot forge history');

  perform pg_temp.vault_denied('select pg_temp.vault_key(p_actor => null)', '42501', 'key requires an actor');
  perform pg_temp.vault_denied('select pg_temp.vault_key(p_company => null)', '42501', 'key requires a company');
  perform pg_temp.vault_denied('select pg_temp.vault_key(p_actor => ''foreign-admin'')', '42501', 'key actor must belong to company');
  perform pg_temp.vault_denied('select pg_temp.vault_key(p_actor => ''member'', p_scope => ''legal'')', '42501', 'key scope authorization');
  perform pg_temp.vault_denied('select pg_temp.vault_key(p_company => ''home'', p_actor => ''member'', p_scope => ''legal'', p_privileged => true)',
    '42501', 'key privileged scope authorization');
  perform pg_temp.vault_denied('select pg_temp.vault_key(p_candidate => null)', '22023', 'key requires a candidate');
  perform pg_temp.vault_denied('select pg_temp.vault_key(p_candidate => pg_temp.vault_payload(32))', '22023', 'key rejects invalid candidate');
  perform pg_temp.vault_denied('select pg_temp.vault_create(''write-no-key'', p_company => ''without-key'')', 'P0002', 'upload requires key');
  begin
    perform pg_temp.vault_key(p_actor => 'member', p_candidate => candidate_two);
    raise exception 'Synthetic initializer rollback' using errcode = 'ZT002';
  exception when sqlstate 'ZT002' then
    null;
  end;
  perform pg_temp.vault_require(pg_temp.vault_key(p_candidate => candidate_one) = candidate_one, 'first valid key candidate is stored');
  perform pg_temp.vault_require(pg_temp.vault_key(p_actor => 'member', p_candidate => candidate_two) = candidate_one,
    'competing initializer receives the winner instead of replacing it');
  perform pg_temp.vault_denied('select pg_temp.vault_key(p_candidate => pg_temp.vault_payload(32))',
    '22023', 'key rejects invalid candidate even after a winner');

  for subject in select * from (values
    ('admin', 'legal', true, true),
    ('member', 'record', false, true),
    ('member', 'legal', false, true),
    ('member', 'legal', true, false),
    ('counsel', 'legal', true, true),
    ('counsel', 'record', false, false),
    ('counsel', 'equity', false, false),
    ('counsel-no-legal', 'legal', true, false),
    ('finance', 'compliance', false, true),
    ('finance', 'equity', false, false),
    ('advisor', 'fundraising', false, true),
    ('advisor', 'legal', false, false),
    ('foreign-admin', 'record', false, false),
    ('outsider', 'record', false, false),
    ('guest', 'record', false, false)
  ) as subjects(actor, scope, privileged, allowed) loop
    input := 'write-role-' || subject.actor || '-' || subject.scope || '-' || subject.privileged;
    if subject.allowed then
      receipt := pg_temp.vault_create(input, subject.actor, 'home', subject.scope, subject.privileged);
      perform pg_temp.vault_require(receipt ->> 'created_by' = pg_temp.vault_id(subject.actor)::text,
        subject.actor || ' creates vault document in ' || subject.scope);
      receipt := pg_temp.vault_append(input, input || '-v2', input || '-v1', subject.actor);
      perform pg_temp.vault_require(receipt -> 'version_number' = '2',
        subject.actor || ' appends vault version in ' || subject.scope);
    else
      perform pg_temp.vault_denied(format('select pg_temp.vault_create(%L, %L, ''home'', %L, %L)',
        input, subject.actor, subject.scope, subject.privileged), '42501', subject.actor || ' cannot write in ' || subject.scope);
    end if;
  end loop;

  foreach input in array array[
    'p_title => '' ''', 'p_title => repeat(''a'', 256)', 'p_folder => ''unknown''',
    'p_scope => ''invalid''', 'p_scope => null', 'p_privileged => true', 'p_privileged => null',
    'p_size => -1', 'p_size => 8388609', 'p_media_type => ''text/plain; charset=utf-8''',
    'p_digest => ''invalid''', 'p_payload => pg_temp.vault_payload(0)',
    'p_payload => pg_temp.vault_payload(1) || ''{"plaintext":"synthetic"}''::jsonb'
  ] loop
    perform pg_temp.vault_denied('select pg_temp.vault_create(''write-bad-input'', ' || input || ')', '22023', input);
  end loop;

  receipt := pg_temp.vault_create('write-main', p_actor => 'member');
  perform pg_temp.vault_require(receipt = jsonb_build_object(
    'company_id', home, 'document_id', target, 'document_version_id', pg_temp.vault_id('write-main-v1'),
    'version_number', 1, 'media_type', 'application/pdf', 'size_bytes', 1,
    'created_at', receipt -> 'created_at', 'created_by', pg_temp.vault_id('member')
  ) and receipt ->> 'created_at' is not null, 'creation response is an allowlisted receipt');

  perform pg_temp.vault_require(pg_temp.vault_create('write-main', p_actor => 'member',
    p_payload => pg_temp.vault_payload(1) || '{"nonce":"BAAAAAAAAAAAAAAA"}') = receipt,
    'equivalent create retry can reseal the same bytes');
  foreach input in array array[
    'p_actor => ''member'', p_title => ''Fictional changed title''',
    'p_actor => ''member'', p_folder => ''formation''', 'p_actor => ''member'', p_scope => ''legal''',
    'p_actor => ''member'', p_digest => repeat(''1'', 64)', 'p_actor => ''admin'''
  ] loop
    perform pg_temp.vault_denied('select pg_temp.vault_create(''write-main'', ' || input || ')', '23505', 'create conflict ' || input);
  end loop;
  perform pg_temp.vault_denied('select pg_temp.vault_create(''foreign-doc'')', '23505', 'cannot claim a foreign document ID');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''foreign-doc'', ''write-foreign-v2'', ''foreign-v1'')',
    'P0002', 'cannot append with a document from another company');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''write-main'', ''write-main-v2'', ''write-main-v1'', ''foreign-admin'')',
    '42501', 'cannot append as an actor in another company');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''write-main'', ''write-main-v2'', null)',
    '22023', 'append requires the expected version');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''write-main'', ''write-main-v2'', ''write-role-member-record-false-v1'')',
    '23505', 'cannot use a version from another document as the expected head');

  privileged_receipt := pg_temp.vault_create('write-privileged', 'counsel', 'home', 'legal', true);
  perform pg_temp.vault_require(privileged_receipt ->> 'document_id' = pg_temp.vault_id('write-privileged')::text,
    'counsel creates a privileged document');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''write-privileged'', ''write-privileged-v2'', ''write-privileged-v1'', ''member'')',
    'P0002', 'Legal membership alone does not grant privileged writes');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''write-privileged'', ''write-privileged-v2'', ''write-privileged-v1'', ''counsel-no-legal'')',
    'P0002', 'counsel requires current Legal scope');

  receipt := pg_temp.vault_append('write-main', 'write-main-v2', 'write-main-v1');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''write-main'', ''write-main-loser'', ''write-main-v1'')',
    '23505', 'only one append can extend the same expected head');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''write-main'', ''write-privileged-v1'', ''write-main-v2'')',
    '23505', 'cannot reuse a version UUID from another document');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''write-main'', ''write-main-v3'', ''write-main-v2'', p_payload => pg_temp.vault_payload(0))',
    '22023', 'append checks the payload envelope');
  third_receipt := pg_temp.vault_append('write-main', 'write-main-v3', 'write-main-v2');
  perform pg_temp.vault_require(receipt -> 'version_number' = '2' and third_receipt -> 'version_number' = '3',
    'appending allocates the next versions');

  perform pg_temp.vault_require(pg_temp.vault_append('write-main', 'write-main-v2', 'write-main-v1',
    p_payload => pg_temp.vault_payload(1) || '{"nonce":"BAAAAAAAAAAAAAAA"}') = receipt,
    'an equivalent append retry returns the prior receipt after a new head');
  foreach input in array array[
    '(''write-main'', ''write-main-v2'', ''write-main-v3'')',
    '(''write-main'', ''write-main-v2'', ''write-main-v1'', p_digest => repeat(''2'', 64))',
    '(''write-main'', ''write-main-v2'', ''write-main-v1'', p_actor => ''member'')'
  ] loop
    perform pg_temp.vault_denied('select pg_temp.vault_append' || input, '23505', 'append retry conflicts ' || input);
  end loop;
  reset role;

  select * into strict stored_key from public.company_keys where company_id = pg_temp.vault_id('without-key');
  perform pg_temp.vault_require(stored_key.wrapped_key = candidate_one and stored_key.created_by = pg_temp.vault_id('admin')
    and stored_key.created_at = stored_key.updated_at, 'competing initialization preserves the key and metadata');
  perform pg_temp.vault_require(not exists (
    select 1 from public.documents where id in (pg_temp.vault_id('write-no-key'), pg_temp.vault_id('write-bad-input'))
  ), 'invalid version and missing key roll back the document');

  select * into strict first_event from public.events
  where company_id = home and kind = 'vault.document.created' and payload ->> 'record_id' = target::text;
  select * into strict second_event from public.events where company_id = home and kind = 'vault.document.version_appended'
    and payload #>> '{source,document_version_id}' = pg_temp.vault_id('write-main-v2')::text;
  select * into strict third_event from public.events where company_id = home and kind = 'vault.document.version_appended'
    and payload #>> '{source,document_version_id}' = pg_temp.vault_id('write-main-v3')::text;
  perform pg_temp.vault_require((select count(*) = 3 from public.events where company_id = home and payload ->> 'record_id' = target::text),
    'each successful write has exactly one event, including retries');
  perform pg_temp.vault_require(first_event.created_by = pg_temp.vault_id('member')
    and second_event.created_by = pg_temp.vault_id('admin')
    and first_event.created_at < second_event.created_at and second_event.created_at < third_event.created_at
    and first_event.payload -> 'before' = 'null' and second_event.payload -> 'before' = first_event.payload -> 'after'
    and third_event.payload -> 'before' = second_event.payload -> 'after', 'history preserves actors, chronology and state');
  perform pg_temp.vault_require(second_event.payload = jsonb_build_object(
    'record_type', 'document', 'record_id', target,
    'source', jsonb_build_object('document_id', target, 'document_version_id', pg_temp.vault_id('write-main-v2')),
    'before', first_event.payload -> 'after',
    'after', jsonb_build_object(
      'title', 'Fictional vault upload', 'folder', 'contracts', 'workspace_scope', 'record',
      'privileged', false, 'metadata_revision', 1, 'tags', '[]'::jsonb, 'latest_version', receipt
    )
  ), 'event contains source and allowlisted metadata only');
  perform pg_temp.vault_require((select encrypted_payload = pg_temp.vault_payload(1) from public.document_versions
    where company_id = home and id = pg_temp.vault_id('write-main-v2')), 'retry preserves the committed envelope');
  perform pg_temp.vault_require((select array_agg(version_number order by version_number) = array[1, 2, 3]
    from public.document_versions where company_id = home and document_id = target), 'stale and rejected appends leave no versions');

  -- The creation replay uses the immutable original snapshot even after a later catalog edit.
  update public.documents set title = 'Fictional catalog edit' where company_id = home and id = target;
  set local role service_role;
  perform pg_temp.vault_require(pg_temp.vault_create('write-main', p_actor => 'member') -> 'version_number' = '1',
    'original create can be replayed after catalog editing');
  reset role;

  perform pg_temp.vault_denied('update public.events set payload = payload', '55000', 'vault events cannot be rewritten');
  perform pg_temp.vault_denied('delete from public.events', '55000', 'vault events cannot be deleted');
  perform pg_temp.vault_denied('truncate public.events', '55000', 'vault events cannot be truncated');

  for subject in select * from (values
    ('admin', true), ('member', false), ('counsel', true), ('counsel-no-legal', false),
    ('finance', false), ('advisor', false), ('foreign-admin', false), ('outsider', false),
    ('guest', false), (null, false)
  ) as subjects(actor, allowed) loop
    perform set_config('request.jwt.claim.sub', coalesce(pg_temp.vault_id(subject.actor)::text, ''), true);
    set local role authenticated;
    perform pg_temp.vault_require((select count(id) = subject.allowed::integer from public.events
      where company_id = home and payload ->> 'record_id' = pg_temp.vault_id('write-privileged')::text),
      coalesce(subject.actor, 'no subject') || ' privileged event visibility');
    reset role;
  end loop;
  set local role anon;
  perform pg_temp.vault_denied('select * from public.events', '42501', 'anonymous cannot read events');
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);

  -- Existing and replayed operations recheck current role, scope and membership.
  update public.memberships set role = 'member', workspace_scopes = array['legal']
    where company_id = home and user_id = pg_temp.vault_id('counsel');
  set local role service_role;
  perform pg_temp.vault_denied('select pg_temp.vault_create(''write-privileged'', ''counsel'', ''home'', ''legal'', true)',
    '42501', 'cannot replay privileged creation after demotion');
  reset role;

  update public.memberships set workspace_scopes = array['governance']
    where company_id = home and user_id = pg_temp.vault_id('counsel');
  set local role service_role;
  perform pg_temp.vault_denied('select pg_temp.vault_create(''write-privileged'', ''counsel'', ''home'', ''legal'', true)',
    '42501', 'cannot replay creation after scope removal');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''write-privileged'', ''write-privileged-v2'', ''write-privileged-v1'', ''counsel'')',
    'P0002', 'cannot append after scope removal');
  reset role;

  delete from public.memberships where company_id = home and user_id = pg_temp.vault_id('member');
  set local role service_role;
  perform pg_temp.vault_denied('select pg_temp.vault_create(''write-main'', p_actor => ''member'')',
    '42501', 'cannot replay creation after membership revocation');
  perform pg_temp.vault_denied('select pg_temp.vault_key(''home'', ''member'')',
    '42501', 'cannot reuse the company key after membership revocation');
  reset role;
end;
$$;

create function pg_temp.reject_vault_test_event()
returns trigger language plpgsql as $$
begin
  raise exception 'Synthetic event write failure' using errcode = 'ZT001';
end;
$$;

create trigger vault_test_reject_event before insert on public.events
  for each row when (new.kind in ('vault.document.created', 'vault.document.version_appended'))
  execute function pg_temp.reject_vault_test_event();

do $$
declare
  home uuid := pg_temp.vault_id('home');
begin
  set local role service_role;
  perform pg_temp.vault_denied('select pg_temp.vault_create(''write-rollback'')', 'ZT001', 'event failure aborts creation');
  perform pg_temp.vault_denied('select pg_temp.vault_append(''write-main'', ''write-main-v4'', ''write-main-v3'')',
    'ZT001', 'event failure aborts append');
  reset role;
  perform pg_temp.vault_require(not exists (
    select 1 from public.documents where company_id = home and id = pg_temp.vault_id('write-rollback')
  ), 'failed creation leaves no document');
  perform pg_temp.vault_require(not exists (
    select 1 from public.document_versions where company_id = home and id in (
      pg_temp.vault_id('write-rollback-v1'), pg_temp.vault_id('write-main-v4')
    )
  ), 'event failures leave no new version');
end;
$$;

drop trigger vault_test_reject_event on public.events;
