-- Synthetic fixtures and all changes roll back with the database test transaction.
create temporary table document_tag_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.document_tag_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end; $$;

create function pg_temp.tag_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.document_tag_test') || p_label)::uuid;
$$;

create function pg_temp.tag_require(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.tag_denied(p_sql text, p_code text, p_label text, p_message text default null)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_code and (p_message is null or sqlerrm = p_message) then return; end if;
    raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
  end;
  raise exception 'Failed: % (expected SQLSTATE %)', p_label, p_code;
end;
$$;

create function pg_temp.tag_envelope(p_ciphertext text)
returns jsonb language sql immutable as $$
  select jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', p_ciphertext);
$$;

create function pg_temp.tag_create(p_company text, p_actor text, p_document text, p_scope text, p_privileged boolean)
returns jsonb language sql as $$
  select public.create_vault_document(pg_temp.tag_id(p_company), pg_temp.tag_id(p_actor), pg_temp.tag_id(p_document),
    pg_temp.tag_id(p_document || '-first'), 'Fictional document', 'contracts', p_scope, p_privileged,
    'application/pdf', 0, repeat('0', 64), pg_temp.tag_envelope(''));
$$;

create function pg_temp.tag_edit(p_actor text, p_document text, p_revision integer, p_tags text[],
  p_company text default 'home', p_title text default 'Updated title', p_folder text default 'governance', p_head text default null)
returns jsonb language sql as $$
  select public.edit_vault_document_metadata(pg_temp.tag_id(p_company), pg_temp.tag_id(p_actor),
    pg_temp.tag_id(p_document), pg_temp.tag_id(coalesce(p_head, p_document || '-first')), p_revision, p_title, p_folder, p_tags);
$$;

insert into auth.users (id, email)
select pg_temp.tag_id(actor), pg_temp.tag_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'counsel', 'counsel-no-legal', 'finance', 'advisor', 'foreign-admin', 'outsider']) as actors(actor);

insert into public.companies (id, name)
values (pg_temp.tag_id('home'), 'Fictional tag company'), (pg_temp.tag_id('foreign'), 'Fictional other tag company');

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.tag_id(tenant), pg_temp.tag_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', array[]::text[]),
  ('home', 'member', 'member', array['record', 'legal']),
  ('home', 'counsel', 'counsel', array['legal', 'equity']),
  ('home', 'counsel-no-legal', 'counsel', array['governance']),
  ('home', 'finance', 'finance', array['compliance', 'equity']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('foreign', 'foreign-admin', 'admin', array[]::text[])
) as memberships(tenant, actor, role, scopes);

-- Shape-valid dummy encodings with no encrypted files or usable keys.
insert into public.company_keys (company_id, wrapped_key)
select pg_temp.tag_id(tenant), pg_temp.tag_envelope(repeat('A', 43)) || '{"masterKeyVersion":1}'
from unnest(array['home', 'foreign']) as companies(tenant);

do $$
declare
  home uuid := pg_temp.tag_id('home');
  admin uuid := pg_temp.tag_id('admin');
  record_document uuid := pg_temp.tag_id('record');
  head uuid := pg_temp.tag_id('record-first');
  fixture record;
  subject record;
  database_role text;
  attached_documents uuid[];
  visible_tags text[];
  visible_events uuid[];
  edit_receipt jsonb;
  insert_tag text := format('insert into public.document_tags (company_id, document_id, tag, tag_slot, created_by)
    values (%L, %L, ''direct'', 3, %L)', home, record_document, admin);
  update_tag text := format('update public.document_tags set tag = ''direct'' where company_id = %L and document_id = %L', home, record_document);
  delete_tag text := format('delete from public.document_tags where company_id = %L and document_id = %L', home, record_document);
  edit_rpc text := format('select public.edit_vault_document_metadata(%L, %L, %L, %L, 1, ''Forged'', ''contracts'', ''{}'')',
    home, admin, record_document, head);
begin
  set local role service_role;
  for fixture in select * from (values
    ('home', 'admin', 'record', 'record', false),
    ('home', 'admin', 'legal', 'legal', false),
    ('home', 'admin', 'privileged', 'legal', true),
    ('home', 'admin', 'equity', 'equity', false),
    ('home', 'admin', 'compliance', 'compliance', false),
    ('home', 'admin', 'governance', 'governance', false),
    ('home', 'admin', 'fundraising', 'fundraising', false),
    ('foreign', 'foreign-admin', 'foreign-doc', 'record', false)
  ) as fixtures(tenant, actor, name, scope, privileged) loop
    perform pg_temp.tag_create(fixture.tenant, fixture.actor, fixture.name, fixture.scope, fixture.privileged);
    edit_receipt := pg_temp.tag_edit(fixture.actor, fixture.name, 1, array[fixture.name, '  SHARED   Label '], fixture.tenant);
    perform pg_temp.tag_require(edit_receipt -> 'metadata_revision' = '2'
      and edit_receipt -> 'tags' = to_jsonb(array[fixture.name, 'shared label']),
      fixture.name || ' stores a normalized set and starts at revision one');
  end loop;

  perform pg_temp.tag_denied('select * from public.document_tags', '42501', 'worker has no direct reads');
  perform pg_temp.tag_denied('select * from public.events', '42501', 'worker cannot enumerate tag history');
  perform pg_temp.tag_denied('insert into public.events (company_id, kind, workspace_scope) values (gen_random_uuid(), ''forged'', ''record'')',
    '42501', 'worker cannot fabricate tag history');
  reset role;

  perform set_config('request.jwt.claim.sub', admin::text, true);
  set local role anon;
  perform pg_temp.tag_denied('select * from public.document_tags', '42501', 'guest cannot read tags');
  perform pg_temp.tag_denied('select * from public.events', '42501', 'guest cannot read tag history');
  reset role;

  foreach database_role in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', database_role);
    perform pg_temp.tag_denied(insert_tag, '42501', database_role || ' denied direct tag insert');
    perform pg_temp.tag_denied(update_tag, '42501', database_role || ' denied direct tag update');
    perform pg_temp.tag_denied(delete_tag, '42501', database_role || ' denied direct tag delete');
    perform pg_temp.tag_denied(format('update public.documents set privileged = true, workspace_scope = ''legal''
      where id = %L and company_id = %L', record_document, home), '42501', database_role || ' denied scope mutation');
    if database_role <> 'service_role' then
      perform pg_temp.tag_denied(edit_rpc, '42501', database_role || ' denied RPC even with administrator IDs');
    end if;
    reset role;
  end loop;

  -- Every user's shared-label query and distinct label list use the same scope as document history.
  for subject in select * from (values
    ('admin', array['record', 'legal', 'privileged', 'equity', 'compliance', 'governance', 'fundraising']),
    ('member', array['record', 'legal']),
    ('counsel', array['legal', 'privileged', 'equity']),
    ('counsel-no-legal', array['governance']),
    ('finance', array['compliance', 'equity']),
    ('advisor', array['fundraising']),
    ('foreign-admin', array['foreign-doc']),
    ('outsider', array[]::text[])
  ) as subjects(actor, visible) loop
    perform set_config('request.jwt.claim.sub', pg_temp.tag_id(subject.actor)::text, true);
    set local role authenticated;
    select coalesce(array_agg(document_id order by document_id), '{}')
      into attached_documents from public.document_tags where tag = 'shared label';
    select array(select distinct tag from public.document_tags order by tag) into visible_tags;
    select coalesce(array_agg((payload ->> 'record_id')::uuid order by (payload ->> 'record_id')::uuid), '{}')
      into visible_events from public.events where kind = 'vault.document.metadata_edited';
    perform pg_temp.tag_denied(insert_tag, '42501', subject.actor || ' denied direct tag insert');
    perform pg_temp.tag_denied(update_tag, '42501', subject.actor || ' denied direct tag update');
    perform pg_temp.tag_denied(delete_tag, '42501', subject.actor || ' denied direct tag delete');
    reset role;

    perform pg_temp.tag_require(attached_documents = array(
      select pg_temp.tag_id(name) from unnest(subject.visible) as documents(name) order by 1
    ), subject.actor || ' shared tag reveals exactly the visible documents');
    perform pg_temp.tag_require(visible_tags = array(
      select name from unnest(subject.visible || case when cardinality(subject.visible) > 0
        then array['shared label'] else array[]::text[] end) as labels(name) order by name collate pg_catalog."C"
    ), subject.actor || ' can enumerate only labels from visible documents');
    perform pg_temp.tag_require(visible_events = attached_documents, subject.actor || ' history uses the same permissions');
  end loop;

  -- The tag table also enforces tenant, canonical form, uniqueness and limits independently of the RPC.
  perform pg_temp.tag_denied(format('insert into public.document_tags (company_id, document_id, tag, tag_slot, created_by)
    values (%L, %L, ''cross-tenant'', 3, %L)', home, pg_temp.tag_id('foreign-doc'), admin),
    '23503', 'a document in another company cannot be a tag parent');
  for fixture in select * from (values
    ('record', 3, '23505'), ('another', 1, '23505'), ('cap', 21, '23514'), ('Unnormalized', 3, '23514'),
    ('double  space', 3, '23514'), ('leading-space ', 3, '23514')
  ) as rejected(tag, slot, code) loop
    perform pg_temp.tag_denied(format('insert into public.document_tags (company_id, document_id, tag, tag_slot, created_by)
      values (%L, %L, %L, %L, %L)', home, record_document, fixture.tag, fixture.slot, admin), fixture.code, fixture.tag);
  end loop;

  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

do $$
declare
  home uuid := pg_temp.tag_id('home');
  admin uuid := pg_temp.tag_id('admin');
  document uuid := pg_temp.tag_id('record');
  head uuid := pg_temp.tag_id('record-first');
  new_head uuid := pg_temp.tag_id('record-second');
  edit_response jsonb;
  replay_response jsonb;
  request text := 'select pg_temp.tag_edit(%L, %L, %L, %L, %L, %L, %L, %L)';
  subject record;
  malformed text[];
  max_tags text[] := array(select 'tag-' || i from generate_series(1, 19) as i) || repeat('x', 48);
  ordered_kinds text[];
  event_payloads jsonb[];
begin
  set local role service_role;
  for subject in select * from (values
    ('member', 'record'), ('counsel', 'privileged'), ('finance', 'compliance'), ('advisor', 'fundraising')
  ) as subjects(actor, target) loop
    edit_response := pg_temp.tag_edit(subject.actor, subject.target, 2, array['new-tag']);
    perform pg_temp.tag_require(edit_response -> 'metadata_revision' = '3',
      subject.actor || ' can edit an authorized document');
  end loop;
  perform pg_temp.tag_require(pg_temp.tag_edit('counsel-no-legal', 'governance', 2, array['governance']) -> 'metadata_revision' = '3',
    'governance-only counsel can edit governance metadata');

  for subject in select * from (values
    ('admin', 'foreign-doc', 'home', 'P0002', 'wrong tenant document'),
    ('foreign-admin', 'record', 'foreign', 'P0002', 'wrong tenant document in reverse'),
    ('admin', 'missing-doc', 'home', 'P0002', 'missing document'),
    ('member', 'privileged', 'home', 'P0002', 'member cannot edit privileged document despite Legal scope'),
    ('counsel-no-legal', 'privileged', 'home', 'P0002', 'counsel requires Legal scope'),
    ('counsel', 'equity', 'home', 'P0002', 'counsel equity access is read-only'),
    ('finance', 'equity', 'home', 'P0002', 'finance equity access is read-only'),
    ('advisor', 'legal', 'home', 'P0002', 'advisor cannot edit an unassigned scope'),
    ('foreign-admin', 'record', 'home', '42501', 'actor has no membership in requested tenant'),
    ('outsider', 'record', 'home', '42501', 'authenticated nonmember cannot edit')
  ) as subjects(actor, target, tenant, code, label) loop
    perform pg_temp.tag_denied(format(request, subject.actor, subject.target, 2, '{}', subject.tenant,
      'Rejected', 'governance', null), subject.code, subject.label,
      case when subject.code = 'P0002' then 'Document unavailable' else 'Vault workspace access required' end);
  end loop;

  perform pg_temp.tag_denied(format(request, 'admin', 'record', 2, '{old}', 'home', 'Stale', 'tax', null),
    '23505', 'stale revision on the current head');
  perform pg_temp.tag_denied(format(request, 'admin', 'record', 3, '{old}', 'home', 'Stale', 'tax', 'equity-first'),
    '23505', 'head ID of another document rejected');
  perform pg_temp.tag_denied(format(request, 'admin', 'record', 3, '{old}', 'home', 'Stale', 'tax', 'foreign-doc-first'),
    '23505', 'head ID of another tenant rejected');
  perform pg_temp.tag_denied(format(request, 'admin', 'record', 3, '{}', 'home', E' \t', 'tax', null),
    '22023', 'blank title');
  perform pg_temp.tag_denied(format(request, 'admin', 'record', 3, '{}', 'home', repeat('x', 256), 'tax', null),
    '22023', 'title length limit');
  perform pg_temp.tag_denied(format(request, 'admin', 'record', 3, '{}', 'home', 'Valid', 'legal', null),
    '22023', 'folder must be in taxonomy');
  perform pg_temp.tag_denied(format(request, 'admin', 'record', 0, '{}', 'home', 'Valid', 'tax', null),
    '22023', 'expected revision is positive');
  perform pg_temp.tag_denied(format('select public.edit_vault_document_metadata(%L, %L, %L, null, 3, ''Valid'', ''tax'', ''{}'')',
    home, admin, document), '22023', 'expected head is required');

  for malformed in select tags from (values
    (null::text[]), (array[null::text]), (array['']), (array['   ']), (array['_bad']),
    (array[E'bad\nlabel']), (array['étiquette']), (array[repeat('x', 49)]), (array[repeat(' ', 128) || 'x']),
    ('[2:2]={valid}'::text[]), ('{{valid}}'::text[]), (max_tags || array['over-limit'])
  ) as inputs(tags) loop
    perform pg_temp.tag_denied(format(request, 'admin', 'record', 3, malformed, 'home', 'Valid', 'tax', null),
      '22023', 'invalid tag input', 'Invalid document tags');
  end loop;
  perform pg_temp.tag_denied(format(request, 'admin', 'record', 3, '{" New   Tag ","new tag"}', 'home', 'Valid', 'tax', null),
    '22023', 'case and whitespace equivalent duplicate', 'Duplicate document tags');

  edit_response := pg_temp.tag_edit('admin', 'record', 3, max_tags, p_title => 'Filed title', p_folder => 'tax');
  perform pg_temp.tag_require(edit_response - 'updated_at' = jsonb_build_object(
    'company_id', home, 'document_id', document, 'document_version_id', head, 'title', 'Filed title',
    'folder', 'tax', 'workspace_scope', 'record', 'privileged', false, 'metadata_revision', 4,
    'tags', array(select tag from unnest(max_tags) as tags(tag) order by tag collate pg_catalog."C")
  ), 'receipt shows bounded set and folder keeps the original workspace scope');
  perform pg_temp.tag_require(pg_temp.tag_edit('admin', 'record', 4, upper(max_tags::text)::text[],
    p_title => 'Filed title', p_folder => 'tax') = edit_response, 'canonical no-op preserves receipt and revision');

  replay_response := pg_temp.tag_create('home', 'admin', 'record', 'record', false);
  perform pg_temp.tag_require(replay_response ->> 'document_version_id' = head::text,
    'T05 creation replay uses the original event after metadata changes');
  perform public.append_vault_document_version(home, admin, document, new_head, head, 'application/pdf',
    0, repeat('1', 64), pg_temp.tag_envelope(''));
  perform pg_temp.tag_denied(format(request, 'admin', 'record', 4, '{}', 'home', 'Stale', 'tax', null),
    '23505', 'head has advanced while the metadata revision is still current');
  edit_response := pg_temp.tag_edit('admin', 'record', 4, '{}', p_title => 'Filed title', p_folder => 'tax', p_head => 'record-second');
  perform pg_temp.tag_require(edit_response -> 'metadata_revision' = '5' and edit_response -> 'tags' = '[]',
    'editing with the current head can clear all tags');
  reset role;

  select array_agg(kind order by created_at, id), array_agg(payload order by created_at, id)
    into ordered_kinds, event_payloads
  from public.events where company_id = home and payload ->> 'record_id' = document::text;
  perform pg_temp.tag_require(ordered_kinds = array[
    'vault.document.created', 'vault.document.metadata_edited', 'vault.document.metadata_edited',
    'vault.document.metadata_edited', 'vault.document.version_appended', 'vault.document.metadata_edited'
  ], 'serial history includes successful mutations only, in write order');
  perform pg_temp.tag_require(event_payloads[1] #> '{after,tags}' = '[]'
    and event_payloads[1] #> '{after,metadata_revision}' = '1'
    and event_payloads[2] -> 'before' = event_payloads[1] -> 'after'
    and event_payloads[3] -> 'before' = event_payloads[2] -> 'after'
    and event_payloads[4] -> 'before' = event_payloads[3] -> 'after'
    and event_payloads[5] -> 'before' = event_payloads[4] -> 'after'
    and event_payloads[6] -> 'before' = event_payloads[5] -> 'after'
    and event_payloads[6] #> '{after,tags}' = '[]', 'event snapshots reconstruct the exact catalog and head history');
  perform pg_temp.tag_require(event_payloads[3] = jsonb_build_object(
    'record_type', 'document', 'record_id', document,
    'source', jsonb_build_object('document_id', document, 'document_version_id', head),
    'before', event_payloads[2] -> 'after',
    'after', jsonb_build_object('title', 'Updated title', 'folder', 'governance', 'workspace_scope', 'record',
      'privileged', false, 'metadata_revision', 3, 'tags', array['new-tag'],
      'latest_version', jsonb_build_object('company_id', home, 'document_id', document, 'document_version_id', head,
        'version_number', 1, 'media_type', 'application/pdf', 'size_bytes', 0, 'created_by', admin,
        'created_at', event_payloads[1] #> '{after,latest_version,created_at}'))
  ), 'edit event stores only scoped catalog state and the version receipt');
  perform pg_temp.tag_require((select count(*) = 1 from public.events
    where company_id = home and workspace_scope = 'legal' and privileged and kind = 'vault.document.metadata_edited'
      and created_by = pg_temp.tag_id('counsel') and created_at = updated_at
      and payload #>> '{source,document_id}' = pg_temp.tag_id('privileged')::text
      and payload #>> '{source,document_version_id}' = pg_temp.tag_id('privileged-first')::text
  ), 'privileged edit event carries the verified actor, time and source scope');
  perform pg_temp.tag_require(not exists (select 1 from public.document_tags where company_id = home and document_id = document),
    'clearing tags leaves no unattached label rows');

  -- Recheck live authority after changes, including the session's historical label access.
  update public.memberships set role = 'member' where company_id = home and user_id = pg_temp.tag_id('counsel');
  update public.memberships set workspace_scopes = array['record'] where company_id = home and user_id = pg_temp.tag_id('member');
  delete from public.memberships where company_id = home and user_id = pg_temp.tag_id('advisor');
  set local role service_role;
  perform pg_temp.tag_denied(format(request, 'counsel', 'privileged', 3, '{}', 'home', 'Rejected', 'tax', null),
    'P0002', 'privileged-role revocation is enforced');
  perform pg_temp.tag_denied(format(request, 'member', 'legal', 2, '{}', 'home', 'Rejected', 'tax', null),
    'P0002', 'workspace-scope revocation is enforced');
  perform pg_temp.tag_denied(format(request, 'advisor', 'fundraising', 3, '{}', 'home', 'Rejected', 'tax', null),
    '42501', 'membership revocation is enforced');
  reset role;
  perform set_config('request.jwt.claim.sub', pg_temp.tag_id('counsel')::text, true);
  set local role authenticated;
  perform pg_temp.tag_require(not exists (select 1 from public.document_tags where document_id = pg_temp.tag_id('privileged'))
    and not exists (select 1 from public.events where company_id = home
      and kind = 'vault.document.metadata_edited' and payload ->> 'record_id' = pg_temp.tag_id('privileged')::text),
    'demoted readers lose the privileged tag and its history');
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);

  perform pg_temp.tag_denied(format('update public.events set payload = payload where company_id = %L', home),
    '55000', 'history cannot be rewritten');
  perform pg_temp.tag_denied(format('delete from public.events where company_id = %L', home),
    '55000', 'history cannot be deleted');
  perform pg_temp.tag_denied('truncate public.events', '55000', 'history cannot be truncated');
  perform pg_temp.tag_denied(format('update public.documents set privileged = false where company_id = %L and id = %L',
    home, pg_temp.tag_id('privileged')), '23514', 'parent privilege remains immutable');
  perform pg_temp.tag_denied(format('update public.documents set workspace_scope = ''legal'' where company_id = %L and id = %L',
    home, document), '23514', 'parent scope remains immutable');
end;
$$;

create function pg_temp.tag_reject_history()
returns trigger language plpgsql as $$
begin
  if new.payload #>> '{after,title}' = 'Rejected event' then
    raise exception 'Synthetic event insert failure' using errcode = 'ZT024';
  end if;
  return null;
end;
$$;

create trigger document_tag_test_reject_history before insert on public.events
  for each row when (new.kind = 'vault.document.metadata_edited') execute function pg_temp.tag_reject_history();

do $$
begin
  set local role service_role;
  perform pg_temp.tag_denied('select pg_temp.tag_edit(''admin'', ''legal'', 2, ''{rollback}'', p_title => ''Rejected event'')',
    'ZT024', 'a failed history insert rolls the edit back');
  perform pg_temp.tag_denied('select pg_temp.tag_edit(''admin'', ''legal'', 2, ''{rollback}'', p_title => ''Suppressed event'')',
    'P0001', 'a suppressed history insert rolls the edit back');
  reset role;
  perform pg_temp.tag_require((select title = 'Updated title' and metadata_revision = 2 from public.documents
    where company_id = pg_temp.tag_id('home') and id = pg_temp.tag_id('legal'))
    and (select array_agg(tag order by tag) = array['legal', 'shared label'] from public.document_tags
      where company_id = pg_temp.tag_id('home') and document_id = pg_temp.tag_id('legal')),
    'history failure leaves both the catalog and tags unchanged');
end;
$$;

drop trigger document_tag_test_reject_history on public.events;
