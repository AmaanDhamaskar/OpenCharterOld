-- All read and audit fixtures roll back with the test transaction.
create temporary table vault_read_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.vault_read_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end; $$;

create function pg_temp.read_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.vault_read_test') || p_label)::uuid;
$$;

create function pg_temp.read_require(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.read_denied(p_sql text, p_code text, p_label text, p_message text default null)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_code and (p_message is null or sqlerrm = p_message) then
      return;
    end if;
    raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
  end;
  raise exception 'Failed: % (expected SQLSTATE %)', p_label, p_code;
end;
$$;

-- Shape-valid encodings with no encrypted files or usable keys.
create function pg_temp.read_envelope(p_ciphertext text)
returns jsonb language sql immutable as $$
  select jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', p_ciphertext);
$$;

create function pg_temp.read_version(p_actor text, p_document text, p_version text,
  p_company text default 'home', p_purpose text default 'view')
returns jsonb language sql as $$
  select public.read_vault_document_version(pg_temp.read_id(p_company), pg_temp.read_id(p_actor),
    pg_temp.read_id(p_document), pg_temp.read_id(p_version), p_purpose);
$$;

insert into auth.users (id, email)
select pg_temp.read_id(actor), pg_temp.read_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'counsel', 'counsel-no-legal', 'finance', 'advisor', 'foreign-admin', 'outsider']) as actors(actor);

insert into public.companies (id, name)
values (pg_temp.read_id('home'), 'Fictional vault read company'), (pg_temp.read_id('foreign'), 'Fictional other read company');

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.read_id(tenant), pg_temp.read_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', array[]::text[]),
  ('home', 'member', 'member', array['record', 'legal']),
  ('home', 'counsel', 'counsel', array['legal', 'equity']),
  ('home', 'counsel-no-legal', 'counsel', array['governance']),
  ('home', 'finance', 'finance', array['equity']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('foreign', 'foreign-admin', 'admin', array[]::text[])
) as memberships(tenant, actor, role, scopes);

insert into public.company_keys (company_id, wrapped_key)
values (pg_temp.read_id('home'), pg_temp.read_envelope(repeat('A', 43)) || '{"masterKeyVersion":1}'),
  (pg_temp.read_id('foreign'), pg_temp.read_envelope(repeat('A', 43)) || '{"masterKeyVersion":2}');

insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.read_id(label), pg_temp.read_id(tenant), label, 'contracts', scope, privileged,
  pg_temp.read_id(actor)
from (values
  ('record', 'home', 'record', false, 'admin'),
  ('legal', 'home', 'legal', false, 'counsel'),
  ('privileged', 'home', 'legal', true, 'counsel'),
  ('equity', 'home', 'equity', false, 'admin'),
  ('governance', 'home', 'governance', false, 'admin'),
  ('fundraising', 'home', 'fundraising', false, 'admin'),
  ('foreign-doc', 'foreign', 'record', false, 'foreign-admin')
) as documents(label, tenant, scope, privileged, actor);

insert into public.document_versions (id, company_id, document_id, version_number, media_type, size_bytes,
  content_sha256, encrypted_payload, created_at, created_by)
select pg_temp.read_id(d.title || '-v1'), d.company_id, d.id, 1, 'application/pdf', 1,
  repeat('0', 64), pg_temp.read_envelope('AA'), '2026-01-01 00:00:00+00', d.created_by
from public.documents as d where d.company_id in (pg_temp.read_id('home'), pg_temp.read_id('foreign'));

insert into public.document_versions (id, company_id, document_id, version_number, media_type, size_bytes,
  content_sha256, encrypted_payload, created_by)
values (pg_temp.read_id('record-v2'), pg_temp.read_id('home'), pg_temp.read_id('record'), 2, 'application/pdf', 1,
  repeat('1', 64), pg_temp.read_envelope('AQ'), pg_temp.read_id('admin'));

do $$
declare
  home uuid := pg_temp.read_id('home');
  foreign_company uuid := pg_temp.read_id('foreign');
  admin uuid := pg_temp.read_id('admin');
  document uuid := pg_temp.read_id('record');
  first_version uuid := pg_temp.read_id('record-v1');
  started_at timestamptz := clock_timestamp();
  response jsonb;
  readable_documents uuid[];
  readable_versions uuid[];
  audits_expected integer := 0;
  subject record;
  target record;
  database_role text;
  invocation text := 'select public.read_vault_document_version(%L, %L, %L, %L, %L)';
begin
  perform set_config('request.jwt.claim.sub', admin::text, true);
  foreach database_role in array array['anon', 'authenticated'] loop
    execute format('set local role %I', database_role);
    perform pg_temp.read_denied(format(invocation, home, admin, document, first_version, 'download'),
      '42501', database_role || ' cannot call even with a valid administrator subject');
    perform pg_temp.read_denied('select encrypted_payload from public.document_versions', '42501', database_role || ' denied payload');
    perform pg_temp.read_denied('select wrapped_key from public.company_keys', '42501', database_role || ' denied key');
    reset role;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);

  set local role service_role;
  perform pg_temp.read_denied('select id from public.documents', '42501', 'worker cannot enumerate vault documents');
  perform pg_temp.read_denied('select encrypted_payload from public.document_versions', '42501', 'worker denied direct payload');
  perform pg_temp.read_denied('select wrapped_key from public.company_keys', '42501', 'worker denied direct key');
  perform pg_temp.read_denied('select id from public.audit_log', '42501', 'worker cannot enumerate audit records');
  perform pg_temp.read_denied(format('insert into public.audit_log (company_id, action, resource_type, resource_id, created_by) '
    'values (%L, ''vault.document.read'', ''document'', %L, %L)', home, document, admin), '42501', 'worker cannot forge audit');
  perform pg_temp.read_denied(format(invocation, null, admin, document, first_version, 'view'), '22023', 'company required');
  perform pg_temp.read_denied(format(invocation, home, null, document, first_version, 'view'), '22023', 'actor required');
  perform pg_temp.read_denied(format(invocation, home, admin, null, first_version, 'view'), '22023', 'document required');
  perform pg_temp.read_denied(format(invocation, home, admin, document, null, 'view'), '22023', 'exact version required');
  perform pg_temp.read_denied(format(invocation, home, admin, document, first_version, null), '22023', 'purpose required');
  perform pg_temp.read_denied(format(invocation, home, admin, document, first_version, 'search'), '22023', 'search purpose rejected');
  perform pg_temp.read_denied(format(invocation, home, admin, document, first_version, 'extract'), '22023', 'extraction purpose rejected');
  perform pg_temp.read_denied(format(invocation, home, admin, document, first_version, 'Download'), '22023', 'purpose is exact');
  perform pg_temp.read_denied(format(invocation, home, admin, document, pg_temp.read_id('missing'), 'view'),
    'P0002', 'unknown version', 'Document version unavailable');
  perform pg_temp.read_denied(format(invocation, home, admin, document, pg_temp.read_id('privileged-v1'), 'view'),
    'P0002', 'version of another document', 'Document version unavailable');
  perform pg_temp.read_denied(format(invocation, home, admin, document, pg_temp.read_id('foreign-doc-v1'), 'download'),
    'P0002', 'version of another company', 'Document version unavailable');
  perform pg_temp.read_denied('select pg_temp.read_version(''admin'', ''foreign-doc'', ''foreign-doc-v1'')',
    'P0002', 'foreign document does not match supplied company', 'Document version unavailable');

  response := pg_temp.read_version('member', 'record', 'record-v1', p_purpose => 'download');
  perform pg_temp.read_require(response = jsonb_build_object(
    'company_id', home, 'document_id', document, 'document_version_id', first_version, 'version_number', 1,
    'media_type', 'application/pdf', 'size_bytes', 1, 'created_at', '2026-01-01T00:00:00+00:00', 'created_by', admin,
    'content_sha256', repeat('0', 64), 'encrypted_payload', pg_temp.read_envelope('AA'),
    'wrapped_key', pg_temp.read_envelope(repeat('A', 43)) || '{"masterKeyVersion":1}'
  ), 'historical download returns its exact receipt and envelopes');
  response := pg_temp.read_version('member', 'record', 'record-v2');
  perform pg_temp.read_require(response -> 'encrypted_payload' = pg_temp.read_envelope('AQ')
    and response -> 'version_number' = '2'::jsonb and response ->> 'content_sha256' = repeat('1', 64),
    'view selects the requested version');
  reset role;
  audits_expected := audits_expected + 2;

  -- Browsing without a WHERE clause only yields metadata visible under the caller's RLS.
  for subject in select * from (values
    ('admin', 'home', array['record', 'legal', 'privileged', 'equity', 'governance', 'fundraising']),
    ('member', 'home', array['record', 'legal']),
    ('counsel', 'home', array['legal', 'privileged', 'equity']),
    ('counsel-no-legal', 'home', array['governance']),
    ('finance', 'home', array['equity']),
    ('advisor', 'home', array['fundraising']),
    ('foreign-admin', 'foreign', array['foreign-doc']),
    ('outsider', null, array[]::text[])
  ) as subjects(actor, tenant, visible) loop
    perform set_config('request.jwt.claim.sub', pg_temp.read_id(subject.actor)::text, true);
    set local role authenticated;
    select coalesce(array_agg(id order by id), '{}') into readable_documents from public.documents;
    select coalesce(array_agg(id order by id), '{}') into readable_versions from public.document_versions;
    reset role;
    perform pg_temp.read_require(readable_documents = array(
      select pg_temp.read_id(label) from unnest(subject.visible) as labels(label) order by 1
    ), subject.actor || ' sees only authorized document metadata');
    perform pg_temp.read_require(readable_versions = array(
      select v.id from public.document_versions as v
      where v.company_id = pg_temp.read_id(subject.tenant) and v.document_id = any (readable_documents) order by v.id
    ), subject.actor || ' sees only authorized version metadata');

    for target in select v.company_id, v.document_id, v.id from public.document_versions as v
      where v.company_id in (home, foreign_company) loop
      set local role service_role;
      if target.id = any (readable_versions) then
        response := public.read_vault_document_version(target.company_id, pg_temp.read_id(subject.actor),
          target.document_id, target.id, 'view');
        perform pg_temp.read_require(response ->> 'document_version_id' = target.id::text
          and response #>> '{wrapped_key,masterKeyVersion}' = case when target.company_id = home then '1' else '2' end,
          subject.actor || ' can view exactly the visible version with its own tenant key');
        audits_expected := audits_expected + 1;
      else
        perform pg_temp.read_denied(format(invocation, target.company_id, pg_temp.read_id(subject.actor),
          target.document_id, target.id, 'view'),
          case when target.company_id = pg_temp.read_id(subject.tenant) then 'P0002' else '42501' end,
          subject.actor || ' denied unauthorized version');
      end if;
      reset role;
    end loop;
  end loop;

  update public.memberships set role = 'member' where company_id = home and user_id = pg_temp.read_id('counsel');
  set local role service_role;
  perform pg_temp.read_denied('select pg_temp.read_version(''counsel'', ''privileged'', ''privileged-v1'')',
    'P0002', 'revoked privileged role', 'Document version unavailable');
  reset role;
  update public.memberships set workspace_scopes = array['record'] where company_id = home and user_id = pg_temp.read_id('member');
  set local role service_role;
  perform pg_temp.read_denied('select pg_temp.read_version(''member'', ''legal'', ''legal-v1'')',
    'P0002', 'revoked workspace scope', 'Document version unavailable');
  reset role;
  delete from public.memberships where company_id = home and user_id = pg_temp.read_id('member');
  set local role service_role;
  perform pg_temp.read_denied('select pg_temp.read_version(''member'', ''record'', ''record-v1'')',
    '42501', 'revoked membership');
  reset role;

  perform pg_temp.read_require((select count(*) = audits_expected from public.audit_log
    where company_id in (home, foreign_company) and action = 'vault.document.read'), 'one audit per success and none for denials');
  perform pg_temp.read_require((select count(*) = 1 from public.audit_log
    where company_id = home and action = 'vault.document.read' and resource_type = 'document' and resource_id = document
      and created_by = pg_temp.read_id('member') and created_at between started_at and clock_timestamp()
      and updated_at = created_at and details = jsonb_build_object('document_version_id', first_version, 'purpose', 'download')
  ), 'download audit contains the exact actor, version, purpose and read time');
  perform pg_temp.read_require((select count(*) = 1 from public.audit_log
    where company_id = home and action = 'vault.document.read' and resource_type = 'document'
      and resource_id = pg_temp.read_id('privileged') and created_by = pg_temp.read_id('counsel')
      and details = jsonb_build_object('document_version_id', pg_temp.read_id('privileged-v1'), 'purpose', 'view')
  ), 'privileged view audit contains the exact actor, version and purpose without payload or digest');
  perform pg_temp.read_denied('update public.audit_log set details = details', '55000', 'audit entries are immutable');
  perform pg_temp.read_denied('delete from public.audit_log', '55000', 'audit entries cannot be deleted');
  perform pg_temp.read_denied('truncate public.audit_log', '55000', 'audit entries cannot be truncated');

  perform set_config('request.jwt.claim.sub', admin::text, true);
  set local role authenticated;
  perform pg_temp.read_require((select count(*) = audits_expected - 1 from public.audit_log
    where action = 'vault.document.read'), 'an admin can enumerate only their company audit');
  reset role;
  perform set_config('request.jwt.claim.sub', pg_temp.read_id('finance')::text, true);
  set local role authenticated;
  perform pg_temp.read_require(not exists (select 1 from public.audit_log where action = 'vault.document.read'),
    'non-admins cannot read audit, regardless of document visibility');
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

-- A failed or suppressed audit insert must never return an envelope to the worker.
create function pg_temp.reject_read_audit()
returns trigger language plpgsql as $$
begin
  if new.details ->> 'purpose' = 'view' then
    raise exception 'Synthetic audit insert failure' using errcode = 'ZT001';
  end if;
  return null;
end;
$$;

create trigger vault_read_test_reject_audit before insert on public.audit_log
  for each row when (new.action = 'vault.document.read') execute function pg_temp.reject_read_audit();

do $$
begin
  set local role service_role;
  perform pg_temp.read_denied('select pg_temp.read_version(''admin'', ''record'', ''record-v1'')',
    'ZT001', 'audit error aborts the read');
  perform pg_temp.read_denied('select pg_temp.read_version(''admin'', ''record'', ''record-v1'', p_purpose => ''download'')',
    'P0001', 'suppressed audit aborts the read', 'Vault access audit unavailable');
  reset role;
end;
$$;

drop trigger vault_read_test_reject_audit on public.audit_log;
