-- The DB runner wraps this file in a rollback-only transaction.
create function pg_temp.expect_workspace_grant_denial(
  company_id uuid, actor_id uuid, membership_id uuid, version timestamptz, label text
)
returns void language plpgsql as $$
begin
  perform public.read_equity_workspace_grant(company_id, actor_id, membership_id, version);
  raise exception 'Workspace grant lookup succeeded: %', label;
exception when insufficient_privilege then
  null;
end;
$$;

do $$
declare
  companies uuid[] := array(
    select id from (select gen_random_uuid() as id from generate_series(1, 3)) as fixture
    order by id
  );
  lower_company uuid := companies[1];
  home_company uuid := companies[2];
  higher_company uuid := companies[3];
  actor uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  guest uuid := gen_random_uuid();
  grant_id uuid := gen_random_uuid();
  replacement_id uuid := gen_random_uuid();
  outsider_grant uuid := gen_random_uuid();
  higher_grant uuid := gen_random_uuid();
  original_version timestamptz := '2026-12-01 12:34:56.123456+00';
  current_version timestamptz;
  actor_claims jsonb := jsonb_build_object('sub', actor, 'is_anonymous', false);
  bad_claims jsonb;
  role_fixture record;
  returned_grant jsonb;
  expected_grant jsonb;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id || '@example.test', now(), false
  from unnest(array[actor, outsider, guest]) as accounts(id);

  insert into public.companies (id, name)
  select id, 'Fictional grant test company' from unnest(companies) as workspaces(id);

  insert into public.memberships (id, company_id, user_id, role, updated_at)
  values (grant_id, home_company, actor, 'admin', original_version),
         (outsider_grant, home_company, outsider, 'member', original_version);

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim', '', true);
  perform set_config('request.jwt.claims', actor_claims::text, true);
  perform set_config('TimeZone', 'America/Los_Angeles', true);

  if has_function_privilege('anon', 'public.read_equity_workspace_grant(uuid,uuid,uuid,timestamptz)', 'execute')
    or has_function_privilege('service_role', 'public.read_equity_workspace_grant(uuid,uuid,uuid,timestamptz)', 'execute')
  then
    raise exception 'Workspace grant lookup is available outside the authenticated role';
  end if;

  set local role anon;
  perform pg_temp.expect_workspace_grant_denial(home_company, actor, grant_id, original_version, 'anon role');
  reset role;

  set local role service_role;
  perform pg_temp.expect_workspace_grant_denial(home_company, actor, grant_id, original_version, 'service role');
  reset role;

  expected_grant := jsonb_build_object(
    'company_id', home_company, 'user_id', actor, 'id', grant_id,
    'updated_at', '2026-12-01T12:34:56.123456+00:00',
    'role', 'admin', 'workspace_scopes', '[]'::jsonb
  );

  set local role authenticated;
  if public.read_equity_workspace_grant(home_company, actor, grant_id, original_version)
    is distinct from expected_grant then
    raise exception 'Workspace lookup returned the wrong exact grant or UTC version';
  end if;
  perform pg_temp.expect_workspace_grant_denial(
    home_company, actor, grant_id, original_version + interval '1 microsecond', 'version precision'
  );
  perform pg_temp.expect_workspace_grant_denial(
    home_company, actor, gen_random_uuid(), original_version, 'missing grant'
  );
  perform pg_temp.expect_workspace_grant_denial(
    home_company, outsider, outsider_grant, original_version, 'different expected caller'
  );
  perform pg_temp.expect_workspace_grant_denial(
    home_company, actor, outsider_grant, original_version, 'another user in the same company'
  );

  foreach bad_claims in array array[
    actor_claims - 'is_anonymous',
    actor_claims || '{"is_anonymous":true}'::jsonb,
    actor_claims || '{"is_anonymous":"false"}'::jsonb,
    actor_claims || '{"is_anonymous":null}'::jsonb,
    actor_claims - 'sub',
    actor_claims || '{"sub":"invalid"}'::jsonb,
    actor_claims || '{"sub":123}'::jsonb,
    '[]'::jsonb
  ] loop
    perform set_config('request.jwt.claims', bad_claims::text, true);
    perform pg_temp.expect_workspace_grant_denial(
      home_company, actor, grant_id, original_version, 'anonymous or malformed claims'
    );
  end loop;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', outsider, 'is_anonymous', false)::text, true);
  perform pg_temp.expect_workspace_grant_denial(home_company, actor, grant_id, original_version, 'foreign caller');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', guest, 'is_anonymous', false)::text, true);
  perform pg_temp.expect_workspace_grant_denial(home_company, guest, grant_id, original_version, 'guest without membership');
  perform set_config('request.jwt.claims', actor_claims::text, true);
  reset role;

  insert into public.memberships (id, company_id, user_id, role, updated_at)
  values (higher_grant, higher_company, actor, 'member', original_version);
  set local role authenticated;
  if public.read_equity_workspace_grant(home_company, actor, grant_id, original_version)
    is distinct from expected_grant then
    raise exception 'Higher company changed the selected grant';
  end if;
  perform pg_temp.expect_workspace_grant_denial(
    higher_company, actor, higher_grant, original_version, 'exact grant in a higher company'
  );
  reset role;

  insert into public.memberships (company_id, user_id, role) values (lower_company, actor, 'member');
  set local role authenticated;
  perform pg_temp.expect_workspace_grant_denial(
    home_company, actor, grant_id, original_version, 'intact original grant after adding a lower company'
  );
  reset role;
  delete from public.memberships where company_id = lower_company and user_id = actor;

  update auth.users set banned_until = now() - interval '1 hour' where id = actor;
  set local role authenticated;
  if public.read_equity_workspace_grant(home_company, actor, grant_id, original_version)
    is distinct from expected_grant then
    raise exception 'An expired ban prevented lookup of an unchanged grant';
  end if;
  reset role;

  update auth.users set banned_until = now() + interval '1 hour' where id = actor;
  set local role authenticated;
  perform pg_temp.expect_workspace_grant_denial(home_company, actor, grant_id, original_version, 'active ban');
  reset role;

  update auth.users set banned_until = null, deleted_at = now() where id = actor;
  set local role authenticated;
  perform pg_temp.expect_workspace_grant_denial(home_company, actor, grant_id, original_version, 'soft-deleted account');
  reset role;

  update auth.users set deleted_at = null, is_anonymous = true where id = actor;
  set local role authenticated;
  perform pg_temp.expect_workspace_grant_denial(home_company, actor, grant_id, original_version, 'anonymous Auth account');
  reset role;

  update auth.users set is_anonymous = false, email_confirmed_at = null where id = actor;
  set local role authenticated;
  perform pg_temp.expect_workspace_grant_denial(home_company, actor, grant_id, original_version, 'unverified Auth account');
  reset role;
  update auth.users set email_confirmed_at = now() where id = actor;

  update public.memberships set role = 'member', workspace_scopes = array['equity']
  where id = grant_id returning updated_at into current_version;
  set local role authenticated;
  perform pg_temp.expect_workspace_grant_denial(home_company, actor, grant_id, original_version, 'demoted grant');
  reset role;

  update public.memberships set workspace_scopes = workspace_scopes where id = grant_id;
  set local role authenticated;
  perform pg_temp.expect_workspace_grant_denial(
    home_company, actor, grant_id, current_version, 'changed version with the same role and scopes'
  );
  reset role;

  for role_fixture in
    select * from (values
      ('admin', array[]::text[]),
      ('member', array['equity', 'record']),
      ('counsel', array['legal', 'equity']),
      ('finance', array['equity']),
      ('advisor', array['fundraising'])
    ) as assignments(role, scopes)
  loop
    update public.memberships set role = role_fixture.role, workspace_scopes = role_fixture.scopes
    where id = grant_id returning updated_at into current_version;

    set local role authenticated;
    returned_grant := public.read_equity_workspace_grant(home_company, actor, grant_id, current_version);
    if returned_grant ->> 'role' is distinct from role_fixture.role
      or returned_grant -> 'workspace_scopes' is distinct from to_jsonb(role_fixture.scopes)
      or (returned_grant ->> 'updated_at')::timestamptz is distinct from current_version then
      raise exception 'Workspace grant did not preserve the current role, scopes and version';
    end if;
    reset role;
  end loop;

  -- A new grant with the same user, tenant and timestamp cannot satisfy the old grant ID.
  delete from public.memberships where id = grant_id;
  set local role authenticated;
  perform pg_temp.expect_workspace_grant_denial(home_company, actor, grant_id, current_version, 'revoked grant');
  reset role;
  insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
  values (replacement_id, home_company, actor, 'advisor', array['fundraising'], current_version);

  set local role authenticated;
  perform pg_temp.expect_workspace_grant_denial(home_company, actor, grant_id, current_version, 'replaced grant');
  returned_grant := public.read_equity_workspace_grant(home_company, actor, replacement_id, current_version);
  if returned_grant -> 'id' is distinct from to_jsonb(replacement_id) then
    raise exception 'Workspace grant lookup did not accept the current replacement';
  end if;
  reset role;

  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('TimeZone', 'UTC', true);
end;
$$;
