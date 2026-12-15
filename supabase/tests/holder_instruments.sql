-- All fixtures and audit attempts roll back in the database test runner.
select set_config('opencharter.instrument_fixture', gen_random_uuid()::text, true);
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.instrument_id(label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.instrument_fixture') || label)::uuid;
$$;

create function pg_temp.instrument_require(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Holder instrument test failed: %', label; end if;
end;
$$;

create function pg_temp.instrument_deny(query text, expected_state text)
returns void language plpgsql as $$
begin
  execute query;
  raise exception 'Holder instrument test expected denial';
exception when others then
  if sqlstate <> expected_state then raise; end if;
end;
$$;

insert into auth.users (id, email, email_confirmed_at)
select pg_temp.instrument_id(person), pg_temp.instrument_id(person)::text || '@example.test', '2026-01-01'
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'no-scope', 'outsider', 'foreign-admin']) as f(person);

insert into public.companies (id, name)
select pg_temp.instrument_id(tenant), 'Fictional Instrument Company' from unnest(array['home', 'away']) as t(tenant);

insert into public.memberships (company_id, id, user_id, role, workspace_scopes, updated_at)
select pg_temp.instrument_id(tenant), pg_temp.instrument_id(person || '-grant'), pg_temp.instrument_id(person),
  role, scopes, '2026-02-03T04:05:06.123456Z'
from (values
  ('home', 'admin', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['equity']),
  ('home', 'counsel', 'counsel', array['equity', 'legal']),
  ('home', 'finance', 'finance', array['equity']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('home', 'no-scope', 'member', array['record']),
  ('away', 'foreign-admin', 'admin', '{}'::text[])
) as fixture(tenant, person, role, scopes);

insert into public.company_keys (company_id, wrapped_key)
select pg_temp.instrument_id(tenant), jsonb_build_object(
  'formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', repeat('A', 43)
) from unnest(array['home', 'away']) as t(tenant);

insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.instrument_id(tenant), pg_temp.instrument_id(label || '-doc'), 'Fictional shared title',
  'equity', scope, privileged, pg_temp.instrument_id(creator)
from (values
  ('home', 'admin', 'equity', false, 'admin'),
  ('home', 'member', 'equity', false, 'admin'),
  ('home', 'counsel', 'equity', false, 'admin'),
  ('home', 'finance', 'equity', false, 'admin'),
  ('home', 'advisor', 'equity', false, 'admin'),
  ('home', 'no-scope', 'equity', false, 'admin'),
  ('home', 'privileged', 'legal', true, 'admin'),
  ('home', 'consent', 'equity', false, 'admin'),
  ('home', 'parent', 'equity', false, 'admin'),
  ('home', 'duplicate', 'equity', false, 'admin'),
  ('home', 'shared', 'equity', false, 'admin'),
  ('home', 'forged', 'equity', false, 'admin'),
  ('away', 'foreign', 'equity', false, 'foreign-admin')
) as fixture(tenant, label, scope, privileged, creator);

insert into public.document_versions
  (company_id, id, document_id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by)
select d.company_id, pg_temp.instrument_id(label || '-v' || ver), d.id, ver, 'application/pdf', 0, repeat('0', 64),
  jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', ''), d.created_by
from (values
  ('admin', 1), ('member', 1), ('member', 2), ('counsel', 1), ('finance', 1), ('advisor', 1), ('no-scope', 1),
  ('privileged', 1), ('consent', 1), ('parent', 1), ('duplicate', 1), ('shared', 1), ('foreign', 1), ('forged', 1)
) as fixture(label, ver)
join public.documents as d on d.id = pg_temp.instrument_id(label || '-doc');

set constraints public.equity_postings_complete deferred;

-- Seed an approved, complete posting with synthetic associations. Several
-- deliberately malformed or ambiguous associations exercise fail-closed reads.
do $$
declare
  home uuid := pg_temp.instrument_id('home');
  admin uuid := pg_temp.instrument_id('admin');
  grant_id uuid := pg_temp.instrument_id('admin-grant');
  grant_version timestamptz := '2026-02-03T04:05:06.123456Z';
  request_id uuid := pg_temp.instrument_id('request');
  approval_id uuid := pg_temp.instrument_id('approval');
  posting_id uuid := pg_temp.instrument_id('posting');
  objects jsonb;
  links jsonb;
  batch_hash bytea;
  review_hash bytea;
begin
  select jsonb_agg(object order by object ->> 'id') into objects
  from (
    select jsonb_build_object('id', 'stakeholder-' || person, 'object_type', 'STAKEHOLDER') as object
    from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'no-scope']) as f(person)
    union all
    select jsonb_build_object('id', tx, 'object_type', kind, 'stakeholder_id', 'stakeholder-' || person,
      'security_id', security, 'resulting_security_ids', jsonb_build_array('member-security'),
      'source_version_id', pg_temp.instrument_id('forged-v1'))
    from (values
      ('admin-issue', 'TX_STOCK_ISSUANCE', 'admin', 'admin-security'),
      ('member-issue', 'TX_STOCK_ISSUANCE', 'member', 'member-security'),
      ('counsel-issue', 'TX_WARRANT_ISSUANCE', 'counsel', 'counsel-security'),
      ('finance-issue', 'TX_PLAN_SECURITY_ISSUANCE', 'finance', 'finance-security'),
      ('advisor-issue', 'TX_CONVERTIBLE_ISSUANCE', 'advisor', 'advisor-security'),
      ('no-scope-issue', 'TX_EQUITY_COMPENSATION_ISSUANCE', 'no-scope', 'no-scope-security'),
      ('privileged-issue', 'TX_STOCK_ISSUANCE', 'counsel', 'legal-security'),
      ('parent', 'TX_STOCK_TRANSFER', 'member', 'admin-security'),
      ('duplicate-one', 'TX_STOCK_ISSUANCE', 'member', 'duplicate-security'),
      ('duplicate-two', 'TX_STOCK_ISSUANCE', 'finance', 'duplicate-security'),
      ('shared-one', 'TX_STOCK_ISSUANCE', 'member', 'shared-one-security'),
      ('shared-two', 'TX_STOCK_ISSUANCE', 'finance', 'shared-two-security'),
      ('misbound', 'TX_STOCK_ISSUANCE', 'member', 'misbound-security'),
      ('foreign-issue', 'TX_STOCK_ISSUANCE', 'member', 'foreign-security')
    ) as rows(tx, kind, person, security)
  ) as rows;

  select jsonb_agg(jsonb_build_object('transaction_id', tx, 'kind', kind,
    'document_id', pg_temp.instrument_id(doc || '-doc'), 'document_version_id', pg_temp.instrument_id(ver || '-v1'))
    order by tx, kind) into links
  from (values
    ('admin-issue', 'instrument', 'admin', 'admin'),
    ('member-issue', 'instrument', 'member', 'member'),
    ('member-issue', 'consent', 'consent', 'consent'),
    ('counsel-issue', 'instrument', 'counsel', 'counsel'),
    ('finance-issue', 'instrument', 'finance', 'finance'),
    ('advisor-issue', 'instrument', 'advisor', 'advisor'),
    ('no-scope-issue', 'instrument', 'no-scope', 'no-scope'),
    ('privileged-issue', 'instrument', 'privileged', 'privileged'),
    ('parent', 'instrument', 'parent', 'parent'),
    ('duplicate-one', 'instrument', 'duplicate', 'duplicate'),
    ('shared-one', 'instrument', 'shared', 'shared'),
    ('shared-two', 'instrument', 'shared', 'shared'),
    ('misbound', 'instrument', 'forged', 'member'),
    ('foreign-issue', 'instrument', 'foreign', 'foreign')
  ) as rows(tx, kind, doc, ver);

  batch_hash := opencharter_private.equity_batch_sha256(home, 'post_native', 0, objects);
  review_hash := opencharter_private.equity_review_sha256(
    request_id, request_id, admin, grant_id, grant_version, '2026-01-01', batch_hash, links, null
  );
  insert into public.equity_proposals (company_id, id, submission_id, proposed_by, proposer_membership_id,
    proposer_membership_updated_at, proposed_at, intent, expected_revision, objects, evidence, batch_sha256, review_sha256)
  values (home, request_id, request_id, admin, grant_id, grant_version, '2026-01-01', 'post_native', 0,
    objects, links, batch_hash, review_hash);

  insert into public.equity_decisions (company_id, id, request_id, review_sha256, decided_by, decider_membership_id,
    decider_membership_updated_at, decision, decided_at)
  values (home, approval_id, request_id, review_hash, admin, grant_id, grant_version, 'approve', '2026-01-02');

  insert into public.equity_postings (company_id, id, ledger_revision, request_id, approval_id,
    proposed_by, approved_by, proposed_at, approved_at, posted_at, intent, batch_size, batch_sha256)
  values (home, posting_id, 1, request_id, approval_id, admin, admin, '2026-01-01', '2026-01-02', '2026-01-03',
    'post_native', jsonb_array_length(objects), batch_hash);

  insert into public.ocf_objects (company_id, id, posting_id, ledger_revision, source, batch_size, position,
    object_type, ocf_id, payload)
  select home, pg_temp.instrument_id(obj ->> 'id'), posting_id, 1, 'native', jsonb_array_length(objects), ordinality,
    obj ->> 'object_type', obj ->> 'id', obj
  from jsonb_array_elements(objects) with ordinality as items(obj, ordinality);
end;
$$;
set constraints public.equity_postings_complete immediate;
set constraints public.equity_postings_complete deferred;

insert into public.holder_mapping_decisions (company_id, id, revision, recipient_id,
  recipient_membership_id, recipient_membership_updated_at, stakeholder_id, actor_membership_id,
  actor_membership_updated_at, created_by, created_at)
select m.company_id, pg_temp.instrument_id(person || '-mapping'), ordinality, m.user_id, m.id, m.updated_at,
  pg_temp.instrument_id('stakeholder-' || person), pg_temp.instrument_id('admin-grant'), '2026-02-03T04:05:06.123456Z',
  pg_temp.instrument_id('admin'), '2026-03-01'
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'no-scope']) with ordinality as people(person, ordinality)
join public.memberships as m on m.id = pg_temp.instrument_id(person || '-grant');

create function pg_temp.instrument_binding(person text)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'company_id', pg_temp.instrument_id('home'), 'recipient_id', pg_temp.instrument_id(person),
    'membership_id', pg_temp.instrument_id(person || '-grant'),
    'membership_updated_at', '2026-02-03T04:05:06.123456+00:00',
    'mapping_id', pg_temp.instrument_id(person || '-mapping'),
    'stakeholder_id', pg_temp.instrument_id('stakeholder-' || person)
  );
$$;

create function pg_temp.instrument_call(binding jsonb, claims jsonb, selection jsonb default null)
returns jsonb language plpgsql as $$
begin
  if selection is null then
    return public.list_holder_instruments(
      (binding ->> 'company_id')::uuid, (binding ->> 'recipient_id')::uuid, (binding ->> 'membership_id')::uuid,
      (binding ->> 'membership_updated_at')::timestamptz, (binding ->> 'mapping_id')::uuid,
      (binding ->> 'stakeholder_id')::uuid, claims
    );
  end if;
  return public.confirm_holder_instrument(
    (binding ->> 'company_id')::uuid, (binding ->> 'recipient_id')::uuid, (binding ->> 'membership_id')::uuid,
    (binding ->> 'membership_updated_at')::timestamptz, (binding ->> 'mapping_id')::uuid,
    (binding ->> 'stakeholder_id')::uuid, claims, (selection ->> 'issuance_row_id')::uuid,
    selection ->> 'security_id', (selection ->> 'document_id')::uuid, (selection ->> 'document_version_id')::uuid
  );
end;
$$;

create function pg_temp.instrument_audit_block()
returns trigger language plpgsql as $$
begin
  if new.resource_type = 'holder_instrument' and current_setting('opencharter.instrument_block_audit', true) = 'yes' then
    return null;
  end if;
  return new;
end;
$$;
create trigger holder_instrument_test_block_audit before insert on public.audit_log
for each row execute function pg_temp.instrument_audit_block();

do $$
declare
  home uuid := pg_temp.instrument_id('home');
  member_id uuid := pg_temp.instrument_id('member');
  args jsonb := pg_temp.instrument_binding('member');
  member_claims jsonb := jsonb_build_object('sub', member_id);
  member_ref jsonb;
  got jsonb;
  binding jsonb;
  claims jsonb;
  selection jsonb;
  person text;
  mutation jsonb;
  db_role text;
  statement text := 'select pg_temp.instrument_call(%L, %L, %L)';
  direct_list text := 'select public.list_holder_instruments(%L, %L, %L, %L, %L, %L, %L)';
  direct_confirm text := 'select public.confirm_holder_instrument(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)';
begin
  foreach db_role in array array['anon', 'authenticated', 'service_role'] loop
    perform pg_temp.instrument_require(
      has_function_privilege(db_role,
        'public.list_holder_instruments(uuid,uuid,uuid,timestamptz,uuid,uuid,jsonb)', 'execute') = (db_role = 'service_role')
      and has_function_privilege(db_role,
        'public.confirm_holder_instrument(uuid,uuid,uuid,timestamptz,uuid,uuid,jsonb,uuid,text,uuid,uuid)', 'execute'
      ) = (db_role = 'service_role'),
      'effective RPC privileges for ' || db_role
    );
  end loop;

  foreach person in array array['admin', 'member', 'counsel', 'finance', 'advisor', 'no-scope'] loop
    binding := pg_temp.instrument_binding(person);
    claims := jsonb_build_object('sub', binding ->> 'recipient_id', 'is_anonymous', false);
    perform set_config('request.jwt.claims', claims::text, true);
    set local role authenticated;
    perform pg_temp.instrument_deny(format(direct_list, binding ->> 'company_id', binding ->> 'recipient_id',
      binding ->> 'membership_id', binding ->> 'membership_updated_at', binding ->> 'mapping_id',
      binding ->> 'stakeholder_id', claims), '42501');
    perform pg_temp.instrument_deny(format(direct_confirm, binding ->> 'company_id', binding ->> 'recipient_id',
      binding ->> 'membership_id', binding ->> 'membership_updated_at', binding ->> 'mapping_id',
      binding ->> 'stakeholder_id', claims, pg_temp.instrument_id(person || '-issue'), person || '-security',
      pg_temp.instrument_id(person || '-doc'), pg_temp.instrument_id(person || '-v1')), '42501');
    reset role;

    set local role service_role;
    got := pg_temp.instrument_call(binding, claims);
    selection := jsonb_build_object(
      'issuance_row_id', pg_temp.instrument_id(person || '-issue'), 'security_id', person || '-security',
      'document_id', pg_temp.instrument_id(person || '-doc'), 'document_version_id', pg_temp.instrument_id(person || '-v1')
    );
    perform pg_temp.instrument_require(got = binding || jsonb_build_object('references',
      case when person in ('advisor', 'no-scope') then '[]'::jsonb else jsonb_build_array(selection) end
    ), 'only an exact eligible role reference and its binding');
    if person in ('advisor', 'no-scope') then
      perform pg_temp.instrument_deny(format(statement, binding, claims, selection), 'P0002');
      perform pg_temp.instrument_require(public.read_holder_replay_page(
        home, (binding ->> 'recipient_id')::uuid, (binding ->> 'membership_id')::uuid,
        (binding ->> 'membership_updated_at')::timestamptz, (binding ->> 'mapping_id')::uuid,
        (binding ->> 'stakeholder_id')::uuid, claims, 0, null, null
      ) ->> 'mapping_id' = binding ->> 'mapping_id', 'projection remains independently authorized');
    else
      perform pg_temp.instrument_require(pg_temp.instrument_call(binding, claims, selection) = got, 'exact selection');
    end if;
    if person = 'member' then member_ref := selection; end if;
    reset role;
  end loop;

  set local role anon;
  perform pg_temp.instrument_deny(format(statement, args, member_claims, null), '42501');
  perform pg_temp.instrument_deny(format(statement, args, member_claims, member_ref), '42501');
  reset role;

  set local role service_role;
  perform pg_temp.instrument_deny('select * from public.holder_mapping_decisions', '42501');
  perform pg_temp.instrument_deny('select * from public.equity_proposals', '42501');
  perform pg_temp.instrument_deny('select * from public.document_versions', '42501');
  perform pg_temp.instrument_deny('select * from public.ocf_objects', '42501');
  perform pg_temp.instrument_deny('select * from public.audit_log', '42501');
  perform pg_temp.instrument_require(not has_function_privilege(
    'opencharter_private.holder_instrument_access(uuid,uuid,uuid,timestamptz,uuid,uuid,jsonb,boolean,uuid,text,uuid,uuid)',
    'execute'
  ), 'the private helper is not callable directly');

  foreach mutation in array array[
    jsonb_build_object('company_id', pg_temp.instrument_id('away')),
    jsonb_build_object('recipient_id', pg_temp.instrument_id('outsider')),
    jsonb_build_object('mapping_id', pg_temp.instrument_id('admin-mapping')),
    jsonb_build_object('stakeholder_id', pg_temp.instrument_id('stakeholder-admin')),
    jsonb_build_object('membership_id', pg_temp.instrument_id('admin-grant')),
    '{"membership_updated_at":"2026-02-03T04:05:06.123457Z"}'
  ] loop
    perform pg_temp.instrument_deny(format(statement, args || mutation, member_claims, null), '42501');
  end loop;
  foreach mutation in array array['{"is_anonymous":true}'::jsonb, '{"is_anonymous":"false"}', '{"is_anonymous":null}',
    jsonb_build_object('sub', pg_temp.instrument_id('admin'))] loop
    perform pg_temp.instrument_deny(format(statement, args, member_claims || mutation, member_ref), '42501');
  end loop;
  perform pg_temp.instrument_deny(format(statement, args, '{}', member_ref), '42501');

  foreach mutation in array array[
    jsonb_build_object('document_version_id', pg_temp.instrument_id('member-v2')),
    jsonb_build_object('document_id', pg_temp.instrument_id('admin-doc')),
    jsonb_build_object('issuance_row_id', pg_temp.instrument_id('admin-issue')),
    jsonb_build_object('document_id', pg_temp.instrument_id('foreign-doc'),
      'document_version_id', pg_temp.instrument_id('foreign-v1')),
    '{"security_id":"MEMBER-security"}'
  ] loop
    perform pg_temp.instrument_deny(format(statement, args, member_claims, member_ref || mutation), 'P0002');
  end loop;
  perform pg_temp.instrument_deny(format(statement, args, member_claims, member_ref - 'security_id'), '22023');

  perform set_config('opencharter.instrument_block_audit', 'yes', true);
  perform pg_temp.instrument_deny(format(statement, args, member_claims, null), 'P0001');
  perform pg_temp.instrument_deny(format(statement, args, member_claims, member_ref), 'P0001');
  perform set_config('opencharter.instrument_block_audit', 'no', true);
  reset role;

  update auth.users set banned_until = 'infinity' where id = member_id;
  set local role service_role;
  perform pg_temp.instrument_deny(format(statement, args, member_claims, member_ref), '42501');
  reset role;
  update auth.users set banned_until = null, is_anonymous = true where id = member_id;
  set local role service_role;
  perform pg_temp.instrument_deny(format(statement, args, member_claims, null), '42501');
  reset role;
  update auth.users set is_anonymous = false, email_confirmed_at = null where id = member_id;
  set local role service_role;
  perform pg_temp.instrument_deny(format(statement, args, member_claims, member_ref), '42501');
  reset role;
  update auth.users set email_confirmed_at = '2026-01-01' where id = member_id;

  -- A controlled owner-only fixture simulates a moved catalog record. The
  -- normal vault trigger disallows this change and is immediately restored.
  alter table public.documents disable trigger documents_enforce_privilege;
  update public.documents set workspace_scope = 'legal', privileged = true where id = pg_temp.instrument_id('member-doc');
  alter table public.documents enable trigger documents_enforce_privilege;
  set local role service_role;
  perform pg_temp.instrument_deny(format(statement, args, member_claims, member_ref), 'P0002');
  reset role;

  update public.memberships set workspace_scopes = array['record'] where company_id = home and user_id = member_id;
  set local role service_role;
  perform pg_temp.instrument_deny(format(statement, args, member_claims, null), '42501');
  reset role;
  delete from public.memberships where company_id = home and user_id = member_id;
  insert into public.memberships (company_id, user_id, role, workspace_scopes) values (home, member_id, 'member', array['equity']);
  set local role service_role;
  perform pg_temp.instrument_deny(format(statement, args, member_claims, member_ref), '42501');
  reset role;

  -- Successful reads record only the actor and an opaque listing reference
  -- or an exact vault version identity. All denial cases leave no audit.
  perform pg_temp.instrument_require((select count(*) = 6 from public.audit_log where company_id = home
    and action = 'equity.holder_instrument.listed' and details = '{}'), 'listing audits');
  perform pg_temp.instrument_require((select count(*) = 4 from public.audit_log where company_id = home
    and action = 'equity.holder_instrument.confirmed' and details ? 'document_version_id'
    and details - 'document_version_id' = '{}'), 'confirmation audits without content');
  perform pg_temp.instrument_require((select count(*) = 1 from public.audit_log where company_id = home
    and created_by = member_id and resource_id = pg_temp.instrument_id('member-doc')
    and details = jsonb_build_object('document_version_id', pg_temp.instrument_id('member-v1'))),
    'confirmation audit identifies only the exact document and version');

  foreach person in array array['admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.instrument_id(person))::text, true);
    set local role authenticated;
    perform pg_temp.instrument_require((select count(*) from public.audit_log
      where company_id = home and resource_type = 'holder_instrument') = case when person = 'admin' then 10 else 0 end,
      'only a current verified tenant admin can read the audits');
    reset role;
  end loop;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.instrument_id('admin'), 'is_anonymous', true)::text, true);
  set local role authenticated;
  perform pg_temp.instrument_require(not exists (select 1 from public.audit_log where company_id = home
    and resource_type = 'holder_instrument'), 'anonymous sessions cannot see holder audits');
  reset role;

  -- Keep the verified JWT claims and tenant admin grant in place while Auth status changes.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.instrument_id('admin'), 'is_anonymous', false)::text, true);
  update auth.users set banned_until = 'infinity' where id = pg_temp.instrument_id('admin');
  set local role authenticated;
  perform pg_temp.instrument_require(not exists (select 1 from public.audit_log where company_id = home
    and resource_type = 'holder_instrument'), 'banned admins cannot see holder instrument audits');
  reset role;

  update auth.users set banned_until = '-infinity' where id = pg_temp.instrument_id('admin');
  set local role authenticated;
  perform pg_temp.instrument_require((select count(*) from public.audit_log where company_id = home
    and resource_type = 'holder_instrument') = 10, 'verified admins can read holder instrument audits after a ban expires');
  reset role;

  update auth.users set deleted_at = clock_timestamp() where id = pg_temp.instrument_id('admin');
  set local role authenticated;
  perform pg_temp.instrument_require(not exists (select 1 from public.audit_log where company_id = home
    and resource_type = 'holder_instrument'), 'soft-deleted admins cannot see holder instrument audits');
  reset role;
end;
$$;

select set_config('request.jwt.claims', '{}', true);
