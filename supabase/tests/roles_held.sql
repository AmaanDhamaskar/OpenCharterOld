-- The runner rolls back fictional fixtures and the audit failure injection.
create temporary table role_held_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.role_held_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', '', true);
end; $$;

create function pg_temp.role_held_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.role_held_test') || p_label)::uuid;
$$;

create function pg_temp.role_held_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.role_held_reject(p_sql text, p_code text, p_label text, p_message text default null)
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

insert into auth.users (id, email)
select pg_temp.role_held_id(actor), pg_temp.role_held_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'no-record', 'counsel', 'finance', 'advisor', 'foreign-admin', 'nonmember']) as actors(actor);

insert into public.companies (id, name)
select pg_temp.role_held_id(tenant), 'Fictional appointment test company'
from unnest(array['home', 'foreign']) as companies(tenant);

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.role_held_id(tenant), pg_temp.role_held_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', array[]::text[]), ('home', 'member', 'member', array['record']),
  ('home', 'no-record', 'member', array['legal']), ('home', 'counsel', 'counsel', array['legal', 'governance']),
  ('home', 'finance', 'finance', array['compliance', 'equity']), ('home', 'advisor', 'advisor', array['fundraising']),
  ('foreign', 'foreign-admin', 'admin', array[]::text[])
) as memberships(tenant, actor, role, scopes);

-- Shape-valid dummy encodings, without usable key material or stored files.
insert into public.company_keys (company_id, wrapped_key)
select pg_temp.role_held_id(tenant), jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
  'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
from unnest(array['home', 'foreign']) as companies(tenant);

insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.role_held_id(tenant), pg_temp.role_held_id(label), 'Fictional appointment evidence', 'formation',
  scope, privileged, pg_temp.role_held_id(actor)
from (values
  ('home', 'minutes', 'record', false, 'admin'), ('home', 'legal', 'legal', false, 'admin'),
  ('home', 'privileged', 'legal', true, 'admin'), ('foreign', 'foreign-minutes', 'record', false, 'foreign-admin')
) as fixtures(tenant, label, scope, privileged, actor);

insert into public.document_versions (company_id, document_id, id, version_number,
  media_type, size_bytes, content_sha256, encrypted_payload, created_by)
select d.company_id, d.id, pg_temp.role_held_id(label || '-' || version_number), version_number,
  'application/pdf', 0, repeat('0', 64), jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', '', 'tag', repeat('A', 22)), d.created_by
from (values ('minutes', 1), ('minutes', 2), ('legal', 1), ('privileged', 1), ('foreign-minutes', 1))
  as fixtures(label, version_number)
join public.documents as d on d.id = pg_temp.role_held_id(label);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.role_held_id('admin')::text, true);
select id from public.save_person(pg_temp.role_held_id('home'), 'Fictional Director');
select id from public.save_organization(pg_temp.role_held_id('home'), 'Fictional Corporation');
select set_config('request.jwt.claim.sub', pg_temp.role_held_id('foreign-admin')::text, true);
select public.save_role_held(company_id, id, 'officer', 'Fictional Treasurer', date '0001-01-01', date '9999-12-31')
from public.save_person(pg_temp.role_held_id('foreign'), 'Fictional Treasurer');
select id from public.save_person(pg_temp.role_held_id('foreign'), 'Fictional Secretary');
select public.save_role_held(r.company_id, p.id, 'director', 'Alternate Director', date '0001-01-02', null, r.id, r.updated_at)
from public.roles_held as r join public.people as p on p.company_id = r.company_id
where r.company_id = pg_temp.role_held_id('foreign') and p.name = 'Fictional Secretary';
reset role;

create function pg_temp.skip_role_held_event()
returns trigger language plpgsql as $$
begin
  return null;
end;
$$;

create trigger skip_role_held_event before insert on public.events for each row
  when (new.kind in ('record.role_held.created', 'record.role_held.updated')
    and new.payload -> 'after' ->> 'title' = 'Skipped appointment event')
  execute function pg_temp.skip_role_held_event();

do $$
declare
  home uuid := pg_temp.role_held_id('home');
  other uuid := pg_temp.role_held_id('foreign');
  admin uuid := pg_temp.role_held_id('admin');
  member uuid := pg_temp.role_held_id('member');
  person uuid;
  organization uuid;
  foreign_term public.roles_held;
  first_version uuid := pg_temp.role_held_id('minutes-1');
  second_version uuid := pg_temp.role_held_id('minutes-2');
  initial jsonb;
  stored jsonb;
  ended jsonb;
  evidenced jsonb;
  second_term jsonb;
  expected_state jsonb;
  term_id uuid;
  initial_at timestamptz;
  ended_at timestamptz;
  evidenced_at timestamptz;
  create_term text;
  edit_term text;
  bad_reference uuid;
  bad_version text;
  bad_date text;
  bad_title text;
  actual_history jsonb;
  expected_history jsonb;
  historical_state jsonb;
  point_in_time timestamptz;
  civil_day date;
  unavailable text := 'Role appointment unavailable or changed';
begin
  select * into strict foreign_term from public.roles_held where company_id = other;
  perform set_config('request.jwt.claim.sub', admin::text, true);
  set local role authenticated;
  select id into strict person from public.people where company_id = home;
  select id into strict organization from public.organizations where company_id = home;

  create_term := format('select public.save_role_held(%L, %L, ''director'', ''Director'', ''2020-02-29''', home, person);
  perform pg_temp.role_held_reject(create_term || ', p_expected_updated_at => now())',
    '22023', 'creation must omit edit token');
  perform pg_temp.role_held_reject(format('select public.save_role_held(%L, %L, ''director'',
    ''Skipped appointment event'', ''2020-02-29'')', home, person),
    'P0001', 'skipped event aborts create', 'Role appointment history unavailable');
  perform pg_temp.role_held_assert(not exists (select id from public.roles_held where company_id = home),
    'failed creation leaves no term');

  set local timezone = 'America/Los_Angeles';
  set local datestyle = 'SQL, DMY';
  initial := public.save_role_held(home, person, 'director', U&'  E\0301lan\00A0Director  ', date '2020-02-29',
    p_source_document_version_id => first_version);
  set local timezone = 'UTC';
  set local datestyle = 'ISO, MDY';
  term_id := (initial ->> 'id')::uuid;
  initial_at := (initial ->> 'updated_at')::timestamptz;
  expected_state := jsonb_build_object('person_id', person, 'kind', 'director', 'title', U&'\00C9lan Director',
    'starts_on', '2020-02-29', 'ends_on', null);
  perform pg_temp.role_held_assert(term_id is not null and initial = expected_state || jsonb_build_object(
    'id', term_id, 'company_id', home, 'created_at', initial_at, 'updated_at', initial_at, 'created_by', admin),
    'strict T03 row with canonical title, civil dates, UTC timestamps and verified actor');
  select to_jsonb(r) into strict stored from public.roles_held as r where company_id = home and id = term_id;
  perform pg_temp.role_held_assert(stored = initial, 'stored projection matches save receipt');

  edit_term := format('%s, p_id => %L', create_term, term_id);
  perform pg_temp.role_held_reject(edit_term || ')', 'P0002', 'edit requires an exact version', unavailable);
  perform pg_temp.role_held_reject(format('%s, p_id => %L, p_expected_updated_at => %L)', create_term,
    foreign_term.id, foreign_term.updated_at), 'P0002', 'cross-company edit target rejected', unavailable);
  perform pg_temp.role_held_reject(format('%s, p_created_by => %L)', create_term, member),
    '42883', 'the RPC accepts no actor override');

  foreach bad_reference in array array[foreign_term.person_id, organization, pg_temp.role_held_id('unknown-person')] loop
    perform pg_temp.role_held_reject(format('select public.save_role_held(%L, %L, ''director'', ''Director'', ''2020-02-29'')',
      home, bad_reference), '23503', 'foreign, missing or wrong-kind person reference rejected');
    perform pg_temp.role_held_reject(format('select public.save_role_held(%L, %L, ''director'', ''Director'', ''2020-02-29'',
      p_id => %L, p_expected_updated_at => %L)', home, bad_reference, term_id, initial_at),
      '23503', 'edit cannot link foreign, missing or wrong-kind person');
  end loop;

  foreach bad_version in array array['legal-1', 'privileged-1', 'foreign-minutes-1', 'missing-version', 'minutes'] loop
    perform pg_temp.role_held_reject(format('%s, p_source_document_version_id => %L)', create_term, pg_temp.role_held_id(bad_version)),
      'P0002', 'create rejects ineligible evidence', 'Record document version unavailable');
    perform pg_temp.role_held_reject(format('select public.save_role_held(%L, %L, ''director'', %L, ''2020-02-29'',
      p_id => %L, p_expected_updated_at => %L, p_source_document_version_id => %L)', home, person, initial ->> 'title',
      term_id, initial_at, pg_temp.role_held_id(bad_version)), 'P0002', 'edit rejects ineligible evidence even with identical state',
      'Record document version unavailable');
  end loop;

  perform pg_temp.role_held_reject(format('select public.save_role_held(%L, %L, ''Director'', ''Director'', ''2020-02-29'')',
    home, person), '23514', 'kind is case sensitive and limited to director or officer');
  perform pg_temp.role_held_reject(format('select public.save_role_held(%L, %L, ''director'', ''Director'', null)',
    home, person), '23502', 'start date is required');
  perform pg_temp.role_held_reject(create_term || ', ''2020-02-28'')', '23514', 'end cannot precede start');
  foreach bad_date in array array['2019-02-29', '0000-01-01'] loop
    perform pg_temp.role_held_reject(replace(create_term, '''2020-02-29''', quote_literal(bad_date)) || ')',
      '22008', 'invalid Gregorian start');
    perform pg_temp.role_held_reject(format('%s, %L)', create_term, bad_date), '22008', 'invalid Gregorian end');
  end loop;
  foreach bad_date in array array['infinity', '-infinity', '0001-12-31 BC', '10000-01-01'] loop
    perform pg_temp.role_held_reject(replace(create_term, '''2020-02-29''', quote_literal(bad_date)) || ')',
      '23514', 'start outside T03 range');
    perform pg_temp.role_held_reject(format('%s, %L)', create_term, bad_date), '23514', 'end outside T03 range');
  end loop;
  foreach bad_title in array array[U&'\00A0\2003', U&'Bad\0085title', U&'Unassigned\0378', repeat('a', 201),
    repeat(U&'\+01F680', 513)] loop
    perform pg_temp.role_held_reject(format('select public.save_role_held(%L, %L, ''officer'', %L, ''2020-02-29'')',
      home, person, bad_title), '22023', 'blank, invalid or oversized title rejected');
  end loop;

  perform set_config('request.jwt.claim.sub', member::text, true);
  ended := public.save_role_held(home, person, 'director', 'Director', date '2020-02-29', date '2020-02-29', term_id, initial_at);
  ended_at := (ended ->> 'updated_at')::timestamptz;
  perform pg_temp.role_held_assert(ended_at > initial_at and ended -> 'created_by' = initial -> 'created_by'
    and ended -> 'created_at' = initial -> 'created_at' and ended ->> 'ends_on' = '2020-02-29',
    'member can close a one-day inclusive term without replacing its identity or creator');
  perform pg_temp.role_held_reject(format('%s, p_expected_updated_at => %L)', edit_term, initial_at),
    'P0002', 'stale token cannot overwrite', unavailable);
  perform pg_temp.role_held_reject(format('select public.save_role_held(%L, %L, ''director'', ''Skipped appointment event'',
    ''2020-02-29'', ''2020-02-29'', %L, %L)', home, person, term_id, ended_at),
    'P0001', 'skipped event rolls back edit', 'Role appointment history unavailable');
  perform pg_temp.role_held_assert(public.save_role_held(home, person, 'director', '  Director  ',
    date '2020-02-29', date '2020-02-29', term_id, ended_at) = ended,
    'failed edit preserves state and canonical no-op preserves version');

  evidenced := public.save_role_held(home, person, 'director', 'Director', date '2020-02-29',
    date '2020-02-29', term_id, ended_at, second_version);
  evidenced_at := (evidenced ->> 'updated_at')::timestamptz;
  perform pg_temp.role_held_assert(evidenced_at > ended_at and evidenced - 'updated_at' = ended - 'updated_at',
    'supplying new evidence records a version even when the domain state is identical');

  second_term := public.save_role_held(home, person, 'director', 'Director', date '2020-03-01');
  perform pg_temp.role_held_assert(second_term -> 'id' <> initial -> 'id'
    and second_term -> 'ends_on' = 'null' and second_term ->> 'created_by' = member::text,
    'member can save a later open term without overwriting the first');
  perform public.save_role_held(home, person, 'officer', 'Secretary', date '2020-03-01');
  foreach civil_day in array array[date '2020-02-28', date '2020-02-29', date '2020-03-01'] loop
    perform pg_temp.role_held_assert(
      (select count(*) from public.roles_held where company_id = home and person_id = person
        and starts_on <= civil_day and (ends_on is null or ends_on >= civil_day)) =
        case civil_day when date '2020-02-28' then 0 when date '2020-02-29' then 1 else 2 end,
      'inclusive civil-day lookup and simultaneous officer and director roles');
  end loop;

  select jsonb_agg(jsonb_build_array(kind, created_at, updated_at, created_by, payload) order by created_at, id) into actual_history
  from public.events where company_id = home and workspace_scope = 'record' and not privileged
    and kind like 'record.role_held.%' and payload ->> 'record_id' = term_id::text;
  select jsonb_agg(jsonb_build_array('record.role_held.' || action, happened_at, happened_at, actor,
    jsonb_build_object('record_type', 'role_held', 'record_id', term_id,
      'before', before_state - array['id', 'company_id', 'created_at', 'updated_at', 'created_by'],
      'after', after_state - array['id', 'company_id', 'created_at', 'updated_at', 'created_by'],
      'source', case when version is not null then jsonb_build_object('document_id', pg_temp.role_held_id('minutes'),
        'document_version_id', version) end)) order by happened_at)
  into expected_history from (values
    ('created', initial_at, admin, null::jsonb, initial, first_version),
    ('updated', ended_at, member, initial, ended, null),
    ('updated', evidenced_at, member, ended, evidenced, second_version)
  ) as snapshots(action, happened_at, actor, before_state, after_state, version);
  perform pg_temp.role_held_assert(actual_history = expected_history,
    'append-only T03 events keep exact before and after values, evidence versions, actors and order');

  foreach point_in_time in array array[initial_at - interval '1 microsecond', initial_at, ended_at, evidenced_at] loop
    select payload -> 'after' into historical_state from public.events
    where company_id = home and workspace_scope = 'record' and kind in ('record.role_held.created', 'record.role_held.updated')
      and payload ->> 'record_id' = term_id::text and created_at <= point_in_time
    order by created_at desc, id desc limit 1;
    perform pg_temp.role_held_assert(historical_state is not distinct from case
      when point_in_time < initial_at then null
      when point_in_time = initial_at then expected_state
      else expected_state || '{"title":"Director","ends_on":"2020-02-29"}'::jsonb end,
      'point-in-time replay recovers absent, open and closed states');
  end loop;
  reset role;
end;
$$;

do $$
declare
  home uuid := pg_temp.role_held_id('home');
  other uuid := pg_temp.role_held_id('foreign');
  tenant uuid;
  subject record;
  target public.roles_held;
  visible boolean;
  actual integer;
  evidence_count integer;
  create_term text;
begin
  perform pg_temp.role_held_assert((select relrowsecurity from pg_class where oid = 'public.roles_held'::regclass), 'appointments use RLS');
  perform pg_temp.role_held_assert((select array_agg(cmd order by cmd) = array['DELETE', 'INSERT', 'SELECT', 'UPDATE']
    from pg_policies where schemaname = 'public' and tablename = 'roles_held'), 'four appointment policies');
  perform pg_temp.role_held_assert((select p.name = 'Fictional Secretary' and r.kind = 'director'
    and r.title = 'Alternate Director' and r.starts_on = date '0001-01-02' and r.ends_on is null
    and r.created_by = pg_temp.role_held_id('foreign-admin')
    and r.id::text = e.payload ->> 'record_id' and r.created_at = e.created_at
    from public.roles_held as r
    join public.people as p on p.company_id = r.company_id and p.id = r.person_id
    join public.events as e on e.company_id = r.company_id and e.kind = 'record.role_held.created'
    where r.company_id = other), 'an admin can correct all editable fields while preserving identity and creation');
  foreach tenant in array array[home, other] loop
    select * into strict target from public.roles_held where company_id = tenant order by starts_on, id limit 1;
    create_term := format('select public.save_role_held(%L, %L, ''director'', ''Director'', ''2020-01-01''', tenant, target.person_id);
    for subject in select * from (values
      ('admin', 'authenticated', home), ('member', 'authenticated', home), ('no-record', 'authenticated', null),
      ('counsel', 'authenticated', null), ('finance', 'authenticated', null), ('advisor', 'authenticated', null),
      ('foreign-admin', 'authenticated', other), ('nonmember', 'authenticated', null), ('missing-subject', 'authenticated', null),
      ('guest', 'anon', null), ('admin', 'anon', null), ('admin', 'service_role', null)
    ) as subjects(actor, db_role, visible_company) loop
      perform set_config('request.jwt.claim.sub', case when subject.actor = 'missing-subject' then ''
        else pg_temp.role_held_id(subject.actor)::text end, true);
      execute format('set local role %I', subject.db_role);
      visible := tenant is not distinct from subject.visible_company;
      if subject.db_role = 'authenticated' then
        select count(*) into actual from public.roles_held where company_id = tenant;
        perform pg_temp.role_held_assert(actual = case when not visible then 0 when tenant = home then 3 else 1 end,
          subject.actor || ' appointment visibility');
        select count(*) into actual from public.events where company_id = tenant and kind like 'record.role_held.%';
        perform pg_temp.role_held_assert(actual = case when not visible then 0 when tenant = home then 5 else 2 end,
          subject.actor || ' event visibility, including every successful mutation only');
        select count(*) into evidence_count from public.events as e join public.document_versions as v
          on v.company_id = e.company_id and v.document_id = (e.payload -> 'source' ->> 'document_id')::uuid
            and v.id = (e.payload -> 'source' ->> 'document_version_id')::uuid
        where e.company_id = tenant and e.workspace_scope = 'record' and e.kind like 'record.role_held.%';
        perform pg_temp.role_held_assert(evidence_count = case when visible and tenant = home then 2 else 0 end,
          subject.actor || ' can resolve exact historical evidence if authorized to read it');
      else
        perform pg_temp.role_held_reject('select id from public.roles_held', '42501', subject.db_role || ' direct read');
        perform pg_temp.role_held_reject('select payload from public.events', '42501', subject.db_role || ' direct history read');
      end if;
      perform pg_temp.role_held_reject(format('insert into public.roles_held (company_id, created_by) values (%L, %L)',
        tenant, pg_temp.role_held_id('admin')), '42501', subject.actor || ' direct insert or actor forgery');
      perform pg_temp.role_held_reject(format('update public.roles_held set created_by = %L, company_id = %L where id = %L',
        pg_temp.role_held_id('admin'), other, target.id), '42501', subject.actor || ' direct update or actor and tenant forgery');
      perform pg_temp.role_held_reject(format('delete from public.roles_held where id = %L', target.id),
        '42501', subject.actor || ' direct delete');
      perform pg_temp.role_held_reject('truncate public.roles_held', '42501', subject.actor || ' direct truncate');
      perform pg_temp.role_held_reject('insert into public.events (kind, workspace_scope, payload)
        values (''record.role_held.updated'', ''record'', ''{}'')', '42501', subject.actor || ' direct event forgery');
      if not visible then
        perform pg_temp.role_held_reject(create_term || ')', '42501', subject.actor || ' RPC create denial');
        perform pg_temp.role_held_reject(format('%s, p_id => %L, p_expected_updated_at => %L)', create_term, target.id, target.updated_at),
          '42501', subject.actor || ' RPC edit denial despite an exact version');
      end if;
      reset role;
    end loop;
  end loop;
  perform pg_temp.role_held_reject(format('update public.events set payload = ''{}'' where company_id = %L
    and kind like ''record.role_held.%%''', home), '55000', 'history cannot be changed');
  perform pg_temp.role_held_reject(format('delete from public.events where company_id = %L
    and kind like ''record.role_held.%%''', home), '55000', 'history cannot be removed');
end;
$$;

do $$
declare
  home uuid := pg_temp.role_held_id('home');
  admin uuid := pg_temp.role_held_id('admin');
  member uuid := pg_temp.role_held_id('member');
  membership public.memberships;
  target public.roles_held;
  change_type text;
begin
  select * into strict target from public.roles_held where company_id = home and starts_on = date '2020-02-29';
  foreach change_type in array array['scope removal', 'revocation'] loop
    perform set_config('request.jwt.claim.sub', admin::text, true);
    set local role authenticated;
    select * into strict membership from public.memberships where company_id = home and user_id = member;
    if change_type = 'scope removal' then
      perform public.change_membership_access(home, membership.id, membership.updated_at, 'member', array['legal'], true);
    else
      perform public.revoke_membership_access(home, membership.id, membership.updated_at, true);
    end if;
    perform set_config('request.jwt.claim.sub', member::text, true);
    perform pg_temp.role_held_assert(not exists (select id from public.roles_held where company_id = home)
      and not exists (select id from public.events where company_id = home and kind like 'record.role_held.%'),
      'same subject loses appointment and history after ' || change_type);
    perform pg_temp.role_held_reject(format('select public.save_role_held(%L, %L, ''director'', ''Director'',
      ''2020-02-29'', p_id => %L, p_expected_updated_at => %L)', home, target.person_id, target.id, target.updated_at),
      '42501', 'exact version cannot bypass ' || change_type);
    reset role;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

drop trigger skip_role_held_event on public.events;
