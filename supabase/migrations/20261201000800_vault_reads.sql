-- Vault access records use the tenant admin audit policy. The worker cannot
-- enumerate those records or insert them outside the authorized read RPC.
revoke select, insert on public.audit_log from service_role;

create function opencharter_private.vault_scope_visible(
  p_role text, p_workspace_scopes text[], p_document_scope text, p_privileged boolean
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (
    (p_role = 'admin' and p_document_scope = any (opencharter_private.allowed_workspace_scopes(p_role)))
    or p_document_scope = any (p_workspace_scopes)
  ) and p_privileged is not null and (
    not p_privileged or (p_document_scope = 'legal' and p_role in ('admin', 'counsel'))
  );
$$;

revoke all on function opencharter_private.vault_scope_visible(text, text[], text, boolean)
from public, anon, authenticated, service_role;

create or replace function opencharter_private.can_access_document_scope(
  p_company_id uuid, p_workspace_scope text, p_privileged boolean
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships as m
    where m.company_id = p_company_id and m.user_id = (select auth.uid())
      and opencharter_private.vault_scope_visible(m.role, m.workspace_scopes, p_workspace_scope, p_privileged)
  );
$$;

create function public.read_vault_document_version(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_version_id uuid, p_purpose text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  membership public.memberships;
  result jsonb;
  accessed_at timestamptz;
begin
  if p_company_id is null or p_actor_id is null or p_document_id is null or p_version_id is null then
    raise exception 'Company, actor, document and version are required' using errcode = '22023';
  end if;
  if p_purpose is null or p_purpose not in ('download', 'view') then
    raise exception 'Invalid vault read purpose' using errcode = '22023';
  end if;

  membership := opencharter_private.lock_vault_actor(p_company_id, p_actor_id);

  -- Apply visibility before taking a document lock or reading any envelope.
  perform 1 from public.documents as d
  where d.company_id = p_company_id and d.id = p_document_id
    and opencharter_private.vault_scope_visible(membership.role, membership.workspace_scopes, d.workspace_scope, d.privileged)
  for key share;
  if not found then
    raise exception 'Document version unavailable' using errcode = 'P0002';
  end if;

  select opencharter_private.vault_version_receipt(v) || jsonb_build_object(
    'content_sha256', v.content_sha256, 'encrypted_payload', v.encrypted_payload, 'wrapped_key', k.wrapped_key
  ) into result
  from public.document_versions as v
  join public.company_keys as k on k.company_id = v.company_id
  where v.company_id = p_company_id and v.document_id = p_document_id and v.id = p_version_id;
  if not found then
    raise exception 'Document version unavailable' using errcode = 'P0002';
  end if;

  accessed_at := clock_timestamp();
  insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_at, updated_at, created_by)
  values (p_company_id, 'vault.document.read', 'document', p_document_id,
    jsonb_build_object('document_version_id', p_version_id, 'purpose', p_purpose), accessed_at, accessed_at, p_actor_id);
  if not found then
    raise exception 'Vault access audit unavailable';
  end if;

  return result;
end;
$$;

revoke all on function public.read_vault_document_version(uuid, uuid, uuid, uuid, text)
from public, anon, authenticated, service_role;
grant execute on function public.read_vault_document_version(uuid, uuid, uuid, uuid, text) to service_role;
