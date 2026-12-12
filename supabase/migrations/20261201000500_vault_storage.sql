create table public.company_keys (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null unique references public.companies (id),
  wrapped_key jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  constraint company_keys_wrapped_key_format check (
    case when jsonb_typeof(wrapped_key) = 'object' then
      wrapped_key ?& array['formatVersion', 'masterKeyVersion', 'nonce', 'ciphertext', 'tag']
      and wrapped_key - array['formatVersion', 'masterKeyVersion', 'nonce', 'ciphertext', 'tag'] = '{}'::jsonb
      and wrapped_key -> 'formatVersion' = '1'::jsonb
      and case when jsonb_typeof(wrapped_key -> 'masterKeyVersion') = 'number' then
        (wrapped_key ->> 'masterKeyVersion')::numeric between 1 and 9007199254740991
        and mod((wrapped_key ->> 'masterKeyVersion')::numeric, 1) = 0
      else false end
      and jsonb_typeof(wrapped_key -> 'nonce') = 'string'
      and wrapped_key ->> 'nonce' ~ '^[A-Za-z0-9_-]{16}$'
      and jsonb_typeof(wrapped_key -> 'ciphertext') = 'string'
      and wrapped_key ->> 'ciphertext' ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
      and jsonb_typeof(wrapped_key -> 'tag') = 'string'
      and wrapped_key ->> 'tag' ~ '^[A-Za-z0-9_-]{21}[AQgw]$'
    else false end
  )
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  title text not null check (char_length(title) <= 255 and title ~ '[^[:space:]]'),
  folder text not null check (folder in (
    'formation', 'equity', 'financings', 'governance', 'contracts',
    'ip', 'compliance', 'tax', 'audit', 'fundraising'
  )),
  workspace_scope text not null
    check (workspace_scope = any (opencharter_private.allowed_workspace_scopes('admin'))),
  privileged boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null default auth.uid(),
  unique (company_id, id),
  check (not privileged or workspace_scope = 'legal')
);
create index documents_company_scope_created_at_idx
  on public.documents (company_id, workspace_scope, created_at desc, id desc);

create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.company_keys (company_id),
  document_id uuid not null,
  version_number integer not null check (version_number > 0),
  media_type text not null check (
    char_length(media_type) <= 127
    and media_type ~ '^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$'
  ),
  size_bytes integer not null check (size_bytes between 0 and 8388608),
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  encrypted_payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null default auth.uid(),
  unique (company_id, id),
  unique (company_id, document_id, version_number),
  foreign key (company_id, document_id) references public.documents (company_id, id),
  constraint document_versions_payload_format check (
    case when jsonb_typeof(encrypted_payload) = 'object' then
      encrypted_payload ?& array['formatVersion', 'nonce', 'ciphertext', 'tag']
      and encrypted_payload - array['formatVersion', 'nonce', 'ciphertext', 'tag'] = '{}'::jsonb
      and encrypted_payload -> 'formatVersion' = '1'::jsonb
      and jsonb_typeof(encrypted_payload -> 'nonce') = 'string'
      and encrypted_payload ->> 'nonce' ~ '^[A-Za-z0-9_-]{16}$'
      and jsonb_typeof(encrypted_payload -> 'tag') = 'string'
      and encrypted_payload ->> 'tag' ~ '^[A-Za-z0-9_-]{21}[AQgw]$'
      and jsonb_typeof(encrypted_payload -> 'ciphertext') = 'string'
      and octet_length(encrypted_payload ->> 'ciphertext') = (4::bigint * size_bytes + 2) / 3
      and encrypted_payload ->> 'ciphertext' !~ '[^A-Za-z0-9_-]'
      -- Canonical Base64url has zero unused bits in the final character.
      and case size_bytes % 3
        when 0 then true
        when 1 then right(encrypted_payload ->> 'ciphertext', 1) ~ '^[AQgw]$'
        else right(encrypted_payload ->> 'ciphertext', 1) ~ '^[AEIMQUYcgkosw048]$'
      end
    else false end
  )
);

create function opencharter_private.can_access_document_scope(
  p_company_id uuid, p_workspace_scope text, p_privileged boolean
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select opencharter_private.has_scope(p_company_id, p_workspace_scope)
    and p_privileged is not null
    and (not p_privileged or (
      p_workspace_scope = 'legal' and opencharter_private.can_see_privileged(p_company_id)
    ));
$$;

create function opencharter_private.can_read_document(p_company_id uuid, p_document_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.documents as d
    where d.company_id = p_company_id and d.id = p_document_id
      and opencharter_private.can_access_document_scope(d.company_id, d.workspace_scope, d.privileged)
  );
$$;

revoke all on function
  opencharter_private.can_access_document_scope(uuid, text, boolean),
  opencharter_private.can_read_document(uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function
  opencharter_private.can_access_document_scope(uuid, text, boolean),
  opencharter_private.can_read_document(uuid, uuid)
to authenticated;

alter table public.company_keys enable row level security;
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;

revoke all on public.company_keys, public.documents, public.document_versions
from public, anon, authenticated, service_role;
grant select on public.documents to authenticated;
grant select (
  id, company_id, document_id, version_number, media_type, size_bytes, content_sha256,
  created_at, updated_at, created_by
) on public.document_versions to authenticated;
grant select, insert, update (wrapped_key) on public.company_keys to service_role;
grant select, insert, update (title, folder) on public.documents to service_role;
grant select, insert on public.document_versions to service_role;

create policy company_keys_read on public.company_keys for select to authenticated using (false);
create policy company_keys_create on public.company_keys for insert to authenticated with check (false);
create policy company_keys_change on public.company_keys for update to authenticated using (false) with check (false);
create policy company_keys_remove on public.company_keys for delete to authenticated using (false);

create policy documents_read on public.documents for select to authenticated
  using (opencharter_private.can_access_document_scope(company_id, workspace_scope, privileged));
create policy documents_create on public.documents for insert to authenticated with check (false);
create policy documents_change on public.documents for update to authenticated using (false) with check (false);
create policy documents_remove on public.documents for delete to authenticated using (false);

create policy document_versions_read on public.document_versions for select to authenticated
  using (opencharter_private.can_read_document(company_id, document_id));
create policy document_versions_create on public.document_versions for insert to authenticated with check (false);
create policy document_versions_change on public.document_versions for update to authenticated using (false) with check (false);
create policy document_versions_remove on public.document_versions for delete to authenticated using (false);

create function opencharter_private.enforce_document_privilege()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.privileged is distinct from old.privileged then
    raise exception 'Document privilege is immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function opencharter_private.enforce_document_privilege()
from public, anon, authenticated, service_role;

create trigger company_keys_touch_updated_at before update on public.company_keys
  for each row execute function opencharter_private.touch_updated_at();
create trigger documents_touch_updated_at before update on public.documents
  for each row execute function opencharter_private.touch_updated_at();
create trigger documents_enforce_privilege before update on public.documents
  for each row execute function opencharter_private.enforce_document_privilege();
create trigger document_versions_append_only before update or delete or truncate on public.document_versions
  for each statement execute function opencharter_private.reject_history_mutation();
