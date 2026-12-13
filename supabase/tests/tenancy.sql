-- Executed inside the runner's transaction after the migrations.
create temporary table test_transaction_marker (unused boolean);
do $$
begin
  perform set_config('opencharter.test_run', gen_random_uuid()::text, true);
end;
$$;

create function pg_temp.fixture_id(p_label text)
returns uuid
language sql
stable
as $$
  select md5(current_setting('opencharter.test_run') || p_label)::uuid;
$$;

create function pg_temp.require(p_condition boolean, p_label text)
returns void
language plpgsql
as $$
begin
  if p_condition is distinct from true then
    raise exception 'Failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.expect_rows(p_sql text, p_expected bigint, p_label text)
returns void
language plpgsql
as $$
declare
  affected bigint;
begin
  execute p_sql;
  get diagnostics affected = row_count;
  if affected <> p_expected then
    raise exception 'Failed: % (expected %, got %)', p_label, p_expected, affected;
  end if;
end;
$$;

create function pg_temp.expect_error(p_sql text, p_expected text, p_label text)
returns void
language plpgsql
as $$
begin
  execute p_sql;
  raise exception 'Failed: % (expected SQLSTATE %)', p_label, p_expected;
exception when others then
  if sqlstate <> p_expected then
    raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_expected, sqlstate;
  end if;
end;
$$;

insert into auth.users (id, email)
select pg_temp.fixture_id(person), pg_temp.fixture_id(person)::text || '@example.test'
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'outsider', 'foreign-admin']) as person;

set local role service_role;

insert into public.companies (id, name)
values (pg_temp.fixture_id('company'), 'Fictional test company'),
       (pg_temp.fixture_id('foreign'), 'Fictional other company');

insert into public.memberships (id, company_id, user_id, role, workspace_scopes)
select pg_temp.fixture_id('membership-' || role_name), pg_temp.fixture_id('company'),
       pg_temp.fixture_id(role_name), role_name, scopes
from (values
  ('admin', array[]::text[]),
  ('member', array['record', 'legal']),
  ('counsel', array['legal', 'governance', 'equity']),
  ('finance', array['compliance', 'equity']),
  ('advisor', array['fundraising'])
) as members(role_name, scopes);

insert into public.memberships (company_id, user_id, role)
values (pg_temp.fixture_id('foreign'), pg_temp.fixture_id('foreign-admin'), 'admin');

insert into public.invitations (id, company_id, email, role, workspace_scopes, token_hash)
values (pg_temp.fixture_id('invite'), pg_temp.fixture_id('company'),
          'guest@example.test', 'guest', '{}', repeat(md5(pg_temp.fixture_id('invite-hash')::text), 2)),
       (pg_temp.fixture_id('foreign-invite'), pg_temp.fixture_id('foreign'),
          'foreign@example.test', 'member', '{record}', repeat(md5(pg_temp.fixture_id('foreign-invite-hash')::text), 2));

reset role;

-- Load audit and event fixtures as the database owner.
insert into public.audit_log (id, company_id, action, resource_type, resource_id)
values (pg_temp.fixture_id('audit'), pg_temp.fixture_id('company'), 'sensitive-read', 'document',
          pg_temp.fixture_id('document')),
       (pg_temp.fixture_id('foreign-audit'), pg_temp.fixture_id('foreign'), 'sensitive-read', 'document',
          pg_temp.fixture_id('foreign-document'));

insert into public.events (id, company_id, workspace_scope, privileged, kind)
select pg_temp.fixture_id('event-' || scope), pg_temp.fixture_id('company'), scope, false, 'test'
from unnest(array['record', 'equity', 'legal', 'compliance', 'governance', 'fundraising']) as scope;
insert into public.events (id, company_id, workspace_scope, privileged, kind)
values (pg_temp.fixture_id('event-privileged'), pg_temp.fixture_id('company'), 'legal', true, 'test'),
       (pg_temp.fixture_id('foreign-event'), pg_temp.fixture_id('foreign'), 'record', false, 'test');

-- Every application role and Auth boundary sees exactly its rows. Exercise each CRUD
-- operation, including foreign company reads and attempts to rename another company.
do $$
declare
  subject record;
  target record;
  p_company uuid := pg_temp.fixture_id('company');
  p_foreign uuid := pg_temp.fixture_id('foreign');
  p_user uuid;
  scope text;
  own_events bigint;
  visible_audit bigint;
begin
  for subject in
    select * from (values
      ('admin', array['record', 'equity', 'legal', 'compliance', 'governance', 'fundraising'], true, true),
      ('member', array['record', 'legal'], true, false),
      ('counsel', array['legal', 'governance', 'equity'], true, true),
      ('finance', array['compliance', 'equity'], true, false),
      ('advisor', array['fundraising'], true, false),
      ('guest', array[]::text[], false, false),
      ('outsider', array[]::text[], false, false),
      ('missing-claim', array[]::text[], false, false)
    ) as subjects(role_name, scopes, is_member, privileged)
  loop
    execute 'set local role authenticated';
    p_user := case when subject.role_name = 'missing-claim' then null else pg_temp.fixture_id(subject.role_name) end;
    perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
    perform set_config('request.jwt.claims', '{}', true);

    perform pg_temp.require(opencharter_private.is_member(p_company) = subject.is_member, subject.role_name || ' membership helper');
    perform pg_temp.require(opencharter_private.has_role(p_company, array[subject.role_name]) = subject.is_member,
      subject.role_name || ' role helper');
    perform pg_temp.require(opencharter_private.has_role(p_company, array['admin']) = (subject.role_name = 'admin'),
      subject.role_name || ' administrator helper');
    perform pg_temp.require(opencharter_private.can_see_privileged(p_company) = subject.privileged,
      subject.role_name || ' privilege helper');
    foreach scope in array array['record', 'equity', 'legal', 'compliance', 'governance', 'fundraising', 'unknown'] loop
      perform pg_temp.require(opencharter_private.has_scope(p_company, scope) = (scope = any(subject.scopes)),
        subject.role_name || ' scope ' || scope);
      perform pg_temp.expect_rows(
        format('select id from public.events where id = %L', pg_temp.fixture_id('event-' || scope)),
        (scope = any(subject.scopes))::int, subject.role_name || ' event in scope ' || scope);
    end loop;
    perform pg_temp.expect_rows(
      format('select id from public.events where id = %L', pg_temp.fixture_id('event-privileged')),
      (subject.privileged and 'legal' = any(subject.scopes))::int, subject.role_name || ' privileged event');
    perform pg_temp.require(not opencharter_private.is_member(p_foreign), subject.role_name || ' foreign membership helper');
    perform pg_temp.require(not opencharter_private.has_role(p_foreign, array['admin']), subject.role_name || ' foreign role helper');
    perform pg_temp.require(not opencharter_private.has_scope(p_foreign, 'record'), subject.role_name || ' foreign scope helper');
    perform pg_temp.require(not opencharter_private.can_see_privileged(p_foreign), subject.role_name || ' foreign privilege helper');

    own_events := cardinality(subject.scopes) + (subject.privileged and 'legal' = any(subject.scopes))::int;
    visible_audit := case when subject.role_name = 'admin' then 7 else 0 end;
    for target in
      select * from (values
        ('companies', 'id', subject.is_member::int),
        ('memberships', 'id', case when subject.role_name = 'admin' then 5 else subject.is_member::int end),
        ('invitations', 'id', (subject.role_name = 'admin')::int),
        ('events', 'id', own_events),
        ('audit_log', 'id', visible_audit)
      ) as targets(table_name, visible_column, expected)
    loop
      perform pg_temp.expect_rows(format('select %I from public.%I where company_id = %L',
        target.visible_column, target.table_name, p_company), target.expected,
        subject.role_name || ' selects own ' || target.table_name);
      perform pg_temp.expect_rows(format('select %I from public.%I where company_id = %L',
        target.visible_column, target.table_name, p_foreign), 0,
        subject.role_name || ' denied foreign select ' || target.table_name);
      perform pg_temp.expect_error(format('insert into public.%I default values', target.table_name), '42501',
        subject.role_name || ' denied insert ' || target.table_name);
      perform pg_temp.expect_error(format('delete from public.%I where company_id = %L', target.table_name, p_company), '42501',
        subject.role_name || ' denied delete ' || target.table_name);
      if target.table_name <> 'companies' then
        perform pg_temp.expect_error(format('update public.%I set id = id where company_id = %L', target.table_name, p_company),
          '42501', subject.role_name || ' denied update ' || target.table_name);
      end if;
    end loop;

    perform pg_temp.expect_rows(format('update public.companies set name = %L where company_id = %L',
      'Fictional renamed company', p_company), (subject.role_name = 'admin')::int, subject.role_name || ' rename own company');
    perform pg_temp.expect_rows(format('update public.companies set name = name where company_id = %L', p_foreign), 0,
      subject.role_name || ' denied foreign rename');
    perform pg_temp.expect_error('update public.companies set id = gen_random_uuid()', '42501',
      subject.role_name || ' denied company identity change');
    perform pg_temp.expect_error('select token_hash from public.invitations', '42501', subject.role_name || ' denied token hashes');
    perform pg_temp.expect_error('select * from public.invitations', '42501', subject.role_name || ' denied invitation star projection');
    perform pg_temp.expect_error('update public.memberships set role = ''admin''', '42501', subject.role_name || ' denied self-promotion');
    perform pg_temp.expect_error('update public.memberships set workspace_scopes = ''{fundraising}''', '42501',
      subject.role_name || ' denied self-assignment of scopes');
    perform pg_temp.expect_error('update public.invitations set revoked_at = now()', '42501',
      subject.role_name || ' denied direct invitation lifecycle change');
    perform pg_temp.expect_error(
      'select opencharter_private.audit_permission_change()', '42501', subject.role_name || ' denied trigger execution');
    execute 'reset role';
  end loop;
end;
$$;

set local role anon;
-- Clear both forms of JWT claim used by Supabase Auth.
do $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end;
$$;
do $$
declare
  t text;
begin
  foreach t in array array['companies', 'memberships', 'invitations', 'events', 'audit_log'] loop
    perform pg_temp.expect_error(format('select id from public.%I', t), '42501', 'anonymous denied select ' || t);
    perform pg_temp.expect_error(format('insert into public.%I default values', t), '42501', 'anonymous denied insert ' || t);
    perform pg_temp.expect_error(format('update public.%I set id = id', t), '42501', 'anonymous denied update ' || t);
    perform pg_temp.expect_error(format('delete from public.%I', t), '42501', 'anonymous denied delete ' || t);
  end loop;
  perform pg_temp.expect_error(
    'select opencharter_private.is_member(gen_random_uuid())', '42501', 'anonymous denied access to private helpers');
end;
$$;
reset role;

-- Exercise the service role's write grants and check the resulting audit records as the company admin.
set local role service_role;
do $$
declare
  p_company uuid := pg_temp.fixture_id('company');
  p_membership uuid := pg_temp.fixture_id('membership-member');
  p_counsel uuid := pg_temp.fixture_id('membership-counsel');
  p_invite uuid := pg_temp.fixture_id('invite');
  p_expired uuid := pg_temp.fixture_id('invite-expired');
  p_accepted uuid := pg_temp.fixture_id('invite-to-accept');
  p_actor uuid := pg_temp.fixture_id('admin');
  stale_created_at timestamptz := now() - interval '8 days';
  stale_expiry timestamptz := now() - interval '1 day';
  t text;
begin
  perform set_config('request.jwt.claim.sub', p_actor::text, true);

  perform pg_temp.expect_error(
    format('update public.memberships set workspace_scopes = %L where id = %L', '{fundraising,fundraising}', p_counsel),
    '23514', 'duplicate scopes rejected');
  perform pg_temp.expect_error(
    format('update public.memberships set workspace_scopes = %L where id = %L', '{{legal,governance}}', p_counsel),
    '23514', 'multidimensional scopes rejected');
  perform pg_temp.expect_error(
    format('update public.memberships set workspace_scopes = %L where id = %L', '{legal,NULL}', p_counsel),
    '23514', 'null scopes rejected');
  perform pg_temp.expect_error(
    format('update public.memberships set workspace_scopes = %L where id = %L', '{legal}', pg_temp.fixture_id('membership-advisor')),
    '23514', 'advisor cannot receive legal scope');
  perform pg_temp.expect_error(
    format('update public.memberships set workspace_scopes = %L where id = %L', '{legal}', pg_temp.fixture_id('membership-finance')),
    '23514', 'finance cannot receive legal scope');
  perform pg_temp.expect_error(
    format('update public.memberships set role = %L where id = %L', 'guest', p_membership),
    '23514', 'guest cannot receive a membership');
  perform pg_temp.expect_error(
    format('insert into public.memberships (company_id, user_id, role) values (%L, %L, %L)', p_company, p_actor, 'member'),
    '23505', 'one membership per company and Auth user');

  update public.memberships set workspace_scopes = '{legal,governance,equity,fundraising}' where id = p_counsel;
  update public.memberships set role = 'finance', workspace_scopes = '{compliance}' where id = p_membership;
  update public.memberships set role = 'finance' where id = p_membership;
  delete from public.memberships where id = p_membership;
  set local role authenticated;
  perform pg_temp.require((
    select count(*) = 3 from public.audit_log where company_id = p_company
      and resource_id = p_membership and resource_type = 'memberships'
  ), 'membership create, actual change and deletion audit entries');
  perform pg_temp.require(exists (
    select 1 from public.audit_log where resource_id = p_membership and action = 'update'
      and company_id = p_company and created_by = p_actor
      and details #>> '{before,role}' = 'member' and details #>> '{after,role}' = 'finance'
      and details #> '{after,workspace_scopes}' = '["compliance"]'::jsonb
  ), 'membership audit records actor and old and new permission state');
  perform pg_temp.require(exists (
    select 1 from public.audit_log where resource_id = p_membership and action = 'delete'
      and company_id = p_company and created_by = p_actor and details #>> '{before,role}' = 'finance'
  ), 'membership deletion audit records actor and former role');

  set local role service_role;
  update public.invitations set revoked_at = now() where id = p_invite;
  perform pg_temp.expect_error(format('update public.invitations set revoked_at = null where id = %L', p_invite),
    '23514', 'revoked invitation cannot be reactivated');
  perform pg_temp.expect_error(format('update public.invitations set revoked_at = null, accepted_at = now() where id = %L', p_invite),
    '23514', 'revoked invitation cannot be accepted');
  perform pg_temp.expect_error('update public.invitations set role = ''admin''', '42501', 'issued invitation role is immutable');
  perform pg_temp.expect_error('update public.invitations set token_hash = repeat(''a'', 64)', '42501', 'issued invitation hash is immutable');
  perform pg_temp.expect_error(format(
    'insert into public.invitations (company_id, email, role, token_hash) values (%L, %L, %L, %L)',
    p_company, 'unhashed@example.test', 'member', 'plaintext-test-fixture'), '23514', 'raw token storage rejected');
  perform pg_temp.expect_error(format(
    'insert into public.invitations (company_id, email, role, token_hash) values (%L, %L, %L, %L)',
    p_company, 'MixedCase@example.test', 'member', repeat(md5('mixed-case'), 2)), '23514', 'non-normalized email rejected');
  perform pg_temp.expect_error(format(
    'insert into public.invitations (company_id, email, role, workspace_scopes, token_hash) values (%L, %L, %L, %L, %L)',
    p_company, 'narrow-guest@example.test', 'guest', '{record}', repeat(md5('wide-guest'), 2)),
    '23514', 'guest invitation cannot grant workspace scope');

  insert into public.invitations (id, company_id, email, role, workspace_scopes, token_hash, created_at, expires_at)
  values (p_expired, p_company, 'expired@example.test', 'member', '{record}', md5(p_expired::text) || md5(p_expired::text),
            stale_created_at, stale_expiry),
         (p_accepted, p_company, 'returning@example.test', 'member', '{record}', md5(p_accepted::text) || md5(p_accepted::text),
            now(), now() + interval '7 days');
  perform pg_temp.expect_error(
    format('update public.invitations set accepted_at = %L where id = %L', stale_created_at, p_expired),
    '23514', 'expired invitation cannot be accepted with a backdated timestamp');
  update public.invitations set accepted_at = now() where id = p_accepted;
  perform pg_temp.expect_error(format('update public.invitations set accepted_at = null where id = %L', p_accepted),
    '23514', 'accepted invitation cannot be reactivated');
  delete from public.invitations where id = p_expired;
  set local role authenticated;
  perform pg_temp.require(exists (
    select 1 from public.audit_log where resource_id = p_invite and action = 'update'
      and company_id = p_company and created_by = p_actor
      and details #>> '{before,revoked_at}' is null and details #>> '{after,revoked_at}' is not null
  ), 'invitation revocation audit records actor and lifecycle state');
  perform pg_temp.require(exists (
    select 1 from public.audit_log where resource_id = p_accepted and action = 'update'
      and company_id = p_company and created_by = p_actor and details #>> '{after,accepted_at}' is not null
  ), 'invitation acceptance audit records actor and lifecycle state');
  perform pg_temp.require(exists (
    select 1 from public.audit_log where resource_id = p_expired and action = 'delete'
      and company_id = p_company and created_by = p_actor and details #>> '{before,expires_at}' is not null
  ), 'invitation deletion audit records actor and former expiry');
  perform pg_temp.require(not exists (
    select 1 from public.audit_log where company_id = p_company and resource_type = 'invitations'
      and (details -> 'before' ?| array['token_hash', 'email'] or details -> 'after' ?| array['token_hash', 'email'])
  ), 'invitation audit excludes hashes and email');

  set local role service_role;
  foreach t in array array['events', 'audit_log'] loop
    perform pg_temp.expect_error(format('update public.%I set id = id where company_id = %L', t, p_company), '42501',
      'service role cannot update ' || t);
    perform pg_temp.expect_error(format('delete from public.%I where company_id = %L', t, p_company), '42501',
      'service role cannot delete ' || t);
    perform pg_temp.require(not has_table_privilege('service_role', format('public.%I', t), 'TRUNCATE'),
      'service role cannot truncate ' || t);
  end loop;
end;
$$;
reset role;

set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claim.sub', pg_temp.fixture_id('counsel')::text, true);
  perform pg_temp.require(opencharter_private.has_scope(pg_temp.fixture_id('company'), 'fundraising'),
    'counsel can gain explicitly assigned fundraising scope');
  perform set_config('request.jwt.claim.sub', pg_temp.fixture_id('member')::text, true);
  perform pg_temp.require(not opencharter_private.is_member(pg_temp.fixture_id('company')), 'membership removal takes effect');
  perform pg_temp.expect_rows(format('select id from public.events where company_id = %L', pg_temp.fixture_id('company')),
    0, 'removed member can no longer read events');
end;
$$;
reset role;

set local role service_role;
update public.memberships set workspace_scopes = '{governance}'
where id = pg_temp.fixture_id('membership-counsel');
reset role;

set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claim.sub', pg_temp.fixture_id('counsel')::text, true);
  perform pg_temp.require(opencharter_private.can_see_privileged(pg_temp.fixture_id('company')),
    'privilege eligibility is independent of assigned workspace scopes');
  perform pg_temp.expect_rows(
    format('select id from public.events where id = %L', pg_temp.fixture_id('event-privileged')),
    0, 'counsel needs legal scope to read a privileged legal event');
end;
$$;
reset role;

-- The append-only triggers protect history even when the database owner bypasses grants.
do $$
declare
  t text;
begin
  foreach t in array array['companies', 'memberships', 'invitations', 'events', 'audit_log'] loop
    perform pg_temp.require((
      select relrowsecurity from pg_class where oid = format('public.%I', t)::regclass
    ), 'RLS enabled on ' || t);
    perform pg_temp.require((
      select count(distinct polcmd) = 4 from pg_policy where polrelid = format('public.%I', t)::regclass
    ), 'a policy per operation on ' || t);
  end loop;
  foreach t in array array['events', 'audit_log'] loop
    perform pg_temp.expect_error(format('update public.%I set id = id where company_id = %L', t, pg_temp.fixture_id('company')),
      '55000', 'owner cannot update append-only ' || t);
    perform pg_temp.expect_error(format('delete from public.%I where company_id = %L', t, pg_temp.fixture_id('company')),
      '55000', 'owner cannot delete append-only ' || t);
    perform pg_temp.require(exists (
      select 1 from pg_trigger where tgrelid = format('public.%I', t)::regclass
        and not tgisinternal and tgenabled = 'O' and (tgtype & 32) = 32
    ), 'history has a truncation guard for ' || t);
  end loop;
end;
$$;
