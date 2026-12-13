alter table public.documents
  add column metadata_revision integer not null default 1 check (metadata_revision > 0);

-- Each row is a label attached to one document. There is no independent label directory.
-- A unique slot in a bounded range enforces the per-document limit at the table boundary.
create table public.document_tags (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  document_id uuid not null,
  tag text collate pg_catalog."C" not null check (
    char_length(tag) between 1 and 48 and tag ~ '^[a-z0-9][a-z0-9 _-]*$'
    and tag = btrim(tag) and tag not like '%  %'
  ),
  tag_slot smallint not null check (tag_slot between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null default auth.uid(),
  foreign key (company_id, document_id) references public.documents (company_id, id),
  unique (company_id, document_id, tag),
  unique (company_id, document_id, tag_slot)
);
create index document_tags_company_tag_idx on public.document_tags (company_id, tag, document_id);

alter table public.document_tags enable row level security;
revoke all on public.document_tags from public, anon, authenticated, service_role;
grant select on public.document_tags to authenticated;
create policy document_tags_read on public.document_tags
  for select to authenticated using (opencharter_private.can_read_document(company_id, document_id));
create policy document_tags_create on public.document_tags for insert to authenticated with check (false);
create policy document_tags_change on public.document_tags for update to authenticated using (false) with check (false);
create policy document_tags_remove on public.document_tags for delete to authenticated using (false);

create function opencharter_private.normalize_document_tags(p_tags text[])
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  tags text[];
begin
  if p_tags is null or coalesce(array_ndims(p_tags), 1) <> 1
    or coalesce(array_lower(p_tags, 1), 1) <> 1 or cardinality(p_tags) > 20
    or exists (
      select 1 from unnest(p_tags) as submitted(label)
      where label is null or octet_length(label) > 128 or label collate pg_catalog."C" !~ '^[A-Za-z0-9 _-]+$'
    ) then
    raise exception 'Invalid document tags' using errcode = '22023';
  end if;

  tags := array(
    select distinct lower(regexp_replace(btrim(label), ' +', ' ', 'g') collate pg_catalog."C") as tag
    from unnest(p_tags) as submitted(label) order by tag
  );
  if exists (
    select 1 from unnest(tags) as normalized(tag)
    where char_length(tag) not between 1 and 48 or tag collate pg_catalog."C" !~ '^[a-z0-9]'
  ) then
    raise exception 'Invalid document tags' using errcode = '22023';
  end if;
  if cardinality(tags) <> cardinality(p_tags) then
    raise exception 'Duplicate document tags' using errcode = '22023';
  end if;
  return tags;
end;
$$;

create function opencharter_private.vault_document_tags(p_company_id uuid, p_document_id uuid)
returns text[]
language sql
stable
set search_path = ''
as $$
  select array(
    select tag from public.document_tags
    where company_id = p_company_id and document_id = p_document_id order by tag
  );
$$;

create function opencharter_private.vault_document_metadata(p_document public.documents, p_tags text[])
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'title', (p_document).title, 'folder', (p_document).folder,
    'workspace_scope', (p_document).workspace_scope, 'privileged', (p_document).privileged,
    'metadata_revision', (p_document).metadata_revision, 'tags', p_tags
  );
$$;

create index events_document_history_idx
  on public.events (company_id, (payload ->> 'record_id'), created_at desc)
  where payload ->> 'record_type' = 'document';

create function opencharter_private.next_document_event_time(
  p_company_id uuid, p_document_id uuid, p_earliest timestamptz
)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  -- The document lock serializes event writers. Keep their timelines monotonic across clock changes.
  select greatest(p_earliest, (
    select created_at + interval '1 microsecond' from public.events
    where company_id = p_company_id and payload ->> 'record_type' = 'document'
      and payload ->> 'record_id' = p_document_id::text
    order by created_at desc limit 1
  ));
$$;

-- Preserve the event time supplied after locking the document.
create function opencharter_private.touch_document_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.metadata_revision, new.updated_at) is not distinct from (old.metadata_revision, old.updated_at) then
    new.updated_at := statement_timestamp();
  else
    new.updated_at := greatest(new.updated_at, old.updated_at + interval '1 microsecond');
  end if;
  return new;
end;
$$;

drop trigger documents_touch_updated_at on public.documents;
create trigger documents_touch_updated_at before update on public.documents
  for each row execute function opencharter_private.touch_document_updated_at();

-- Creation and version events use the same catalog snapshot as metadata edits.
-- The creation replay and public ingest/read contracts remain the same.
create or replace function opencharter_private.append_vault_document_event(
  p_document public.documents, p_previous_version public.document_versions, p_version public.document_versions
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  metadata jsonb := opencharter_private.vault_document_metadata(
    p_document, opencharter_private.vault_document_tags(p_document.company_id, p_document.id)
  );
  event_at timestamptz;
begin
  event_at := opencharter_private.next_document_event_time(p_document.company_id, p_document.id, p_version.created_at);
  if p_previous_version.id is not null then
    -- A tuple update makes an append visible to the edit's row-lock check at repeatable read.
    event_at := greatest(event_at, p_document.updated_at + interval '1 microsecond');
    update public.documents set updated_at = event_at
    where company_id = p_document.company_id and id = p_document.id;
  end if;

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
    event_at, event_at, p_version.created_by
  );
end;
$$;

create function public.edit_vault_document_metadata(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_expected_version_id uuid,
  p_expected_metadata_revision integer, p_title text, p_folder text, p_tags text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  membership public.memberships;
  document_scope text;
  document_privileged boolean;
  document public.documents;
  head public.document_versions;
  previous_tags text[];
  tags text[];
  previous_metadata jsonb;
  metadata jsonb;
  version_snapshot jsonb;
  event_at timestamptz;
begin
  if p_company_id is null or p_actor_id is null or p_document_id is null or p_expected_version_id is null
    or p_expected_metadata_revision is null or p_expected_metadata_revision < 1
    or p_title is null or p_folder is null then
    raise exception 'Invalid document metadata edit' using errcode = '22023';
  end if;

  membership := opencharter_private.lock_vault_actor(p_company_id, p_actor_id);
  -- Authorize against immutable access fields before a denied request could wait on the document.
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

  select * into head from public.document_versions
  where company_id = p_company_id and document_id = p_document_id order by version_number desc limit 1;
  if head.id is distinct from p_expected_version_id
    or document.metadata_revision <> p_expected_metadata_revision then
    raise exception 'Document metadata or head changed' using errcode = '23505';
  end if;

  tags := opencharter_private.normalize_document_tags(p_tags);
  previous_tags := opencharter_private.vault_document_tags(p_company_id, p_document_id);
  metadata := opencharter_private.vault_document_metadata(document, previous_tags);
  if (document.title, document.folder, previous_tags) is distinct from (p_title, p_folder, tags) then
    if document.metadata_revision = 2147483647 then
      raise exception 'Document metadata revision exhausted' using errcode = '23505';
    end if;
    previous_metadata := metadata;
    event_at := opencharter_private.next_document_event_time(p_company_id, p_document_id,
      greatest(clock_timestamp(), head.created_at + interval '1 microsecond'));

    begin
      update public.documents
      set title = p_title, folder = p_folder, metadata_revision = document.metadata_revision + 1, updated_at = event_at
      where company_id = p_company_id and id = p_document_id returning * into strict document;
    exception when check_violation or not_null_violation then
      raise exception 'Invalid document metadata' using errcode = '22023';
    end;

    if tags is distinct from previous_tags then
      delete from public.document_tags where company_id = p_company_id and document_id = p_document_id;
      insert into public.document_tags (company_id, document_id, tag, tag_slot, created_at, updated_at, created_by)
      select p_company_id, p_document_id, tag, slot, document.updated_at, document.updated_at, p_actor_id
      from unnest(tags) with ordinality as normalized(tag, slot);
    end if;

    metadata := opencharter_private.vault_document_metadata(document, tags);
    version_snapshot := jsonb_build_object('latest_version', opencharter_private.vault_version_receipt(head));
    insert into public.events (
      company_id, kind, workspace_scope, privileged, payload, created_at, updated_at, created_by
    ) values (
      p_company_id, 'vault.document.metadata_edited', document.workspace_scope, document.privileged,
      jsonb_build_object(
        'record_type', 'document', 'record_id', p_document_id,
        'source', jsonb_build_object('document_id', p_document_id, 'document_version_id', head.id),
        'before', previous_metadata || version_snapshot, 'after', metadata || version_snapshot
      ),
      document.updated_at, document.updated_at, p_actor_id
    );
    if not found then
      raise exception 'Document metadata history unavailable';
    end if;
  end if;

  return metadata || jsonb_build_object(
    'company_id', p_company_id, 'document_id', p_document_id, 'document_version_id', head.id,
    'updated_at', document.updated_at
  );
end;
$$;

revoke all on function
  opencharter_private.normalize_document_tags(text[]),
  opencharter_private.vault_document_tags(uuid, uuid),
  opencharter_private.vault_document_metadata(public.documents, text[]),
  opencharter_private.next_document_event_time(uuid, uuid, timestamptz),
  opencharter_private.touch_document_updated_at(),
  public.edit_vault_document_metadata(uuid, uuid, uuid, uuid, integer, text, text, text[])
from public, anon, authenticated, service_role;
grant execute on function public.edit_vault_document_metadata(uuid, uuid, uuid, uuid, integer, text, text, text[])
to service_role;
