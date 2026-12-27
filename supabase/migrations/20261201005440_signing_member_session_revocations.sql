-- This history remains addressable after Auth deletes a session or a user.
create table opencharter_private.signing_member_session_revocations (
  company_id uuid not null references public.companies (company_id),
  user_id uuid not null,
  session_id uuid not null,
  operation_id uuid not null unique,
  revoked_at timestamptz not null check (isfinite(revoked_at)),
  primary key (company_id, user_id, session_id)
);

alter table opencharter_private.signing_member_session_revocations enable row level security;
alter table opencharter_private.signing_member_session_revocations force row level security;
revoke all on opencharter_private.signing_member_session_revocations
  from public, anon, authenticated, service_role, authenticator;

create policy signing_member_session_revocations_read on opencharter_private.signing_member_session_revocations
  for select using (false);
create policy signing_member_session_revocations_create on opencharter_private.signing_member_session_revocations
  for insert with check (false);
create policy signing_member_session_revocations_change on opencharter_private.signing_member_session_revocations
  for update using (false) with check (false);
create policy signing_member_session_revocations_remove on opencharter_private.signing_member_session_revocations
  for delete using (false);

create trigger signing_member_session_revocations_keep_history
  before update or delete on opencharter_private.signing_member_session_revocations
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_member_session_revocations_keep_history_on_truncate
  before truncate on opencharter_private.signing_member_session_revocations
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_member_session_revocations
  enable always trigger signing_member_session_revocations_keep_history;
alter table opencharter_private.signing_member_session_revocations
  enable always trigger signing_member_session_revocations_keep_history_on_truncate;

-- The caller must already have verified the subject and session of the
-- sign-out request and obtained its workspace from trusted server state.
create function opencharter_private.record_signing_member_session_revocation(
  p_company_id uuid, p_user_id uuid, p_session_id uuid, p_operation_id uuid
)
returns timestamptz
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  recorded_at timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or num_nulls(p_company_id, p_user_id, p_session_id, p_operation_id) <> 0
  then
    raise insufficient_privilege;
  end if;

  perform 1 from public.companies as c where c.company_id = p_company_id for no key update of c;
  if not found then
    raise insufficient_privilege;
  end if;

  -- Look up the immutable operation in a fresh snapshot. The exact replay
  -- works after Auth deletion. A new operation must pass the insert guard.
  select r.revoked_at into recorded_at
  from opencharter_private.signing_member_session_revocations as r
  where r.company_id = p_company_id and r.user_id = p_user_id
    and r.session_id = p_session_id and r.operation_id = p_operation_id;
  if found then
    return recorded_at;
  end if;

  insert into opencharter_private.signing_member_session_revocations as r
    (company_id, user_id, session_id, operation_id)
  values (p_company_id, p_user_id, p_session_id, p_operation_id)
  returning r.revoked_at into recorded_at;
  return recorded_at;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing member revocation contention' using errcode = '40001';
  when others then
    raise exception 'Signing member revocation unavailable' using errcode = '42501';
end;
$$;

create function opencharter_private.prepare_signing_member_session_revocation()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  -- The before-insert trigger runs before RLS. An unqualified role must not
  -- get an Auth lookup through it, even with an accidental table grant.
  if not has_function_privilege(
    'opencharter_private.record_signing_member_session_revocation(uuid, uuid, uuid, uuid)', 'EXECUTE'
  ) then
    new.revoked_at := null;
    return new;
  end if;

  if current_setting('transaction_isolation') <> 'read committed'
    or num_nulls(new.company_id, new.user_id, new.session_id, new.operation_id) <> 0
    or new.revoked_at is not null
  then
    raise insufficient_privilege;
  end if;

  perform 1 from public.companies as c where c.company_id = new.company_id for no key update of c;
  if not found then
    raise insufficient_privilege;
  end if;
  -- Membership binds the workspace. Any current membership suffices for
  -- sign-out, even when its role or scopes no longer permit approval.
  perform 1 from public.memberships as m
  where m.company_id = new.company_id and m.user_id = new.user_id for share of m;
  if not found then
    raise insufficient_privilege;
  end if;
  perform 1 from auth.users as u
  where u.id = new.user_id and u.is_anonymous is false and u.deleted_at is null
  for share of u;
  if not found then
    raise insufficient_privilege;
  end if;
  -- Conflict with the eligible-session check on this exact Auth row.
  -- Revocation is permitted for a retained session even after its deadline.
  perform 1 from auth.sessions as s
  where s.id = new.session_id and s.user_id = new.user_id for no key update of s;
  if not found then
    raise insufficient_privilege;
  end if;

  new.revoked_at := clock_timestamp();
  return new;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing member revocation contention' using errcode = '40001';
  when others then
    raise exception 'Signing member revocation unavailable' using errcode = '42501';
end;
$$;

create trigger signing_member_session_revocations_prepare
  before insert on opencharter_private.signing_member_session_revocations
  for each row execute function opencharter_private.prepare_signing_member_session_revocation();
alter table opencharter_private.signing_member_session_revocations
  enable always trigger signing_member_session_revocations_prepare;

-- The caller must first hold the active T88 Auth profile generation and
-- verify that these inputs came from the same, non-anonymous bearer session.
create function opencharter_private.require_signing_member_session(
  p_company_id uuid, p_user_id uuid, p_session_id uuid, p_token_expires_at timestamptz,
  p_token_not_before timestamptz
)
returns table (user_id uuid, membership_id uuid, membership_updated_at timestamptz, valid_until timestamptz)
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
-- With deny-only policies, reject filtered reads instead of treating them as absence.
set row_security = off
as $$
declare
  locked_membership_id uuid;
  session_expires_at timestamptz;
  banned_until timestamptz;
  checked_at timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or num_nulls(p_company_id, p_user_id, p_session_id, p_token_expires_at) <> 0
    or not isfinite(p_token_expires_at)
    or (p_token_not_before is not null and not isfinite(p_token_not_before))
  then
    raise insufficient_privilege;
  end if;

  perform 1 from public.companies as c where c.company_id = p_company_id for no key update of c;
  if not found then
    raise insufficient_privilege;
  end if;
  select m.id into locked_membership_id from public.memberships as m
  where m.company_id = p_company_id and m.user_id = p_user_id for share of m;
  if not found then
    raise insufficient_privilege;
  end if;
  perform 1 from auth.users as u where u.id = p_user_id for share of u;
  if not found then
    raise insufficient_privilege;
  end if;
  perform 1 from auth.sessions as s where s.id = p_session_id and s.user_id = p_user_id for share of s;
  if not found then
    raise insufficient_privilege;
  end if;

  -- Recheck the exact membership, locked account and session, and any
  -- revocation using a fresh statement after all lock waits.
  select s.user_id, m.id, m.updated_at, s.not_after, u.banned_until
    into user_id, membership_id, membership_updated_at, session_expires_at, banned_until
  from auth.sessions as s
  join auth.users as u on u.id = s.user_id
  join public.memberships as m on m.user_id = u.id
  where m.company_id = p_company_id and m.id = locked_membership_id
    and s.id = p_session_id and s.user_id = p_user_id
    and u.is_anonymous is false and u.deleted_at is null
    and not exists (
      select 1 from opencharter_private.signing_member_session_revocations as r
      where r.company_id = p_company_id and r.user_id = s.user_id and r.session_id = s.id
    );
  if not found then
    raise insufficient_privilege;
  end if;

  checked_at := clock_timestamp();
  valid_until := least(p_token_expires_at, session_expires_at);
  if (session_expires_at is not null and not isfinite(session_expires_at))
    or (banned_until is not null and (not isfinite(banned_until) or banned_until > checked_at))
    or p_token_not_before > checked_at
    or checked_at >= valid_until
  then
    raise insufficient_privilege;
  end if;
  return next;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing member session contention' using errcode = '40001';
  when others then
    raise exception 'Signing member session unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.record_signing_member_session_revocation(uuid, uuid, uuid, uuid),
  opencharter_private.prepare_signing_member_session_revocation(),
  opencharter_private.require_signing_member_session(uuid, uuid, uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role, authenticator;
