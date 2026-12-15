select set_config('opencharter.holder_mapping_test', gen_random_uuid()::text, true);
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.holder_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.holder_mapping_test') || p_label)::uuid;
$$;

create function pg_temp.holder_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.holder_reject(p_query text, p_state text, p_message text default null)
returns void language plpgsql as $$
begin
  execute p_query;
  raise exception 'Holder mapping operation succeeded unexpectedly';
exception when others then
  if sqlstate <> p_state or (p_message is not null and sqlerrm <> p_message) then
    raise exception 'Holder mapping denial mismatch (expected % / %, got % / %)',
      p_state, p_message, sqlstate, sqlerrm;
  end if;
end;
$$;

insert into auth.users (id, email, email_confirmed_at, is_anonymous)
select pg_temp.holder_id(actor), pg_temp.holder_id(actor)::text || '@example.test',
  case when actor not like 'unverified-%' then '2026-01-01'::timestamptz end,
  actor = 'anonymous'
from unnest(array['admin', 'second-admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'outsider',
  'unverified-admin', 'unverified-member', 'anonymous']) as actors(actor);

insert into public.companies (id, name)
select pg_temp.holder_id(tenant), 'Fictional Holder Company'
from unnest(array['home', 'away']) as tenants(tenant);

insert into public.memberships (company_id, id, user_id, role, workspace_scopes, updated_at)
select pg_temp.holder_id(tenant), pg_temp.holder_id(actor || '-grant'), pg_temp.holder_id(actor), role, scopes,
  '2026-02-03T04:05:06.123456Z'
from (values
  ('home', 'admin', 'admin', '{}'::text[]),
  ('home', 'second-admin', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['record']),
  ('home', 'counsel', 'counsel', array['legal']),
  ('home', 'finance', 'finance', array['compliance']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('away', 'foreign-admin', 'admin', '{}'::text[]),
  ('home', 'unverified-admin', 'admin', '{}'::text[]),
  ('home', 'unverified-member', 'member', '{}'::text[]),
  ('home', 'anonymous', 'admin', '{}'::text[])
) as grants(tenant, actor, role, scopes);

create function pg_temp.holder_post(p_tenant text, p_admin text, p_labels text[], p_revision bigint default 1)
returns void language plpgsql as $$
declare
  tenant uuid := pg_temp.holder_id(p_tenant);
  actor uuid := pg_temp.holder_id(p_admin);
  posting uuid := pg_temp.holder_id(p_tenant || '-posting-' || p_revision);
  objects jsonb;
begin
  select jsonb_agg(case when label = 'issuer' then jsonb_build_object(
    'id', label, 'object_type', 'ISSUER', 'legal_name', 'Fictional Holder Company',
    'formation_date', '2025-01-01', 'country_of_formation', 'US'
  ) else jsonb_build_object(
    'id', label, 'object_type', 'STAKEHOLDER', 'stakeholder_type', 'INDIVIDUAL',
    'name', jsonb_build_object('legal_name', 'Fictional Holder')
  ) end order by position) into objects from unnest(p_labels) with ordinality as entry(label, position);

  insert into public.equity_postings (company_id, id, ledger_revision, request_id, approval_id,
    proposed_by, approved_by, proposed_at, approved_at, posted_at, intent, batch_size, batch_sha256)
  values (tenant, posting, p_revision, gen_random_uuid(), gen_random_uuid(), actor, actor,
    '2026-01-01', '2026-01-02', '2026-01-03', 'post_native', cardinality(p_labels),
    opencharter_private.equity_batch_sha256(tenant, 'post_native', p_revision - 1, objects));

  insert into public.ocf_objects (company_id, id, posting_id, ledger_revision, source, batch_size, position,
    object_type, ocf_id, payload)
  select tenant, pg_temp.holder_id(payload ->> 'id'), posting, p_revision, 'native', cardinality(p_labels), position,
    payload ->> 'object_type', payload ->> 'id', payload
  from jsonb_array_elements(objects) with ordinality as entry(payload, position);
end;
$$;

set constraints public.equity_postings_complete deferred;
select pg_temp.holder_post('home', 'admin', array['stakeholder-a', 'stakeholder-b', 'stakeholder-c', 'issuer']);
select pg_temp.holder_post('away', 'foreign-admin', array['foreign-stakeholder']);
set constraints public.equity_postings_complete immediate;
set constraints public.equity_postings_complete deferred;

insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.holder_id(scope || '-doc'), pg_temp.holder_id('home'), 'Fictional document', 'contracts',
  scope, scope = 'legal', pg_temp.holder_id('admin')
from unnest(array['record', 'equity', 'legal']) as docs(scope);

create function pg_temp.holder_login(p_actor text, p_is_anonymous jsonb default 'false')
returns void language sql as $$
  select set_config('request.jwt.claims',
    (jsonb_build_object('sub', pg_temp.holder_id(p_actor), 'role', 'authenticated')
      || case when p_is_anonymous is null then '{}'::jsonb
        else jsonb_build_object('is_anonymous', p_is_anonymous) end)::text, true);
$$;

create function pg_temp.holder_call(
  p_recipient text default 'member', p_stakeholder text default 'stakeholder-a', p_revision bigint default 0,
  p_actor text default 'admin', p_action text default 'assign', p_mapping uuid default null,
  p_changes jsonb default '{}', p_is_anonymous jsonb default 'false'
)
returns jsonb language plpgsql as $$
declare
  args jsonb;
  receipt jsonb;
begin
  args := jsonb_build_object(
    'company', pg_temp.holder_id('home'), 'actor', pg_temp.holder_id(p_actor),
    'actor_grant', pg_temp.holder_id(p_actor || '-grant'),
    'actor_version', coalesce(
      (select updated_at from public.memberships where id = pg_temp.holder_id(p_actor || '-grant')),
      '2026-02-03T04:05:06.123456Z'
    ),
    'recipient', pg_temp.holder_id(p_recipient), 'recipient_grant', pg_temp.holder_id(p_recipient || '-grant'),
    'recipient_version', coalesce(
      (select updated_at from public.memberships where id = pg_temp.holder_id(p_recipient || '-grant')),
      '2026-02-03T04:05:06.123456Z'
    ),
    'stakeholder', pg_temp.holder_id(p_stakeholder), 'approved', true
  ) || p_changes;
  perform pg_temp.holder_login(p_actor, p_is_anonymous);
  set local role authenticated;
  receipt := public.record_holder_mapping_decision(
    (args ->> 'company')::uuid, (args ->> 'actor')::uuid, (args ->> 'actor_grant')::uuid,
    (args ->> 'actor_version')::timestamptz, (args ->> 'recipient')::uuid,
    (args ->> 'recipient_grant')::uuid, (args ->> 'recipient_version')::timestamptz,
    (args ->> 'stakeholder')::uuid, p_revision, p_action, p_mapping, (args ->> 'approved')::boolean
  );
  reset role;
  return receipt;
end;
$$;

create function pg_temp.holder_read(
  p_actor text, p_recipient text, p_grant text default null,
  p_version timestamptz default null, p_company text default 'home', p_is_anonymous jsonb default 'false'
)
returns jsonb language plpgsql as $$
declare
  grant_id uuid := pg_temp.holder_id(coalesce(p_grant, p_actor || '-grant'));
  version timestamptz := coalesce(p_version, (select updated_at from public.memberships where id = grant_id));
  result jsonb;
begin
  perform pg_temp.holder_login(p_actor, p_is_anonymous);
  set local role authenticated;
  result := public.read_holder_mapping(pg_temp.holder_id(p_company), pg_temp.holder_id(p_actor),
    grant_id, version, pg_temp.holder_id(p_recipient));
  reset role;
  return result;
end;
$$;

do $$
declare
  db_role text;
  sql text;
  actor text;
  first_receipt jsonb;
  first_mapping uuid;
  revoke_receipt jsonb;
  second_mapping uuid;
  fourth_mapping uuid;
  invalid_flag jsonb;
  admin_state record;
  recipient_state record;
  invalid_flags constant jsonb[] := array['true', '"false"', '"true"', '0', '[]', '{}', 'null']::jsonb[];
  original_version constant timestamptz := '2026-02-03T04:05:06.123456Z';
begin
  perform pg_temp.holder_assert((select relrowsecurity from pg_class where oid = 'public.holder_mapping_decisions'::regclass)
    and (select count(*) = 4 from pg_policies where schemaname = 'public' and tablename = 'holder_mapping_decisions'),
    'RLS covers four operations');

  perform pg_temp.holder_assert(pg_temp.holder_read('member', 'member') is null, 'no implicit assignment');
  perform pg_temp.holder_assert(pg_temp.holder_read('admin', 'member') = '{"mapping":null,"revision":"0"}',
    'admin reads an exact recipient with empty revision');
  foreach actor in array array['member', 'counsel', 'finance', 'advisor', 'outsider', 'foreign-admin',
    'unverified-admin', 'anonymous'] loop
    perform pg_temp.holder_reject(format('select pg_temp.holder_call(p_actor => %L)', actor),
      '42501', 'Holder mapping approval unavailable');
    perform pg_temp.holder_reject(format('select pg_temp.holder_read(%L, %L)', actor, 'admin'),
      '42501', 'Holder mapping authority unavailable');
  end loop;
  perform pg_temp.holder_reject($q$select pg_temp.holder_read('unverified-member', 'unverified-member')$q$, '42501');
  foreach invalid_flag in array invalid_flags loop
    perform pg_temp.holder_reject(
      format('select pg_temp.holder_call(p_is_anonymous => %L)', invalid_flag),
      '42501', 'Holder mapping approval unavailable');
  end loop;
  perform pg_temp.holder_reject($q$select pg_temp.holder_read('admin', 'member', p_company => 'away')$q$, '42501');
  perform pg_temp.holder_reject($q$select pg_temp.holder_read('admin', 'member', p_grant => 'member-grant')$q$, '42501');
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_changes => '{"approved":false}')$q$, '42501');
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_changes => '{"approved":null}')$q$, '42501');
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_changes =>
    jsonb_build_object('actor', pg_temp.holder_id('second-admin'), 'actor_grant', pg_temp.holder_id('second-admin-grant')))$q$,
    '42501');
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_changes =>
    jsonb_build_object('actor_grant', pg_temp.holder_id('member-grant')))$q$, '42501');
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_changes => '{"actor_version":"2026-01-01"}')$q$, '42501');
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_changes => '{"recipient_version":"2026-01-01"}')$q$,
    'P0002', 'Holder mapping recipient unavailable');
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_changes =>
    jsonb_build_object('recipient_grant', pg_temp.holder_id('counsel-grant')))$q$,
    'P0002', 'Holder mapping recipient unavailable');
  foreach actor in array array['unverified-member', 'foreign-admin', 'outsider', 'anonymous'] loop
    perform pg_temp.holder_reject(format('select pg_temp.holder_call(p_recipient => %L)', actor),
      'P0002', 'Holder mapping recipient unavailable');
  end loop;
  for recipient_state in select * from (values
    (clock_timestamp() + interval '1 day', null::timestamptz),
    (null, clock_timestamp())
  ) as states(banned_until, deleted_at) loop
    update auth.users set banned_until = recipient_state.banned_until, deleted_at = recipient_state.deleted_at
      where id = pg_temp.holder_id('member');
    perform pg_temp.holder_reject('select pg_temp.holder_call()', 'P0002', 'Holder mapping recipient unavailable');
  end loop;
  update auth.users set banned_until = clock_timestamp() - interval '1 second', deleted_at = null
    where id = pg_temp.holder_id('member');
  foreach actor in array array['issuer', 'foreign-stakeholder', 'missing'] loop
    perform pg_temp.holder_reject(format('select pg_temp.holder_call(p_stakeholder => %L)', actor),
      'P0002', 'Holder mapping stakeholder unavailable');
  end loop;
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_action => 'revoke')$q$, '22023');
  perform pg_temp.holder_assert(opencharter_private.holder_mapping_revision(pg_temp.holder_id('home')) = 0
    and not exists (select 1 from public.audit_log
      where company_id = pg_temp.holder_id('home') and resource_type = 'holder_mapping'),
    'denials recorded no holder decision or audit');

  first_receipt := pg_temp.holder_call();
  first_mapping := (first_receipt ->> 'mapping_id')::uuid;
  perform pg_temp.holder_assert(first_mapping = (first_receipt ->> 'decision_id')::uuid
    and first_receipt ->> 'revision' = '1', 'assignment receipt');
  perform pg_temp.holder_assert(pg_temp.holder_read('member', 'member') = jsonb_build_object(
    'company_id', pg_temp.holder_id('home'), 'mapping_id', first_mapping, 'recipient_id', pg_temp.holder_id('member'),
    'recipient_membership_id', pg_temp.holder_id('member-grant'), 'recipient_membership_updated_at', original_version,
    'recipient_verified', true, 'stakeholder_id', pg_temp.holder_id('stakeholder-a')
  ), 'holder sees only exact binding');
  perform pg_temp.holder_assert(pg_temp.holder_read('admin', 'member') = jsonb_build_object(
    'mapping', pg_temp.holder_read('member', 'member'), 'revision', '1'), 'scoped admin lookup');
  perform pg_temp.holder_assert(
    pg_temp.holder_read('member', 'member', p_is_anonymous => null) = pg_temp.holder_read('member', 'member'),
    'legacy holder session reads its exact binding');
  foreach invalid_flag in array invalid_flags loop
    perform pg_temp.holder_reject(
      format('select pg_temp.holder_read(%L, %L, p_is_anonymous => %L)', 'admin', 'member', invalid_flag),
      '42501', 'Holder mapping authority unavailable');
    perform pg_temp.holder_reject(
      format('select pg_temp.holder_read(%L, %L, p_is_anonymous => %L)', 'member', 'member', invalid_flag),
      '42501', 'Holder mapping authority unavailable');
  end loop;
  perform pg_temp.holder_assert(pg_temp.holder_read('advisor', 'advisor') is null, 'unrelated caller sees no binding');
  perform pg_temp.holder_assert(pg_temp.holder_read('foreign-admin', 'member', p_company => 'away')
    = '{"mapping":null,"revision":"0"}', 'foreign admin cannot enumerate home assignments');

  foreach actor in array array['admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'unverified-admin',
    'unverified-member', 'anonymous', 'outsider', 'anon', 'service_role'] loop
    db_role := case when actor in ('anon', 'service_role') then actor else 'authenticated' end;
    perform pg_temp.holder_login(actor);
    execute format('set local role %I', db_role);
    foreach sql in array array[
      'select * from public.holder_mapping_decisions',
      'insert into public.holder_mapping_decisions default values',
      'update public.holder_mapping_decisions set revision = 2',
      'delete from public.holder_mapping_decisions'
    ] loop
      perform pg_temp.holder_reject(sql, '42501');
    end loop;
    perform pg_temp.holder_reject('select * from opencharter_private.current_holder_assignments(null,null,null)',
      '42501');
    if db_role <> 'authenticated' then
      perform pg_temp.holder_reject('select public.read_holder_mapping(null,null,null,null,null)', '42501');
      perform pg_temp.holder_reject(
        'select public.record_holder_mapping_decision(null,null,null,null,null,null,null,null,0,null,null,true)', '42501');
    end if;
    reset role;
  end loop;

  perform pg_temp.holder_login('member');
  set local role authenticated;
  perform pg_temp.holder_assert((select count(id) from public.ocf_objects where company_id = pg_temp.holder_id('home')) = 0,
    'holder has no broad ledger read');
  perform pg_temp.holder_assert((select array_agg(id) from public.documents where company_id = pg_temp.holder_id('home'))
    = array[pg_temp.holder_id('record-doc')], 'holder gains no document scopes');
  perform pg_temp.holder_assert((select workspace_scopes from public.memberships where id = pg_temp.holder_id('member-grant'))
    = array['record'], 'holder membership scope preserved');
  reset role;

  perform pg_temp.holder_reject($q$select pg_temp.holder_call()$q$, 'P0002', 'Holder mapping revision changed');
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_revision => 1, p_stakeholder => 'stakeholder-b')$q$,
    '23505', 'Holder mapping already in use');
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_revision => 1, p_recipient => 'counsel')$q$,
    '23505', 'Holder mapping already in use');
  perform pg_temp.holder_reject(format(
    'select pg_temp.holder_call(p_actor => %L, p_revision => 1, p_action => %L, p_mapping => %L)',
    'member', 'revoke', first_mapping), '42501', 'Holder mapping approval unavailable');
  perform pg_temp.holder_reject(format(
    'select pg_temp.holder_call(p_stakeholder => %L, p_revision => 1, p_action => %L, p_mapping => %L)',
    'stakeholder-b', 'revoke', first_mapping), 'P0002', 'Holder mapping to revoke unavailable');

  update auth.users set banned_until = clock_timestamp() + interval '1 day' where id = pg_temp.holder_id('member');
  perform pg_temp.holder_assert(pg_temp.holder_read('admin', 'member') #>> '{mapping,recipient_verified}' = 'false',
    'active admin can locate a banned recipient assignment for revocation');
  revoke_receipt := pg_temp.holder_call(p_revision => 1, p_action => 'revoke', p_mapping => first_mapping);
  update auth.users set banned_until = null where id = pg_temp.holder_id('member');
  perform pg_temp.holder_assert(revoke_receipt ->> 'mapping_id' = first_mapping::text
    and revoke_receipt ->> 'decision_id' <> first_mapping::text
    and pg_temp.holder_read('member', 'member') is null, 'revoke exact assignment');

  perform pg_temp.holder_login('second-admin');
  set local role authenticated;
  perform pg_temp.holder_assert((select count(distinct resource_id) = 2 and bool_and(details = '{}'::jsonb)
    from public.audit_log where company_id = pg_temp.holder_id('home') and resource_type = 'holder_mapping'
      and (id, action) in (
        ((first_receipt ->> 'audit_id')::uuid, 'equity.holder_mapping.assigned'),
        ((revoke_receipt ->> 'audit_id')::uuid, 'equity.holder_mapping.revoked')
      )), 'verified admin sees opaque assignment and revocation audits');
  reset role;

  foreach actor in array array['member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'unverified-admin',
    'anonymous'] loop
    perform pg_temp.holder_login(actor);
    set local role authenticated;
    perform pg_temp.holder_assert(not exists (select 1 from public.audit_log
      where company_id = pg_temp.holder_id('home') and resource_type = 'holder_mapping'),
      'holder audits unavailable to ' || actor);
    reset role;
  end loop;

  perform pg_temp.holder_login('second-admin', null);
  set local role authenticated;
  perform pg_temp.holder_assert((select count(*) = 2 from public.audit_log
    where company_id = pg_temp.holder_id('home') and resource_type = 'holder_mapping'),
    'verified legacy admin session sees holder audits');
  reset role;

  foreach invalid_flag in array invalid_flags loop
    perform pg_temp.holder_login('second-admin', invalid_flag);
    set local role authenticated;
    perform pg_temp.holder_assert(not exists (select 1 from public.audit_log
      where company_id = pg_temp.holder_id('home') and resource_type = 'holder_mapping'),
      'holder audits deny flag ' || invalid_flag::text);
    reset role;
  end loop;
  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;
  perform pg_temp.holder_reject('select * from public.audit_log', '42501');
  reset role;

  -- The admin still holds the current grant and uses the same JWT after verification is withdrawn.
  insert into public.audit_log (company_id, action, resource_type, resource_id)
  values (pg_temp.holder_id('home'), 'fictional.event', 'fictional', pg_temp.holder_id('ordinary-audit'));
  perform pg_temp.holder_login('second-admin');
  update auth.users set email_confirmed_at = null where id = pg_temp.holder_id('second-admin');
  set local role authenticated;
  perform pg_temp.holder_assert(not exists (select 1 from public.audit_log
    where company_id = pg_temp.holder_id('home') and resource_type = 'holder_mapping'),
    'withdrawing email verification denies holder audit reads');
  perform pg_temp.holder_assert(exists (select 1 from public.audit_log where company_id = pg_temp.holder_id('home')
    and resource_id = pg_temp.holder_id('ordinary-audit')), 'other audit entries follow existing access policy');
  reset role;
  update auth.users set email_confirmed_at = '2026-01-01' where id = pg_temp.holder_id('second-admin');

  perform pg_temp.holder_login('second-admin', null);
  for admin_state in select * from (values
    ('active ban', statement_timestamp() + interval '1 day', null::timestamptz, false),
    ('expired ban', statement_timestamp() - interval '1 day', null::timestamptz, true),
    ('soft deletion', null, statement_timestamp(), false),
    ('restored account', null, null, true)
  ) as states(label, banned_until, deleted_at, allowed) loop
    update auth.users set banned_until = admin_state.banned_until, deleted_at = admin_state.deleted_at
      where id = pg_temp.holder_id('second-admin');
    set local role authenticated;
    perform pg_temp.holder_assert((select count(*) from public.audit_log
      where company_id = pg_temp.holder_id('home') and resource_type = 'holder_mapping')
      = case when admin_state.allowed then 2 else 0 end, 'legacy holder audit with ' || admin_state.label);
    perform pg_temp.holder_assert(exists (select 1 from public.audit_log
      where company_id = pg_temp.holder_id('home') and resource_id = pg_temp.holder_id('ordinary-audit')),
      'ordinary audit policy is preserved during ' || admin_state.label);
    reset role;
  end loop;

  perform pg_temp.holder_reject(format(
    'select pg_temp.holder_call(p_revision => 1, p_action => %L, p_mapping => %L)', 'revoke', first_mapping),
    'P0002', 'Holder mapping revision changed');
  perform pg_temp.holder_reject('select pg_temp.holder_call()', 'P0002', 'Holder mapping revision changed');

  second_mapping := (pg_temp.holder_call(p_revision => 2, p_is_anonymous => null) ->> 'mapping_id')::uuid;
  perform pg_temp.holder_reject(format(
    'select pg_temp.holder_call(p_revision => 3, p_action => %L, p_mapping => %L)', 'revoke', first_mapping),
    'P0002', 'Holder mapping to revoke unavailable');
  perform pg_temp.holder_assert(pg_temp.holder_read('member', 'member') ->> 'mapping_id' = second_mapping::text,
    'old revoke cannot alter the replacement');

  perform pg_temp.holder_login('second-admin');
  set local role authenticated;
  perform public.change_membership_access(pg_temp.holder_id('home'), pg_temp.holder_id('admin-grant'),
    original_version, 'member', array['record'], true);
  perform public.change_membership_access(pg_temp.holder_id('home'), pg_temp.holder_id('member-grant'),
    original_version, 'member', array['record', 'equity'], true);
  reset role;
  perform pg_temp.holder_reject($q$select pg_temp.holder_call(p_revision => 3)$q$, '42501');
  perform pg_temp.holder_reject($q$select pg_temp.holder_read('member', 'member',
    p_version => '2026-02-03T04:05:06.123456Z')$q$, '42501');
  perform pg_temp.holder_assert(pg_temp.holder_read('member', 'member') is null, 'grant edit retires assignment');
  update public.memberships set workspace_scopes = array['record'] where id = pg_temp.holder_id('member-grant');
  perform pg_temp.holder_assert(pg_temp.holder_read('member', 'member') is null, 'restored scopes do not reactivate');
  fourth_mapping := (pg_temp.holder_call(p_actor => 'second-admin', p_revision => 3) ->> 'mapping_id')::uuid;
  perform pg_temp.holder_assert(fourth_mapping <> second_mapping, 'explicit decision against edited grant');

  perform pg_temp.holder_login('second-admin');
  set local role authenticated;
  perform public.revoke_membership_access(pg_temp.holder_id('home'), pg_temp.holder_id('member-grant'),
    (select updated_at from public.memberships where id = pg_temp.holder_id('member-grant')), true);
  reset role;
  perform pg_temp.holder_reject($q$select pg_temp.holder_read('member', 'member')$q$, '42501');
  insert into public.memberships (company_id, id, user_id, role, workspace_scopes, updated_at)
  values (pg_temp.holder_id('home'), pg_temp.holder_id('member-rejoined-grant'), pg_temp.holder_id('member'),
    'member', array['record'], original_version);
  perform pg_temp.holder_assert(pg_temp.holder_read('member', 'member', 'member-rejoined-grant') is null,
    'new grant does not reactivate any old mapping');
  perform pg_temp.holder_call('counsel', p_actor => 'second-admin', p_revision => 4);
  perform pg_temp.holder_assert(pg_temp.holder_read('counsel', 'counsel') ->> 'stakeholder_id'
    = pg_temp.holder_id('stakeholder-a')::text, 'another workspace role can hold the freed stakeholder');

  update auth.users set email_confirmed_at = null where id = pg_temp.holder_id('counsel');
  perform pg_temp.holder_reject($q$select pg_temp.holder_read('counsel', 'counsel')$q$, '42501');
  perform pg_temp.holder_assert(pg_temp.holder_read('second-admin', 'counsel') #>> '{mapping,recipient_verified}' = 'false',
    'admin sees unverified binding status for revocation');
  perform pg_temp.holder_reject($q$select pg_temp.holder_call('advisor', p_revision => 5, p_actor => 'second-admin')$q$,
    '23505', 'Holder mapping already in use');
  perform pg_temp.holder_call('counsel', p_actor => 'second-admin', p_revision => 5, p_action => 'revoke',
    p_mapping => (pg_temp.holder_read('second-admin', 'counsel') #>> '{mapping,mapping_id}')::uuid);
  update auth.users set email_confirmed_at = '2026-01-01' where id = pg_temp.holder_id('counsel');
  perform pg_temp.holder_assert(pg_temp.holder_read('counsel', 'counsel') is null, 'revocation survives reconfirmation');

  perform pg_temp.holder_assert((select count(*) from public.holder_mapping_decisions
    where company_id = pg_temp.holder_id('home')) = 6, 'exact decision count');
  perform pg_temp.holder_assert((select count(*) from public.holder_mapping_decisions as d
    join public.audit_log as a on a.company_id = d.company_id and a.created_by = d.created_by
      and a.created_at = d.created_at and a.resource_type = 'holder_mapping' and a.resource_id = d.audit_reference
      and a.action = case when d.revokes_mapping_id is null then 'equity.holder_mapping.assigned'
        else 'equity.holder_mapping.revoked' end
      and a.details = '{}'::jsonb and a.resource_id <> d.id and a.resource_id is distinct from d.revokes_mapping_id
    where d.company_id = pg_temp.holder_id('home')) = 6, 'every decision has one opaque audit entry');
  perform pg_temp.holder_assert((select count(*) from public.audit_log where company_id = pg_temp.holder_id('home')
    and resource_type = 'holder_mapping') = 6, 'denials emitted no audit entries');
end;
$$;

create function pg_temp.reject_holder_audit()
returns trigger language plpgsql as $$
begin
  if new.company_id = pg_temp.holder_id('home') and new.resource_type = 'holder_mapping' then
    raise exception 'Fictional audit failure' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger holder_test_unavailable_audit before insert on public.audit_log
  for each row execute function pg_temp.reject_holder_audit();
select pg_temp.holder_reject($q$select pg_temp.holder_call('finance', 'stakeholder-b', 6, 'second-admin')$q$,
  'P0001', 'Fictional audit failure');
select pg_temp.holder_assert(pg_temp.holder_read('finance', 'finance') is null
  and opencharter_private.holder_mapping_revision(pg_temp.holder_id('home')) = 6,
  'audit failure rolls back assignment');
alter table public.audit_log disable trigger holder_test_unavailable_audit;
select pg_temp.holder_call('finance', 'stakeholder-b', 6, 'second-admin');
alter table public.audit_log enable trigger holder_test_unavailable_audit;
select pg_temp.holder_reject($q$select pg_temp.holder_call('finance', 'stakeholder-b', 7, 'second-admin', 'revoke',
  (pg_temp.holder_read('finance', 'finance') ->> 'mapping_id')::uuid)$q$, 'P0001', 'Fictional audit failure');
select pg_temp.holder_assert(pg_temp.holder_read('finance', 'finance') is not null
  and opencharter_private.holder_mapping_revision(pg_temp.holder_id('home')) = 7,
  'audit failure rolls back revocation');

-- T96 keeps a complete ordered snapshot inside the service boundary.
create function pg_temp.holder_replay(
  args jsonb, p_offset integer default 0, p_head bigint default null,
  p_count integer default null, p_final boolean default false
)
returns jsonb
language plpgsql
as $$
declare
  company uuid := (args ->> 'company_id')::uuid;
  recipient uuid := (args ->> 'recipient_id')::uuid;
  grant_id uuid := (args ->> 'recipient_membership_id')::uuid;
  version timestamptz := (args ->> 'recipient_membership_updated_at')::timestamptz;
  mapping uuid := (args ->> 'mapping_id')::uuid;
  stakeholder uuid := (args ->> 'stakeholder_id')::uuid;
  claims jsonb := args -> 'claims';
begin
  if p_final then
    return to_jsonb(public.confirm_holder_replay(
      company, recipient, grant_id, version, mapping, stakeholder, claims, p_head, p_count
    ));
  end if;
  return public.read_holder_replay_page(
    company, recipient, grant_id, version, mapping, stakeholder, claims, p_offset, p_head, p_count
  );
end;
$$;

create function pg_temp.holder_replay_denied(args jsonb, p_state text default '42501', p_head bigint default 2,
  p_count integer default 253)
returns void
language plpgsql
as $$
begin
  perform pg_temp.holder_reject(format('select pg_temp.holder_replay(%L, 0, %s, %s)',
    args, p_head, p_count), p_state);
  perform pg_temp.holder_reject(format('select pg_temp.holder_replay(%L, 0, %s, %s, true)',
    args, p_head, p_count), p_state);
end;
$$;

alter table public.audit_log disable trigger holder_test_unavailable_audit;
select pg_temp.holder_post('home', 'second-admin',
  array(select 'replay-stakeholder-' || n from generate_series(1, 249) as x(n) order by n), 2);
set constraints public.equity_postings_complete immediate;
set constraints public.equity_postings_complete deferred;

do $$
declare
  actor text;
  invalid_flag jsonb;
  changes jsonb;
  binding jsonb := pg_temp.holder_read('finance', 'finance');
  first_page jsonb;
  last_page jsonb;
  audit_count bigint;
  revision bigint := 7;
  role_binding jsonb;
  account_state record;
  legacy_binding jsonb;
begin
  binding := binding || jsonb_build_object('claims',
    jsonb_build_object('sub', pg_temp.holder_id('finance'), 'is_anonymous', false));

  foreach actor in array array['second-admin', 'member', 'counsel', 'finance', 'advisor',
    'foreign-admin', 'anonymous', 'unverified-member', 'outsider', 'anon'] loop
    perform pg_temp.holder_login(actor);
    if actor = 'anon' then
      set local role anon;
    else
      set local role authenticated;
    end if;
    perform pg_temp.holder_replay_denied(binding);
    reset role;
  end loop;

  select count(*) into audit_count from public.audit_log where company_id = pg_temp.holder_id('home');
  set local role service_role;
  perform pg_temp.holder_reject('select * from public.ocf_objects', '42501');
  perform pg_temp.holder_reject('select * from public.equity_postings', '42501');
  perform pg_temp.holder_reject('select * from opencharter_private.holder_replay_ledger(null)', '42501');
  first_page := pg_temp.holder_replay(binding);
  last_page := pg_temp.holder_replay(binding, 250, 2, 253);
  perform pg_temp.holder_assert(first_page - 'objects' = jsonb_build_object(
    'company_id', pg_temp.holder_id('home'), 'recipient_id', pg_temp.holder_id('finance'),
    'membership_id', pg_temp.holder_id('finance-grant'),
    'membership_updated_at', '2026-02-03T04:05:06.123456Z'::timestamptz,
    'mapping_id', binding -> 'mapping_id', 'stakeholder_id', pg_temp.holder_id('stakeholder-b'),
    'stakeholder_ocf_id', 'stakeholder-b', 'ledger_revision', '2', 'row_count', 253, 'offset', 0
  ), 'replay page anchors the exact non-Equity holder and head');
  perform pg_temp.holder_assert(last_page - 'objects' = (first_page - 'objects') || '{"offset":250}'
    and jsonb_array_length(first_page -> 'objects') = 250 and jsonb_array_length(last_page -> 'objects') = 3,
    'full and final pages carry matching head and count');
  perform pg_temp.holder_assert(pg_temp.holder_replay(binding, 0, 2, 253, true) = 'true',
    'the exact snapshot is eligible for projection');
  perform pg_temp.holder_assert(pg_temp.holder_replay(binding ||
    jsonb_build_object('claims', (binding -> 'claims') - 'is_anonymous')) = first_page, 'legacy verified claim');
  foreach invalid_flag in array array['true', 'null', '"false"', '0', '[]', '{}']::jsonb[] loop
    perform pg_temp.holder_replay_denied(binding || jsonb_build_object('claims',
      jsonb_build_object('sub', pg_temp.holder_id('finance'), 'is_anonymous', invalid_flag)));
  end loop;
  foreach changes in array array[
    '{"claims":null}', '{"claims":[]}', '{"claims":{}}',
    jsonb_build_object('claims', jsonb_build_object('sub', pg_temp.holder_id('member'))),
    jsonb_build_object('company_id', pg_temp.holder_id('away')),
    jsonb_build_object('recipient_id', pg_temp.holder_id('outsider'),
      'claims', jsonb_build_object('sub', pg_temp.holder_id('outsider'))),
    jsonb_build_object('recipient_id', pg_temp.holder_id('second-admin'),
      'claims', jsonb_build_object('sub', pg_temp.holder_id('second-admin'))),
    jsonb_build_object('recipient_membership_id', pg_temp.holder_id('counsel-grant')),
    '{"recipient_membership_updated_at":"2026-02-03T04:05:06.123455Z"}',
    jsonb_build_object('stakeholder_id', pg_temp.holder_id('foreign-stakeholder')),
    jsonb_build_object('stakeholder_id', pg_temp.holder_id('issuer')),
    jsonb_build_object('stakeholder_id', pg_temp.holder_id('stakeholder-a')),
    jsonb_build_object('mapping_id', pg_temp.holder_id('missing-mapping'))
  ]::jsonb[] loop
    perform pg_temp.holder_replay_denied(binding || changes);
  end loop;
  perform pg_temp.holder_replay_denied(binding, 'P0002', 1);
  perform pg_temp.holder_replay_denied(binding, 'P0002', 2, 252);
  perform pg_temp.holder_reject(format('select pg_temp.holder_replay(%L, 250)', binding), '22023');
  perform pg_temp.holder_reject(format('select pg_temp.holder_replay(%L, 253, 2, 253)', binding), '22023');
  perform pg_temp.holder_reject(format('select pg_temp.holder_replay(%L, 0, 2)', binding), '22023');
  reset role;

  perform pg_temp.holder_assert((first_page -> 'objects') || (last_page -> 'objects') =
    (select jsonb_agg(jsonb_build_object(
        'ledger_revision', o.ledger_revision::text, 'position', o.position, 'payload', o.payload
      ) order by o.ledger_revision, o.position)
      from public.ocf_objects as o where o.company_id = pg_temp.holder_id('home')),
    'replay returns every tenant-local OCF object in order with only replay fields');
  perform pg_temp.holder_assert(audit_count =
    (select count(*) from public.audit_log where company_id = pg_temp.holder_id('home')),
    'replay and confirmation perform no audit writes');

  perform pg_temp.holder_login('finance');
  set local role authenticated;
  perform pg_temp.holder_assert(not exists (select id from public.ocf_objects
    where company_id = pg_temp.holder_id('home')), 'mapped finance has no raw ledger access');
  perform pg_temp.holder_reject('select * from public.equity_postings', '42501');
  reset role;

  foreach actor in array array['second-admin', 'member', 'counsel', 'advisor'] loop
    perform pg_temp.holder_call(actor, 'replay-stakeholder-' || revision, revision, 'second-admin',
      p_changes => case when actor = 'member' then jsonb_build_object(
        'recipient_grant', pg_temp.holder_id('member-rejoined-grant')) else '{}'::jsonb end);
    role_binding := pg_temp.holder_read(actor, actor,
      case when actor = 'member' then 'member-rejoined-grant' end);
    if actor = 'second-admin' then role_binding := role_binding -> 'mapping'; end if;
    role_binding := role_binding || jsonb_build_object('claims', jsonb_build_object('sub', pg_temp.holder_id(actor)));
    set local role service_role;
    perform pg_temp.holder_assert(pg_temp.holder_replay(role_binding) ->> 'stakeholder_ocf_id'
      = 'replay-stakeholder-' || revision, 'worker reads exact binding for ' || actor);
    reset role;
    revision := revision + 1;
  end loop;

  update auth.users set email_confirmed_at = null where id = pg_temp.holder_id('finance');
  set local role service_role;
  perform pg_temp.holder_replay_denied(binding);
  reset role;
  update auth.users set email_confirmed_at = '2026-01-01', is_anonymous = true
  where id = pg_temp.holder_id('finance');
  set local role service_role;
  perform pg_temp.holder_replay_denied(binding);
  reset role;
  update auth.users set is_anonymous = false where id = pg_temp.holder_id('finance');

  legacy_binding := jsonb_set(binding, '{claims}', (binding -> 'claims') - 'is_anonymous');
  for account_state in select * from (values
    ('active ban', statement_timestamp() + interval '1 day', null::timestamptz, false),
    ('expired ban', statement_timestamp() - interval '1 day', null::timestamptz, true),
    ('soft deletion', null, statement_timestamp(), false),
    ('restored account', null, null, true)
  ) as states(label, banned_until, deleted_at, allowed) loop
    update auth.users set banned_until = account_state.banned_until, deleted_at = account_state.deleted_at
      where id = pg_temp.holder_id('finance');
    role_binding := pg_temp.holder_read('second-admin', 'finance') -> 'mapping';
    perform pg_temp.holder_assert(role_binding -> 'recipient_verified' = to_jsonb(account_state.allowed)
      and role_binding -> 'mapping_id' = binding -> 'mapping_id', 'admin mapping lookup during ' || account_state.label);
    if account_state.allowed then
      perform pg_temp.holder_assert(pg_temp.holder_read('finance', 'finance', p_is_anonymous => null)
        = binding - 'claims', 'holder can read its old mapping after ' || account_state.label);
      set local role service_role;
      perform pg_temp.holder_assert(pg_temp.holder_replay(legacy_binding) = first_page
        and pg_temp.holder_replay(legacy_binding, 0, 2, 253, true) = 'true',
        'holder can replay and confirm the same revision after ' || account_state.label);
      reset role;
    else
      perform pg_temp.holder_reject(
        $q$select pg_temp.holder_read('finance', 'finance', p_is_anonymous => null)$q$,
        '42501', 'Holder mapping authority unavailable');
      set local role service_role;
      perform pg_temp.holder_replay_denied(legacy_binding);
      reset role;
    end if;
  end loop;

  update auth.users set banned_until = statement_timestamp() + interval '1 day' where id = pg_temp.holder_id('finance');
  perform pg_temp.holder_assert(pg_temp.holder_call('finance', 'stakeholder-b', revision, 'second-admin', 'revoke',
    (binding ->> 'mapping_id')::uuid) ->> 'action' = 'revoke', 'verified admin can revoke a banned recipient');
  update auth.users set banned_until = null where id = pg_temp.holder_id('finance');
  set local role service_role;
  perform pg_temp.holder_replay_denied(binding);
  reset role;
  role_binding := pg_temp.holder_call('finance', 'stakeholder-b', revision + 1, 'second-admin');
  set local role service_role;
  perform pg_temp.holder_replay_denied(binding);
  binding := binding || jsonb_build_object('mapping_id', role_binding -> 'mapping_id');
  perform pg_temp.holder_assert(pg_temp.holder_replay(binding, 0, 2, 253, true) = 'true',
    'replacement mapping works only with its new identity');
  reset role;

  update public.memberships set workspace_scopes = array['compliance', 'equity']
  where id = pg_temp.holder_id('finance-grant');
  update public.memberships set workspace_scopes = array['compliance'] where id = pg_temp.holder_id('finance-grant');
  set local role service_role;
  perform pg_temp.holder_replay_denied(binding);
  reset role;
  delete from public.memberships where id = pg_temp.holder_id('finance-grant');
  insert into public.memberships (company_id, id, user_id, role, workspace_scopes, updated_at)
  values (pg_temp.holder_id('home'), pg_temp.holder_id('finance-new-grant'), pg_temp.holder_id('finance'),
    'finance', array['compliance'], (binding ->> 'recipient_membership_updated_at')::timestamptz);
  set local role service_role;
  perform pg_temp.holder_replay_denied(binding);
  perform pg_temp.holder_replay_denied(binding ||
    jsonb_build_object('recipient_membership_id', pg_temp.holder_id('finance-new-grant')));
  reset role;

  -- The advisor's grant and mapping remain current, but revision two can no longer be delivered.
  role_binding := pg_temp.holder_read('advisor', 'advisor') || jsonb_build_object('claims',
    jsonb_build_object('sub', pg_temp.holder_id('advisor')));
  perform pg_temp.holder_post('home', 'second-admin', array['replay-last-stakeholder'], 3);
  set local role service_role;
  perform pg_temp.holder_replay_denied(role_binding, 'P0002');
  perform pg_temp.holder_assert(pg_temp.holder_replay(role_binding, 250, 3, 254) ->> 'ledger_revision' = '3',
    'current head allows a bound continuation');
  reset role;
end;
$$;
set constraints public.equity_postings_complete immediate;
set constraints public.equity_postings_complete deferred;
