-- This schema and all fixture rows exist only in the network-free test cluster.
create schema signing_member_race;

create function signing_member_race.fixture_id(p_case text, p_kind text)
returns uuid language sql immutable as $$
  select md5(p_case || ':' || p_kind)::uuid
$$;

create function signing_member_race.commitment(p_generation bigint, p_kind text)
returns bytea language sql immutable as $$
  select sha256(convert_to(p_generation::text || ':' || p_kind, 'UTF8'))
$$;

create function signing_member_race.record_profile(p_case text, p_generation bigint)
returns timestamptz language sql volatile as $$
  select opencharter_private.record_signing_auth_generation(
    signing_member_race.fixture_id(p_case, 'company'), p_generation,
    signing_member_race.commitment(p_generation, 'deployment'), 'v2.200.0',
    signing_member_race.commitment(p_generation, 'build'),
    signing_member_race.commitment(p_generation, 'policy'),
    signing_member_race.commitment(p_generation, 'issuer'),
    signing_member_race.commitment(p_generation, 'database'), false, false, false, false
  )
$$;

create function signing_member_race.check_member(
  p_case text, p_generation bigint, p_token_end timestamptz,
  p_deadline timestamptz, p_denial text
)
returns boolean language plpgsql volatile as $$
declare
  company uuid := signing_member_race.fixture_id(p_case, 'company');
  actor uuid := signing_member_race.fixture_id(p_case, 'user');
  session_id uuid := signing_member_race.fixture_id(p_case, 'session');
  observed record;
  failure_detail text;
  failure_hint text;
begin
  -- Use the actual helpers, in order, within one Read Committed transaction.
  -- T111 takes company, exact membership, Auth user and Auth session locks.
  perform opencharter_private.require_signing_auth_generation(
    company, p_generation, signing_member_race.commitment(p_generation, 'deployment'),
    'v2.200.0', signing_member_race.commitment(p_generation, 'build'),
    signing_member_race.commitment(p_generation, 'policy'),
    signing_member_race.commitment(p_generation, 'issuer'),
    signing_member_race.commitment(p_generation, 'database')
  );
  select * into strict observed from opencharter_private.require_signing_member_session(
    company, actor, session_id, p_token_end, null
  );
  return p_denial is null and
    (observed.user_id, observed.membership_id, observed.membership_updated_at, observed.valid_until)
      is not distinct from (actor, signing_member_race.fixture_id(p_case, 'grant'),
        '2026-01-01T00:00:00Z'::timestamptz, p_deadline);
exception when insufficient_privilege then
  get stacked diagnostics failure_detail = pg_exception_detail, failure_hint = pg_exception_hint;
  return p_denial is not null and sqlerrm = p_denial and failure_detail = '' and failure_hint = '';
end;
$$;

create function signing_member_race.sign_out(p_case text)
returns timestamptz language sql volatile as $$
  select opencharter_private.record_signing_member_session_revocation(
    signing_member_race.fixture_id(p_case, 'company'),
    signing_member_race.fixture_id(p_case, 'user'),
    signing_member_race.fixture_id(p_case, 'session'),
    signing_member_race.fixture_id(p_case, 'operation')
  )
$$;

create function signing_member_race.has_revocation(p_case text)
returns boolean language sql volatile as $$
  select exists (
    select 1 from opencharter_private.signing_member_session_revocations as r
    where r.company_id = signing_member_race.fixture_id(p_case, 'company')
      and r.user_id = signing_member_race.fixture_id(p_case, 'user')
      and r.session_id = signing_member_race.fixture_id(p_case, 'session')
      and r.operation_id = signing_member_race.fixture_id(p_case, 'operation')
      and isfinite(r.revoked_at)
  )
$$;

create function signing_member_race.generation_locked(p_case text)
returns boolean language plpgsql volatile as $$
begin
  perform 1 from opencharter_private.signing_auth_generations as g
  where g.company_id = signing_member_race.fixture_id(p_case, 'company') and g.generation = 1
  for no key update nowait;
  return false;
exception when lock_not_available then
  return true;
end;
$$;

create function signing_member_race.session_locked(p_case text, p_expect_shared boolean)
returns boolean language plpgsql volatile as $$
declare
  session_id uuid := signing_member_race.fixture_id(p_case, 'session');
begin
  if p_expect_shared then
    -- A shared lock must be compatible with a second reader.
    perform 1 from auth.sessions as s where s.id = session_id for share nowait;
    if not found then
      return false;
    end if;
  end if;
  begin
    if p_expect_shared then
      perform 1 from auth.sessions as s where s.id = session_id for no key update nowait;
    else
      perform 1 from auth.sessions as s where s.id = session_id for share nowait;
    end if;
    return false;
  exception when lock_not_available then
    return true;
  end;
end;
$$;

do $$
declare
  case_name text;
  company uuid;
  actor uuid;
begin
  foreach case_name in array array[
    'drain', 'disable', 'replacement', 'profile-rollback', 'member-first',
    'sign-out-first', 'sign-out-rollback', 'session-deadline',
    'token-deadline', 'account-ban', 'unrelated'
  ] loop
    company := signing_member_race.fixture_id(case_name, 'company');
    actor := signing_member_race.fixture_id(case_name, 'user');
    insert into auth.users (id) values (actor);
    insert into auth.sessions (id, user_id)
      values (signing_member_race.fixture_id(case_name, 'session'), actor);
    insert into public.companies (id, name) values (company, 'Fictional Member Race ' || case_name);
    insert into public.memberships (id, company_id, user_id, role, updated_at)
      values (signing_member_race.fixture_id(case_name, 'grant'), company, actor,
        'admin', '2026-01-01T00:00:00Z');
    perform signing_member_race.record_profile(case_name, 1);
  end loop;
end;
$$;
