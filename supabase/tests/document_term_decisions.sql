create temporary table term_decision_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.term_decision_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end; $$;

create function pg_temp.term_id(p_label text) returns uuid language sql stable as $$
  select md5(current_setting('opencharter.term_decision_test') || p_label)::uuid;
$$;

create function pg_temp.term_require(p_condition boolean, p_label text) returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.term_denied(p_sql text, p_code text, p_label text, p_message text default null)
returns void language plpgsql as $$
declare
  error_detail text;
begin
  execute p_sql;
  raise exception 'Failed: % (expected SQLSTATE %)', p_label, p_code;
exception when others then
  if sqlstate = p_code and (p_message is null or sqlerrm = p_message) then
    get stacked diagnostics error_detail = pg_exception_detail;
    perform pg_temp.term_require(p_message is null or error_detail = '', p_label || ': fixed error omits input');
    return;
  end if;
  raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
end;
$$;

-- Synthetic envelope framing only. T43 tests authenticated encryption independently.
create function pg_temp.term_envelope(p_ciphertext text default 'QUJDRA') returns jsonb language sql immutable as $$
  select jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', p_ciphertext);
$$;

create function pg_temp.term_decide(
  p_company text, p_actor text, p_document text, p_version text, p_decision text,
  p_index integer default 0, p_action text default 'confirm', p_envelope jsonb default pg_temp.term_envelope()
) returns jsonb language sql as $$
  select public.record_document_term_decision(pg_temp.term_id(p_company), pg_temp.term_id(p_actor),
    pg_temp.term_id(p_document), pg_temp.term_id(p_version), pg_temp.term_id(p_decision), p_index, p_action, p_envelope);
$$;

insert into auth.users (id, email)
select pg_temp.term_id(actor), pg_temp.term_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'outsider']) as actors(actor);

insert into public.companies (id, name) values
  (pg_temp.term_id('home'), 'Fictional review company'), (pg_temp.term_id('foreign'), 'Other fictional review company');

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.term_id(company), pg_temp.term_id(actor), role, scopes from (values
  ('home', 'admin', 'admin', array[]::text[]),
  ('home', 'member', 'member', array['record']),
  ('home', 'counsel', 'counsel', array['legal', 'equity']),
  ('home', 'finance', 'finance', array['compliance', 'equity']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('foreign', 'foreign-admin', 'admin', array[]::text[])
) as memberships(company, actor, role, scopes);

insert into public.company_keys (company_id, wrapped_key)
select pg_temp.term_id(company), pg_temp.term_envelope(repeat('A', 43)) || '{"masterKeyVersion":1}'
from unnest(array['home', 'foreign']) as tenants(company);

set local role service_role;
do $$
declare
  claim jsonb;
  home uuid := pg_temp.term_id('home');
  foreign_company uuid := pg_temp.term_id('foreign');
begin
  perform public.create_vault_document(pg_temp.term_id(company), pg_temp.term_id(actor),
    pg_temp.term_id(document), pg_temp.term_id(document || '-v1'), 'Synthetic reviewed document', 'contracts', scope, privileged,
    'application/pdf', 1, repeat('0', 64), pg_temp.term_envelope('AA'))
  from (values
    ('home', 'admin', 'record', 'record', false), ('home', 'admin', 'equity', 'equity', false),
    ('home', 'counsel', 'legal', 'legal', false), ('home', 'counsel', 'privileged', 'legal', true),
    ('home', 'finance', 'compliance', 'compliance', false), ('home', 'advisor', 'fundraising', 'fundraising', false),
    ('home', 'admin', 'scanned', 'record', false), ('home', 'admin', 'empty', 'record', false),
    ('home', 'admin', 'failed', 'record', false), ('foreign', 'foreign-admin', 'foreign-doc', 'record', false)
  ) as sources(company, actor, document, scope, privileged);
  perform pg_temp.term_denied('select pg_temp.term_decide(''home'', ''admin'', ''record'', ''record-v1'', ''queued'')',
    'P0002', 'queued version unavailable', 'Term proposal unavailable');

  for index in 1..8 loop
    claim := public.claim_document_extraction_job(home);
    perform pg_temp.term_require(claim ->> 'attempt' = '1', 'eligible home job claimed');
  end loop;
  perform public.claim_document_extraction_job(foreign_company);
  perform pg_temp.term_denied('select pg_temp.term_decide(''home'', ''admin'', ''record'', ''record-v1'', ''running'')',
    'P0002', 'running version unavailable', 'Term proposal unavailable');

  perform public.complete_document_extraction_job(pg_temp.term_id(company), pg_temp.term_id(document),
    pg_temp.term_id(document || '-v1'), 1, status, 1, proposals,
    pg_temp.term_envelope(), case when proposals = 0 then pg_temp.term_envelope('AAA') else pg_temp.term_envelope() end, null)
  from (values
    ('home', 'record', 'text', 4), ('home', 'equity', 'text', 1), ('home', 'legal', 'text', 128),
    ('home', 'compliance', 'text', 1), ('home', 'fundraising', 'text', 1), ('home', 'scanned', 'scanned', 0),
    ('home', 'empty', 'text', 0), ('foreign', 'foreign-doc', 'text', 1)
  ) as publications(company, document, status, proposals);
  perform public.fail_document_extraction_job(home, pg_temp.term_id('failed'), pg_temp.term_id('failed-v1'), 1, 'invalid_source');
end;
$$;
reset role;

do $$
declare
  test record;
begin
  -- A JWT for the admin cannot give the explicit SQL actor access.
  perform set_config('request.jwt.claim.sub', pg_temp.term_id('admin')::text, true);
  set local role service_role;
  for test in select * from (values
    ('home', 'admin', 'scanned', 'scanned-v1', 0, 'scanned source'),
    ('home', 'admin', 'empty', 'empty-v1', 0, 'readable source without proposals'),
    ('home', 'admin', 'failed', 'failed-v1', 0, 'failed extraction'),
    ('home', 'admin', 'record', 'record-v1', 4, 'index equals proposal count'),
    ('home', 'admin', 'record', 'unknown', 0, 'unknown version'),
    ('home', 'admin', 'record', 'legal-v1', 0, 'substituted version'),
    ('home', 'admin', 'foreign-doc', 'foreign-doc-v1', 0, 'substituted tenant'),
    ('foreign', 'foreign-admin', 'record', 'record-v1', 0, 'foreign tenant with home record'),
    ('home', 'foreign-admin', 'record', 'record-v1', 0, 'foreign actor'),
    ('home', 'outsider', 'record', 'record-v1', 0, 'actor without a membership'),
    ('home', 'member', 'legal', 'legal-v1', 0, 'member outside Legal scope'),
    ('home', 'counsel', 'record', 'record-v1', 0, 'counsel outside Record scope'),
    ('home', 'counsel', 'equity', 'equity-v1', 0, 'counsel with read-only Equity scope'),
    ('home', 'finance', 'equity', 'equity-v1', 0, 'finance with read-only Equity scope'),
    ('home', 'finance', 'fundraising', 'fundraising-v1', 0, 'finance outside Fundraising scope'),
    ('home', 'advisor', 'legal', 'legal-v1', 0, 'advisor outside Legal scope'),
    ('home', 'counsel', 'privileged', 'privileged-v1', 0, 'privileged source for counsel'),
    ('home', 'admin', 'privileged', 'privileged-v1', 0, 'privileged source for admin')
  ) as cases(company, actor, document, version, proposal_index, label) loop
    perform pg_temp.term_denied(format('select pg_temp.term_decide(%L, %L, %L, %L, ''invalid'', %s)',
      test.company, test.actor, test.document, test.version, test.proposal_index), 'P0002', test.label, 'Term proposal unavailable');
  end loop;

  for test in select * from (values
    (null, 'admin', 'record', 'record-v1', 'invalid', 0, 'confirm'),
    ('home', null, 'record', 'record-v1', 'invalid', 0, 'confirm'),
    ('home', 'admin', null, 'record-v1', 'invalid', 0, 'confirm'),
    ('home', 'admin', 'record', null, 'invalid', 0, 'confirm'),
    ('home', 'admin', 'record', 'record-v1', null, 0, 'confirm'),
    ('home', 'admin', 'record', 'record-v1', 'invalid', null, 'confirm'),
    ('home', 'admin', 'record', 'record-v1', 'invalid', -1, 'confirm'),
    ('home', 'admin', 'record', 'record-v1', 'invalid', 128, 'confirm'),
    ('home', 'admin', 'record', 'record-v1', 'invalid', 0, null),
    ('home', 'admin', 'record', 'record-v1', 'invalid', 0, 'approved')
  ) as cases(company, actor, document, version, decision, proposal_index, action) loop
    perform pg_temp.term_denied(format('select pg_temp.term_decide(%L, %L, %L, %L, %L, %L, %L)',
      test.company, test.actor, test.document, test.version, test.decision, test.proposal_index, test.action),
      '22023', 'malformed decision metadata', 'Invalid term decision');
  end loop;

  for test in select * from (values (null::jsonb), ('null'), ('{}'),
    (pg_temp.term_envelope('')), (pg_temp.term_envelope('AAA')), (pg_temp.term_envelope('QUJDRB')),
    (pg_temp.term_envelope() || '{"quote":"Synthetic source"}'), (pg_temp.term_envelope(repeat('A', 21847)))
  ) as cases(envelope) loop
    -- Use a PL/pgSQL parameter for the large payload. Keep it out of dynamic query text.
    begin
      perform pg_temp.term_decide('home', 'admin', 'record', 'record-v1', 'invalid', 0, 'confirm', test.envelope);
      raise exception 'Invalid envelope accepted';
    exception when sqlstate '22023' then
      perform pg_temp.term_require(sqlerrm = 'Invalid term decision envelope', 'fixed invalid-envelope diagnostic');
    end;
  end loop;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform pg_temp.term_require(not exists (select 1 from public.document_term_decisions where company_id = pg_temp.term_id('home')),
    'denials created no decision');
end;
$$;

-- Fail each append in turn. A before-insert hook skipping the row must abort the whole write.
create function pg_temp.term_skip_history() returns trigger language plpgsql as $$
begin
  return null;
end;
$$;

do $$
declare
  home uuid := pg_temp.term_id('home');
  write_decision text := 'select pg_temp.term_decide(''home'', ''admin'', ''record'', ''record-v1'', ''retry'')';
begin
  create trigger term_test_skip_event before insert on public.events for each row execute function pg_temp.term_skip_history();
  set local role service_role;
  perform pg_temp.term_denied(write_decision, 'P0001', 'failed event', 'Term decision event unavailable');
  reset role;
  drop trigger term_test_skip_event on public.events;

  create trigger term_test_skip_audit before insert on public.audit_log for each row execute function pg_temp.term_skip_history();
  set local role service_role;
  perform pg_temp.term_denied(write_decision, 'P0001', 'failed audit', 'Term decision audit unavailable');
  reset role;
  drop trigger term_test_skip_audit on public.audit_log;

  perform pg_temp.term_require(not exists (select 1 from public.document_term_decisions where company_id = home)
    and not exists (select 1 from public.events where company_id = home and kind = 'vault.document.term_decided')
    and not exists (select 1 from public.audit_log where company_id = home and action = 'vault.document.term_decided'),
    'failed event and audit leave no decision, event or audit');
end;
$$;

do $$
declare
  receipt jsonb;
  home uuid := pg_temp.term_id('home');
  decision uuid := pg_temp.term_id('retry');
  source_document uuid := pg_temp.term_id('record');
  source_version uuid := pg_temp.term_id('record-v1');
  actor uuid := pg_temp.term_id('admin');
  decided_at timestamptz;
begin
  set local role service_role;
  receipt := pg_temp.term_decide('home', 'admin', 'record', 'record-v1', 'retry');
  perform pg_temp.term_decide('home', 'member', 'record', 'record-v1', 'member-decision', 1, 'correct');
  -- 21,846 unpadded Base64url characters encode exactly 16,384 ciphertext bytes.
  perform pg_temp.term_decide('home', 'counsel', 'legal', 'legal-v1', 'legal-decision', 127, 'dismiss',
    pg_temp.term_envelope(repeat('A', 21846)));
  perform pg_temp.term_decide('home', 'finance', 'compliance', 'compliance-v1', 'finance-decision');
  perform pg_temp.term_decide('home', 'advisor', 'fundraising', 'fundraising-v1', 'advisor-decision');
  perform pg_temp.term_decide('foreign', 'foreign-admin', 'foreign-doc', 'foreign-doc-v1', 'retry');
  perform pg_temp.term_denied('select pg_temp.term_decide(''home'', ''admin'', ''record'', ''record-v1'', ''retry'')',
    '23505', 'identical replay', 'Term decision conflict');
  perform pg_temp.term_denied('select pg_temp.term_decide(''home'', ''member'', ''record'', ''record-v1'', ''other'', 0, ''dismiss'')',
    '23505', 'competing decision on same proposal', 'Term decision conflict');
  perform pg_temp.term_denied('select pg_temp.term_decide(''home'', ''admin'', ''record'', ''record-v1'', ''retry'', 2)',
    '23505', 'same UUID on another proposal', 'Term decision conflict');
  reset role;

  decided_at := (receipt ->> 'created_at')::timestamptz;
  perform pg_temp.term_require(receipt = jsonb_build_object(
    'company_id', home, 'document_id', source_document, 'document_version_id', source_version,
    'decision_id', decision, 'proposal_index', 0, 'action', 'confirm', 'actor_id', actor, 'created_at', receipt -> 'created_at'
  ) and decided_at is not null, 'exact metadata-only decision receipt');
  perform pg_temp.term_require((select (document_id, document_version_id, proposal_index, action, decision_envelope, created_by,
      created_at, updated_at) = (source_document, source_version, 0, 'confirm'::text, pg_temp.term_envelope(), actor, decided_at, decided_at)
    from public.document_term_decisions where company_id = home and id = decision), 'stored exact envelope and immutable identity');
  perform pg_temp.term_require((select count(*) = 1 and bool_and(workspace_scope = 'record' and not privileged
    and created_at = decided_at and updated_at = decided_at and created_by = actor and payload = jsonb_build_object(
      'record_type', 'document_term_decision', 'record_id', decision,
      'source', jsonb_build_object('document_id', source_document, 'document_version_id', source_version),
      'before', jsonb_build_object('status', 'pending'), 'after', jsonb_build_object('action', 'confirm', 'proposal_index', 0)
    )) from public.events where company_id = home and kind = 'vault.document.term_decided' and payload ->> 'record_id' = decision::text),
    'exact scoped event without encrypted payload or sensitive provenance');
  perform pg_temp.term_require((select count(*) = 1 and bool_and(resource_type = 'document' and resource_id = source_document
    and created_at = decided_at and updated_at = decided_at and created_by = actor
    and details = jsonb_build_object('document_version_id', source_version, 'decision_id', decision))
    from public.audit_log where company_id = home and action = 'vault.document.term_decided' and details ->> 'decision_id' = decision::text),
    'exact audit entry without encrypted payload or sensitive provenance');

  update public.memberships set workspace_scopes = '{}' where company_id = home and user_id = pg_temp.term_id('member');
  set local role service_role;
  perform pg_temp.term_denied('select pg_temp.term_decide(''home'', ''member'', ''record'', ''record-v1'', ''revoked'', 2)',
    'P0002', 'scope revoked before write', 'Term proposal unavailable');
  perform pg_temp.term_denied('select pg_temp.term_decide(''home'', ''member'', ''record'', ''record-v1'', ''member-decision'', 1, ''correct'')',
    'P0002', 'revoked actor cannot replay', 'Term proposal unavailable');
  perform public.append_vault_document_version(home, actor, source_document, pg_temp.term_id('record-v2'), source_version,
    'application/pdf', 1, repeat('1', 64), pg_temp.term_envelope('AQ'));
  perform pg_temp.term_denied('select pg_temp.term_decide(''home'', ''admin'', ''record'', ''record-v1'', ''stale'', 2)',
    'P0002', 'old undecided proposal with newer head', 'Term proposal unavailable');
  perform pg_temp.term_denied('select pg_temp.term_decide(''home'', ''admin'', ''record'', ''record-v1'', ''retry'')',
    'P0002', 'old decided proposal with newer head', 'Term proposal unavailable');
  perform pg_temp.term_denied('select pg_temp.term_decide(''home'', ''admin'', ''record'', ''record-v2'', ''new-head'')',
    'P0002', 'new version cannot borrow old result', 'Term proposal unavailable');
  reset role;
  update public.memberships set workspace_scopes = '{record}' where company_id = home and user_id = pg_temp.term_id('member');

  perform pg_temp.term_require((select count(*) = 5 from public.document_term_decisions where company_id = home)
    and (select count(*) = 5 from public.events where company_id = home and kind = 'vault.document.term_decided')
    and (select count(*) = 5 from public.audit_log where company_id = home and action = 'vault.document.term_decided'),
    'only successful decisions produced exactly one row, event and audit each');
  perform pg_temp.term_denied('update public.document_term_decisions set action = ''dismiss''', '55000', 'owner cannot change history');
  perform pg_temp.term_denied('delete from public.document_term_decisions', '55000', 'owner cannot delete history');
  perform pg_temp.term_denied('truncate public.document_term_decisions', '55000', 'owner cannot truncate history');
  perform pg_temp.term_denied('insert into public.document_term_decisions select company_id, gen_random_uuid(),
    pg_temp.term_id(''legal''), document_version_id, proposal_index, action, decision_envelope, created_by, created_at, updated_at
    from public.document_term_decisions where company_id = pg_temp.term_id(''home'') and id = pg_temp.term_id(''retry'')',
    '23503', 'foreign key rejects mismatched document and version');
end;
$$;

-- The data and metadata paths each enforce their own security rules.
do $$
declare
  subject text;
  operation text;
  expected_events integer;
  visible_events bigint;
  operations text[] := array[
    'select * from public.document_term_decisions',
    'insert into public.document_term_decisions default values',
    'update public.document_term_decisions set action = ''dismiss''',
    'delete from public.document_term_decisions',
    'truncate public.document_term_decisions',
    'select pg_temp.term_decide(''home'', ''admin'', ''equity'', ''equity-v1'', ''direct'')'
  ];
begin
  perform pg_temp.term_require((select relrowsecurity from pg_class where oid = 'public.document_term_decisions'::regclass),
    'decision history enables RLS');
  perform pg_temp.term_require((select array_agg(cmd order by cmd) = array['DELETE', 'INSERT', 'SELECT', 'UPDATE']
    from pg_policies where schemaname = 'public' and tablename = 'document_term_decisions'), 'all four decision policies exist');

  for subject, expected_events in select * from (values ('anon', 0), ('admin', 5), ('member', 2), ('counsel', 1),
    ('finance', 1), ('advisor', 1), ('foreign-admin', 1), ('outsider', 0), ('service_role', 0)
  ) as roles(subject, expected_events) loop
    perform set_config('request.jwt.claim.sub', case when subject in ('anon', 'service_role') then ''
      else pg_temp.term_id(subject)::text end, true);
    execute format('set local role %I', case when subject in ('anon', 'service_role') then subject else 'authenticated' end);
    foreach operation in array case when subject = 'service_role' then operations[1:5] else operations end loop
      perform pg_temp.term_denied(operation, '42501', subject || ': direct access or worker-only RPC denied');
    end loop;

    if subject not in ('anon', 'service_role') then
      select count(*) into visible_events from public.events where kind = 'vault.document.term_decided'
        and company_id in (pg_temp.term_id('home'), pg_temp.term_id('foreign'));
      perform pg_temp.term_require(visible_events = expected_events, subject || ': sees only events for authorized sources');
      select count(*) into visible_events from public.audit_log where action = 'vault.document.term_decided'
        and company_id in (pg_temp.term_id('home'), pg_temp.term_id('foreign'));
      perform pg_temp.term_require(visible_events = case subject when 'admin' then 5 when 'foreign-admin' then 1 else 0 end,
        subject || ': decision audit entries require tenant admin');
    end if;
    reset role;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

-- Rollback-only grants distinguish RLS from the application grants and the history triggers.
do $$
declare
  subject text;
  database_role text;
  affected bigint;
  insert_decision text := 'insert into public.document_term_decisions
    (company_id, id, document_id, document_version_id, proposal_index, action, decision_envelope, created_by, created_at, updated_at)
    values (pg_temp.term_id(''home''), pg_temp.term_id(''unrecorded''), pg_temp.term_id(''equity''), pg_temp.term_id(''equity-v1''),
      0, ''confirm'', pg_temp.term_envelope(), pg_temp.term_id(''admin''), clock_timestamp(), clock_timestamp())';
  update_decision text := 'update public.document_term_decisions set action = ''dismiss''
    where company_id = pg_temp.term_id(''home'') and id = pg_temp.term_id(''retry'')';
  rls_error text := 'new row violates row-level security policy for table "document_term_decisions"';
begin
  grant select, insert, update, delete on public.document_term_decisions to anon, authenticated;
  grant usage on schema opencharter_private to anon, authenticated;
  grant execute on function opencharter_private.extraction_envelope_bytes(jsonb) to anon, authenticated;
  foreach subject in array array['anon', 'admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'outsider'] loop
    begin
      database_role := case when subject = 'anon' then 'anon' else 'authenticated' end;
      perform set_config('request.jwt.claim.sub', case when subject = 'anon' then '' else pg_temp.term_id(subject)::text end, true);
      execute format('set local role %I', database_role);
      select count(*) into affected from public.document_term_decisions
        where company_id in (pg_temp.term_id('home'), pg_temp.term_id('foreign'));
      perform pg_temp.term_require(affected = 0, subject || ': SELECT hides both tenants');
      perform pg_temp.term_denied(insert_decision, '42501', subject || ': INSERT denies an eligible unused proposal', rls_error);
      reset role;

      create policy test_term_read on public.document_term_decisions for select to anon, authenticated
        using (company_id = pg_temp.term_id('home') and id = pg_temp.term_id('retry'));
      create policy test_term_change on public.document_term_decisions for update to anon, authenticated
        using (false) with check (true);
      execute format('set local role %I', database_role);
      execute update_decision;
      get diagnostics affected = row_count;
      perform pg_temp.term_require(affected = 0, subject || ': UPDATE USING hides the visible row');
      delete from public.document_term_decisions where company_id = pg_temp.term_id('home') and id = pg_temp.term_id('retry');
      get diagnostics affected = row_count;
      perform pg_temp.term_require(affected = 0, subject || ': DELETE hides the visible row');
      reset role;

      alter policy test_term_change on public.document_term_decisions
        using (company_id = pg_temp.term_id('home') and id = pg_temp.term_id('retry')) with check (false);
      execute format('set local role %I', database_role);
      perform pg_temp.term_denied(update_decision, '42501', subject || ': UPDATE WITH CHECK denies a change', rls_error);
      raise exception using errcode = 'ZT131';
    exception when sqlstate 'ZT131' then null;
    end;
  end loop;
  raise exception using errcode = 'ZT131';
exception when sqlstate 'ZT131' then null;
end;
$$;

-- A completed new head has its own proposal indices and preserves historical decisions.
do $$
declare
  home uuid := pg_temp.term_id('home');
  source_document uuid := pg_temp.term_id('record');
  new_version uuid := pg_temp.term_id('record-v2');
  claim jsonb;
begin
  set local role service_role;
  claim := public.claim_document_extraction_job(home);
  perform pg_temp.term_require(claim ->> 'document_version_id' = new_version::text, 'claim the new head');
  perform public.complete_document_extraction_job(home, source_document, new_version, 1, 'text', 1, 1,
    pg_temp.term_envelope(), pg_temp.term_envelope(), null);
  perform pg_temp.term_decide('home', 'member', 'record', 'record-v2', 'new-head');
  reset role;
  perform pg_temp.term_require((select array_agg(document_version_id order by created_at)
    = array[pg_temp.term_id('record-v1'), new_version] from public.document_term_decisions
    where company_id = home and document_id = source_document and proposal_index = 0),
    'same index has distinct historical and current decisions');
end;
$$;
