-- Committed fixtures for the disposable cluster in vault_write_races.sh.
create schema vault_race;
grant usage on schema vault_race to service_role;

insert into auth.users (id, email) values
  (md5('admin')::uuid, 'admin@example.test'),
  (md5('member')::uuid, 'member@example.test'),
  (md5('counsel')::uuid, 'counsel@example.test');
insert into public.companies (id, name) values (md5('tenant')::uuid, 'Fictional vault race');
insert into public.memberships (company_id, user_id, role, workspace_scopes) values
  (md5('tenant')::uuid, md5('admin')::uuid, 'admin', '{}'),
  (md5('tenant')::uuid, md5('member')::uuid, 'member', '{legal,record}'),
  (md5('tenant')::uuid, md5('counsel')::uuid, 'counsel', '{governance}');

-- These are dummy encodings with no encrypted file or usable key.
create function vault_race.payload(p_size integer) returns jsonb language sql immutable as $$
  select jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22),
    'ciphertext', repeat('A', (4 * p_size + 2) / 3));
$$;

create function vault_race.candidate(p_number integer) returns jsonb language sql immutable as $$
  select vault_race.payload(32) || jsonb_build_object('masterKeyVersion', p_number);
$$;

create function vault_race.initialize(p_number integer) returns jsonb language sql as $$
  select public.ensure_vault_company_key(md5('tenant')::uuid, md5('admin')::uuid, 'record', false,
    vault_race.candidate(p_number));
$$;

create function vault_race.create_document(p_document text, p_scope text, p_privileged boolean)
returns integer language sql as $$
  select (public.create_vault_document(md5('tenant')::uuid, md5('admin')::uuid,
    md5(p_document)::uuid, md5(p_document || '-first')::uuid, 'Fictional document', 'contracts',
    p_scope, p_privileged, 'application/pdf', 0, repeat('0', 64), vault_race.payload(0)) ->> 'version_number')::integer;
$$;

create function vault_race.append(p_actor text, p_document text, p_version text, p_predecessor text default null)
returns integer language sql as $$
  select (public.append_vault_document_version(md5('tenant')::uuid, md5(p_actor)::uuid,
    md5(p_document)::uuid, md5(p_version)::uuid, md5(coalesce(p_predecessor, p_document || '-first'))::uuid,
    'application/pdf', 0, repeat('0', 64), vault_race.payload(0)) ->> 'version_number')::integer;
$$;

create function vault_race.require(p_condition boolean) returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'Vault race assertion failed';
  end if;
end;
$$;

create function vault_race.edit(p_actor text, p_document text, p_head text, p_revision integer, p_tag text)
returns integer language sql as $$
  select (public.edit_vault_document_metadata(md5('tenant')::uuid, md5(p_actor)::uuid,
    md5(p_document)::uuid, md5(p_head)::uuid, p_revision, 'Fictional edited title',
    'formation', array[p_tag]) ->> 'metadata_revision')::integer;
$$;

create function vault_race.require_edit_error(
  p_actor text, p_document text, p_head text, p_revision integer, p_sqlstate text, p_message text
) returns void language plpgsql as $$
begin
  perform vault_race.edit(p_actor, p_document, p_head, p_revision, 'rejected-tag');
  raise exception 'Expected metadata edit to fail';
exception when others then
  if sqlstate is distinct from p_sqlstate or sqlerrm is distinct from p_message then
    raise;
  end if;
end;
$$;

create function vault_race.require_append_error(
  p_actor text, p_document text, p_sqlstate text, p_message text
) returns void language plpgsql as $$
begin
  perform vault_race.append(p_actor, p_document, 'losing-version');
  raise exception 'Expected append to fail';
exception when others then
  if sqlstate is distinct from p_sqlstate or sqlerrm is distinct from p_message then
    raise;
  end if;
end;
$$;
