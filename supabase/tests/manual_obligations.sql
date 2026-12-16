-- The runner rolls back these fictional fixtures, grants and trigger failure injection.
create temporary table obligations_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.obligations_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', '', true);
end; $$;

create function pg_temp.obligation_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.obligations_test') || p_label)::uuid;
$$;

create function pg_temp.obligation_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.obligation_reject(p_sql text, p_code text, p_label text, p_message text default null)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Failed: % (expected SQLSTATE %)', p_label, p_code;
exception when others then
  if sqlstate <> p_code or (p_message is not null and sqlerrm <> p_message) then
    raise exception 'Failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.obligation_save(
  p_company uuid, p_owner uuid, p_id uuid default null, p_revision integer default null,
  p_title text default 'Fictional return', p_kind text default 'deadline', p_cadence text default null,
  p_due text default '2028-02-29', p_rule text default 'Example rule 3',
  p_citation text default 'Fictional handbook, page 6', p_reviewed text default '2026-01-18'
)
returns jsonb language sql as $$
  select public.save_obligation(p_company, p_title, p_kind, p_due, p_owner, p_rule, p_citation,
    p_reviewed, p_cadence, p_id, p_revision);
$$;

insert into auth.users (id, email)
select pg_temp.obligation_id(actor), pg_temp.obligation_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'record-member', 'finance', 'equity-finance', 'counsel', 'advisor',
  'foreign-admin', 'dual-admin', 'nonmember']) as actors(actor);

insert into public.companies (id, name)
select pg_temp.obligation_id(tenant), 'Fictional obligation test company'
from unnest(array['home', 'foreign']) as companies(tenant);

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.obligation_id(tenant), pg_temp.obligation_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', array[]::text[]), ('home', 'member', 'member', array['compliance']),
  ('home', 'record-member', 'member', array['record']), ('home', 'finance', 'finance', array['compliance', 'equity']),
  ('home', 'equity-finance', 'finance', array['equity']), ('home', 'counsel', 'counsel', array['legal']),
  ('home', 'advisor', 'advisor', array['fundraising']), ('foreign', 'foreign-admin', 'admin', array[]::text[]),
  ('home', 'dual-admin', 'admin', array[]::text[]), ('foreign', 'dual-admin', 'admin', array[]::text[])
) as memberships(tenant, actor, role, scopes);

-- Shape-valid dummy encodings without usable key material or vault content.
insert into public.company_keys (company_id, wrapped_key)
select pg_temp.obligation_id(tenant), jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
  'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
from unnest(array['home', 'foreign']) as companies(tenant);

insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.obligation_id(tenant), pg_temp.obligation_id(label), 'Fictional ' || label, 'compliance',
  scope, privileged, pg_temp.obligation_id(actor)
from (values
  ('home', 'receipt', 'compliance', false, 'admin'), ('home', 'another-receipt', 'compliance', false, 'admin'),
  ('home', 'versionless', 'compliance', false, 'admin'), ('home', 'record-file', 'record', false, 'admin'),
  ('home', 'legal-file', 'legal', false, 'admin'), ('home', 'privileged-file', 'legal', true, 'admin'),
  ('foreign', 'foreign-receipt', 'compliance', false, 'foreign-admin')
) as fixtures(tenant, label, scope, privileged, actor);

insert into public.document_versions (company_id, document_id, id, version_number,
  media_type, size_bytes, content_sha256, encrypted_payload, created_by)
select d.company_id, d.id, pg_temp.obligation_id(label || '-' || version_number), version_number,
  'application/pdf', 0, repeat('0', 64), jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', '', 'tag', repeat('A', 22)), d.created_by
from (values ('receipt', 1), ('receipt', 2), ('another-receipt', 1), ('record-file', 1), ('legal-file', 1),
  ('privileged-file', 1), ('foreign-receipt', 1)) as fixtures(label, version_number)
join public.documents as d on d.id = pg_temp.obligation_id(label);

create function pg_temp.skip_obligation_event()
returns trigger language plpgsql as $$
begin
  return null;
end;
$$;

create trigger skip_obligation_event before insert on public.events for each row
  when (new.kind = current_setting('opencharter.obligation_reject_event', true))
  execute function pg_temp.skip_obligation_event();

-- Civil dates, owner eligibility, genuine actor, one lifecycle, exact evidence and event atomicity.
do $$
declare
  home uuid := pg_temp.obligation_id('home');
  other uuid := pg_temp.obligation_id('foreign');
  admin uuid := pg_temp.obligation_id('admin');
  member uuid := pg_temp.obligation_id('member');
  finance uuid := pg_temp.obligation_id('finance');
  receipt uuid := pg_temp.obligation_id('receipt');
  receipt_version uuid := pg_temp.obligation_id('receipt-1');
  bad_date text;
  bad_schedule record;
  bad_evidence record;
  candidate uuid;
  initial jsonb;
  edited jsonb;
  closed jsonb;
  history jsonb;
  occurrence uuid;
  foreign_occurrence uuid;
  reservation text;
  source jsonb := jsonb_build_object('document_id', receipt, 'document_version_id', receipt_version);
  row_metadata text[] := array['id', 'company_id', 'created_at', 'updated_at', 'created_by'];
begin
  set local role authenticated;
  set local timezone = 'Pacific/Kiritimati';
  set local datestyle = 'SQL, DMY';
  perform set_config('request.jwt.claim.sub', admin::text, true);

  foreach bad_date in array array[null, '', 'infinity', '0000-01-01', '10000-01-01', '1900-02-29',
    '2028-13-01', '2028-02-30', '2028-2-29', '29/02/2028', '2028-02-29T00:00:00Z'] loop
    perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, p_due => %L)', home, member, bad_date),
      '22023', 'invalid due date', 'Invalid obligation date');
    perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, p_reviewed => %L)', home, member, bad_date),
      '22023', 'invalid review date', 'Invalid obligation date');
  end loop;
  for bad_schedule in select * from (values (null, null), ('deadline', 'weekly'), ('recurring', null),
    ('recurring', 'arbitrary'), ('complete', null)) as cases(kind, cadence) loop
    perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, p_kind => %L, p_cadence => %L)',
      home, member, bad_schedule.kind, bad_schedule.cadence), '22023', 'invalid schedule', 'Invalid obligation schedule');
  end loop;
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, p_title => %L)', home, member, U&'\00A0\2003'),
    '22023', 'blank title', 'Invalid obligation text');
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, p_rule => %L)', home, member, repeat('x', 201)),
    '22023', 'long rule reference', 'Invalid obligation text');
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, p_citation => %L)', home, member, repeat('x', 1001)),
    '22023', 'long citation', 'Invalid obligation text');
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, p_citation => %L)', home, member, E'example\npage 1'),
    '22023', 'control character', 'Invalid obligation text');
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, p_revision => 1)', home, member),
    '22023', 'creation rejects revision', 'Creation does not take a revision');
  foreach candidate in array array[null, pg_temp.obligation_id('nonmember'), pg_temp.obligation_id('foreign-admin'),
    pg_temp.obligation_id('record-member'), pg_temp.obligation_id('equity-finance'), pg_temp.obligation_id('counsel'),
    pg_temp.obligation_id('advisor'), pg_temp.obligation_id('unassigned')] loop
    perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L)', home, candidate),
      '42501', 'ineligible owner', 'Obligation owner unavailable');
  end loop;
  perform set_config('opencharter.obligation_reject_event', 'compliance.obligation.created', true);
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L)', home, member),
    'P0001', 'creation requires history', 'Obligation history unavailable');
  perform set_config('opencharter.obligation_reject_event', '', true);
  perform pg_temp.obligation_assert(not exists (select 1 from public.obligations where company_id = home), 'failed creation rolled back');

  initial := pg_temp.obligation_save(home, member, p_kind => 'recurring', p_cadence => 'quarterly',
    p_rule => repeat('é', 200), p_reviewed => '0001-01-01');
  occurrence := (initial ->> 'id')::uuid;
  perform set_config('opencharter.obligation_primary', occurrence::text, true);
  perform pg_temp.obligation_assert(initial @> jsonb_build_object('company_id', home, 'created_by', admin, 'owner_id', member,
    'due_on', '2028-02-29', 'last_reviewed_on', '0001-01-01', 'cadence', 'quarterly', 'status', 'open', 'source_type', 'manual',
    'revision', 1, 'evidence_document_id', null, 'evidence_document_version_id', null)
    and right(initial ->> 'created_at', 6) = '+00:00', 'recurring creation, source marker, actor, civil dates and UTC');

  perform set_config('request.jwt.claim.sub', member::text, true);
  foreach candidate in array array[finance, pg_temp.obligation_id('unassigned')] loop
    perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L)', home, candidate),
      '42501', 'non-admin cannot probe owner eligibility on create', 'Obligation owner unavailable');
    perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, %L, 1)', home, candidate, occurrence),
      '42501', 'non-admin cannot probe owner eligibility on edit', 'Obligation owner unavailable');
  end loop;
  perform pg_temp.obligation_assert(not exists (select 1 from public.memberships where company_id = home and user_id = finance),
    'membership listing is not broadened by access to obligations');

  perform set_config('request.jwt.claim.sub', admin::text, true);
  perform set_config('opencharter.obligation_reject_event', 'compliance.obligation.updated', true);
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, %L, 1)', home, finance, occurrence),
    'P0001', 'edit requires history', 'Obligation history unavailable');
  perform set_config('opencharter.obligation_reject_event', '', true);
  perform pg_temp.obligation_assert((select revision = 1 and owner_id = member from public.obligations
    where company_id = home and id = occurrence), 'failed edit rolled back');
  edited := pg_temp.obligation_save(home, finance, occurrence, 1, p_kind => 'recurring', p_cadence => 'yearly');
  perform pg_temp.obligation_assert((edited ->> 'owner_id')::uuid = finance and (edited ->> 'revision')::integer = 2,
    'admin can assign another eligible same-tenant owner');

  perform set_config('request.jwt.claim.sub', member::text, true);
  edited := pg_temp.obligation_save(home, finance, occurrence, 2, 'Fictional updated return', 'recurring', 'monthly', '9999-12-31');
  perform pg_temp.obligation_assert(edited = pg_temp.obligation_save(home, finance, occurrence, 3,
    'Fictional updated return', 'recurring', 'monthly', '9999-12-31'), 'member keeps eligible owner and identical saves preserve revision');
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, %L, 2)', home, member, occurrence),
    'P0002', 'stale edit', 'Open obligation unavailable or changed');
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, %L)', home, member, occurrence),
    'P0002', 'missing edit revision', 'Open obligation unavailable or changed');

  perform set_config('request.jwt.claim.sub', pg_temp.obligation_id('dual-admin')::text, true);
  foreign_occurrence := (pg_temp.obligation_save(other, pg_temp.obligation_id('foreign-admin')) ->> 'id')::uuid;
  perform set_config('opencharter.obligation_foreign', foreign_occurrence::text, true);
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, %L, 1)', home, admin, foreign_occurrence),
    'P0002', 'edit rejects foreign obligation even with both memberships', 'Open obligation unavailable or changed');
  perform pg_temp.obligation_reject(format('select public.close_obligation(%L, %L, 1, %L, %L)',
    home, foreign_occurrence, receipt, receipt_version),
    'P0002', 'close rejects foreign obligation even with both memberships', 'Open obligation unavailable or changed');

  for bad_evidence in select * from (values
    ('receipt', 'unknown-version'), ('unknown', 'receipt-1'), ('receipt', 'another-receipt-1'),
    ('versionless', 'receipt-1'), ('receipt', 'receipt'), ('record-file', 'record-file-1'), ('legal-file', 'legal-file-1'),
    ('privileged-file', 'privileged-file-1'), ('foreign-receipt', 'foreign-receipt-1'), ('receipt', 'foreign-receipt-1'),
    (null, 'receipt-1'), ('receipt', null), (null, null)
  ) as cases(doc, version) loop
    perform pg_temp.obligation_reject(format('select public.close_obligation(%L, %L, 3, %L, %L)', home, occurrence,
      pg_temp.obligation_id(bad_evidence.doc), pg_temp.obligation_id(bad_evidence.version)),
      'P0002', 'invalid, inaccessible, misbound or dangling evidence', 'Compliance evidence version unavailable');
  end loop;

  perform set_config('request.jwt.claim.sub', finance::text, true);
  reservation := format('select public.close_obligation(%L, %L, %%s, %L, %L)', home, occurrence, receipt, receipt_version);
  perform pg_temp.obligation_reject(format(reservation, '2'), 'P0002', 'stale closure', 'Open obligation unavailable or changed');
  perform pg_temp.obligation_reject(format(reservation, 'null'), 'P0002', 'missing closure revision', 'Open obligation unavailable or changed');
  perform set_config('opencharter.obligation_reject_event', 'compliance.obligation.completed', true);
  perform pg_temp.obligation_reject(format(reservation, '3'), 'P0001', 'closure requires history', 'Obligation history unavailable');
  perform set_config('opencharter.obligation_reject_event', '', true);
  perform pg_temp.obligation_assert((select status = 'open' and revision = 3 and evidence_document_version_id is null
    from public.obligations where company_id = home and id = occurrence), 'failed closure rolled back');
  closed := public.close_obligation(home, occurrence, 3, receipt, receipt_version);
  perform pg_temp.obligation_assert(closed @> jsonb_build_object('status', 'completed', 'revision', 4,
    'evidence_document_id', receipt, 'evidence_document_version_id', receipt_version, 'completed_by', finance,
    'created_by', admin, 'owner_id', finance, 'due_on', '9999-12-31')
    and closed -> 'completed_at' = closed -> 'updated_at' and right(closed ->> 'completed_at', 6) = '+00:00',
    'finance actor completed with original version despite a newer version and preserved creation identity');
  perform pg_temp.obligation_reject(format(reservation, '3'), 'P0002', 'replayed completion', 'Open obligation unavailable or changed');
  perform pg_temp.obligation_reject(format(reservation, '4'), 'P0002', 'completed row rejects a new close', 'Open obligation unavailable or changed');
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, %L, 4)', home, finance, occurrence),
    'P0002', 'completed row rejects edit even with fresh revision', 'Open obligation unavailable or changed');

  select jsonb_agg(jsonb_build_object('kind', kind, 'actor', created_by, 'payload', payload)
    order by created_at, id) into history from public.events
  where company_id = home and workspace_scope = 'compliance' and not privileged
    and payload ->> 'record_id' = occurrence::text;
  perform pg_temp.obligation_assert(jsonb_array_length(history) = 4
    and history -> 0 ->> 'kind' = 'compliance.obligation.created'
    and history -> 1 ->> 'kind' = 'compliance.obligation.updated'
    and history -> 2 ->> 'kind' = 'compliance.obligation.updated'
    and history -> 3 ->> 'kind' = 'compliance.obligation.completed'
    and history -> 0 ->> 'actor' = admin::text and history -> 1 ->> 'actor' = admin::text
    and history -> 2 ->> 'actor' = member::text and history -> 3 ->> 'actor' = finance::text,
    'history includes each successful mutation once with the verified actor');
  perform pg_temp.obligation_assert(history -> 0 -> 'payload' = jsonb_build_object('record_type', 'obligation',
      'record_id', occurrence, 'before', null, 'after', initial - row_metadata, 'source', null)
    and history -> 1 -> 'payload' -> 'before' = history -> 0 -> 'payload' -> 'after'
    and history -> 1 -> 'payload' -> 'source' = 'null'::jsonb
    and history -> 2 -> 'payload' -> 'before' = history -> 1 -> 'payload' -> 'after'
    and history -> 2 -> 'payload' -> 'after' = edited - row_metadata
    and history -> 2 -> 'payload' -> 'source' = 'null'::jsonb
    and history -> 3 -> 'payload' = jsonb_build_object('record_type', 'obligation', 'record_id', occurrence,
      'before', edited - row_metadata, 'after', closed - row_metadata, 'source', source),
    'full replay and exact immutable source without vault metadata');
  perform pg_temp.obligation_assert((select count(distinct created_at) = 4 and min(created_at) = (initial ->> 'created_at')::timestamptz
    and max(created_at) = (closed ->> 'completed_at')::timestamptz
    from public.events where company_id = home and payload ->> 'record_id' = occurrence::text), 'event time advances and matches state');
  reset role;
  reset timezone;
  reset datestyle;
end;
$$;

insert into public.document_versions (company_id, document_id, id, version_number,
  media_type, size_bytes, content_sha256, encrypted_payload, created_by)
select company_id, document_id, pg_temp.obligation_id('receipt-3'), 3,
  media_type, size_bytes, content_sha256, encrypted_payload, created_by
from public.document_versions where company_id = pg_temp.obligation_id('home') and id = pg_temp.obligation_id('receipt-1');

-- Check each role on both tenants, including positive RPC writes for each eligible subject.
do $$
declare
  home uuid := pg_temp.obligation_id('home');
  other uuid := pg_temp.obligation_id('foreign');
  tenant uuid;
  target uuid;
  actor uuid;
  receipt uuid;
  receipt_version uuid;
  subject record;
  visible boolean;
  inserted jsonb;
  edited jsonb;
  closed jsonb;
  create_query text;
  close_query text;
begin
  perform pg_temp.obligation_assert((select relrowsecurity from pg_class where oid = 'public.obligations'::regclass), 'RLS enabled');
  perform pg_temp.obligation_assert((select array_agg(cmd order by cmd) = array['DELETE', 'INSERT', 'SELECT', 'UPDATE']
    from pg_policies where schemaname = 'public' and tablename = 'obligations'), 'four obligation policies');

  foreach tenant in array array[home, other] loop
    if tenant = home then
      target := current_setting('opencharter.obligation_primary')::uuid;
      receipt := pg_temp.obligation_id('receipt');
      receipt_version := pg_temp.obligation_id('receipt-1');
    else
      target := current_setting('opencharter.obligation_foreign')::uuid;
      receipt := pg_temp.obligation_id('foreign-receipt');
      receipt_version := pg_temp.obligation_id('foreign-receipt-1');
    end if;

    for subject in select * from (values
      ('admin', 'authenticated', home), ('member', 'authenticated', home), ('finance', 'authenticated', home),
      ('record-member', 'authenticated', null), ('equity-finance', 'authenticated', null), ('counsel', 'authenticated', null),
      ('advisor', 'authenticated', null), ('foreign-admin', 'authenticated', other), ('nonmember', 'authenticated', null),
      ('missing-subject', 'authenticated', null), ('guest', 'anon', null), ('admin', 'anon', null), ('admin', 'service_role', null)
    ) as subjects(label, db_role, visible_company) loop
      actor := pg_temp.obligation_id(subject.label);
      perform set_config('request.jwt.claim.sub', case when subject.label = 'missing-subject' then '' else actor::text end, true);
      execute format('set local role %I', subject.db_role);
      visible := tenant = subject.visible_company and subject.visible_company is not null;
      if subject.db_role = 'authenticated' then
        perform pg_temp.obligation_assert((select count(*) from public.obligations where company_id = tenant and id = target)
          = case when visible then 1 else 0 end, subject.label || ' obligation visibility');
        perform pg_temp.obligation_assert((select count(*) from public.events where company_id = tenant
          and payload ->> 'record_id' = target::text) = case when not visible then 0 when tenant = home then 4 else 1 end,
          subject.label || ' history visibility');
        perform pg_temp.obligation_assert((select count(*) from public.events as e join public.document_versions as v
          on v.company_id = e.company_id and v.document_id = (e.payload -> 'source' ->> 'document_id')::uuid
            and v.id = (e.payload -> 'source' ->> 'document_version_id')::uuid
          where e.company_id = tenant and e.payload ->> 'record_id' = target::text and v.version_number = 1)
          = case when visible and tenant = home then 1 else 0 end, subject.label || ' original evidence visibility after new head');
      else
        perform pg_temp.obligation_reject('select id from public.obligations', '42501', subject.db_role || ' direct read');
        perform pg_temp.obligation_reject('select payload from public.events', '42501', subject.db_role || ' direct history read');
      end if;
      perform pg_temp.obligation_reject(format('insert into public.obligations (company_id, created_by) values (%L, %L)',
        tenant, actor), '42501', subject.label || ' direct insert or actor forgery');
      perform pg_temp.obligation_reject(format('update public.obligations set created_by = %L, status = ''completed''
        where company_id = %L and id = %L', actor, tenant, target), '42501', subject.label || ' direct update or closure');
      perform pg_temp.obligation_reject(format('delete from public.obligations where company_id = %L and id = %L', tenant, target),
        '42501', subject.label || ' direct delete');
      perform pg_temp.obligation_reject('truncate public.obligations', '42501', subject.label || ' direct truncate');
      perform pg_temp.obligation_reject(format('insert into public.events (company_id, kind, workspace_scope, payload, created_by)
        values (%L, ''compliance.obligation.completed'', ''compliance'', ''{}'', %L)', tenant, actor),
        '42501', subject.label || ' direct event forgery');
      perform pg_temp.obligation_reject(format('update public.events set payload = ''{}'' where company_id = %L', tenant),
        '42501', subject.label || ' direct event update');
      perform pg_temp.obligation_reject(format('delete from public.events where company_id = %L', tenant),
        '42501', subject.label || ' direct event delete');

      if visible then
        inserted := pg_temp.obligation_save(tenant, actor, p_kind => 'recurring', p_cadence => 'daily');
        edited := pg_temp.obligation_save(tenant, actor, (inserted ->> 'id')::uuid, 1, p_kind => 'recurring', p_cadence => 'weekly');
        closed := public.close_obligation(tenant, (edited ->> 'id')::uuid, 2, receipt, receipt_version);
        perform pg_temp.obligation_assert(inserted @> jsonb_build_object('created_by', actor, 'owner_id', actor,
          'status', 'open', 'revision', 1, 'cadence', 'daily') and (inserted ->> 'id')::uuid <> target
          and edited @> jsonb_build_object('revision', 2, 'cadence', 'weekly')
          and closed @> jsonb_build_object('completed_by', actor, 'status', 'completed', 'revision', 3),
          subject.label || ' can create a distinct occurrence, edit and close');
      else
        create_query := format('select pg_temp.obligation_save(%L, %L', tenant, actor);
        close_query := format('select public.close_obligation(%L, %L, %s, %L, %L)', tenant, target,
          case when tenant = home then 4 else 1 end, receipt, receipt_version);
        perform pg_temp.obligation_reject(create_query || ')', '42501', subject.label || ' RPC create denial');
        perform pg_temp.obligation_reject(format('%s, %L, %s)', create_query, target, case when tenant = home then 4 else 1 end),
          '42501', subject.label || ' RPC edit denial');
        perform pg_temp.obligation_reject(close_query, '42501', subject.label || ' RPC close denial');
      end if;
      reset role;
    end loop;
  end loop;

  perform pg_temp.obligation_reject(format('update public.obligations set evidence_document_version_id = %L
    where company_id = %L and id = %L', pg_temp.obligation_id('receipt-3'), home, current_setting('opencharter.obligation_primary')),
    '55000', 'completed evidence protected at storage boundary', 'Completed obligation is immutable');
  perform pg_temp.obligation_reject(format('delete from public.obligations where company_id = %L', home), '55000', 'retain occurrences');
  -- Referencing tables can reject the statement before the history trigger runs.
  perform pg_temp.obligation_assert(exists (
    select 1 from pg_catalog.pg_trigger as t
    where t.tgrelid = 'public.obligations'::regclass and t.tgname = 'obligations_keep_occurrences'
      and (t.tgtype & 35) = 34 and t.tgenabled = 'O' and not t.tgisinternal
      and t.tgqual is null and t.tgnargs = 0
      and t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
  ), 'retain occurrences with an unconditional before truncate guard');
  perform pg_temp.obligation_reject(format('update public.events set payload = ''{}'' where company_id = %L', home), '55000', 'history immutable');
  perform pg_temp.obligation_reject(format('delete from public.events where company_id = %L', home), '55000', 'history retained');
  perform pg_temp.obligation_reject('truncate public.events', '55000', 'history retained on truncate');
end;
$$;

-- Exercise the real membership lifecycle with the old actor subject kept in the session.
do $$
declare
  home uuid := pg_temp.obligation_id('home');
  admin uuid := pg_temp.obligation_id('admin');
  member uuid := pg_temp.obligation_id('member');
  finance uuid := pg_temp.obligation_id('finance');
  receipt uuid := pg_temp.obligation_id('receipt');
  receipt_version uuid := pg_temp.obligation_id('receipt-1');
  original uuid;
  abandoned uuid;
  completed_after_revocation uuid;
  membership public.memberships;
  access_change text;
  reassigned jsonb;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', member::text, true);
  original := (pg_temp.obligation_save(home, member) ->> 'id')::uuid;
  abandoned := (pg_temp.obligation_save(home, member) ->> 'id')::uuid;
  completed_after_revocation := (pg_temp.obligation_save(home, member) ->> 'id')::uuid;
  perform set_config('request.jwt.claim.sub', finance::text, true);
  perform pg_temp.obligation_assert((pg_temp.obligation_save(home, finance, original, 1) ->> 'owner_id')::uuid = finance,
    'a non-admin can take ownership by self-assigning');
  foreach access_change in array array['scope removal', 'revocation'] loop
    perform set_config('request.jwt.claim.sub', admin::text, true);
    select * into strict membership from public.memberships where company_id = home and user_id = member;
    if access_change = 'scope removal' then
      perform public.change_membership_access(home, membership.id, membership.updated_at, 'member', array['record'], true);
    else
      perform public.revoke_membership_access(home, membership.id, membership.updated_at, true);
    end if;
    perform set_config('request.jwt.claim.sub', member::text, true);
    perform pg_temp.obligation_assert(not exists (select 1 from public.obligations where company_id = home)
      and not exists (select 1 from public.events where company_id = home and workspace_scope = 'compliance'),
      'same subject loses obligation and history on ' || access_change);
    perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, %L, 1)', home, member, abandoned), '42501', access_change);
    perform pg_temp.obligation_reject(format('select public.close_obligation(%L, %L, 1, %L, %L)', home, abandoned, receipt, receipt_version),
      '42501', access_change);
  end loop;

  perform set_config('request.jwt.claim.sub', finance::text, true);
  perform pg_temp.obligation_reject(format('select pg_temp.obligation_save(%L, %L, %L, 1)', home, member, abandoned),
    '42501', 'preserving revoked owner on edit fails', 'Obligation owner unavailable');
  perform pg_temp.obligation_assert((public.close_obligation(home, completed_after_revocation, 1, receipt, receipt_version)
    ->> 'owner_id')::uuid = member, 'closure retains the historical owner after revocation');

  perform set_config('request.jwt.claim.sub', admin::text, true);
  perform pg_temp.obligation_assert((select owner_id = member from public.obligations where company_id = home and id = abandoned),
    'revoking a membership preserves ownership on the stored occurrence');
  reassigned := pg_temp.obligation_save(home, finance, abandoned, 1);
  perform pg_temp.obligation_assert(reassigned @> jsonb_build_object('owner_id', finance, 'revision', 2, 'created_by', member)
    and exists (select 1 from public.events where company_id = home and payload ->> 'record_id' = abandoned::text
      and kind = 'compliance.obligation.updated' and created_by = admin
      and payload -> 'before' ->> 'owner_id' = member::text and payload -> 'after' ->> 'owner_id' = finance::text),
    'admin reassigns the outstanding obligation and history preserves the previous owner');
  perform set_config('request.jwt.claim.sub', '', true);
  reset role;
end;
$$;
