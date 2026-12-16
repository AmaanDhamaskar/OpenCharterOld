-- The database runner rolls back all fictional data and temporary grants in this suite.
-- Test T15's direct checks independently of the production T68 lease gate.
grant execute on function public.execute_obligation_closure(uuid, uuid, uuid, uuid) to service_role;

create temporary table agent_closure_execution_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.agent_closure_execution_test', gen_random_uuid()::text, true);
end; $$;

create function pg_temp.execute_closure_fixture_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.agent_closure_execution_test') || p_label)::uuid;
$$;

create function pg_temp.execute_closure_fixture_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'Agent closure test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.execute_closure_fixture_denied(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Agent closure unexpectedly succeeded: %', p_label using errcode = 'OC014';
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent closure test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.execute_closure_fixture_claims(p_actor uuid)
returns jsonb language sql stable as $$
  select jsonb_build_object('role', 'authenticated', 'sub', p_actor, 'is_anonymous', false,
    'session_id', s.id)
  from auth.sessions as s where s.user_id = p_actor;
$$;

insert into auth.users (id, email, email_confirmed_at, is_anonymous)
select pg_temp.execute_closure_fixture_id(actor), pg_temp.execute_closure_fixture_id(actor)::text || '@example.test', now(), false
from unnest(array['admin', 'second-admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember']) as clients(actor);

insert into auth.sessions (id, user_id)
select pg_temp.execute_closure_fixture_id(actor || '-session'), pg_temp.execute_closure_fixture_id(actor)
from unnest(array['admin', 'second-admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember']) as clients(actor);

insert into public.companies (id, name)
select pg_temp.execute_closure_fixture_id(label), 'Fictional Closure Decision Company'
from unnest(array['home', 'foreign']) as tenants(label);

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.execute_closure_fixture_id(tenant), pg_temp.execute_closure_fixture_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', '{}'::text[]), ('home', 'second-admin', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['compliance']),
  ('home', 'finance', 'finance', array['compliance']), ('home', 'counsel', 'counsel', array['legal']),
  ('home', 'advisor', 'advisor', array['fundraising']), ('foreign', 'admin', 'admin', '{}'::text[])
) as grants(tenant, actor, role, scopes);

-- Dummy encodings match the vault fixture shape and contain no key or document material.
insert into public.company_keys (company_id, wrapped_key)
select pg_temp.execute_closure_fixture_id(tenant), jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
  'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
from unnest(array['home', 'foreign']) as tenants(tenant);

insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.execute_closure_fixture_id(tenant), pg_temp.execute_closure_fixture_id(label), 'Fictional ' || label, 'compliance',
  scope, privileged, pg_temp.execute_closure_fixture_id('admin')
from (values
  ('home', 'receipt', 'compliance', false), ('home', 'other-receipt', 'compliance', false),
  ('home', 'record-file', 'record', false), ('home', 'privileged-file', 'legal', true),
  ('foreign', 'foreign-receipt', 'compliance', false)
) as fixtures(tenant, label, scope, privileged);

insert into public.document_versions (company_id, document_id, id, version_number,
  media_type, size_bytes, content_sha256, encrypted_payload, created_by)
select d.company_id, d.id, pg_temp.execute_closure_fixture_id(label || '-' || version_number), version_number,
  'application/pdf', 0, repeat('0', 64), jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', '', 'tag', repeat('A', 22)), d.created_by
from (values ('receipt', 1), ('receipt', 2), ('other-receipt', 1), ('record-file', 1),
  ('privileged-file', 1), ('foreign-receipt', 1)) as fixtures(label, version_number)
join public.documents as d on d.id = pg_temp.execute_closure_fixture_id(label);

do $$
declare
  actor uuid := pg_temp.execute_closure_fixture_id('admin');
  label text;
begin
  perform set_config('request.jwt.claims', pg_temp.execute_closure_fixture_claims(actor)::text, true);
  foreach label in array array['main', 'changed', 'human', 'expired', 'stale', 'ineligible', 'revoked', 'self'] loop
    insert into public.obligations (id, company_id, title, kind, due_on, owner_id, rule_reference,
      source_citation, last_reviewed_on, created_at, updated_at, created_by)
    values (pg_temp.execute_closure_fixture_id(label || '-obligation'), pg_temp.execute_closure_fixture_id('home'), 'Fictional filing',
      'deadline', date '2028-06-01', actor, 'Example rule 1', 'Fictional handbook',
      date '2026-01-01', now(), now(), actor);
  end loop;
end;
$$;

create function pg_temp.execute_closure_call(p_company uuid, p_run uuid, p_action uuid, p_decision uuid)
returns text language sql as $$
  select format('select public.execute_obligation_closure(%L, %L, %L, %L)',
    p_company, p_run, p_action, p_decision);
$$;

create function pg_temp.fail_closure_audit()
returns trigger language plpgsql as $$
begin
  if current_setting('opencharter.closure_audit_failure', true) = 'on' then
    raise exception 'Fictional audit write failure' using errcode = 'OC016';
  end if;
  return new;
end;
$$;

create trigger closure_test_audit_failure before insert on public.audit_log
for each row when (new.action = 'agent.action.execute') execute function pg_temp.fail_closure_audit();

do $$
<<fixture>>
declare
  home uuid := pg_temp.execute_closure_fixture_id('home');
  foreign_company uuid := pg_temp.execute_closure_fixture_id('foreign');
  admin_id uuid := pg_temp.execute_closure_fixture_id('admin');
  proposer uuid := pg_temp.execute_closure_fixture_id('member');
  document uuid := pg_temp.execute_closure_fixture_id('receipt');
  version uuid := pg_temp.execute_closure_fixture_id('receipt-1');
  newer uuid := pg_temp.execute_closure_fixture_id('receipt-2');
  admin_claims jsonb := pg_temp.execute_closure_fixture_claims(admin_id);
  proposer_claims jsonb := pg_temp.execute_closure_fixture_claims(proposer);
  admin_grant public.memberships;
  proposer_grant public.memberships;
  run_id uuid;
  admin_run_id uuid;
  approval jsonb;
  approval_by_case jsonb := '{}'::jsonb;
  action_by_case jsonb := '{}'::jsonb;
  calls jsonb := '{}'::jsonb;
  action_id uuid;
  decision_id uuid;
  review_id uuid;
  target uuid;
  replacement_id uuid;
  competing_call text;
  sql text;
  label text;
  role_name text;
  actor_label text;
  operation text;
  affected bigint;
  receipt jsonb;
  retry jsonb;
  executed_at timestamptz;
  expired_at timestamptz := clock_timestamp() - interval '1 hour';
  scenario record;
begin
  select * into strict admin_grant from public.memberships where company_id = home and user_id = admin_id;
  select * into strict proposer_grant from public.memberships where company_id = home and user_id = proposer;

  perform set_config('request.jwt.claims', proposer_claims::text, true);
  set local role authenticated;
  select r.run_id into strict run_id
  from public.create_agent_run(home, proposer, proposer_grant.id, proposer_grant.updated_at,
    'compliance', 'compliance_close', gen_random_uuid()) as r;
  perform set_config('request.jwt.claims', admin_claims::text, true);
  select r.run_id into strict admin_run_id
  from public.create_agent_run(home, admin_id, admin_grant.id, admin_grant.updated_at,
    'compliance', 'compliance_close', gen_random_uuid()) as r;
  set local role none;

  for scenario in
    select * from (values
      ('approved', 'main', 'approve'), ('competing', 'main', 'approve'),
      ('pending', 'main', null), ('rejected', 'main', 'reject'), ('edited', 'main', 'edit'),
      ('changed', 'changed', 'approve'), ('human', 'human', 'approve'),
      ('revoked', 'revoked', 'approve'), ('self', 'self', 'approve')
    ) as cases(label, obligation, outcome)
  loop
    target := pg_temp.execute_closure_fixture_id(scenario.obligation || '-obligation');
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    set local role service_role;
    if scenario.label = 'self' then
      select a.action_id into strict action_id from public.propose_obligation_closure(home,
        admin_id, admin_grant.id, admin_grant.updated_at, admin_run_id, admin_claims,
        gen_random_uuid(), target, 1, document, version) as a;
    else
      select a.action_id into strict action_id from public.propose_obligation_closure(home,
        proposer, proposer_grant.id, proposer_grant.updated_at, run_id, proposer_claims,
        gen_random_uuid(), target, 1, document, version) as a;
    end if;
    set local role none;
    action_by_case := action_by_case || jsonb_build_object(scenario.label, action_id);
    decision_id := gen_random_uuid();
    if scenario.outcome is not null then
      perform set_config('request.jwt.claims', admin_claims::text, true);
      set local role authenticated;
      review_id := (public.review_agent_action(home, admin_id, admin_grant.id, admin_grant.updated_at,
        action_id) ->> 'review_id')::uuid;
      approval := public.decide_agent_action(home, admin_id, admin_grant.id, admin_grant.updated_at,
        action_id, review_id, scenario.outcome, case when scenario.outcome = 'edit' then document end,
        case when scenario.outcome = 'edit' then newer end);
      set local role none;
      approval_by_case := approval_by_case || jsonb_build_object(scenario.label, approval);
      decision_id := (approval ->> 'decision_id')::uuid;
    end if;
    calls := calls || jsonb_build_object(scenario.label, pg_temp.execute_closure_call(home,
      case when scenario.label = 'self' then admin_run_id else run_id end, action_id, decision_id));
  end loop;

  -- Construct impossible-at-review fixtures with valid foreign keys. The worker
  -- must check the exact evidence relation and expiry even with recorded approvals.
  for scenario in
    select * from (values
      ('expired', 'receipt', 'receipt-1', expired_at),
      ('stale', 'receipt', 'other-receipt-1', expired_at + interval '2 hours'),
      ('ineligible', 'record-file', 'record-file-1', expired_at + interval '2 hours')
    ) as cases(label, evidence_doc, evidence_version, expiry)
  loop
    target := pg_temp.execute_closure_fixture_id(scenario.label || '-obligation');
    insert into opencharter_private.agent_actions (company_id, run_id, request_id, actor_id, membership_id,
      membership_updated_at, obligation_id, obligation_revision, evidence_document_id,
      evidence_document_version_id, proposed_at, expires_at)
    values (home, run_id, gen_random_uuid(), proposer, proposer_grant.id, proposer_grant.updated_at, target, 1,
      pg_temp.execute_closure_fixture_id(scenario.evidence_doc),
      pg_temp.execute_closure_fixture_id(scenario.evidence_version),
      scenario.expiry - interval '24 hours', scenario.expiry)
    returning id into action_id;

    insert into opencharter_private.agent_action_reviews
      (company_id, action_id, actor_id, membership_id, membership_updated_at, session_id, reviewed_at)
    values (home, action_id, admin_id, admin_grant.id, admin_grant.updated_at,
      (admin_claims ->> 'session_id')::uuid, least(clock_timestamp() - interval '2 minutes', scenario.expiry - interval '2 minutes'))
    returning id into review_id;

    insert into opencharter_private.agent_action_decisions (company_id, action_id, review_id,
      decided_by, decision, decided_at)
    values (home, action_id, review_id, admin_id, 'approve',
      least(clock_timestamp() - interval '1 minute', scenario.expiry - interval '1 minute'))
    returning id into decision_id;
    calls := calls || jsonb_build_object(scenario.label,
      pg_temp.execute_closure_call(home, run_id, action_id, decision_id));
  end loop;

  action_id := (action_by_case ->> 'approved')::uuid;
  decision_id := (approval_by_case #>> '{approved,decision_id}')::uuid;
  replacement_id := (approval_by_case #>> '{edited,replacement_action_id}')::uuid;
  sql := calls ->> 'approved';
  competing_call := calls ->> 'competing';
  target := pg_temp.execute_closure_fixture_id('main-obligation');

  -- Human closure and revision updates still record their ordinary history.
  perform set_config('request.jwt.claims', admin_claims::text, true);
  set local role authenticated;
  perform public.save_obligation(home, 'Changed fictional filing', 'deadline', '2028-06-01',
    admin_id, 'Example rule 1', 'Fictional handbook', '2026-01-01', null,
    pg_temp.execute_closure_fixture_id('changed-obligation'), 1);
  perform public.close_obligation(home, pg_temp.execute_closure_fixture_id('human-obligation'), 1, document, newer);
  perform pg_temp.execute_closure_fixture_denied(sql, '42501', 'authenticated admin cannot execute');
  set local role anon;
  perform pg_temp.execute_closure_fixture_denied(sql, '42501', 'anonymous caller cannot execute');
  set local role none;

  -- A worker's JWT subject is unrelated to the completion actor.
  perform set_config('request.jwt.claims', proposer_claims::text, true);
  set local role service_role;
  foreach label in array array['pending', 'rejected', 'edited', 'changed', 'human', 'stale', 'ineligible'] loop
    perform pg_temp.execute_closure_fixture_denied(calls ->> label, 'P0002', label);
  end loop;
  perform pg_temp.execute_closure_fixture_denied(calls ->> 'expired', '42501', 'expired approval');
  perform pg_temp.execute_closure_fixture_denied(
    pg_temp.execute_closure_call(home, run_id, replacement_id, (approval_by_case #>> '{edited,decision_id}')::uuid),
    'P0002', 'replacement requires its own approval');
  perform pg_temp.execute_closure_fixture_denied(
    pg_temp.execute_closure_call(foreign_company, run_id, action_id, decision_id), 'P0002', 'cross-company');
  perform pg_temp.execute_closure_fixture_denied(
    pg_temp.execute_closure_call(home, admin_run_id, action_id, decision_id), 'P0002', 'wrong run');
  perform pg_temp.execute_closure_fixture_denied(
    pg_temp.execute_closure_call(home, run_id, gen_random_uuid(), decision_id), 'P0002', 'fabricated action');
  perform pg_temp.execute_closure_fixture_denied(
    pg_temp.execute_closure_call(home, run_id, action_id, gen_random_uuid()), 'P0002', 'fabricated decision');
  set local role none;

  foreach label in array array['failed', 'cancelled'] loop
    update opencharter_private.agent_runs as r set status = label where r.company_id = home and r.id = run_id;
    set local role service_role;
    perform pg_temp.execute_closure_fixture_denied(sql, '42501', label || ' run');
    set local role none;
  end loop;
  update opencharter_private.agent_runs as r set status = 'succeeded' where r.company_id = home and r.id = run_id;

  update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = proposer;
  set local role service_role;
  perform pg_temp.execute_closure_fixture_denied(sql, '42501', 'proposer account banned');
  set local role none;
  update auth.users set banned_until = null where id = proposer;
  update auth.users set deleted_at = clock_timestamp() where id = admin_id;
  set local role service_role;
  perform pg_temp.execute_closure_fixture_denied(sql, '42501', 'approver account disabled');
  set local role none;
  update auth.users set deleted_at = null where id = admin_id;

  -- A failed audit must roll back the preceding receipt, record and event.
  perform set_config('opencharter.closure_audit_failure', 'on', true);
  set local role service_role;
  perform pg_temp.execute_closure_fixture_denied(sql, 'OC016', 'injected audit rollback');
  set local role none;
  perform set_config('opencharter.closure_audit_failure', 'off', true);
  perform pg_temp.execute_closure_fixture_assert(
    (select o.status = 'open' and o.revision = 1 and o.evidence_document_version_id is null
      from public.obligations as o where o.company_id = home and o.id = target)
    and not exists (select 1 from opencharter_private.agent_action_executions where company_id = home)
    and not exists (select 1 from public.events as e where e.company_id = home
      and e.kind = 'compliance.obligation.completed' and e.payload ->> 'record_id' = target::text)
    and not exists (select 1 from public.audit_log where company_id = home and action = 'agent.action.execute'),
    'all agent closure writes rolled back');

  -- The review session can end before asynchronous execution.
  update auth.sessions set not_after = clock_timestamp() - interval '1 second'
  where id = (admin_claims ->> 'session_id')::uuid;
  set local role service_role;
  execute sql into strict receipt;
  execute sql into strict retry;
  perform pg_temp.execute_closure_fixture_assert(receipt = retry, 'ambiguous response retries return exact receipt');
  perform pg_temp.execute_closure_fixture_denied(competing_call, 'P0002', 'another approval cannot close the same obligation');
  execute (calls ->> 'self') into strict retry;
  set local role none;
  perform pg_temp.execute_closure_fixture_assert(retry ->> 'completed_by' = admin_id::text,
    'an administrator can propose and approve with the same exact grant');

  executed_at := (receipt ->> 'executed_at')::timestamptz;
  perform pg_temp.execute_closure_fixture_assert(receipt @> jsonb_build_object(
    'company_id', home, 'run_id', run_id, 'action_id', action_id, 'decision_id', decision_id,
    'obligation_id', target, 'obligation_revision', 2, 'completed_by', admin_id,
    'evidence_document_id', document, 'evidence_document_version_id', version), 'exact completion receipt');
  perform pg_temp.execute_closure_fixture_assert((select o.status = 'completed' and o.revision = 2
    and o.completed_by = admin_id and o.completed_at = executed_at and o.updated_at = executed_at
    and o.evidence_document_id = document and o.evidence_document_version_id = version
    from public.obligations as o where o.company_id = home and o.id = target), 'exact obligation effect');
  perform pg_temp.execute_closure_fixture_assert((select count(*) = 1 and bool_and(
    e.created_by = admin_id and e.created_at = executed_at and e.workspace_scope = 'compliance'
    and e.payload #>> '{before,status}' = 'open' and e.payload #>> '{after,status}' = 'completed'
    and e.payload #>> '{source,document_version_id}' = version::text)
    from public.events as e where e.company_id = home and e.kind = 'compliance.obligation.completed'
      and e.payload ->> 'record_id' = target::text), 'one standard history event with the approved evidence');
  perform pg_temp.execute_closure_fixture_assert((select count(*) = 1 and bool_and(
    l.created_by = admin_id and l.created_at = executed_at and l.details @> jsonb_build_object(
      'execution_id', receipt ->> 'execution_id', 'decision_id', decision_id,
      'run_id', run_id, 'obligation_id', target))
    from public.audit_log as l where l.company_id = home and l.action = 'agent.action.execute'
      and l.resource_type = 'agent_action' and l.resource_id = action_id), 'one audit with the exact execution identity');
  perform pg_temp.execute_closure_fixture_assert((select count(*) = 1 and bool_and(
    e.id = (receipt ->> 'execution_id')::uuid and e.executed_at = fixture.executed_at)
    from opencharter_private.agent_action_executions as e where e.company_id = home and e.action_id = fixture.action_id),
    'one immutable execution record');
  perform pg_temp.execute_closure_fixture_assert((select count(*) = 1 and bool_and(
    e.created_by = admin_id and e.payload #>> '{source,document_version_id}' = newer::text)
    from public.events as e where e.company_id = home and e.kind = 'compliance.obligation.completed'
      and e.payload ->> 'record_id' = pg_temp.execute_closure_fixture_id('human-obligation')::text),
    'direct human closure retains its ordinary event');

  -- Roll back the approver edits to test proposer loss independently.
  begin
    update public.memberships set role = 'member', workspace_scopes = array['compliance']
    where company_id = home and id = admin_grant.id;
    set local role service_role;
    perform pg_temp.execute_closure_fixture_denied(calls ->> 'revoked', '42501', 'approver grant narrowed');
    set local role none;
    update public.memberships set role = 'admin', workspace_scopes = '{}'
    where company_id = home and id = admin_grant.id;
    set local role service_role;
    perform pg_temp.execute_closure_fixture_denied(calls ->> 'revoked', '42501', 'restored approver grant is a new version');
    set local role none;
    raise exception using errcode = 'OC015', message = 'Roll back fictional approver edits';
  exception when sqlstate 'OC015' then
    null;
  end;

  update public.memberships set workspace_scopes = '{}' where company_id = home and id = proposer_grant.id;
  set local role service_role;
  perform pg_temp.execute_closure_fixture_denied(calls ->> 'revoked', '42501', 'proposer grant narrowed');
  set local role none;
  update public.memberships set workspace_scopes = array['compliance']
  where company_id = home and id = proposer_grant.id;
  set local role service_role;
  perform pg_temp.execute_closure_fixture_denied(calls ->> 'revoked', '42501', 'restored proposer grant is a new version');
  execute sql into strict retry;
  perform pg_temp.execute_closure_fixture_assert(receipt = retry, 'committed receipt survives authority loss');
  perform pg_temp.execute_closure_fixture_denied(
    pg_temp.execute_closure_call(home, run_id, action_id, (approval_by_case #>> '{competing,decision_id}')::uuid),
    'P0002', 'receipt retry still requires the exact approving decision');
  set local role none;

  perform pg_temp.execute_closure_fixture_assert(exists (
    select 1 from pg_catalog.pg_trigger as t
    where t.tgrelid = 'opencharter_private.agent_action_executions'::regclass
      and (t.tgtype & 32) = 32 and t.tgenabled = 'O' and not t.tgisinternal and t.tgqual is null
      and t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
  ), 'journal history has an unconditional truncate guard');

  foreach operation in array array[
    'select * from opencharter_private.agent_action_executions',
    'insert into opencharter_private.agent_action_executions default values',
    'update opencharter_private.agent_action_executions set id = gen_random_uuid()',
    'delete from opencharter_private.agent_action_executions'
  ] loop
    foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
      execute format('set local role %I', role_name);
      perform pg_temp.execute_closure_fixture_denied(operation, '42501', role_name || ' direct journal access');
      set local role none;
    end loop;
    if operation like 'update%' or operation like 'delete%' then
      perform pg_temp.execute_closure_fixture_denied(operation, '55000', 'journal is append-only');
    end if;

    -- Temporarily grant access in the rollback suite to exercise RLS independently.
    grant usage on schema opencharter_private to anon;
    grant select, insert, update, delete on opencharter_private.agent_action_executions to anon, authenticated;
    foreach actor_label in array array['admin', 'second-admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember', 'anon'] loop
      if actor_label = 'anon' then
        perform set_config('request.jwt.claims', '{"role":"anon"}', true);
        set local role anon;
      else
        perform set_config('request.jwt.claims', pg_temp.execute_closure_fixture_claims(
          pg_temp.execute_closure_fixture_id(actor_label))::text, true);
        set local role authenticated;
      end if;
      perform pg_temp.execute_closure_fixture_assert(
        row_security_active('opencharter_private.agent_action_executions'), 'execution journal has active RLS');
      if operation like 'insert%' then
        perform pg_temp.execute_closure_fixture_denied(operation, '42501', actor_label || ' RLS insert');
      else
        execute operation;
        get diagnostics affected = row_count;
        perform pg_temp.execute_closure_fixture_assert(affected = 0, actor_label || ' RLS row denial');
      end if;
      set local role none;
    end loop;
    revoke select, insert, update, delete on opencharter_private.agent_action_executions from anon, authenticated;
    revoke usage on schema opencharter_private from anon;
  end loop;
end;
$$;

revoke execute on function public.execute_obligation_closure(uuid, uuid, uuid, uuid) from service_role;
