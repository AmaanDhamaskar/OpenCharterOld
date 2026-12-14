-- The DB runner wraps these fixtures and checks in a rollback-only transaction.
create temporary table access_test_marker (id uuid);
select set_config('opencharter.access_test', gen_random_uuid()::text, true);

create function pg_temp.access_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.access_test') || p_label)::uuid;
$$;

create function pg_temp.access_token(p_label text)
returns text language sql stable as $$
  select encode(sha256(convert_to(pg_temp.access_id(p_label)::text, 'UTF8')), 'hex');
$$;

create function pg_temp.access_hash(p_label text)
returns text language sql stable as $$
  select encode(sha256(convert_to(pg_temp.access_token(p_label), 'UTF8')), 'hex');
$$;

create function pg_temp.access_require(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.access_denied(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Failed: % (expected SQLSTATE %)', p_label, p_code;
exception when others then
  if sqlstate <> p_code then raise exception 'Failed: % (expected %, got %)', p_label, p_code, sqlstate; end if;
end;
$$;

insert into auth.users (id, email, email_confirmed_at)
select pg_temp.access_id(who), who || '-' || pg_temp.access_id(who)::text || '@example.test',
       case when who <> 'unverified' then now() end
from unnest(array[
  'admin', 'second-admin', 'member', 'counsel', 'finance', 'advisor', 'outsider',
  'foreign-admin', 'invitee', 'revoked', 'expired', 'unverified', 'stale', 'unapproved'
]) as people(who);

create function pg_temp.access_email(p_label text)
returns text language sql stable as $$
  select p_label || '-' || pg_temp.access_id(p_label)::text || '@example.test';
$$;

insert into public.companies (id, name)
values (pg_temp.access_id('company'), 'Fictional access test company'),
       (pg_temp.access_id('foreign'), 'Fictional other access company');
insert into public.memberships (id, company_id, user_id, role)
select pg_temp.access_id('membership-' || who), pg_temp.access_id('company'), pg_temp.access_id(who),
       case when who = 'second-admin' then 'admin' else who end
from unnest(array['admin', 'second-admin', 'member', 'counsel', 'finance', 'advisor']) as people(who);
insert into public.memberships (company_id, user_id, role)
values (pg_temp.access_id('foreign'), pg_temp.access_id('foreign-admin'), 'admin');

-- Old pending rows or fixture writes alone cannot confer access.
insert into public.invitations (company_id, email, role, token_hash, created_by)
values (pg_temp.access_id('company'), pg_temp.access_email('unapproved'), 'member',
        pg_temp.access_hash('unapproved'), pg_temp.access_id('admin'));

create function pg_temp.access_as(p_role text, p_subject text)
returns void language plpgsql as $$
begin
  execute format('set local role %I', p_role);
  perform set_config('request.jwt.claim.sub', coalesce(pg_temp.access_id(p_subject)::text, ''), true);
  perform set_config('request.jwt.claims', '{}', true);
end;
$$;

do $$
declare
  target uuid := pg_temp.access_id('company');
  foreign_company uuid := pg_temp.access_id('foreign');
  person text;
  actor uuid := pg_temp.access_id('admin');
  admin_membership uuid := pg_temp.access_id('membership-admin');
  second_membership uuid := pg_temp.access_id('membership-second-admin');
  membership_id uuid := pg_temp.access_id('membership-member');
  issued uuid;
  to_revoke uuid;
  to_expire uuid;
  before_change timestamptz;
  original_version timestamptz := (select updated_at from public.memberships where id = membership_id);
  invitee_membership uuid;
begin
  foreach person in array array['member', 'counsel', 'finance', 'advisor', 'outsider', 'foreign-admin', null] loop
    perform pg_temp.access_as('authenticated', person);
    perform pg_temp.access_require((select count(*) from public.list_company_membership_access(target)) = 0,
      'non-admin cannot list company member identities');
    perform pg_temp.access_denied(format('select public.issue_membership_invitation(%L,%L,%L,%L,%L,true)',
      target, pg_temp.access_email('invitee'), 'counsel', '{legal}', pg_temp.access_hash('invitee')), '42501', 'non-admin issue');
    perform pg_temp.access_denied(format('select public.revoke_membership_invitation(%L,%L,true)',
      target, target), '42501', 'non-admin invitation revoke');
    perform pg_temp.access_denied(format('select public.change_membership_access(%L,%L,%L,%L,%L,true)',
      target, membership_id, original_version, 'admin', '{}'), '42501', 'non-admin change');
    perform pg_temp.access_denied(format('select public.revoke_membership_access(%L,%L,%L,true)',
      target, membership_id, original_version), '42501', 'non-admin membership revoke');
  end loop;

  perform pg_temp.access_as('anon', null);
  perform pg_temp.access_denied(format('select public.accept_membership_invitation(%L)',
    pg_temp.access_token('invitee')), '42501', 'anonymous acceptance');
  perform pg_temp.access_denied(format('select public.issue_membership_invitation(%L,%L,%L,%L,%L,true)',
    target, pg_temp.access_email('invitee'), 'counsel', '{legal}', pg_temp.access_hash('invitee')), '42501', 'anonymous issue');
  perform pg_temp.access_denied(format('select public.list_company_membership_access(%L)', target), '42501', 'anonymous member identities');

  perform pg_temp.access_as('authenticated', 'admin');
  perform pg_temp.access_require((select count(*) from public.list_company_membership_access(target)) = 6,
    'admin lists own company member identities');
  perform pg_temp.access_require((select count(*) from public.list_company_membership_access(foreign_company)) = 0,
    'admin cannot list foreign member identities');
  perform pg_temp.access_denied(format('select public.issue_membership_invitation(%L,%L,%L,%L,%L,true)',
    foreign_company, pg_temp.access_email('invitee'), 'counsel', '{legal}', pg_temp.access_hash('invitee')), '42501', 'foreign company issue');
  perform pg_temp.access_denied(format('select public.issue_membership_invitation(%L,%L,%L,%L,%L,false)',
    target, pg_temp.access_email('invitee'), 'counsel', '{legal}', pg_temp.access_hash('invitee')), '42501', 'missing invite approval');
  perform pg_temp.access_denied(format('select public.issue_membership_invitation(%L,%L,%L,%L,%L,true)',
    target, pg_temp.access_email('invitee'), 'guest', '{}', pg_temp.access_hash('invitee')), '22023', 'guest has no membership');
  perform pg_temp.access_denied(format('select public.issue_membership_invitation(%L,%L,%L,%L,%L,true)',
    target, pg_temp.access_email('invitee'), 'advisor', '{legal}', pg_temp.access_hash('invitee')), '22023', 'role scope limits');

  issued := public.issue_membership_invitation(target, pg_temp.access_email('invitee'), 'counsel', '{legal}', pg_temp.access_hash('invitee'), true);
  to_revoke := public.issue_membership_invitation(target, pg_temp.access_email('revoked'), 'advisor', '{fundraising}', pg_temp.access_hash('revoked'), true);
  to_expire := public.issue_membership_invitation(target, pg_temp.access_email('expired'), 'member', '{record}', pg_temp.access_hash('expired'), true);
  perform public.issue_membership_invitation(target, pg_temp.access_email('unverified'), 'member', '{record}', pg_temp.access_hash('unverified'), true);
  perform pg_temp.access_denied(format('select public.issue_membership_invitation(%L,%L,%L,%L,%L,true)',
    target, pg_temp.access_email('invitee'), 'counsel', '{legal}', pg_temp.access_hash('duplicate')), '23505', 'duplicate pending invitation');
  perform pg_temp.access_denied(format('select public.revoke_membership_invitation(%L,%L,false)',
    target, to_revoke), '42501', 'missing invitation revoke approval');
  perform public.revoke_membership_invitation(target, to_revoke, true);

  execute 'reset role';
  update public.invitations set created_at = now() - interval '8 days', expires_at = now() - interval '1 day' where id = to_expire;

  perform pg_temp.access_as('anon', null);
  perform pg_temp.access_require(public.can_request_invitation_sign_in(pg_temp.access_token('invitee'), pg_temp.access_email('invitee')), 'pending invited email can request sign-in');
  perform pg_temp.access_require(not public.can_request_invitation_sign_in(pg_temp.access_token('invitee'), pg_temp.access_email('outsider')), 'wrong email cannot request sign-in');
  perform pg_temp.access_require(not public.can_request_invitation_sign_in(pg_temp.access_token('revoked'), pg_temp.access_email('revoked')), 'revoked invitation cannot request sign-in');
  perform pg_temp.access_require(not public.can_request_invitation_sign_in(pg_temp.access_token('expired'), pg_temp.access_email('expired')), 'expired invitation cannot request sign-in');
  perform pg_temp.access_require(not public.can_request_invitation_sign_in(pg_temp.access_token('unapproved'), pg_temp.access_email('unapproved')), 'unapproved invitation cannot request sign-in');

  perform pg_temp.access_as('authenticated', 'outsider');
  -- The database ignores a caller's stale or falsified email claim.
  perform set_config('request.jwt.claims', jsonb_build_object('email', pg_temp.access_email('invitee'))::text, true);
  perform pg_temp.access_denied(format('select public.accept_membership_invitation(%L)', pg_temp.access_token('invitee')), 'P0002', 'wrong verified email');
  foreach person in array array['revoked', 'expired', 'unverified', 'unapproved'] loop
    perform pg_temp.access_as('authenticated', person);
    perform pg_temp.access_denied(format('select public.accept_membership_invitation(%L)', pg_temp.access_token(person)), 'P0002', person || ' acceptance');
  end loop;

  perform pg_temp.access_as('authenticated', 'invitee');
  perform pg_temp.access_require(public.accept_membership_invitation(pg_temp.access_token('invitee')) = target, 'recipient accepts invitation');
  perform pg_temp.access_require((select role = 'counsel' and workspace_scopes = '{legal}'
    from public.memberships where company_id = target and user_id = auth.uid()), 'assigned role and scope persisted');
  select id into invitee_membership from public.memberships where company_id = target and user_id = auth.uid();
  perform pg_temp.access_denied(format('select public.accept_membership_invitation(%L)', pg_temp.access_token('invitee')), 'P0002', 'invitation replay');

  perform pg_temp.access_as('authenticated', 'second-admin');
  perform public.issue_membership_invitation(target, pg_temp.access_email('stale'), 'member', '{record}', pg_temp.access_hash('stale'), true);
  perform pg_temp.access_as('authenticated', 'admin');
  select updated_at into before_change from public.memberships where id = second_membership;
  perform public.change_membership_access(target, second_membership, before_change, 'member', '{record}', true);
  perform pg_temp.access_as('authenticated', 'stale');
  perform pg_temp.access_denied(format('select public.accept_membership_invitation(%L)', pg_temp.access_token('stale')), 'P0002', 'inviter authority removed before acceptance');

  perform pg_temp.access_as('authenticated', 'admin');
  select updated_at into before_change from public.memberships where id = admin_membership;
  perform pg_temp.access_denied(format('select public.revoke_membership_access(%L,%L,%L,true)',
    target, admin_membership, before_change), '23514', 'last admin removal');
  perform pg_temp.access_denied(format('select public.change_membership_access(%L,%L,%L,%L,%L,true)',
    target, admin_membership, before_change, 'member', '{record}'), '23514', 'last admin demotion');
  perform pg_temp.access_denied(format('select public.change_membership_access(%L,%L,%L,%L,%L,false)',
    target, membership_id, original_version, 'advisor', '{fundraising}'), '42501', 'missing membership change approval');
  perform public.change_membership_access(target, membership_id, original_version, 'advisor', '{fundraising}', true);
  perform pg_temp.access_denied(format('select public.revoke_membership_access(%L,%L,%L,false)',
    target, membership_id, (select updated_at from public.memberships where id = membership_id)), '42501', 'missing membership revoke approval');
  perform public.revoke_membership_access(target, membership_id, (select updated_at from public.memberships where id = membership_id), true);

  perform pg_temp.access_require((select count(*) from public.audit_log where company_id = target and resource_id = issued
    and action = 'invitation.issue.approved' and created_by = actor
    and details = '{"role":"counsel","workspace_scopes":["legal"]}') = 1, 'exact issue approval stored');
  perform pg_temp.access_require((select count(*) from public.audit_log where company_id = target and resource_id = issued
    and action = 'update' and created_by = pg_temp.access_id('invitee')
    and details #>> '{after,accepted_at}' is not null) = 1, 'invitation acceptance audited');
  perform pg_temp.access_require((select count(*) from public.audit_log where company_id = target and resource_id = invitee_membership
    and action = 'insert' and resource_type = 'memberships' and created_by = pg_temp.access_id('invitee')) = 1, 'new membership audited');
  perform pg_temp.access_require((select count(*) from public.audit_log where company_id = target and resource_id = to_revoke
    and action = 'invitation.revoke.approved' and created_by = actor) = 1, 'invitation revocation approval');
  perform pg_temp.access_require((select count(*) from public.audit_log where company_id = target and resource_id = membership_id
    and action = 'membership.change.approved' and created_by = actor) = 1, 'role change approval');
  perform pg_temp.access_require((select count(*) from public.audit_log where company_id = target and resource_id = membership_id
    and action = 'update' and created_by = actor and details #>> '{before,role}' = 'member'
    and details #>> '{after,role}' = 'advisor') = 1, 'role change audited');
  perform pg_temp.access_require((select count(*) from public.audit_log where company_id = target and resource_id = membership_id
    and action = 'delete' and created_by = actor) = 1, 'membership revocation audited');
  perform pg_temp.access_require(not exists (select 1 from public.audit_log where company_id = target and
    (position(pg_temp.access_token('invitee') in details::text) > 0 or position(pg_temp.access_hash('invitee') in details::text) > 0)), 'audit excludes invite bearer token and hash');
  perform pg_temp.access_require(not exists (select 1 from public.memberships where company_id = target and id = membership_id),
    'revoked membership removed');
  perform pg_temp.access_require(exists (select 1 from public.audit_log where company_id = target and resource_id = second_membership
    and created_by = actor and action = 'update'), 'demotion audited');
  execute 'reset role';
end;
$$;

do $$
declare
  target uuid := pg_temp.access_id('company');
  actor uuid := pg_temp.access_id('admin');
  original_id uuid;
  original_version timestamptz;
  changed_version timestamptz;
  restored_version timestamptz;
  replacement_id uuid;
  access_role text;
  person text;
begin
  perform pg_temp.access_require(
    (select relrowsecurity from pg_catalog.pg_class
      where oid = 'opencharter_private.used_membership_ids'::regclass)
    and (select count(*) = 4 and count(distinct cmd) = 4 and bool_and(roles = array['public'::name]
      and (cmd, coalesce(qual, ''), coalesce(with_check, '')) in (
        ('SELECT', 'false', ''),
        ('INSERT', '', 'false'),
        ('UPDATE', 'false', 'false'),
        ('DELETE', 'false', '')
      )) from pg_catalog.pg_policies
      where schemaname = 'opencharter_private' and tablename = 'used_membership_ids'),
    'registry RLS has four deny policies independently of table grants');

  for person, original_version in
    select 'outsider', statement_timestamp()
    union all select 'revoked', statement_timestamp() + interval '1 day'
  loop
    original_id := pg_temp.access_id(person || '-reinstatement-grant');
    set local role service_role;
    insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
    values (original_id, target, pg_temp.access_id(person), 'member', '{equity}', original_version);
    reset role;

    perform pg_temp.access_as('authenticated', 'admin');
    perform public.change_membership_access(target, original_id, original_version, 'member', '{}', true);
    select updated_at into strict changed_version from public.memberships where id = original_id;
    perform public.change_membership_access(target, original_id, changed_version, 'member', '{equity}', true);
    select updated_at into strict restored_version from public.memberships where id = original_id;
    perform pg_temp.access_require(changed_version = original_version + interval '1 microsecond'
      and restored_version = changed_version + interval '1 microsecond',
      'same or earlier statement timestamp advances each edit by a microsecond');
    perform pg_temp.access_denied(format('select public.revoke_membership_access(%L,%L,%L,true)',
      target, original_id, original_version), 'P0002', 'restored scope cannot reuse old access approval version');
    perform public.revoke_membership_access(target, original_id, restored_version, true);
    reset role;

    set local role service_role;
    perform pg_temp.access_denied(format(
      'insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
       values (%L,%L,%L,%L,%L,%L) on conflict (id) do nothing',
      original_id, target, pg_temp.access_id(person), 'member', '{equity}', original_version),
      '23505', 'service insert cannot recreate a revoked grant');
    perform pg_temp.access_denied(format(
      'insert into public.memberships (company_id, user_id, role, updated_at) values (%L,%L,%L,%L)',
      target, pg_temp.access_id(person), 'member', 'infinity'), '23514', 'nonfinite initial version');
    reset role;

    perform pg_temp.access_as('authenticated', 'admin');
    perform public.issue_membership_invitation(
      target, pg_temp.access_email(person), 'member', '{equity}', pg_temp.access_hash(person || '-reinstate'), true);
    perform pg_temp.access_as('authenticated', person);
    perform pg_temp.access_require(
      public.accept_membership_invitation(pg_temp.access_token(person || '-reinstate')) = target, 're-invite succeeds');
    select id into strict replacement_id from public.memberships where company_id = target and user_id = auth.uid();
    perform pg_temp.access_require(replacement_id <> original_id, 're-invite uses a new grant ID');
    reset role;

    perform pg_temp.access_require(
      (select count(*) = 2 from public.audit_log where company_id = target and resource_id = original_id
        and resource_type = 'memberships' and action = 'update' and created_by = actor)
      and (select count(*) = 1 from public.audit_log where company_id = target and resource_id = original_id
        and resource_type = 'memberships' and action = 'delete' and created_by = actor)
      and (select count(*) = 1 from public.audit_log where company_id = target and resource_id = original_id
        and resource_type = 'memberships' and action = 'insert')
      and (select count(*) = 1 from public.audit_log where company_id = target and resource_id = replacement_id
        and resource_type = 'memberships' and action = 'insert' and created_by = pg_temp.access_id(person))
      and exists (select 1 from opencharter_private.used_membership_ids where id = original_id and company_id = target)
      and exists (select 1 from opencharter_private.used_membership_ids where id = replacement_id and company_id = target),
      'access changes and new grant are audited and a failed restoration leaves no audit record');
  end loop;

  foreach person in array array[null, 'admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'outsider'] loop
    access_role := case when person is null then 'anon' else 'authenticated' end;
    perform pg_temp.access_as(access_role, person);
    perform pg_temp.access_denied('select id from opencharter_private.used_membership_ids', '42501', 'private ID select');
    perform pg_temp.access_denied('insert into opencharter_private.used_membership_ids values (null, null)',
      '42501', 'private ID insert');
    perform pg_temp.access_denied('update opencharter_private.used_membership_ids set company_id = null',
      '42501', 'private ID update');
    perform pg_temp.access_denied('delete from opencharter_private.used_membership_ids', '42501', 'private ID delete');
    reset role;
  end loop;

  set local role service_role;
  perform pg_temp.access_denied('select id from opencharter_private.used_membership_ids', '42501', 'service ID select');
  perform pg_temp.access_denied('insert into opencharter_private.used_membership_ids values (null, null)',
    '42501', 'service ID insert');
  perform pg_temp.access_denied('update opencharter_private.used_membership_ids set company_id = null',
    '42501', 'service ID update');
  perform pg_temp.access_denied('delete from opencharter_private.used_membership_ids', '42501', 'service ID delete');
  perform pg_temp.access_denied('truncate opencharter_private.used_membership_ids', '42501', 'service ID truncate');
  reset role;
  perform pg_temp.access_denied('delete from opencharter_private.used_membership_ids', '55000', 'owner ID delete');
  perform pg_temp.access_denied(format('update public.memberships set id = %L where id = %L', original_id, replacement_id),
    '23514', 'owner cannot overwrite immutable grant ID');
end;
$$;
