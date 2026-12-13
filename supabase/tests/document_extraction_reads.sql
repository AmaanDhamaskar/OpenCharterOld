create temporary table extraction_read_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.extraction_read_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end; $$;

create function pg_temp.extraction_read_id(p_label text) returns uuid language sql stable as $$
  select md5(current_setting('opencharter.extraction_read_test') || p_label)::uuid;
$$;
create function pg_temp.extraction_read_doc(p_index integer) returns uuid language sql stable as $$
  select (lpad(to_hex(p_index), 8, '0') || substr(pg_temp.extraction_read_id('docs')::text, 9))::uuid;
$$;
create function pg_temp.extraction_read_version(p_index integer) returns uuid language sql stable as $$
  select pg_temp.extraction_read_id('version-' || p_index::text);
$$;
create function pg_temp.extraction_read_envelope(p_length integer) returns jsonb language sql immutable as $$
  select jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', repeat('A', p_length));
$$;
create function pg_temp.extraction_read_require(p_condition boolean, p_label text) returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;
create function pg_temp.extraction_read_denied(p_actor uuid, p_company uuid, p_document uuid, p_version uuid, p_code text)
returns void language plpgsql as $$
begin
  begin
    perform public.get_document_extraction_status(p_company, p_actor, p_document, p_version);
    raise exception 'Expected status denial';
  exception when others then
    perform pg_temp.extraction_read_require(sqlstate = p_code, 'status denial SQLSTATE');
  end;
  begin
    perform public.read_document_extraction_derivative(p_company, p_actor, p_document, p_version, 'review', 'text');
    raise exception 'Expected derivative denial';
  exception when others then
    perform pg_temp.extraction_read_require(sqlstate = p_code, 'derivative denial SQLSTATE');
  end;
  begin
    perform public.read_document_term_decisions(p_company, p_actor, p_document, p_version);
    raise exception 'Expected decisions denial';
  exception when others then
    perform pg_temp.extraction_read_require(sqlstate = p_code, 'decision denial SQLSTATE');
  end;
end;
$$;

insert into auth.users (id, email)
select pg_temp.extraction_read_id(actor), pg_temp.extraction_read_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'guest']) as actors(actor);
insert into public.companies (id, name)
select pg_temp.extraction_read_id(company), 'Fictional extraction reader company' from unnest(array['home', 'foreign']) as tenants(company);
insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.extraction_read_id(company), pg_temp.extraction_read_id(actor), role, scopes from (values
  ('home', 'admin', 'admin', array[]::text[]), ('home', 'member', 'member', array['record']),
  ('home', 'counsel', 'counsel', array['legal', 'equity']), ('home', 'finance', 'finance', array['compliance', 'equity']),
  ('home', 'advisor', 'advisor', array['fundraising']), ('foreign', 'foreign-admin', 'admin', array[]::text[])
) as memberships(company, actor, role, scopes);
insert into public.company_keys (company_id, wrapped_key)
select pg_temp.extraction_read_id(company), pg_temp.extraction_read_envelope(43) || '{"masterKeyVersion":1}'
from unnest(array['home', 'foreign']) as tenants(company);
insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.extraction_read_doc(i), pg_temp.extraction_read_id(company), 'Fictional source ' || i, 'contracts', scope, privileged,
  pg_temp.extraction_read_id('admin')
from (values
  (1, 'home', 'record', false), (2, 'home', 'legal', false), (3, 'home', 'legal', true), (4, 'home', 'compliance', false),
  (5, 'home', 'fundraising', false), (6, 'home', 'equity', false), (7, 'home', 'record', false), (8, 'home', 'record', false),
  (9, 'home', 'record', false), (10, 'home', 'record', false), (11, 'home', 'record', false), (12, 'home', 'record', false),
  (13, 'foreign', 'record', false), (14, 'home', 'record', false)
) as sources(i, company, scope, privileged);
insert into public.document_versions (id, company_id, document_id, version_number, media_type, size_bytes,
    content_sha256, encrypted_payload, created_by)
select pg_temp.extraction_read_version(i), d.company_id, d.id, 1,
  case when i = 14 then 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' else 'application/pdf' end,
  1, repeat('0', 64), pg_temp.extraction_read_envelope(2), d.created_by
from generate_series(1, 14) as indices(i) join public.documents as d on d.id = pg_temp.extraction_read_doc(i);
update public.document_extraction_jobs set status = 'succeeded', attempt = 1, available_at = null, finished_at = clock_timestamp()
where document_version_id in (select pg_temp.extraction_read_version(i) from unnest(array[1,2,4,5,6,7,12,13,14]) as ids(i));
update public.document_extraction_jobs set status = 'failed', last_error_code = 'conversion_failed',
  attempt = 1, available_at = null, finished_at = clock_timestamp() where document_version_id = pg_temp.extraction_read_version(8);
update public.document_extraction_jobs set status = 'running', attempt = 1, available_at = null, lease_expires_at = clock_timestamp()
where document_version_id = pg_temp.extraction_read_version(10);
delete from public.document_extraction_jobs where document_version_id = pg_temp.extraction_read_version(11);
insert into public.document_extraction_results (company_id, document_id, document_version_id, created_by,
    text_status, page_count, proposal_count, text_envelope, suggestions_envelope, pdf_envelope)
select j.company_id, j.document_id, j.document_version_id, j.created_by,
  case when i = 7 then 'scanned' else 'text' end, 1,
  case when i in (7,12) then 0 when i = 14 then 128 else 1 end,
  pg_temp.extraction_read_envelope(case when i = 14 then 11184811 else 4 end),
  pg_temp.extraction_read_envelope(case when i in (7,12) then 3 when i = 14 then 11184811 else 6 end)
    || jsonb_build_object('nonce', repeat('B', 16)),
  case when i = 14 then pg_temp.extraction_read_envelope(11184811) || jsonb_build_object('nonce', repeat('C', 16)) end
from generate_series(1, 14) as indices(i)
join public.document_extraction_jobs as j on j.document_version_id = pg_temp.extraction_read_version(i) and j.status = 'succeeded';
insert into public.document_term_decisions (company_id, id, document_id, document_version_id, proposal_index,
    action, decision_envelope, created_by, created_at, updated_at)
select pg_temp.extraction_read_id('home'), pg_temp.extraction_read_id('decision-' || i::text),
  pg_temp.extraction_read_doc(14), pg_temp.extraction_read_version(14), i,
  case i % 3 when 0 then 'dismiss' when 1 then 'confirm' else 'correct' end, pg_temp.extraction_read_envelope(21846),
  pg_temp.extraction_read_id('member'), '2026-12-13T12:00:00.123456Z', '2026-12-13T12:00:00.123456Z'
from generate_series(127, 0, -1) as indices(i);

-- Browser roles and the service role keep their existing direct table boundary.
do $$
declare
  caller text;
  proc text;
begin
  foreach caller in array array['anon', 'authenticated', 'service_role'] loop
    foreach proc in array array[
      'public.get_document_extraction_status(uuid,uuid,uuid,uuid)',
      'public.read_document_extraction_derivative(uuid,uuid,uuid,uuid,text,text)',
      'public.read_document_term_decisions(uuid,uuid,uuid,uuid)',
      'public.list_document_search_candidates(uuid,uuid,uuid,integer)'
    ] loop
      perform pg_temp.extraction_read_require(has_function_privilege(caller, proc, 'execute') = (caller = 'service_role'), 'worker-only RPC');
    end loop;
    perform pg_temp.extraction_read_require(not has_table_privilege(caller, 'public.document_extraction_results', 'SELECT')
      and not has_table_privilege(caller, 'public.document_term_decisions', 'SELECT')
      and not has_table_privilege(caller, 'public.document_extraction_jobs', 'SELECT'), 'no direct extraction reads');
  end loop;
end; $$;

do $$
declare
  home uuid := pg_temp.extraction_read_id('home');
  admin uuid := pg_temp.extraction_read_id('admin');
  test record;
  page jsonb;
  receipt jsonb;
  ids jsonb;
  expected jsonb;
  cursor_id uuid;
  pages integer;
begin
  set local role service_role;
  for test in select * from (values
    ('admin', array[1,2,4,5,6,12,14]), ('member', array[1,12,14]), ('counsel', array[2,6]),
    ('finance', array[4,6]), ('advisor', array[5])
  ) as cases(actor, visible) loop
    ids := '[]'; cursor_id := null; pages := 0;
    select jsonb_agg(jsonb_build_object('document_id', pg_temp.extraction_read_doc(i),
      'document_version_id', pg_temp.extraction_read_version(i)) order by i) into expected from unnest(test.visible) as ids(i);
    loop
      page := public.list_document_search_candidates(home, pg_temp.extraction_read_id(test.actor), cursor_id, 2);
      perform pg_temp.extraction_read_require(page = jsonb_build_object('company_id', home, 'items', page -> 'items',
        'next_after_document_id', page -> 'next_after_document_id') and jsonb_array_length(page -> 'items') between 1 and 2, 'bounded page shape');
      ids := ids || (page -> 'items');
      cursor_id := (page ->> 'next_after_document_id')::uuid;
      pages := pages + 1;
      exit when cursor_id is null;
      perform pg_temp.extraction_read_require(pages < 4 and cursor_id::text = page #>> '{items,1,document_id}', 'advancing cursor');
    end loop;
    perform pg_temp.extraction_read_require(ids = expected, 'exact scoped candidate pages for ' || test.actor);
    receipt := public.read_document_extraction_derivative(home, pg_temp.extraction_read_id(test.actor),
      pg_temp.extraction_read_doc(test.visible[1]), pg_temp.extraction_read_version(test.visible[1]), 'search', 'text');
    perform pg_temp.extraction_read_require(receipt = jsonb_build_object('company_id', home,
      'document_id', pg_temp.extraction_read_doc(test.visible[1]), 'document_version_id', pg_temp.extraction_read_version(test.visible[1]),
      'derivative', 'text', 'encrypted_payload', pg_temp.extraction_read_envelope(4),
      'wrapped_key', pg_temp.extraction_read_envelope(43) || '{"masterKeyVersion":1}',
      'page_count', 1, 'text_status', 'text', 'title', 'Fictional source ' || test.visible[1]), 'scoped search receipt');
  end loop;
  page := public.list_document_search_candidates(home, admin, pg_temp.extraction_read_doc(14), 100);
  perform pg_temp.extraction_read_require(page = jsonb_build_object('company_id', home, 'items', '[]'::jsonb,
    'next_after_document_id', null), 'empty final page');

  for test in select * from (values
    (1, 'ready', 1, 1, false), (7, 'empty', 1, 0, false), (8, 'failed', null, null, false),
    (9, 'queued', null, null, false), (10, 'queued', null, null, false), (11, 'unavailable', null, null, false),
    (12, 'ready', 1, 0, false), (14, 'ready', 1, 128, true)
  ) as cases(i, status, page_count, proposal_count, has_pdf) loop
    receipt := public.get_document_extraction_status(home, admin, pg_temp.extraction_read_doc(test.i), pg_temp.extraction_read_version(test.i));
    perform pg_temp.extraction_read_require(receipt = jsonb_build_object('company_id', home,
      'document_id', pg_temp.extraction_read_doc(test.i), 'document_version_id', pg_temp.extraction_read_version(test.i),
      'is_current', true, 'status', test.status, 'page_count', test.page_count, 'proposal_count', test.proposal_count,
      'has_pdf', test.has_pdf), 'safe exact status ' || test.status);
  end loop;
  -- Explicit actor still controls authority when a JWT subject belongs to the admin.
  perform set_config('request.jwt.claim.sub', admin::text, true);
  for test in select * from (values
    ('admin', 3, 3, 'P0002'), ('counsel', 3, 3, 'P0002'), ('member', 2, 2, 'P0002'), ('advisor', 1, 1, 'P0002'),
    ('finance', 5, 5, 'P0002'), ('admin', 1, 2, 'P0002'), ('admin', 1, 99, 'P0002'), ('admin', 13, 13, 'P0002'),
    ('guest', 1, 1, '42501'), ('foreign-admin', 1, 1, '42501'), ('admin', 1, null, '22023')
  ) as cases(actor, doc, version, state) loop
    perform pg_temp.extraction_read_denied(pg_temp.extraction_read_id(test.actor), home,
      pg_temp.extraction_read_doc(test.doc), pg_temp.extraction_read_version(test.version), test.state);
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.list_document_search_candidates(home, pg_temp.extraction_read_id('guest'), null, 1);
    raise exception 'Expected missing membership denial';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.list_document_search_candidates(home, admin, null, 101);
    raise exception 'Expected page size denial';
  exception when invalid_parameter_value then null;
  end;
  reset role;
  perform pg_temp.extraction_read_require((select count(*) = 5 from public.audit_log
    where company_id = home and action = 'vault.document.read' and details ->> 'purpose' = 'search'),
    'each successful search read audits, listing and denials do not');
end; $$;

create function pg_temp.extraction_read_skip_audit() returns trigger language plpgsql as $$
begin
  return null;
end;
$$;

do $$
declare
  home uuid := pg_temp.extraction_read_id('home');
  admin uuid := pg_temp.extraction_read_id('admin');
  member_id uuid := pg_temp.extraction_read_id('member');
  doc uuid := pg_temp.extraction_read_doc(14);
  old_version uuid := pg_temp.extraction_read_version(14);
  new_version uuid := pg_temp.extraction_read_version(15);
  kind text;
  receipt jsonb;
  audit_before bigint;
begin
  set local role service_role;
  receipt := public.list_document_search_candidates(home, member_id, pg_temp.extraction_read_doc(12), 1);
  perform pg_temp.extraction_read_require(receipt #>> '{items,0,document_version_id}' = old_version::text, 'version eligible before change');
  reset role;
  update public.memberships set workspace_scopes = '{}' where company_id = home and user_id = member_id;
  set local role service_role;
  perform pg_temp.extraction_read_denied(member_id, home, doc, old_version, 'P0002');
  begin
    perform public.read_document_extraction_derivative(home, member_id, doc, old_version, 'search', 'text');
    raise exception 'Expected stale permissions denial';
  exception when no_data_found then null;
  end;
  reset role;
  delete from public.memberships where company_id = home and user_id = member_id;
  set local role service_role;
  perform pg_temp.extraction_read_denied(member_id, home, doc, old_version, '42501');

  perform public.append_vault_document_version(home, admin, doc, new_version, old_version,
    'application/pdf', 1, repeat('1', 64), pg_temp.extraction_read_envelope(2));
  receipt := public.list_document_search_candidates(home, admin, pg_temp.extraction_read_doc(12), 1);
  perform pg_temp.extraction_read_require(receipt -> 'items' = '[]'::jsonb, 'pending head excludes the old result');
  perform pg_temp.extraction_read_require(public.get_document_extraction_status(home, admin, doc, old_version) -> 'is_current' = 'false',
    'superseded version retains its status');
  for kind in select unnest(array['text', 'suggestions', 'pdf']) loop
    receipt := public.read_document_extraction_derivative(home, admin, doc, old_version, 'review', kind);
    perform pg_temp.extraction_read_require(receipt = jsonb_build_object('company_id', home, 'document_id', doc,
      'document_version_id', old_version, 'derivative', kind, 'page_count', 1, 'proposal_count', 128, 'text_status', 'text',
      'encrypted_payload', pg_temp.extraction_read_envelope(11184811) || jsonb_build_object('nonce',
        repeat(case kind when 'text' then 'A' when 'suggestions' then 'B' else 'C' end, 16)),
      'wrapped_key', pg_temp.extraction_read_envelope(43) || '{"masterKeyVersion":1}')
      and octet_length(receipt::text) < 12582912, 'one maximum historical derivative fits RPC budget');
  end loop;
  set local timezone = 'America/Los_Angeles';
  receipt := public.read_document_term_decisions(home, admin, doc, old_version);
  perform pg_temp.extraction_read_require(receipt = jsonb_build_object('company_id', home, 'document_id', doc,
    'document_version_id', old_version, 'wrapped_key', pg_temp.extraction_read_envelope(43) || '{"masterKeyVersion":1}', 'decisions', (
      select jsonb_agg(jsonb_build_object('decision_id', pg_temp.extraction_read_id('decision-' || i::text), 'proposal_index', i,
        'action', case i % 3 when 0 then 'dismiss' when 1 then 'confirm' else 'correct' end, 'actor_id', member_id,
        'created_at', '2026-12-13T12:00:00.123456+00:00', 'decision_envelope', pg_temp.extraction_read_envelope(21846)) order by i)
      from generate_series(0, 127) as indices(i))) and octet_length(receipt::text) < 12582912, 'all historical decisions in order, UTC and bounded');
  set local timezone to default;
  perform pg_temp.extraction_read_require(public.read_document_term_decisions(home, admin, pg_temp.extraction_read_doc(1),
    pg_temp.extraction_read_version(1)) -> 'decisions' = '[]'::jsonb, 'empty decision array');
  for kind in select unnest(array['search-old', 'search-scanned', 'review-queued', 'review-no-pdf', 'decisions-queued', 'search-suggestions']) loop
    begin
      case kind
        when 'search-old' then perform public.read_document_extraction_derivative(home, admin, doc, old_version, 'search', 'text');
        when 'search-scanned' then perform public.read_document_extraction_derivative(home, admin, pg_temp.extraction_read_doc(7), pg_temp.extraction_read_version(7), 'search', 'text');
        when 'review-queued' then perform public.read_document_extraction_derivative(home, admin, doc, new_version, 'review', 'text');
        when 'review-no-pdf' then perform public.read_document_extraction_derivative(home, admin, pg_temp.extraction_read_doc(1), pg_temp.extraction_read_version(1), 'review', 'pdf');
        when 'decisions-queued' then perform public.read_document_term_decisions(home, admin, doc, new_version);
        when 'search-suggestions' then perform public.read_document_extraction_derivative(home, admin, doc, old_version, 'search', 'suggestions');
      end case;
      raise exception 'Expected read denial for %', kind;
    exception when no_data_found or invalid_parameter_value then
      perform pg_temp.extraction_read_require(sqlstate = case when kind = 'search-suggestions' then '22023' else 'P0002' end, kind);
    end;
  end loop;
  reset role;

  select count(*) into audit_before from public.audit_log where company_id = home and action = 'vault.document.read';
  perform pg_temp.extraction_read_require(audit_before = 10 and (select count(*) = 4 and count(distinct details ->> 'material') = 4
    and bool_and(created_by = admin and resource_type = 'document' and created_at = updated_at and details = jsonb_build_object(
      'document_version_id', old_version, 'purpose', 'review', 'material', details ->> 'material'))
    from public.audit_log where company_id = home and action = 'vault.document.read' and resource_id = doc),
    'only successful reads append tenant, actor, version and purpose audit details');
  create trigger extraction_read_test_no_audit before insert on public.audit_log for each row execute function pg_temp.extraction_read_skip_audit();
  set local role service_role;
  for kind in select unnest(array['review', 'decisions', 'search']) loop
    begin
      case kind
        when 'review' then perform public.read_document_extraction_derivative(home, admin, doc, old_version, 'review', 'text');
        when 'decisions' then perform public.read_document_term_decisions(home, admin, doc, old_version);
        when 'search' then perform public.read_document_extraction_derivative(home, admin, pg_temp.extraction_read_doc(1),
          pg_temp.extraction_read_version(1), 'search', 'text');
      end case;
      raise exception 'Read returned a payload without an audit';
    exception when raise_exception then
      perform pg_temp.extraction_read_require(sqlerrm = 'Vault access audit unavailable', 'failed audit denies ' || kind);
    end;
  end loop;
  reset role;
  drop trigger extraction_read_test_no_audit on public.audit_log;
  perform pg_temp.extraction_read_require((select count(*) = audit_before from public.audit_log
    where company_id = home and action = 'vault.document.read'), 'failed audit appends no record');
end; $$;
