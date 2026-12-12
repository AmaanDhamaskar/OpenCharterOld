create function pg_temp.require_demo(assertion boolean, message text)
returns void
language plpgsql
as $$
begin
  if assertion is distinct from true then
    raise exception 'Demo check failed: %', message;
  end if;
end;
$$;

-- These collision checks need an unused fixture namespace. They roll back each
-- synthetic row before the next check and never modify an existing tenant.
savepoint company_conflict;
do $$
begin
  if not exists (
    select 1 from public.companies where company_id = '83b21d6a-448e-443a-b7cc-11f17d586ed7'
  ) then
    insert into public.companies (id, name)
      values ('83b21d6a-448e-443a-b7cc-11f17d586ed7', 'Other fictional company');
    begin
      perform pg_temp.seed_lumen_labs();
      raise exception 'Demo seed adopted another company ID';
    exception when sqlstate 'OC901' then null;
    end;
  end if;
end;
$$;
rollback to company_conflict;

savepoint name_conflict;
do $$
begin
  if not exists (
    select 1 from public.companies where company_id = '83b21d6a-448e-443a-b7cc-11f17d586ed7'
  ) then
    insert into public.companies (name) values ('LUMEN LABS, INC.');
    begin
      perform pg_temp.seed_lumen_labs();
      raise exception 'Demo seed duplicated another company name';
    exception when sqlstate 'OC902' then null;
    end;
  end if;
end;
$$;
rollback to name_conflict;

savepoint email_conflict;
do $$
begin
  if not exists (
    select 1 from public.companies where company_id = '83b21d6a-448e-443a-b7cc-11f17d586ed7'
  ) then
    insert into auth.users (id, email) values (gen_random_uuid(), 'Existing@LUMEN-LABS.OPENCHARTER.TEST');
    begin
      perform pg_temp.seed_lumen_labs();
      raise exception 'Demo seed reused an occupied email namespace';
    exception when sqlstate 'OC903' then null;
    end;
  end if;
end;
$$;
rollback to email_conflict;

savepoint failed_seed;
do $$
declare
  demo_id constant uuid := '83b21d6a-448e-443a-b7cc-11f17d586ed7';
begin
  if not exists (select 1 from public.companies where company_id = demo_id) then
    alter table public.events add constraint test_reject_demo_events
      check (company_id <> '83b21d6a-448e-443a-b7cc-11f17d586ed7') not valid;
    begin
      perform pg_temp.seed_lumen_labs();
      raise exception 'Seed unexpectedly persisted after a late error';
    exception when check_violation then null;
    end;
    perform pg_temp.require_demo(
      not exists (select 1 from public.companies where company_id = demo_id)
        and not exists (
          select 1 from auth.users where split_part(email, '@', 2) = 'lumen-labs.opencharter.test'
        ),
      'a late failure rolls back tenant and Auth rows'
    );
  end if;
end;
$$;
rollback to failed_seed;

do $$ begin perform pg_temp.seed_lumen_labs(); end $$;

do $$
declare
  demo_id constant uuid := '83b21d6a-448e-443a-b7cc-11f17d586ed7';
  role_check record;
  demo_user uuid;
  visible_scopes text[];
  invitation_id uuid;
  audit_ids uuid[];
  second_audit_ids uuid[];
begin
  select array_agg(id order by id) into audit_ids from public.audit_log where company_id = demo_id;
  perform pg_temp.seed_lumen_labs();
  select array_agg(id order by id) into second_audit_ids from public.audit_log where company_id = demo_id;
  perform pg_temp.require_demo(audit_ids = second_audit_ids, 'rerunning does not write audit entries');

  perform pg_temp.require_demo(
    (select count(*) = 5 from public.memberships where company_id = demo_id),
    'exactly five member fixtures'
  );
  perform pg_temp.require_demo(
    not exists (select 1 from auth.users where lower(email) = 'guest@lumen-labs.opencharter.test'),
    'guest has no Auth account'
  );
  select id into strict invitation_id from public.invitations
  where company_id = demo_id and role = 'guest' and email = 'guest@lumen-labs.opencharter.test'
    and revoked_at is not null and accepted_at is null and expires_at > created_at
    and workspace_scopes = '{}';
  perform pg_temp.require_demo(
    (select count(*) = 1 from public.events where company_id = demo_id and kind = 'demo.guest_resource'
      and workspace_scope = 'fundraising' and payload ->> 'invitation_id' = invitation_id::text),
    'one scoped guest resource matches the revoked invitation'
  );
  perform pg_temp.require_demo(
    (select count(*) = 5 from public.audit_log
      join public.memberships on memberships.company_id = audit_log.company_id
        and memberships.id = audit_log.resource_id
      where audit_log.company_id = demo_id and resource_type = 'memberships'
        and action = 'insert' and audit_log.created_by is null),
    'membership grants use the tenancy audit trigger'
  );
  perform pg_temp.require_demo(
    (select count(*) = 1 from public.audit_log where company_id = demo_id
      and resource_type = 'invitations' and resource_id = invitation_id and action = 'insert'
      and details -> 'after' ->> 'revoked_at' is not null and created_by is null),
    'guest revocation is present in the audit trail'
  );

  for role_check in
    select * from (values
      ('admin', array['compliance', 'equity', 'fundraising', 'governance', 'legal', 'record'], true, true),
      ('member', array['legal', 'record'], false, false),
      ('counsel', array['equity', 'governance', 'legal'], true, false),
      ('finance', array['compliance', 'equity'], false, false),
      ('advisor', array['fundraising'], false, true)
    ) as expected(role, scopes, privileged, guest_resource)
  loop
    select users.id into strict demo_user
    from auth.users
    join auth.identities on identities.user_id = users.id and identities.provider = 'email'
    join public.memberships on memberships.user_id = users.id and memberships.company_id = demo_id
    where users.email = role_check.role || '@lumen-labs.opencharter.test'
      and users.role = 'authenticated' and users.email_confirmed_at is not null
      and nullif(users.encrypted_password, '') is null and memberships.role = role_check.role;

    perform set_config('request.jwt.claim.sub', demo_user::text, true);
    perform set_config('request.jwt.claims', '{}', true);
    set local role authenticated;
    select array_agg(workspace_scope order by workspace_scope) into visible_scopes
    from public.events where company_id = demo_id and kind = 'demo.workspace';

    perform pg_temp.require_demo(visible_scopes = role_check.scopes, role_check.role || ' workspace visibility');
    perform pg_temp.require_demo(
      (select count(*) = role_check.privileged::int
        from public.events where company_id = demo_id and kind = 'demo.privileged'),
      role_check.role || ' privileged event visibility'
    );
    perform pg_temp.require_demo(
      (select count(*) = role_check.guest_resource::int
        from public.events where company_id = demo_id and kind = 'demo.guest_resource'),
      role_check.role || ' guest resource visibility'
    );
    perform pg_temp.require_demo(
      (select count(*) = case when role_check.role = 'admin' then 5 else 1 end
        from public.memberships where company_id = demo_id),
      role_check.role || ' membership visibility'
    );
    reset role;
  end loop;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;
  begin
    perform id from public.events where company_id = demo_id and kind = 'demo.guest_resource';
    raise exception 'Anonymous access to the guest resource was not denied';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;

savepoint changed_fixture;
update public.companies set name = 'Fictional local edit'
where company_id = '83b21d6a-448e-443a-b7cc-11f17d586ed7';
delete from public.memberships
where company_id = '83b21d6a-448e-443a-b7cc-11f17d586ed7' and role = 'advisor';
do $$
begin
  perform pg_temp.seed_lumen_labs();
  perform pg_temp.require_demo(
    (select name = 'Fictional local edit'
      from public.companies where company_id = '83b21d6a-448e-443a-b7cc-11f17d586ed7'),
    'rerunning preserves local edits'
  );
  perform pg_temp.require_demo(
    not exists (select 1 from public.memberships
      where company_id = '83b21d6a-448e-443a-b7cc-11f17d586ed7' and role = 'advisor'),
    'rerunning does not restore a revoked membership'
  );
end;
$$;
rollback to changed_fixture;

-- Keep this completion marker after every assertion.
\echo opencharter_demo_checks_completed
