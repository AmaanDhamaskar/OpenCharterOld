-- The service role bypasses RLS. It uses scoped RPCs instead of the vault tables.
revoke all on public.company_keys, public.documents, public.document_versions from service_role;
revoke update (wrapped_key) on public.company_keys from service_role;
revoke update (title, folder) on public.documents from service_role;

create or replace function opencharter_private.enforce_document_privilege()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.company_id, new.workspace_scope, new.privileged)
    is distinct from (old.company_id, old.workspace_scope, old.privileged) then
    raise exception 'Document access scope is immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

create function opencharter_private.lock_vault_actor(p_company_id uuid, p_actor_id uuid)
returns public.memberships
language plpgsql
set search_path = ''
as $$
declare
  membership public.memberships;
begin
  -- The worker verifies the actor's session. Serialize with M0 access changes in
  -- company-then-membership order, including when a stale snapshot waits on a change.
  perform 1 from public.companies where company_id = p_company_id for key share;
  select * into membership from public.memberships
  where company_id = p_company_id and user_id = p_actor_id for share;
  if not found then
    raise exception 'Vault workspace access required' using errcode = '42501';
  end if;
  return membership;
end;
$$;

create function opencharter_private.require_vault_write_scope(
  p_membership public.memberships, p_scope text, p_privileged boolean
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_scope is null or p_scope <> all (opencharter_private.allowed_workspace_scopes('admin'))
    or p_privileged is null or (p_privileged and p_scope <> 'legal') then
    raise exception 'Invalid document access scope' using errcode = '22023';
  end if;
  if (p_membership.role <> 'admin' and p_scope <> all (p_membership.workspace_scopes))
    or (p_scope = 'equity' and p_membership.role in ('counsel', 'finance'))
    or (p_privileged and p_membership.role not in ('admin', 'counsel')) then
    raise exception 'Vault workspace access required' using errcode = '42501';
  end if;
end;
$$;

create function public.ensure_vault_company_key(
  p_company_id uuid, p_actor_id uuid, p_workspace_scope text, p_privileged boolean, p_wrapped_key jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  membership public.memberships := opencharter_private.lock_vault_actor(p_company_id, p_actor_id);
  stored_key jsonb;
begin
  perform opencharter_private.require_vault_write_scope(membership, p_workspace_scope, p_privileged);
  if p_wrapped_key is null then
    raise exception 'A wrapped company key candidate is required' using errcode = '22023';
  end if;

  -- A losing insert waits on the unique index. Read the winner in a separate
  -- statement with a fresh READ COMMITTED snapshot. Never update the winning key.
  insert into public.company_keys (company_id, wrapped_key, created_by)
    values (p_company_id, p_wrapped_key, p_actor_id)
    on conflict (company_id) do nothing
    returning wrapped_key into stored_key;
  if not found then
    select wrapped_key into strict stored_key from public.company_keys where company_id = p_company_id;
  end if;
  return stored_key;
exception when check_violation then
  raise exception 'Invalid wrapped company key' using errcode = '22023';
end;
$$;

create function opencharter_private.vault_version_receipt(p_version public.document_versions)
returns jsonb
language sql
stable
set search_path = ''
set timezone = 'UTC'
as $$
  select jsonb_build_object(
    'company_id', (p_version).company_id,
    'document_id', (p_version).document_id,
    'document_version_id', (p_version).id,
    'version_number', (p_version).version_number,
    'media_type', (p_version).media_type,
    'size_bytes', (p_version).size_bytes,
    'created_at', (p_version).created_at,
    'created_by', (p_version).created_by
  );
$$;

create function opencharter_private.persist_vault_version(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_version_id uuid, p_version_number integer,
  p_media_type text, p_size_bytes integer, p_content_sha256 text, p_encrypted_payload jsonb,
  p_created_at timestamptz
)
returns public.document_versions
language plpgsql
set search_path = ''
as $$
declare
  version public.document_versions;
begin
  insert into public.document_versions (
    id, company_id, document_id, version_number, media_type, size_bytes, content_sha256,
    encrypted_payload, created_at, updated_at, created_by
  ) values (
    p_version_id, p_company_id, p_document_id, p_version_number, p_media_type, p_size_bytes,
    p_content_sha256, p_encrypted_payload, p_created_at, p_created_at, p_actor_id
  ) returning * into version;
  return version;
exception
  when check_violation or not_null_violation then
    raise exception 'Invalid document version metadata or envelope' using errcode = '22023';
  when foreign_key_violation then
    raise exception 'Document storage unavailable' using errcode = 'P0002';
  when unique_violation then
    raise exception 'Document version conflict' using errcode = '23505';
end;
$$;

create function opencharter_private.append_vault_document_event(
  p_document public.documents, p_previous_version public.document_versions, p_version public.document_versions
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  metadata jsonb := jsonb_build_object(
    'title', p_document.title, 'folder', p_document.folder,
    'workspace_scope', p_document.workspace_scope, 'privileged', p_document.privileged
  );
begin
  insert into public.events (
    company_id, kind, workspace_scope, privileged, payload, created_at, updated_at, created_by
  ) values (
    p_document.company_id,
    case when p_previous_version.id is null then 'vault.document.created' else 'vault.document.version_appended' end,
    p_document.workspace_scope, p_document.privileged,
    jsonb_build_object(
      'record_type', 'document',
      'record_id', p_document.id,
      'source', jsonb_build_object('document_id', p_document.id, 'document_version_id', p_version.id),
      'before', case when p_previous_version.id is not null then
        metadata || jsonb_build_object('latest_version', opencharter_private.vault_version_receipt(p_previous_version))
      end,
      'after', metadata || jsonb_build_object('latest_version', opencharter_private.vault_version_receipt(p_version))
    ),
    p_version.created_at, p_version.created_at, p_version.created_by
  );
end;
$$;

create index events_vault_document_created_idx
  on public.events (company_id, (payload ->> 'record_id'))
  where kind = 'vault.document.created';

create function public.create_vault_document(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_version_id uuid, p_title text, p_folder text,
  p_workspace_scope text, p_privileged boolean, p_media_type text, p_size_bytes integer,
  p_content_sha256 text, p_encrypted_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  membership public.memberships := opencharter_private.lock_vault_actor(p_company_id, p_actor_id);
  document public.documents;
  version public.document_versions;
  created_at timestamptz := clock_timestamp();
begin
  perform opencharter_private.require_vault_write_scope(membership, p_workspace_scope, p_privileged);
  begin
    insert into public.documents (
      id, company_id, title, folder, workspace_scope, privileged, created_at, updated_at, created_by
    ) values (
      p_document_id, p_company_id, p_title, p_folder, p_workspace_scope, p_privileged, created_at, created_at, p_actor_id
    ) on conflict do nothing
    returning * into document;
  exception when check_violation or not_null_violation then
    raise exception 'Invalid document metadata' using errcode = '22023';
  end;

  if found then
    version := opencharter_private.persist_vault_version(
      p_company_id, p_actor_id, p_document_id, p_version_id, 1, p_media_type, p_size_bytes,
      p_content_sha256, p_encrypted_payload, created_at
    );
    perform opencharter_private.append_vault_document_event(document, null, version);
  else
    -- Replay only the original request. The creation snapshot stays stable after catalog edits.
    select * into version from public.document_versions
    where company_id = p_company_id and document_id = p_document_id and id = p_version_id and version_number = 1;
    if not found or (version.created_by, version.media_type, version.size_bytes, version.content_sha256)
      is distinct from (p_actor_id, p_media_type, p_size_bytes, p_content_sha256)
      or not exists (
        select 1 from public.events
        where company_id = p_company_id and kind = 'vault.document.created'
          and workspace_scope = p_workspace_scope and privileged = p_privileged and created_by = p_actor_id
          and payload ->> 'record_id' = p_document_id::text
          and payload #>> '{source,document_version_id}' = p_version_id::text
          and payload #>> '{after,title}' = p_title and payload #>> '{after,folder}' = p_folder
      ) then
      raise exception 'Document creation conflict' using errcode = '23505';
    end if;
  end if;
  return opencharter_private.vault_version_receipt(version);
end;
$$;

create function public.append_vault_document_version(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_version_id uuid, p_expected_version_id uuid,
  p_media_type text, p_size_bytes integer, p_content_sha256 text, p_encrypted_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  membership public.memberships := opencharter_private.lock_vault_actor(p_company_id, p_actor_id);
  document_scope text;
  document_privileged boolean;
  document public.documents;
  previous_version public.document_versions;
  version public.document_versions;
begin
  if p_document_id is null or p_version_id is null or p_expected_version_id is null then
    raise exception 'Document, new version and expected version are required' using errcode = '22023';
  end if;
  -- Read immutable access fields before taking a lock that could expose the row to a denied actor.
  select workspace_scope, privileged into document_scope, document_privileged from public.documents
  where company_id = p_company_id and id = p_document_id;
  if not found then
    raise exception 'Document unavailable' using errcode = 'P0002';
  end if;
  begin
    perform opencharter_private.require_vault_write_scope(membership, document_scope, document_privileged);
  exception when insufficient_privilege then
    raise exception 'Document unavailable' using errcode = 'P0002';
  end;

  select * into document from public.documents
  where company_id = p_company_id and id = p_document_id
    and workspace_scope = document_scope and privileged = document_privileged for update;
  if not found then
    raise exception 'Document unavailable' using errcode = 'P0002';
  end if;

  select * into version from public.document_versions
  where company_id = p_company_id and document_id = p_document_id and id = p_version_id;
  if found then
    if (version.created_by, version.media_type, version.size_bytes, version.content_sha256)
      is distinct from (p_actor_id, p_media_type, p_size_bytes, p_content_sha256)
      or not exists (
        select 1 from public.document_versions
        where company_id = p_company_id and document_id = p_document_id
          and id = p_expected_version_id and version_number = version.version_number - 1
      ) then
      raise exception 'Document version conflict' using errcode = '23505';
    end if;
    return opencharter_private.vault_version_receipt(version);
  end if;

  select * into previous_version from public.document_versions
  where company_id = p_company_id and document_id = p_document_id order by version_number desc limit 1;
  if previous_version.id is distinct from p_expected_version_id or previous_version.version_number = 2147483647 then
    raise exception 'Document head changed' using errcode = '23505';
  end if;

  version := opencharter_private.persist_vault_version(
    p_company_id, p_actor_id, p_document_id, p_version_id, previous_version.version_number + 1,
    p_media_type, p_size_bytes, p_content_sha256, p_encrypted_payload,
    greatest(clock_timestamp(), previous_version.created_at + interval '1 microsecond')
  );
  perform opencharter_private.append_vault_document_event(document, previous_version, version);
  return opencharter_private.vault_version_receipt(version);
end;
$$;

revoke all on function
  opencharter_private.lock_vault_actor(uuid, uuid),
  opencharter_private.require_vault_write_scope(public.memberships, text, boolean),
  opencharter_private.vault_version_receipt(public.document_versions),
  opencharter_private.persist_vault_version(uuid, uuid, uuid, uuid, integer, text, integer, text, jsonb, timestamptz),
  opencharter_private.append_vault_document_event(public.documents, public.document_versions, public.document_versions)
from public, anon, authenticated, service_role;

revoke all on function
  public.ensure_vault_company_key(uuid, uuid, text, boolean, jsonb),
  public.create_vault_document(uuid, uuid, uuid, uuid, text, text, text, boolean, text, integer, text, jsonb),
  public.append_vault_document_version(uuid, uuid, uuid, uuid, uuid, text, integer, text, jsonb)
from public, anon, authenticated, service_role;
grant execute on function
  public.ensure_vault_company_key(uuid, uuid, text, boolean, jsonb),
  public.create_vault_document(uuid, uuid, uuid, uuid, text, text, text, boolean, text, integer, text, jsonb),
  public.append_vault_document_version(uuid, uuid, uuid, uuid, uuid, text, integer, text, jsonb)
to service_role;
