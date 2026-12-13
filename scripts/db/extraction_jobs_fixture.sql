-- Committed fixtures for the isolated pre-migration database in extraction_jobs.sh.
begin;

create schema extraction_fixture;
grant usage on schema extraction_fixture to service_role;

create function extraction_fixture.require(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

insert into auth.users (id, email) values
  (md5('admin')::uuid, 'admin@example.test'),
  (md5('member')::uuid, 'member@example.test'),
  (md5('foreign-admin')::uuid, 'foreign-admin@example.test');
insert into public.companies (id, name) values
  (md5('home')::uuid, 'Fictional extraction company'),
  (md5('foreign')::uuid, 'Fictional other extraction company');
insert into public.memberships (company_id, user_id, role, workspace_scopes) values
  (md5('home')::uuid, md5('admin')::uuid, 'admin', '{}'),
  (md5('home')::uuid, md5('member')::uuid, 'member', '{record}'),
  (md5('foreign')::uuid, md5('foreign-admin')::uuid, 'admin', '{}');

-- Dummy encodings with no file content or usable key.
insert into public.company_keys (company_id, wrapped_key)
select id, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
  'tag', repeat('A', 22), 'ciphertext', repeat('A', 43))
from public.companies;

set local role service_role;
do $$
declare
  fixture record;
  envelope jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'tag', repeat('A', 22), 'ciphertext', '');
begin
  for fixture in select * from (values
    ('home', 'admin', 'regular', 'record', false),
    ('home', 'admin', 'classified', 'legal', true),
    ('foreign', 'foreign-admin', 'other', 'record', false)
  ) as fixtures(tenant, actor, document, scope, privileged) loop
    perform public.create_vault_document(md5(fixture.tenant)::uuid, md5(fixture.actor)::uuid,
      md5(fixture.document)::uuid, md5(fixture.document || '-v1')::uuid, 'Fictional document', 'contracts',
      fixture.scope, fixture.privileged, 'application/pdf', 0, repeat('0', 64), envelope);
  end loop;
  perform public.append_vault_document_version(md5('home')::uuid, md5('member')::uuid,
    md5('regular')::uuid, md5('regular-v2')::uuid, md5('regular-v1')::uuid,
    'application/pdf', 0, repeat('0', 64), envelope);
end;
$$;
reset role;

select extraction_fixture.require(to_regclass('public.document_extraction_jobs') is null,
  'fixtures precede the queue migration');
select extraction_fixture.require((
  select count(*) filter (where not d.privileged) = 3 and count(*) filter (where d.privileged) = 1
  from public.document_versions as v join public.documents as d
    on d.company_id = v.company_id and d.id = v.document_id
), 'eligible and privileged versions exist before migration');

commit;
