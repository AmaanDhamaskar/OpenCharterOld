select set_config('opencharter.export_test', gen_random_uuid()::text, true);

create function pg_temp.export_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.export_test') || p_label)::uuid;
$$;

create function pg_temp.export_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

insert into auth.users (id, email)
select pg_temp.export_id(actor), pg_temp.export_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'unscoped-member',
  'unscoped-counsel', 'unscoped-finance', 'outsider']) as actors(actor);

insert into public.companies (id, name)
select pg_temp.export_id(tenant), 'Fictional Equity Export Company'
from unnest(array['home', 'away', 'native', 'empty-comments']) as tenants(tenant);

insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
select pg_temp.export_id(grant_label), pg_temp.export_id(tenant), pg_temp.export_id(actor),
  role, scopes, '2026-02-03T04:05:06.123456Z'
from (values
  ('home-admin-grant', 'home', 'admin', 'admin', '{}'::text[]),
  ('home-member-grant', 'home', 'member', 'member', array['equity']),
  ('home-counsel-grant', 'home', 'counsel', 'counsel', array['equity']),
  ('home-finance-grant', 'home', 'finance', 'finance', array['equity']),
  ('home-advisor-grant', 'home', 'advisor', 'advisor', array['fundraising']),
  ('home-unscoped-member-grant', 'home', 'unscoped-member', 'member', array['record']),
  ('home-unscoped-counsel-grant', 'home', 'unscoped-counsel', 'counsel', array['legal']),
  ('home-unscoped-finance-grant', 'home', 'unscoped-finance', 'finance', array['compliance']),
  ('away-admin-grant', 'away', 'admin', 'admin', '{}'::text[]),
  ('native-admin-grant', 'native', 'admin', 'admin', '{}'::text[]),
  ('empty-comments-admin-grant', 'empty-comments', 'admin', 'admin', '{}'::text[])
) as grants(grant_label, tenant, actor, role, scopes);

create temporary table export_original_grants as
select m.* from public.memberships as m
where m.company_id in (pg_temp.export_id('home'), pg_temp.export_id('away'), pg_temp.export_id('native'),
  pg_temp.export_id('empty-comments'));

create function pg_temp.export_post(
  p_tenant text, p_previous_revision bigint, p_object_id text, p_metadata jsonb default null,
  p_post boolean default true
)
returns void language plpgsql as $$
declare
  grant_row public.memberships;
  proposal jsonb;
  decision jsonb;
  intent text := case when p_metadata is null then 'post_native' else 'import_ocf' end;
  objects jsonb := jsonb_build_array(jsonb_build_object(
    'id', p_object_id,
    'object_type', case when p_tenant = 'native' or p_metadata is not null then 'ISSUER' else 'STAKEHOLDER' end
  ));
  context jsonb := p_metadata || jsonb_build_object(
    'ocf_version', '1.2.1', 'issuer_id', p_object_id, 'package_sha256', repeat('a', 64)
  );
begin
  select * into strict grant_row from public.memberships
  where company_id = pg_temp.export_id(p_tenant) and user_id = pg_temp.export_id('admin');
  set local role service_role;
  proposal := public.record_equity_proposal(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
    pg_temp.export_id(p_object_id), intent, p_previous_revision, objects, '[]', context
  );
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', grant_row.user_id)::text, true);
  set local role authenticated;
  decision := public.record_equity_decision(grant_row.company_id, (proposal ->> 'request_id')::uuid,
    proposal ->> 'review_sha256', 'approve', grant_row.id, grant_row.updated_at);
  reset role;
  if p_post then
    set local role service_role;
    perform public.commit_equity_posting(
      grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
      (proposal ->> 'request_id')::uuid, (decision ->> 'decision_id')::uuid, p_previous_revision, intent,
      proposal ->> 'review_sha256', proposal ->> 'batch_sha256', objects
    );
    reset role;
  end if;
end;
$$;

create function pg_temp.export_call(
  p_grant_label text, p_revision bigint, p_format text default 'ocf',
  p_changes jsonb default '{}', p_role text default 'authenticated',
  p_is_anonymous jsonb default 'false'
)
returns jsonb language plpgsql as $$
declare
  original export_original_grants;
  args jsonb;
  receipt jsonb;
begin
  select * into strict original from export_original_grants where id = pg_temp.export_id(p_grant_label);
  args := jsonb_build_object(
    'company_id', original.company_id, 'actor_id', original.user_id, 'jwt_actor', original.user_id,
    'membership_id', original.id, 'membership_updated_at', original.updated_at,
    'ledger_revision', p_revision, 'format', p_format
  ) || p_changes;
  perform set_config('request.jwt.claims', (jsonb_build_object('sub', args ->> 'jwt_actor', 'role', p_role)
    || case when p_is_anonymous is null then '{}'::jsonb
      else jsonb_build_object('is_anonymous', p_is_anonymous) end)::text, true);
  execute format('set local role %I', p_role);
  receipt := public.authorize_equity_export(
    (args ->> 'company_id')::uuid, (args ->> 'actor_id')::uuid, (args ->> 'membership_id')::uuid,
    (args ->> 'membership_updated_at')::timestamptz, (args ->> 'ledger_revision')::bigint, args ->> 'format'
  );
  reset role;
  return receipt;
end;
$$;

create function pg_temp.export_audit_count()
returns bigint language sql stable as $$
  select count(*) from public.audit_log
  where company_id in (pg_temp.export_id('home'), pg_temp.export_id('away'), pg_temp.export_id('native'),
    pg_temp.export_id('empty-comments'))
    and action = 'equity.export.authorized';
$$;

create function pg_temp.export_denied(p_sql text, p_code text, p_label text, p_message text default null)
returns void language plpgsql as $$
declare
  before_count bigint := pg_temp.export_audit_count();
  failure_message text;
  failure_detail text;
begin
  begin
    execute p_sql;
    raise exception 'Operation succeeded unexpectedly' using errcode = 'P0099';
  exception when others then
    get stacked diagnostics failure_message = message_text, failure_detail = pg_exception_detail;
    if sqlstate <> p_code or (p_message is not null and (failure_message <> p_message or failure_detail <> '')) then
      raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
    end if;
  end;
  perform pg_temp.export_assert(pg_temp.export_audit_count() = before_count, p_label || ' has no audit');
end;
$$;

create function pg_temp.export_verify(p_receipt jsonb, p_grant_label text, p_revision bigint,
  p_format text, p_manifest jsonb)
returns void language plpgsql as $$
declare
  grant_row export_original_grants;
  entry public.audit_log;
begin
  select * into strict grant_row from export_original_grants where id = pg_temp.export_id(p_grant_label);
  select * into strict entry from public.audit_log where id = (p_receipt ->> 'audit_id')::uuid;
  perform pg_temp.export_assert(p_receipt = jsonb_build_object(
    'company_id', grant_row.company_id, 'actor_id', grant_row.user_id, 'membership_id', grant_row.id,
    'membership_updated_at', grant_row.updated_at, 'ledger_revision', p_revision::text, 'format', p_format,
    'audit_id', entry.id, 'authorized_at', entry.created_at, 'import_manifest', p_manifest
  ), 'exact export receipt and projected context');
  perform pg_temp.export_assert(
    entry.company_id = grant_row.company_id and entry.created_by = grant_row.user_id
    and entry.action = 'equity.export.authorized' and entry.resource_type = 'equity_ledger'
    and entry.resource_id = grant_row.company_id and entry.created_at = entry.updated_at
    and entry.details = jsonb_build_object('ledger_revision', p_revision::text, 'format', p_format),
    'audit contains only minimal export details'
  );
end;
$$;

do $$
declare
  metadata jsonb := '{"as_of":"2024-02-29","generated_at":"2024-03-01t00:00:00.123456789-08:00",
    "comments":["First — example","Second\nline","First — example"]}';
  away_metadata jsonb := '{"as_of":"2025-01-31","generated_at":"2025-02-01T01:02:03Z"}';
  empty_comments jsonb := away_metadata || '{"comments":[]}';
  manifest jsonb := jsonb_build_object('ledger_revision', '1', 'metadata', metadata);
  role_name text;
  before_count bigint;
  receipt jsonb;
begin
  perform pg_temp.export_post('home', 0, 'ocf-home', metadata);
  perform pg_temp.export_post('away', 0, 'ocf-away', away_metadata);
  perform pg_temp.export_post('empty-comments', 0, 'ocf-empty-comments', empty_comments);
  perform pg_temp.export_post('home', 1, 'ocf-draft', away_metadata || '{"comments":["Unposted"]}', false);

  before_count := pg_temp.export_audit_count();
  foreach role_name in array array['admin', 'member', 'counsel', 'finance'] loop
    receipt := pg_temp.export_call('home-' || role_name || '-grant', 1);
    perform pg_temp.export_verify(receipt, 'home-' || role_name || '-grant', 1, 'ocf', manifest);
  end loop;
  perform pg_temp.export_assert(pg_temp.export_audit_count() = before_count + 4,
    'one audit per authorized role request');

  perform pg_temp.export_verify(pg_temp.export_call('home-member-grant', 1, 'csv', p_is_anonymous => null),
    'home-member-grant', 1, 'csv', null);
  perform pg_temp.export_verify(pg_temp.export_call('away-admin-grant', 1),
    'away-admin-grant', 1, 'ocf', jsonb_build_object('ledger_revision', '1', 'metadata', away_metadata));
  perform pg_temp.export_verify(pg_temp.export_call('empty-comments-admin-grant', 1),
    'empty-comments-admin-grant', 1, 'ocf', jsonb_build_object('ledger_revision', '1', 'metadata', empty_comments));
  perform pg_temp.export_verify(pg_temp.export_call('native-admin-grant', 0),
    'native-admin-grant', 0, 'ocf', null);
  perform pg_temp.export_post('native', 0, 'native-issuer');
  perform pg_temp.export_verify(pg_temp.export_call('native-admin-grant', 1),
    'native-admin-grant', 1, 'ocf', null);

  perform pg_temp.export_post('home', 1, 'native-addition');
  perform pg_temp.export_verify(pg_temp.export_call('home-admin-grant', 2),
    'home-admin-grant', 2, 'ocf', manifest);
  perform pg_temp.export_denied(
    'select pg_temp.export_call(''home-admin-grant'', 1)', 'P0002', 'outdated head');
  perform pg_temp.export_denied(
    'select pg_temp.export_call(''home-admin-grant'', 3, ''csv'')', 'P0002', 'future head');

  perform pg_temp.export_post('home', 2, 'second-import', empty_comments);
  perform pg_temp.export_denied(
    'select pg_temp.export_call(''home-admin-grant'', 3)', 'P0002', 'ambiguous imported manifests');
  perform pg_temp.export_verify(pg_temp.export_call('home-admin-grant', 3, 'csv'),
    'home-admin-grant', 3, 'csv', null);
  perform pg_temp.export_post('away', 1, 'away-native');
  perform pg_temp.export_verify(pg_temp.export_call('away-admin-grant', 2),
    'away-admin-grant', 2, 'ocf', jsonb_build_object('ledger_revision', '1', 'metadata', away_metadata));
end;
$$;

do $$
declare
  role_name text;
  field_name text;
  output_format text;
  former_grant export_original_grants;
  invalid_flag jsonb;
begin
  foreach role_name in array array['advisor', 'unscoped-member', 'unscoped-counsel', 'unscoped-finance'] loop
    perform pg_temp.export_denied(format('select pg_temp.export_call(%L, 3, ''csv'')',
      'home-' || role_name || '-grant'), '42501', role_name || ' denied');
  end loop;
  foreach role_name in array array['anon', 'service_role'] loop
    perform pg_temp.export_denied(format(
      'select pg_temp.export_call(''home-admin-grant'', 3, ''csv'', ''{}'', %L)', role_name),
      '42501', role_name || ' has no execute permission');
  end loop;
  foreach invalid_flag in array array['true', '"false"', '"true"', '0', '[]', '{}', 'null']::jsonb[] loop
    perform pg_temp.export_denied(format(
      'select pg_temp.export_call(''home-admin-grant'', 3, ''csv'', p_is_anonymous => %L)', invalid_flag),
      '42501', 'export denies flag ' || invalid_flag::text, 'Equity export authority unavailable');
  end loop;
  update auth.users set banned_until = statement_timestamp() + interval '1 day' where id = pg_temp.export_id('admin');
  perform pg_temp.export_denied(
    'select pg_temp.export_call(''home-admin-grant'', 3, ''csv'', p_is_anonymous => null)',
    '42501', 'active ban denies export to an unchanged admin grant', 'Equity export authority unavailable');
  update auth.users set banned_until = statement_timestamp() - interval '1 day' where id = pg_temp.export_id('admin');
  perform pg_temp.export_verify(pg_temp.export_call('home-admin-grant', 3, 'csv', p_is_anonymous => null),
    'home-admin-grant', 3, 'csv', null);
  update auth.users set banned_until = null where id = pg_temp.export_id('admin');

  perform pg_temp.export_denied($sql$
    select pg_temp.export_call('home-admin-grant', 3, 'csv', '{"jwt_actor":null}')
  $sql$, '42501', 'missing authenticated subject');
  perform pg_temp.export_denied($sql$
    select pg_temp.export_call('home-admin-grant', 3, 'csv',
      jsonb_build_object('jwt_actor', pg_temp.export_id('member')))
  $sql$, '42501', 'cannot impersonate another scoped user');
  perform pg_temp.export_denied($sql$
    select pg_temp.export_call('home-admin-grant', 2, 'csv',
      jsonb_build_object('company_id', pg_temp.export_id('away')))
  $sql$, '42501', 'same actor cannot use a grant for another company');
  perform pg_temp.export_denied($sql$
    select pg_temp.export_call('home-admin-grant', 3, 'csv',
      jsonb_build_object('actor_id', pg_temp.export_id('outsider'), 'jwt_actor', pg_temp.export_id('outsider')))
  $sql$, '42501', 'authenticated user without membership denied');
  perform pg_temp.export_denied($sql$
    select pg_temp.export_call('home-admin-grant', 3, 'csv',
      '{"membership_updated_at":"2026-02-03T04:05:06.123455Z"}')
  $sql$, '42501', 'one microsecond earlier is a different grant version');
  perform pg_temp.export_denied($sql$
    select pg_temp.export_call('home-admin-grant', 3, 'csv', '{"membership_updated_at":"infinity"}')
  $sql$, '22023', 'nonfinite grant version');
  foreach field_name in array array['company_id', 'actor_id', 'membership_id', 'membership_updated_at',
    'ledger_revision', 'format'] loop
    perform pg_temp.export_denied(format(
      'select pg_temp.export_call(''home-admin-grant'', 3, ''csv'', jsonb_build_object(%L, null))', field_name
    ), '22023', 'null ' || field_name);
  end loop;
  foreach output_format in array array['OCF', 'ocf ', 'pdf', ''] loop
    perform pg_temp.export_denied(format('select pg_temp.export_call(''home-admin-grant'', 3, %L)',
      output_format), '22023', 'invalid format');
  end loop;
  perform pg_temp.export_denied(
    'select pg_temp.export_call(''home-admin-grant'', -1, ''csv'')', '22023', 'negative revision');

  select * into strict former_grant from export_original_grants where id = pg_temp.export_id('home-member-grant');
  update public.memberships set workspace_scopes = array['record'] where id = former_grant.id;
  perform pg_temp.export_denied(
    'select pg_temp.export_call(''home-member-grant'', 3, ''csv'')', '42501', 'scope revoked');
  update public.memberships set workspace_scopes = former_grant.workspace_scopes where id = former_grant.id;
  perform pg_temp.export_denied(
    'select pg_temp.export_call(''home-member-grant'', 3, ''csv'')', '42501', 'restored scope has newer version');
  delete from public.memberships where id = former_grant.id;
  perform pg_temp.export_denied(
    'select pg_temp.export_call(''home-member-grant'', 3, ''csv'')', '42501', 'membership removed');
  insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
  values (pg_temp.export_id('restored-grant'), former_grant.company_id, former_grant.user_id, former_grant.role,
    former_grant.workspace_scopes, former_grant.updated_at);
  perform pg_temp.export_denied(
    'select pg_temp.export_call(''home-member-grant'', 3, ''csv'')', '42501', 'same version on new grant ID');
  insert into export_original_grants select * from public.memberships where id = pg_temp.export_id('restored-grant');
  perform pg_temp.export_verify(pg_temp.export_call('restored-grant', 3, 'csv'),
    'restored-grant', 3, 'csv', null);
end;
$$;

create function pg_temp.export_break_audit()
returns trigger language plpgsql as $$
begin
  if current_setting('opencharter.export_audit_failure', true) = tg_when then
    if tg_when = 'BEFORE' then return null; end if;
    raise exception 'Fictional audit storage error' using detail = 'Fictional private diagnostics';
  end if;
  return new;
end;
$$;

create trigger export_test_skip_audit before insert on public.audit_log
for each row when (new.action = 'equity.export.authorized') execute function pg_temp.export_break_audit();
create trigger export_test_fail_audit after insert on public.audit_log
for each row when (new.action = 'equity.export.authorized') execute function pg_temp.export_break_audit();

do $$
declare
  failure_stage text;
  before_count bigint := pg_temp.export_audit_count();
begin
  foreach failure_stage in array array['BEFORE', 'AFTER'] loop
    perform set_config('opencharter.export_audit_failure', failure_stage, true);
    perform pg_temp.export_denied('select pg_temp.export_call(''away-admin-grant'', 2)',
      'P0001', 'audit ' || failure_stage || ' failure', 'Equity export audit unavailable');
  end loop;
  perform set_config('opencharter.export_audit_failure', '', true);

  begin
    perform pg_temp.export_verify(pg_temp.export_call('away-admin-grant', 2, 'csv'),
      'away-admin-grant', 2, 'csv', null);
    perform pg_temp.export_assert(pg_temp.export_audit_count() = before_count + 1,
      'successful authorization inserts audit in the same transaction');
    raise exception 'Roll back the successful authorization' using errcode = 'P0099';
  exception when sqlstate 'P0099' then
    null;
  end;
  perform pg_temp.export_assert(pg_temp.export_audit_count() = before_count,
    'transaction rollback removes the audit');
end;
$$;

drop trigger export_test_skip_audit on public.audit_log;
drop trigger export_test_fail_audit on public.audit_log;

-- A legacy T06 posting can have an intact batch and no review journal lineage.
-- OCF must fail closed instead of retrieving import metadata from another posting.
with fixture as (
  select pg_temp.export_id('native') as company_id, pg_temp.export_id('admin') as actor_id,
    pg_temp.export_id('legacy-import') as posting_id, clock_timestamp() as posted_at,
    '{"id":"legacy-issuer","object_type":"ISSUER"}'::jsonb as object
), posting as (
  insert into public.equity_postings (
    company_id, id, ledger_revision, request_id, approval_id, proposed_by, approved_by, proposed_at,
    approved_at, posted_at, intent, batch_size, batch_sha256
  )
  select company_id, posting_id, 2, pg_temp.export_id('legacy-request'), pg_temp.export_id('legacy-approval'),
    actor_id, actor_id, posted_at, posted_at, posted_at, 'import_ocf', 1,
    opencharter_private.equity_batch_sha256(company_id, 'import_ocf', 1, jsonb_build_array(object))
  from fixture
  returning company_id, id, ledger_revision, source, batch_size
)
insert into public.ocf_objects (
  company_id, posting_id, ledger_revision, source, batch_size, position, object_type, ocf_id, payload
)
select p.company_id, p.id, p.ledger_revision, p.source, p.batch_size, 1, 'ISSUER', 'legacy-issuer', f.object
from posting as p join fixture as f on p.company_id = f.company_id;

set constraints public.equity_postings_complete immediate;
set constraints public.equity_postings_complete deferred;
select pg_temp.export_denied('select pg_temp.export_call(''native-admin-grant'', 2)',
  'P0002', 'import without exact review lineage', 'Equity export manifest unavailable');
select pg_temp.export_verify(pg_temp.export_call('native-admin-grant', 2, 'csv'),
  'native-admin-grant', 2, 'csv', null);
