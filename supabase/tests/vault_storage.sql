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

set local role service_role;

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
  perform pg_temp.vault_require(wrapped = pg_temp.vault_payload(32) || '{"masterKeyVersion":1}', 'worker reads wrapped key');
  update public.company_keys set wrapped_key = wrapped || '{"masterKeyVersion":2}' where company_id = target;
  perform pg_temp.vault_require((select wrapped_key ->> 'masterKeyVersion' = '2' and updated_at = statement_timestamp()
    from public.company_keys where company_id = target), 'worker rewraps key and touches timestamp');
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
    'worker changes document metadata and touches timestamp');
  for label in select unnest(array['unknown folder', 'unknown scope', 'privilege outside Legal']) loop
    perform pg_temp.vault_denied(insert_document || format('values (%L, ''Fictional invalid document'', %L, %L, %L, %L)',
      target, case when label = 'unknown folder' then 'unknown' else 'formation' end,
      case when label = 'unknown scope' then 'unknown' else 'record' end,
      label = 'privilege outside Legal', pg_temp.vault_id('admin')), '23514', label);
  end loop;

  perform pg_temp.vault_insert_version();
  perform pg_temp.vault_require((select array_agg(version_number order by version_number desc) = array[3, 2, 1]
    from public.document_versions where company_id = target and document_id = pg_temp.vault_id('record')),
    'worker reads versions in stable descending order');
  perform pg_temp.vault_require((select encrypted_payload ->> 'ciphertext' = '' and size_bytes = 0
    from public.document_versions where company_id = target and document_id = pg_temp.vault_id('record') and version_number = 1),
    'worker reads the original encrypted envelope');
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

  perform pg_temp.vault_denied('update public.documents set privileged = false', '42501', 'worker cannot downgrade privilege');
  perform pg_temp.vault_denied('update public.documents set company_id = company_id', '42501', 'worker cannot move document tenant');
  perform pg_temp.vault_denied('update public.company_keys set company_id = company_id', '42501', 'worker cannot move key tenant');
  perform pg_temp.vault_denied('update public.document_versions set version_number = version_number', '42501', 'worker cannot update versions');
  foreach label in array array['company_keys', 'documents', 'document_versions'] loop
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
  perform pg_temp.vault_denied(format('update public.document_versions set version_number = version_number where company_id = %L',
    home), '55000', 'append-only trigger rejects version updates');
  perform pg_temp.vault_denied(format('delete from public.document_versions where company_id = %L', home),
    '55000', 'append-only trigger rejects version deletion');
  perform pg_temp.vault_denied('truncate public.document_versions', '55000', 'append-only trigger rejects version truncation');

  delete from public.memberships where company_id = home and user_id = pg_temp.vault_id('counsel');
  perform set_config('request.jwt.claim.sub', pg_temp.vault_id('counsel')::text, true);
  set local role authenticated;
  perform pg_temp.vault_require(not opencharter_private.can_read_document(home, pg_temp.vault_id('privileged')),
    'revocation removes privileged access while preserving documents and their history');
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;
