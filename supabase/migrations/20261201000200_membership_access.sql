-- User-initiated access changes record approval and execute in the same transaction.
-- Agent proposals and their separate approval lifecycle belong to the agent milestone.
create function opencharter_private.lock_membership_admin(p_company_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not opencharter_private.has_role(p_company_id, array['admin']) then
    raise exception 'Company admin required' using errcode = '42501';
  end if;

  -- Every access mutation takes this lock first to serialize with demotions and revocations.
  perform 1 from public.companies where company_id = p_company_id for update;
  if not opencharter_private.has_role(p_company_id, array['admin']) then
    raise exception 'Company admin required' using errcode = '42501';
  end if;
  return actor;
end;
$$;

create function opencharter_private.record_access_approval(
  p_company_id uuid, p_action text, p_resource_type text, p_resource_id uuid,
  p_details jsonb, p_approved boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  approval_id uuid;
begin
  if p_approved is distinct from true or actor is null
    or not opencharter_private.has_role(p_company_id, array['admin'])
  then
    raise exception 'Explicit company admin approval required' using errcode = '42501';
  end if;
  insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_by)
  values (p_company_id, p_action, p_resource_type, p_resource_id, p_details, actor)
  returning id into approval_id;
  return approval_id;
end;
$$;

create function opencharter_private.has_access_approval(
  p_company_id uuid, p_action text, p_resource_type text, p_resource_id uuid,
  p_details jsonb, p_approver uuid, p_approval_id uuid default null
)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.audit_log as a
    join public.memberships as m on m.company_id = a.company_id and m.user_id = a.created_by
    where a.company_id = p_company_id and a.action = p_action
      and a.resource_type = p_resource_type and a.resource_id = p_resource_id
      and a.details = p_details and a.created_by = p_approver and m.role = 'admin'
      and (p_approval_id is null or a.id = p_approval_id)
  );
$$;

create function opencharter_private.approve_access_change(
  p_company_id uuid, p_action text, p_resource_type text, p_resource_id uuid,
  p_details jsonb, p_approved boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  approval_id uuid;
begin
  approval_id := opencharter_private.record_access_approval(
    p_company_id, p_action, p_resource_type, p_resource_id, p_details, p_approved
  );
  if not opencharter_private.has_access_approval(
    p_company_id, p_action, p_resource_type, p_resource_id, p_details, auth.uid(), approval_id
  ) then
    raise exception 'Current company admin approval required' using errcode = '42501';
  end if;
end;
$$;

create function opencharter_private.validate_membership_assignment(p_role text, p_workspace_scopes text[])
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_role is null or p_role not in ('admin', 'member', 'counsel', 'finance', 'advisor')
    or p_workspace_scopes is null
    or not opencharter_private.valid_workspace_scopes(p_role, p_workspace_scopes)
  then
    raise exception 'Invalid role or workspace scopes' using errcode = '22023';
  end if;
end;
$$;

create function public.issue_membership_invitation(
  p_company_id uuid, p_email text, p_role text, p_workspace_scopes text[],
  p_token_hash text, p_approved boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := opencharter_private.lock_membership_admin(p_company_id);
  invitation_id uuid := gen_random_uuid();
  recipient text := lower(btrim(p_email));
  approval_details jsonb := jsonb_build_object('role', p_role, 'workspace_scopes', p_workspace_scopes);
begin
  perform opencharter_private.validate_membership_assignment(p_role, p_workspace_scopes);
  if recipient is null or length(recipient) > 254 or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+$'
    or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
  then
    raise exception 'Invalid invitation' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.memberships as m join auth.users as u on u.id = m.user_id
    where m.company_id = p_company_id and lower(u.email) = recipient
  ) then
    raise exception 'Recipient already has a company membership' using errcode = '23505';
  end if;
  if exists (
    select 1 from public.invitations
    where company_id = p_company_id and email = recipient and accepted_at is null
      and revoked_at is null and expires_at > clock_timestamp()
  ) then
    raise exception 'Recipient already has a pending company invitation' using errcode = '23505';
  end if;

  perform opencharter_private.approve_access_change(
    p_company_id, 'invitation.issue.approved', 'invitations', invitation_id, approval_details, p_approved
  );
  insert into public.invitations (id, company_id, email, role, workspace_scopes, token_hash, created_by)
  values (invitation_id, p_company_id, recipient, p_role, p_workspace_scopes, p_token_hash, actor);
  return invitation_id;
end;
$$;

create function public.revoke_membership_invitation(p_company_id uuid, p_invitation_id uuid, p_approved boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform opencharter_private.lock_membership_admin(p_company_id);
  perform 1 from public.invitations
    where company_id = p_company_id and id = p_invitation_id
      and accepted_at is null and revoked_at is null for update;
  if not found then
    raise exception 'Invitation unavailable' using errcode = 'P0002';
  end if;

  perform opencharter_private.approve_access_change(
    p_company_id, 'invitation.revoke.approved', 'invitations', p_invitation_id, '{}', p_approved
  );
  update public.invitations set revoked_at = clock_timestamp()
  where company_id = p_company_id and id = p_invitation_id;
end;
$$;

create function opencharter_private.current_membership_for_change(
  p_company_id uuid, p_membership_id uuid, p_expected_updated_at timestamptz,
  p_next_role text
)
returns public.memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  membership public.memberships;
begin
  perform opencharter_private.lock_membership_admin(p_company_id);
  select * into membership from public.memberships
  where company_id = p_company_id and id = p_membership_id for update;
  if not found or membership.updated_at is distinct from p_expected_updated_at then
    raise exception 'Membership unavailable or changed' using errcode = 'P0002';
  end if;
  if membership.role = 'admin' and p_next_role is distinct from 'admin' and not exists (
    select 1 from public.memberships
    where company_id = p_company_id and role = 'admin' and id <> p_membership_id
  ) then
    raise exception 'Company must retain an admin' using errcode = '23514';
  end if;
  return membership;
end;
$$;

create function public.change_membership_access(
  p_company_id uuid, p_membership_id uuid, p_expected_updated_at timestamptz,
  p_role text, p_workspace_scopes text[], p_approved boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  membership public.memberships;
  approval_details jsonb := jsonb_build_object('role', p_role, 'workspace_scopes', p_workspace_scopes);
begin
  membership := opencharter_private.current_membership_for_change(
    p_company_id, p_membership_id, p_expected_updated_at, p_role
  );
  perform opencharter_private.validate_membership_assignment(p_role, p_workspace_scopes);
  if (membership.role, membership.workspace_scopes) = (p_role, p_workspace_scopes) then
    return;
  end if;

  perform opencharter_private.approve_access_change(
    p_company_id, 'membership.change.approved', 'memberships', p_membership_id, approval_details, p_approved
  );
  update public.memberships set role = p_role, workspace_scopes = p_workspace_scopes
  where company_id = p_company_id and id = p_membership_id;
end;
$$;

create function public.revoke_membership_access(
  p_company_id uuid, p_membership_id uuid, p_expected_updated_at timestamptz, p_approved boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform opencharter_private.current_membership_for_change(
    p_company_id, p_membership_id, p_expected_updated_at, null
  );
  perform opencharter_private.approve_access_change(
    p_company_id, 'membership.revoke.approved', 'memberships', p_membership_id, '{}', p_approved
  );
  delete from public.memberships where company_id = p_company_id and id = p_membership_id;
end;
$$;

-- This lookup only allows an email that already has a matching pending bearer invitation
-- to request a Supabase account from the sign-in form. It returns no company or user data.
create function public.can_request_invitation_sign_in(p_token text, p_email text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select coalesce(p_token ~ '^[0-9a-f]{64}$', false) and exists (
    select 1 from public.invitations as i
    where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
      and i.email = lower(btrim(p_email)) and i.role <> 'guest'
      and i.accepted_at is null and i.revoked_at is null and i.expires_at > clock_timestamp()
      and opencharter_private.has_access_approval(
        i.company_id, 'invitation.issue.approved', 'invitations', i.id,
        jsonb_build_object('role', i.role, 'workspace_scopes', i.workspace_scopes), i.created_by
      )
  );
$$;

create function public.accept_membership_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  invitation public.invitations;
  token_digest text;
  target_company uuid;
  accepted_time timestamptz;
begin
  if actor is null then
    raise exception 'Sign-in required' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invitation unavailable' using errcode = 'P0002';
  end if;
  token_digest := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  select company_id into target_company from public.invitations where token_hash = token_digest;
  if not found then
    raise exception 'Invitation unavailable' using errcode = 'P0002';
  end if;

  perform 1 from public.companies where company_id = target_company for update;
  select * into invitation from public.invitations
    where company_id = target_company and token_hash = token_digest for update;
  accepted_time := clock_timestamp();
  if not found or invitation.role = 'guest' or invitation.accepted_at is not null
    or invitation.revoked_at is not null or invitation.expires_at <= accepted_time
    or not exists (
      select 1 from auth.users
      where id = actor and email_confirmed_at is not null and lower(email) = invitation.email
    ) or not opencharter_private.has_access_approval(
      target_company, 'invitation.issue.approved', 'invitations', invitation.id,
      jsonb_build_object('role', invitation.role, 'workspace_scopes', invitation.workspace_scopes),
      invitation.created_by
    )
  then
    raise exception 'Invitation unavailable' using errcode = 'P0002';
  end if;

  insert into public.memberships (company_id, user_id, role, workspace_scopes)
  values (target_company, actor, invitation.role, invitation.workspace_scopes);
  update public.invitations set accepted_at = accepted_time
    where company_id = target_company and id = invitation.id;
  return target_company;
end;
$$;

-- Auth identities are otherwise private, including from direct tenant queries.
create function public.list_company_membership_access(p_company_id uuid)
returns table (
  id uuid, user_id uuid, email text, role text, workspace_scopes text[], updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.user_id, u.email::text, m.role, m.workspace_scopes, m.updated_at
  from public.memberships as m join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id
    and opencharter_private.has_role(p_company_id, array['admin'])
  order by u.email, m.id;
$$;

revoke all on function
  public.list_company_membership_access(uuid),
  opencharter_private.lock_membership_admin(uuid),
  opencharter_private.record_access_approval(uuid, text, text, uuid, jsonb, boolean),
  opencharter_private.has_access_approval(uuid, text, text, uuid, jsonb, uuid, uuid),
  opencharter_private.approve_access_change(uuid, text, text, uuid, jsonb, boolean),
  opencharter_private.validate_membership_assignment(text, text[]),
  opencharter_private.current_membership_for_change(uuid, uuid, timestamptz, text),
  public.issue_membership_invitation(uuid, text, text, text[], text, boolean),
  public.revoke_membership_invitation(uuid, uuid, boolean),
  public.change_membership_access(uuid, uuid, timestamptz, text, text[], boolean),
  public.revoke_membership_access(uuid, uuid, timestamptz, boolean),
  public.can_request_invitation_sign_in(text, text),
  public.accept_membership_invitation(text)
from public, anon, authenticated, service_role;
grant execute on function
  public.list_company_membership_access(uuid),
  public.issue_membership_invitation(uuid, text, text, text[], text, boolean),
  public.revoke_membership_invitation(uuid, uuid, boolean),
  public.change_membership_access(uuid, uuid, timestamptz, text, text[], boolean),
  public.revoke_membership_access(uuid, uuid, timestamptz, boolean),
  public.accept_membership_invitation(text)
to authenticated;
grant execute on function public.can_request_invitation_sign_in(text, text) to anon, authenticated;
