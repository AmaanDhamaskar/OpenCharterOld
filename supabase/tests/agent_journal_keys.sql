-- The isolated database runner rolls back this suite and its synthetic fixtures.
create function pg_temp.assert_journal_key(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Agent journal key assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_journal_key(p_statement text, p_code text, p_case text)
returns void language plpgsql as $$
begin
  execute p_statement;
  raise exception 'Agent journal key unexpectedly returned' using errcode = 'OC121';
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent journal key assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.journal_key_read_sql(
  p_grant public.memberships, p_task text, p_run uuid, p_claims jsonb
)
returns text language sql as $$
  select format('select * from public.resolve_agent_run_journal_key(%L,%L,%L,%L,''legal'',%L,%L,%L',
    p_grant.company_id, p_grant.user_id, p_grant.id, p_grant.updated_at, p_task, p_run, p_claims);
$$;

create temporary sequence journal_key_expiry_probe;

create function pg_temp.delay_journal_key_insert()
returns trigger language plpgsql as $$
declare
  cutoff text := current_setting('opencharter.test_journal_key_cutoff', true);
begin
  if cutoff is not null and cutoff <> '' then
    perform nextval('pg_temp.journal_key_expiry_probe');
    perform pg_sleep_until(cutoff::timestamptz + interval '10 milliseconds');
  end if;
  return new;
end;
$$;

create trigger journal_key_expiry_probe before insert on public.company_keys
for each row execute function pg_temp.delay_journal_key_insert();

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  empty_tenant uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  other_actor uuid := gen_random_uuid();
  original_session uuid := gen_random_uuid();
  later_session uuid := gen_random_uuid();
  other_session uuid := gen_random_uuid();
  home_grant public.memberships;
  away_grant public.memberships;
  empty_grant public.memberships;
  other_grant public.memberships;
  restored_grant public.memberships;
  home_run uuid;
  away_run uuid;
  empty_run uuid;
  sibling_run uuid;
  legacy_run uuid := gen_random_uuid();
  ownership_id uuid;
  fence uuid := gen_random_uuid();
  cutoff timestamptz;
  role_name text;
  denied_sql text;
  read_home text;
  read_away text;
  read_empty text;
  provision_home text;
  historical text;
  result record;
  candidate jsonb := jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
    'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  second_candidate jsonb := candidate || jsonb_build_object('nonce', repeat('B', 16));
  malformed jsonb;
  original_claims jsonb := jsonb_build_object(
    'role', 'authenticated', 'sub', actor, 'is_anonymous', false, 'session_id', original_session);
  later_claims jsonb := original_claims || jsonb_build_object('session_id', later_session);
  other_claims jsonb := original_claims || jsonb_build_object('sub', other_actor, 'session_id', other_session);
begin
  insert into public.companies (id, name) values (home, 'Fictional Journal Tenant'),
    (away, 'Fictional Vault Tenant'), (empty_tenant, 'Fictional Tenant With Missing Key');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false),
    (other_actor, other_actor::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id)
  values (original_session, actor), (later_session, actor), (other_session, other_actor);
  insert into public.memberships (company_id, user_id, role)
  values (home, actor, 'admin'), (away, actor, 'admin'), (empty_tenant, actor, 'admin'), (home, other_actor, 'admin');
  select m.* into strict home_grant from public.memberships as m where m.company_id = home and m.user_id = actor;
  select m.* into strict away_grant from public.memberships as m where m.company_id = away and m.user_id = actor;
  select m.* into strict empty_grant from public.memberships as m
  where m.company_id = empty_tenant and m.user_id = actor;
  select m.* into strict other_grant from public.memberships as m
  where m.company_id = home and m.user_id = other_actor;

  perform set_config('request.jwt.claims', original_claims::text, true);
  set local role authenticated;
  select r.run_id into strict home_run from public.create_agent_run(
    home, actor, home_grant.id, home_grant.updated_at, 'legal', 'vault_read', gen_random_uuid()) as r;
  select r.run_id into strict away_run from public.create_agent_run(
    away, actor, away_grant.id, away_grant.updated_at, 'legal', 'vault_read', gen_random_uuid()) as r;
  select r.run_id into strict empty_run from public.create_agent_run(
    empty_tenant, actor, empty_grant.id, empty_grant.updated_at, 'legal', 'vault_read', gen_random_uuid()) as r;
  select r.run_id into strict sibling_run from public.create_agent_run(
    empty_tenant, actor, empty_grant.id, empty_grant.updated_at, 'legal', 'vault_read', gen_random_uuid()) as r;
  reset role;

  insert into opencharter_private.agent_runs (company_id, id, actor_id, membership_id, membership_updated_at,
    workspace_scope, run_kind, task, request_id)
  values (home, legacy_run, actor, home_grant.id, home_grant.updated_at, 'legal', 'interactive',
    'vault_read', gen_random_uuid());
  read_home := pg_temp.journal_key_read_sql(home_grant, 'vault_read', home_run, original_claims);
  read_away := pg_temp.journal_key_read_sql(away_grant, 'vault_read', away_run, original_claims);
  read_empty := pg_temp.journal_key_read_sql(empty_grant, 'vault_read', empty_run, original_claims);
  historical := pg_temp.journal_key_read_sql(home_grant, 'vault_read', home_run, later_claims);

  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    perform pg_temp.assert_journal_key(not has_function_privilege(
      role_name, 'opencharter_private.resolve_agent_journal_key(uuid,uuid,jsonb)', 'execute'),
      'the shared resolver stays private');
    execute format('set local role %I', role_name);
    perform pg_temp.deny_journal_key('select wrapped_key from public.company_keys', '42501', role_name || ' direct read');
    perform pg_temp.deny_journal_key('insert into public.company_keys default values', '42501', role_name || ' direct insert');
    perform pg_temp.deny_journal_key('update public.company_keys set wrapped_key = null where false',
      '42501', role_name || ' direct update');
    perform pg_temp.deny_journal_key('delete from public.company_keys where false', '42501', role_name || ' direct delete');
    if role_name <> 'service_role' then
      perform pg_temp.deny_journal_key(read_home || ')', '42501', role_name || ' cannot resolve the interactive key');
    end if;
    reset role;
  end loop;

  set local role service_role;
  perform pg_temp.deny_journal_key(read_home || ')', 'P0002', 'missing key read');
  perform pg_temp.deny_journal_key(read_home || format(',null,null,%L)', candidate),
    '42501', 'current session without an invocation cannot initialize');
  ownership_id := (public.acquire_agent_invocation(home, home_run, fence, original_claims) ->> 'invocation_id')::uuid;
  provision_home := read_home || format(',%L,%L', ownership_id, fence);
  perform pg_temp.deny_journal_key(read_home || format(',%L,null,%L)', ownership_id, candidate),
    '22023', 'invocation ID and fence must be paired');
  perform pg_temp.deny_journal_key(read_home || format(',%L,%L,%L)', ownership_id, gen_random_uuid(), candidate),
    'P0002', 'wrong interactive fence');
  perform pg_temp.deny_journal_key(historical || format(',%L,%L,%L)', ownership_id, fence, candidate),
    'P0002', 'a newer live session cannot initialize an original invocation');

  foreach malformed in array array[
    'null'::jsonb, '{}'::jsonb, candidate || '{"masterKeyVersion":1.5}'::jsonb,
    candidate || '{"ciphertext":"AA"}'::jsonb, candidate || jsonb_build_object('tag', repeat('B', 22))
  ] loop
    perform pg_temp.deny_journal_key(provision_home || format(',%L)', malformed),
      '22023', 'malformed candidate');
  end loop;
  reset role;

  cutoff := clock_timestamp() + interval '2 seconds';
  update auth.sessions set not_after = cutoff where id = original_session;
  perform set_config('opencharter.test_journal_key_cutoff', cutoff::text, true);
  set local role service_role;
  perform pg_temp.deny_journal_key(provision_home || format(',%L)', candidate),
    '42501', 'session expires during initialization');
  reset role;
  perform set_config('opencharter.test_journal_key_cutoff', '', true);
  perform pg_temp.assert_journal_key((select is_called from pg_temp.journal_key_expiry_probe) and not exists (
    select 1 from public.company_keys as k where k.company_id = home
  ), 'expiry after insert begins leaves no key');
  update auth.sessions set not_after = null where id = original_session;

  set local role service_role;
  execute provision_home || format(',%L)', candidate) into strict result;
  perform pg_temp.assert_journal_key(to_jsonb(result) = jsonb_build_object(
    'company_id', home, 'run_id', home_run, 'wrapped_key', candidate), 'exact fresh key receipt');
  execute provision_home || format(',%L)', second_candidate) into strict result;
  perform pg_temp.assert_journal_key(result.wrapped_key = candidate, 'a competing candidate preserves the winner');
  perform pg_temp.assert_journal_key(public.ensure_vault_company_key(home, actor, 'legal', false, second_candidate)
    = candidate, 'Vault reuses the journal-created company key');
  perform pg_temp.assert_journal_key(public.ensure_vault_company_key(away, actor, 'legal', false, second_candidate)
    = second_candidate, 'Vault initializes the other company independently');
  execute read_away || ')' into strict result;
  perform pg_temp.assert_journal_key(result.company_id = away and result.run_id = away_run
    and result.wrapped_key = second_candidate, 'the journal reuses a Vault-created key');

  foreach denied_sql in array array[
    pg_temp.journal_key_read_sql(home_grant, 'vault_read', away_run, original_claims),
    pg_temp.journal_key_read_sql(away_grant, 'vault_read', home_run, original_claims),
    pg_temp.journal_key_read_sql(other_grant, 'vault_read', home_run, other_claims),
    pg_temp.journal_key_read_sql(home_grant, 'vault_read', legacy_run, original_claims),
    pg_temp.journal_key_read_sql(home_grant, 'compliance_close', home_run, original_claims)
  ] loop
    perform pg_temp.deny_journal_key(denied_sql || ')', '42501', 'inexact interactive binding or missing provenance');
  end loop;

  perform public.append_agent_run_event(empty_tenant, actor, empty_grant.id, empty_grant.updated_at,
    'legal', 'vault_read', sibling_run, original_claims, 1, gen_random_uuid(), 'input',
    '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","tag":"AAAAAAAAAAAAAAAAAAAAAA","ciphertext":"AA"}'::jsonb);
  ownership_id := (public.acquire_agent_invocation(empty_tenant, empty_run, fence, original_claims) ->> 'invocation_id')::uuid;
  perform pg_temp.deny_journal_key(read_empty || format(',%L,%L,%L)', ownership_id, fence, candidate),
    'P0002', 'encrypted history on another run prevents first provisioning');
  reset role;
  perform pg_temp.assert_journal_key(not exists (
    select 1 from public.company_keys as k where k.company_id = empty_tenant
  ), 'missing key stays missing when the company has encrypted history');

  update opencharter_private.agent_runs set status = 'succeeded' where company_id = home and id = home_run;
  set local role service_role;
  execute historical || ')' into strict result;
  perform pg_temp.assert_journal_key(result.wrapped_key = candidate, 'terminal history can use a later live session');
  perform pg_temp.deny_journal_key(historical || format(',null,null,%L)', second_candidate),
    '42501', 'terminal historical reads cannot initialize');
  perform pg_temp.deny_journal_key(provision_home || format(',%L)', second_candidate),
    'P0002', 'the terminal run cannot use old invocation ownership');
  reset role;

  update auth.sessions set not_after = clock_timestamp() - interval '1 second' where id = later_session;
  set local role service_role;
  perform pg_temp.deny_journal_key(historical || ')', '42501', 'expired historical session');
  reset role;
  update auth.sessions set not_after = null where id = later_session;

  update public.memberships set role = 'member', workspace_scopes = array['equity'] where id = home_grant.id;
  update public.memberships set role = home_grant.role, workspace_scopes = home_grant.workspace_scopes
  where id = home_grant.id returning * into strict restored_grant;
  perform pg_temp.assert_journal_key(restored_grant.updated_at > home_grant.updated_at, 'restored grant has a new version');
  set local role service_role;
  perform pg_temp.deny_journal_key(historical || ')', '42501', 'the original grant version is stale');
  perform pg_temp.deny_journal_key(pg_temp.journal_key_read_sql(restored_grant, 'vault_read', home_run, later_claims)
    || ')', '42501', 'a restored grant cannot open an older run');
  reset role;
end;
$$;
