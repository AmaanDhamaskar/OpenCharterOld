-- The test runner rolls back these fictional fixtures and the profile audit failure injection.
create temporary table company_profile_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.company_profile_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', '', true);
end; $$;

create function pg_temp.profile_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.company_profile_test') || p_label)::uuid;
$$;

create function pg_temp.profile_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.profile_reject(p_sql text, p_code text, p_label text, p_message text default null)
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
select pg_temp.profile_id(actor), pg_temp.profile_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'no-record', 'counsel', 'finance', 'advisor', 'foreign-admin', 'nonmember']) as actors(actor);

insert into public.companies (id, name)
select pg_temp.profile_id(tenant), 'Fictional profile test company'
from unnest(array['home', 'foreign', 'rollback']) as companies(tenant);

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.profile_id(tenant), pg_temp.profile_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', array[]::text[]), ('home', 'member', 'member', array['record']),
  ('home', 'no-record', 'member', array['legal']), ('home', 'counsel', 'counsel', array['legal', 'governance']),
  ('home', 'finance', 'finance', array['compliance', 'equity']), ('home', 'advisor', 'advisor', array['fundraising']),
  ('foreign', 'foreign-admin', 'admin', array[]::text[]), ('rollback', 'admin', 'admin', array[]::text[]),
  ('rollback', 'member', 'member', array['record'])
) as memberships(tenant, actor, role, scopes);

-- Shape-valid dummy encodings, without usable key material or stored files.
insert into public.company_keys (company_id, wrapped_key)
select pg_temp.profile_id(tenant), jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
  'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
from unnest(array['home', 'foreign']) as companies(tenant);

insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.profile_id(tenant), pg_temp.profile_id(label), 'Fictional profile document', 'formation',
  scope, privileged, pg_temp.profile_id(actor)
from (values
  ('home', 'charter', 'record', false, 'admin'), ('home', 'bylaws', 'record', false, 'admin'),
  ('home', 'legal', 'legal', false, 'admin'), ('home', 'privileged', 'legal', true, 'admin'),
  ('foreign', 'foreign-document', 'record', false, 'foreign-admin')
) as fixtures(tenant, label, scope, privileged, actor);

insert into public.document_versions (company_id, document_id, id, version_number,
  media_type, size_bytes, content_sha256, encrypted_payload, created_by)
select d.company_id, d.id, pg_temp.profile_id(label || '-' || version_number), version_number,
  'application/pdf', 0, repeat('0', 64), jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', '', 'tag', repeat('A', 22)), d.created_by
from (values ('charter', 1), ('charter', 2), ('bylaws', 1), ('legal', 1), ('privileged', 1), ('foreign-document', 1))
  as fixtures(label, version_number)
join public.documents as d on d.id = pg_temp.profile_id(label);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.profile_id('admin')::text, true);
select id from public.save_person(pg_temp.profile_id('home'), 'Fictional Person');
select id from public.save_organization(pg_temp.profile_id('home'), 'Fictional Organization');
select set_config('request.jwt.claim.sub', pg_temp.profile_id('foreign-admin')::text, true);
select id from public.save_person(pg_temp.profile_id('foreign'), 'Fictional Person');
select id from public.save_organization(pg_temp.profile_id('foreign'), 'Fictional Organization');
select public.save_company_profile(pg_temp.profile_id('foreign'), 'US', date '0001-01-01');
select public.save_company_profile(company_id, 'US', date '0001-01-02', p_expected_updated_at => updated_at)
from public.company_profiles where company_id = pg_temp.profile_id('foreign');
reset role;

create function pg_temp.skip_company_profile_event()
returns trigger language plpgsql as $$
begin
  return null;
end;
$$;
create trigger skip_company_profile_event before insert on public.events for each row
  when (new.kind in ('record.company_profile.created', 'record.company_profile.updated')
    and new.payload -> 'after' ->> 'jurisdiction' = 'ZZ')
  execute function pg_temp.skip_company_profile_event();

do $$
declare
  home uuid := pg_temp.profile_id('home');
  other uuid := pg_temp.profile_id('foreign');
  rollback_company uuid := pg_temp.profile_id('rollback');
  admin uuid := pg_temp.profile_id('admin');
  member uuid := pg_temp.profile_id('member');
  person_id uuid;
  organization_id uuid;
  foreign_person_id uuid;
  foreign_organization_id uuid;
  charter uuid := pg_temp.profile_id('charter-1');
  bylaws uuid := pg_temp.profile_id('bylaws-1');
  initial jsonb;
  stored jsonb;
  edited jsonb;
  cleared jsonb;
  expected_state jsonb;
  stale_at timestamptz;
  edited_at timestamptz;
  unavailable text := 'Company profile unavailable or changed';
  invalid_version text;
  target_field text;
  actual_history jsonb;
  expected_history jsonb;
begin
  select id into strict foreign_person_id from public.people where company_id = other;
  select id into strict foreign_organization_id from public.organizations where company_id = other;
  perform set_config('request.jwt.claim.sub', admin::text, true);
  set local role authenticated;
  select id into strict person_id from public.people where company_id = home;
  select id into strict organization_id from public.organizations where company_id = home;
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'', p_expected_updated_at => now())',
    home), 'P0002', 'versioned edit requires an existing row', unavailable);
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''ZZ'', ''2020-01-01'')', rollback_company),
    'P0001', 'skipped event aborts create', 'Company profile history unavailable');
  perform pg_temp.profile_assert(not exists (select company_id from public.company_profiles where company_id = rollback_company),
    'failed create leaves no profile');

  set local timezone = 'America/Los_Angeles';
  initial := public.save_company_profile(home, 'US-DE', date '2020-02-29', 'person', person_id, charter, bylaws,
    p_source_document_version_id => charter);
  set local timezone = 'UTC';
  expected_state := jsonb_build_object('jurisdiction', 'US-DE', 'formation_date', '2020-02-29',
    'registered_agent', jsonb_build_object('kind', 'person', 'id', person_id),
    'charter_document_version_id', charter, 'bylaws_document_version_id', bylaws);
  stale_at := (initial ->> 'updated_at')::timestamptz;
  perform pg_temp.profile_assert(initial = expected_state || jsonb_build_object('company_id', home, 'created_by', admin,
    'created_at', stale_at, 'updated_at', stale_at), 'strict T03 response, exact dates, UTC timestamps and server-assigned audit fields');
  select to_jsonb(profile) into strict stored from (
    select company_id, jurisdiction, formation_date, registered_agent, charter_document_version_id,
      bylaws_document_version_id, created_at, updated_at, created_by
    from public.company_profiles where company_id = home
  ) as profile;
  perform pg_temp.profile_assert(stored = initial, 'explicit read projection matches the save receipt');
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'')', home),
    'P0002', 'missing version cannot overwrite profile', unavailable);

  -- Even an admin who can access the Legal vault cannot publish its identifiers to Record readers.
  foreach invalid_version in array array['legal-1', 'privileged-1', 'foreign-document-1', 'unknown', 'charter'] loop
    foreach target_field in array array['p_charter_document_version_id', 'p_bylaws_document_version_id', 'p_source_document_version_id'] loop
      perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'',
        p_expected_updated_at => %L, %I => %L)', home, stale_at, target_field, pg_temp.profile_id(invalid_version)),
        'P0002', 'reject ineligible version in ' || target_field, 'Record document version unavailable');
    end loop;
  end loop;
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'',
    ''person'', %L, p_expected_updated_at => %L)', home, foreign_person_id, stale_at), '23503', 'foreign person rejected');
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'',
    ''organization'', %L, p_expected_updated_at => %L)', home, foreign_organization_id, stale_at), '23503', 'foreign organization rejected');
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'',
    ''organization'', %L, p_expected_updated_at => %L)', home, person_id, stale_at), '23503', 'directory kind must match');
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'',
    ''person'', null, p_expected_updated_at => %L)', home, stale_at), '22023', 'missing agent ID rejected');
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'',
    null, %L, p_expected_updated_at => %L)', home, person_id, stale_at), '22023', 'missing agent kind rejected');
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'',
    ''officer'', %L, p_expected_updated_at => %L)', home, person_id, stale_at), '22023', 'unknown agent kind rejected');
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''us-de'', ''2020-01-01'',
    p_expected_updated_at => %L)', home, stale_at), '23514', 'case-sensitive T03 jurisdiction');
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2019-02-29'',
    p_expected_updated_at => %L)', home, stale_at), '22008', 'invalid Gregorian date');
  foreach invalid_version in array array['infinity', '0001-12-31 BC', '10000-01-01'] loop
    perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', %L, p_expected_updated_at => %L)',
      home, invalid_version, stale_at), '23514', 'civil date outside T03 bounds');
  end loop;

  perform set_config('request.jwt.claim.sub', member::text, true);
  edited := public.save_company_profile(home, 'US-NY', date '9999-12-31', 'organization', organization_id,
    pg_temp.profile_id('charter-2'), bylaws, stale_at, bylaws);
  edited_at := (edited ->> 'updated_at')::timestamptz;
  perform pg_temp.profile_assert(edited_at > stale_at and edited -> 'created_at' = initial -> 'created_at'
    and edited -> 'created_by' = initial -> 'created_by', 'member edit advances version and preserves creation');
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'',
    p_expected_updated_at => %L)', home, stale_at), 'P0002', 'stale edit rejected', unavailable);
  perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''ZZ'', ''2020-01-01'',
    p_expected_updated_at => %L)', home, edited_at), 'P0001', 'skipped event rolls back edit', 'Company profile history unavailable');
  perform pg_temp.profile_assert(public.save_company_profile(home, 'US-NY', date '9999-12-31', 'organization', organization_id,
    pg_temp.profile_id('charter-2'), bylaws, edited_at) = edited, 'failed edit preserved state and no-op preserves version');
  cleared := public.save_company_profile(home, 'US', date '2020-02-29', p_expected_updated_at => edited_at);
  perform pg_temp.profile_assert(cleared -> 'registered_agent' = 'null' and cleared -> 'charter_document_version_id' = 'null'
    and cleared -> 'bylaws_document_version_id' = 'null', 'nullable references clear together');

  select jsonb_agg(jsonb_build_array(kind, created_at, updated_at, created_by, payload) order by created_at, id) into actual_history
  from public.events where company_id = home and workspace_scope = 'record' and not privileged and kind like 'record.company_profile.%';
  select jsonb_agg(jsonb_build_array('record.company_profile.' || action, happened_at, happened_at, actor,
    jsonb_build_object('record_type', 'company_profile', 'record_id', home,
      'before', before_state - array['company_id', 'created_at', 'updated_at', 'created_by'],
      'after', after_state - array['company_id', 'created_at', 'updated_at', 'created_by'], 'source', source)) order by happened_at)
  into expected_history from (values
    ('created', stale_at, admin, null::jsonb, initial, jsonb_build_object('document_id', pg_temp.profile_id('charter'), 'document_version_id', charter)),
    ('updated', edited_at, member, initial, edited, jsonb_build_object('document_id', pg_temp.profile_id('bylaws'), 'document_version_id', bylaws)),
    ('updated', (cleared ->> 'updated_at')::timestamptz, member, edited, cleared, null)
  ) as snapshots(action, happened_at, actor, before_state, after_state, source);
  perform pg_temp.profile_assert(actual_history = expected_history, 'T03 history replays exact versions, actors, evidence and prior state');
  perform pg_temp.profile_assert(public.save_company_profile(rollback_company, 'US', date '2000-02-29') ->> 'created_by' = member::text,
    'Record member can create a profile after a failed create');
  reset role;
end;
$$;

do $$
declare
  home uuid := pg_temp.profile_id('home');
  other uuid := pg_temp.profile_id('foreign');
  tenant uuid;
  subject record;
  visible boolean;
  actual integer;
  evidence_count integer;
begin
  perform pg_temp.profile_assert((select relrowsecurity from pg_class where oid = 'public.company_profiles'::regclass), 'profile uses RLS');
  perform pg_temp.profile_assert((select array_agg(cmd order by cmd) = array['DELETE', 'INSERT', 'SELECT', 'UPDATE']
    from pg_policies where schemaname = 'public' and tablename = 'company_profiles'), 'four profile policies');
  foreach tenant in array array[home, other] loop
    for subject in select * from (values
      ('admin', 'authenticated', home), ('member', 'authenticated', home), ('no-record', 'authenticated', null),
      ('counsel', 'authenticated', null), ('finance', 'authenticated', null), ('advisor', 'authenticated', null),
      ('foreign-admin', 'authenticated', other), ('nonmember', 'authenticated', null), ('missing-subject', 'authenticated', null),
      ('guest', 'anon', null), ('admin', 'anon', null), ('admin', 'service_role', null)
    ) as subjects(actor, db_role, visible_company) loop
      perform set_config('request.jwt.claim.sub', case when subject.actor = 'missing-subject' then ''
        else pg_temp.profile_id(subject.actor)::text end, true);
      execute format('set local role %I', subject.db_role);
      visible := tenant is not distinct from subject.visible_company;
      if subject.db_role = 'authenticated' then
        select count(company_id) into actual from public.company_profiles where company_id = tenant;
        perform pg_temp.profile_assert(actual = visible::integer, subject.actor || ' profile visibility');
        select count(*) into actual from public.events where company_id = tenant and kind like 'record.company_profile.%';
        perform pg_temp.profile_assert(actual = case when not visible then 0 when tenant = home then 3 else 2 end,
          subject.actor || ' event visibility');
        select count(*) into evidence_count from public.events as e join public.document_versions as v
          on v.company_id = e.company_id and v.document_id = (e.payload -> 'source' ->> 'document_id')::uuid
            and v.id = (e.payload -> 'source' ->> 'document_version_id')::uuid
        where e.company_id = tenant and e.kind like 'record.company_profile.%';
        perform pg_temp.profile_assert(evidence_count = case when visible and tenant = home then 2 else 0 end,
          subject.actor || ' can resolve exact historical sources if allowed to read profile');
      else
        perform pg_temp.profile_reject('select company_id from public.company_profiles', '42501', subject.db_role || ' direct read');
        perform pg_temp.profile_reject('select payload from public.events', '42501', subject.db_role || ' direct history read');
      end if;
      perform pg_temp.profile_reject('insert into public.company_profiles default values', '42501', subject.actor || ' direct insert');
      perform pg_temp.profile_reject('update public.company_profiles set created_by = auth.uid(), company_id = company_id',
        '42501', subject.actor || ' direct update or actor/tenant forgery');
      perform pg_temp.profile_reject('delete from public.company_profiles', '42501', subject.actor || ' direct delete');
      perform pg_temp.profile_reject('truncate public.company_profiles', '42501', subject.actor || ' direct truncate');
      perform pg_temp.profile_reject('insert into public.events (kind, workspace_scope, payload)
        values (''record.company_profile.updated'', ''record'', ''{}'')', '42501', subject.actor || ' direct event forgery');
      if not visible then
        perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'')', tenant),
          '42501', subject.actor || ' RPC create denial');
        perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'',
          p_expected_updated_at => now())', tenant), '42501', subject.actor || ' RPC edit denial');
      end if;
      reset role;
    end loop;
  end loop;
  perform pg_temp.profile_reject(format('update public.events set payload = ''{}'' where company_id = %L', home),
    '55000', 'history is immutable');
  perform pg_temp.profile_reject(format('update public.documents set workspace_scope = ''legal'' where company_id = %L and id = %L',
    home, pg_temp.profile_id('charter')), '23514', 'scope of a historical source remains immutable');
end;
$$;

do $$
declare
  home uuid := pg_temp.profile_id('home');
  admin uuid := pg_temp.profile_id('admin');
  member uuid := pg_temp.profile_id('member');
  membership public.memberships;
  change_type text;
begin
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
    perform pg_temp.profile_assert(not exists (select company_id from public.company_profiles where company_id = home)
      and not exists (select id from public.events where company_id = home and kind like 'record.company_profile.%'),
      'same subject loses profile and history after ' || change_type);
    perform pg_temp.profile_reject(format('select public.save_company_profile(%L, ''US'', ''2020-01-01'',
      p_expected_updated_at => now())', home), '42501', 'RPC denied after ' || change_type);
    reset role;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

drop trigger skip_company_profile_event on public.events;
