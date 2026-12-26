-- The database runner rolls back all fictional data and temporary grants in this suite.
create temporary table agent_action_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.agent_action_test', gen_random_uuid()::text, true);
end; $$;

create function pg_temp.action_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.agent_action_test') || p_label)::uuid;
$$;

create function pg_temp.action_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'Agent action test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.action_denied(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Agent action unexpectedly succeeded: %', p_label;
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent action test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.action_claims(p_actor uuid)
returns jsonb language sql stable as $$
  select jsonb_build_object('role', 'authenticated', 'sub', p_actor, 'is_anonymous', false,
    'session_id', s.id)
  from auth.sessions as s where s.user_id = p_actor;
$$;

create function pg_temp.action_call(
  p_grant public.memberships, p_run uuid, p_claims jsonb, p_request uuid, p_target uuid,
  p_revision integer, p_document uuid, p_version uuid
)
returns text language sql as $$
  select format('select * from public.propose_obligation_closure(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    p_grant.company_id, p_grant.user_id, p_grant.id, p_grant.updated_at, p_run, p_claims,
    p_request, p_target, p_revision, p_document, p_version);
$$;

insert into auth.users (id, email, email_confirmed_at, is_anonymous)
select pg_temp.action_id(actor), pg_temp.action_id(actor)::text || '@example.test', now(), false
from unnest(array['admin', 'member', 'finance', 'counsel', 'advisor', 'record-member',
  'equity-finance', 'nonmember']) as clients(actor);

insert into auth.sessions (id, user_id)
select pg_temp.action_id(actor || '-session'), pg_temp.action_id(actor)
from unnest(array['admin', 'member', 'finance', 'counsel', 'advisor', 'record-member',
  'equity-finance', 'nonmember']) as clients(actor);

insert into public.companies (id, name)
select pg_temp.action_id(label), 'Fictional Closure Proposal Company'
from unnest(array['home', 'foreign']) as tenants(label);

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.action_id(tenant), pg_temp.action_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', '{}'::text[]), ('home', 'member', 'member', array['compliance']),
  ('home', 'finance', 'finance', array['compliance']), ('home', 'counsel', 'counsel', array['legal']),
  ('home', 'advisor', 'advisor', array['fundraising']), ('home', 'record-member', 'member', array['record']),
  ('home', 'equity-finance', 'finance', array['equity']), ('foreign', 'admin', 'admin', '{}'::text[])
) as grants(tenant, actor, role, scopes);

-- Dummy encodings match the vault fixture shape and contain no key or document material.
insert into public.company_keys (company_id, wrapped_key)
select pg_temp.action_id(tenant), jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
  'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
from unnest(array['home', 'foreign']) as tenants(tenant);

insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.action_id(tenant), pg_temp.action_id(label), 'Fictional ' || label, 'compliance',
  scope, privileged, pg_temp.action_id('admin')
from (values
  ('home', 'receipt', 'compliance', false), ('home', 'other-receipt', 'compliance', false),
  ('home', 'record-file', 'record', false), ('home', 'privileged-file', 'legal', true),
  ('foreign', 'foreign-file', 'compliance', false)
) as fixtures(tenant, label, scope, privileged);

insert into public.document_versions (company_id, document_id, id, version_number,
  media_type, size_bytes, content_sha256, encrypted_payload, created_by)
select d.company_id, d.id, pg_temp.action_id(label || '-' || version_number), version_number,
  'application/pdf', 0, repeat('0', 64), jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', '', 'tag', repeat('A', 22)), d.created_by
from (values ('receipt', 1), ('receipt', 2), ('other-receipt', 1), ('record-file', 1),
  ('privileged-file', 1), ('foreign-file', 1)) as fixtures(label, version_number)
join public.documents as d on d.id = pg_temp.action_id(label);

do $$
declare
  actor uuid := pg_temp.action_id('admin');
  tenant text;
begin
  perform set_config('request.jwt.claims', pg_temp.action_claims(actor)::text, true);
  foreach tenant in array array['home', 'foreign'] loop
    insert into public.obligations (id, company_id, title, kind, due_on, owner_id, rule_reference,
      source_citation, last_reviewed_on, created_at, updated_at, created_by)
    values (pg_temp.action_id(tenant || '-obligation'), pg_temp.action_id(tenant), 'Fictional filing',
      'deadline', date '2028-06-01', actor, 'Example rule 1', 'Fictional handbook',
      date '2026-01-01', now(), now(), actor);
  end loop;
end;
$$;

do $$
declare
  home uuid := pg_temp.action_id('home');
  target uuid := pg_temp.action_id('home-obligation');
  role_name text;
  actor_label text;
  actor uuid;
  actor_grant public.memberships;
  claims jsonb;
  run_id uuid;
  proposal text;
  operation text;
  affected bigint;
  direct_operations text[] := array[
    'select count(*) from opencharter_private.agent_actions',
    'insert into opencharter_private.agent_actions default values',
    'update opencharter_private.agent_actions set obligation_revision = 9',
    'delete from opencharter_private.agent_actions'
  ];
begin
  perform pg_temp.action_assert(not exists (
    select 1 from pg_catalog.pg_class as c,
      lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) as a
    where c.oid = 'opencharter_private.agent_actions'::regclass and a.grantee = 0
  ), 'PUBLIC has no table grants');

  foreach actor_label in array array['admin', 'member', 'finance', 'counsel', 'advisor',
      'record-member', 'equity-finance', 'nonmember'] loop
    actor := pg_temp.action_id(actor_label);
    claims := pg_temp.action_claims(actor);
    perform set_config('request.jwt.claims', claims::text, true);
    select * into actor_grant from public.memberships where company_id = home and user_id = actor;
    run_id := pg_temp.action_id('missing-run');
    if actor_label in ('admin', 'member', 'finance') then
      set local role authenticated;
      select r.run_id into strict run_id from public.create_agent_run(
        home, actor, actor_grant.id, actor_grant.updated_at, 'compliance', 'compliance_close', gen_random_uuid()
      ) as r;
      reset role;
    end if;
    if actor_label = 'nonmember' then
      actor_grant.company_id := home;
      actor_grant.user_id := actor;
      actor_grant.id := gen_random_uuid();
      actor_grant.updated_at := now();
    end if;
    proposal := pg_temp.action_call(actor_grant, run_id, claims, gen_random_uuid(), target, 1,
      pg_temp.action_id('receipt'), pg_temp.action_id('receipt-1'));

    set local role authenticated;
    perform pg_temp.action_denied(proposal, '42501', actor_label || ' cannot call worker RPC');
    foreach operation in array direct_operations loop
      perform pg_temp.action_denied(operation, '42501', actor_label || ' cannot access table directly');
    end loop;
    reset role;

    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    set local role service_role;
    if actor_label in ('admin', 'member', 'finance') then
      execute proposal;
    else
      perform pg_temp.action_denied(proposal, '42501', actor_label || ' has no closure authority');
    end if;
    reset role;

    grant select, insert, update, delete on opencharter_private.agent_actions to authenticated;
    perform set_config('request.jwt.claims', claims::text, true);
    set local role authenticated;
    perform pg_temp.action_assert(row_security_active('opencharter_private.agent_actions'),
      actor_label || ' is subject to RLS with temporary table grants');
    foreach operation in array direct_operations loop
      if operation like 'insert%' then
        perform pg_temp.action_denied(operation, '42501', actor_label || ' RLS denies insert');
      elsif operation like 'select%' then
        execute operation into affected;
        perform pg_temp.action_assert(affected = 0, actor_label || ' RLS hides rows');
      else
        execute operation;
        get diagnostics affected = row_count;
        perform pg_temp.action_assert(affected = 0, actor_label || ' RLS hides mutation targets');
      end if;
    end loop;
    reset role;
    revoke select, insert, update, delete on opencharter_private.agent_actions from authenticated;
  end loop;

  foreach role_name in array array['anon', 'service_role'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', role_name)::text, true);
    execute format('set local role %I', role_name);
    foreach operation in array direct_operations loop
      perform pg_temp.action_denied(operation, '42501', role_name || ' cannot access table directly');
    end loop;
    if role_name = 'anon' then
      perform pg_temp.action_denied(proposal, '42501', 'anon cannot call worker RPC');
    end if;
    reset role;
  end loop;

  grant usage on schema opencharter_private to anon;
  grant select, insert, update, delete on opencharter_private.agent_actions to anon;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  perform pg_temp.action_assert(row_security_active('opencharter_private.agent_actions'),
    'anonymous requests are subject to RLS');
  foreach operation in array direct_operations loop
    if operation like 'insert%' then
      perform pg_temp.action_denied(operation, '42501', 'anonymous RLS denies insert');
    elsif operation like 'select%' then
      execute operation into affected;
      perform pg_temp.action_assert(affected = 0, 'anonymous RLS hides rows');
    else
      execute operation;
      get diagnostics affected = row_count;
      perform pg_temp.action_assert(affected = 0, 'anonymous RLS hides mutation targets');
    end if;
  end loop;
  reset role;
  revoke select, insert, update, delete on opencharter_private.agent_actions from anon;
  revoke usage on schema opencharter_private from anon;

  perform pg_temp.action_assert((select count(*) = 3 from opencharter_private.agent_actions where company_id = home),
    'only three eligible actor roles stored proposals');
end;
$$;

do $$
declare
  home uuid := pg_temp.action_id('home');
  actor uuid := pg_temp.action_id('admin');
  target uuid := pg_temp.action_id('home-obligation');
  document uuid := pg_temp.action_id('receipt');
  version uuid := pg_temp.action_id('receipt-1');
  latest uuid := pg_temp.action_id('receipt-2');
  actor_grant public.memberships;
  wrong_grant public.memberships;
  claims jsonb := pg_temp.action_claims(actor);
  main_run uuid;
  other_run uuid;
  read_run uuid;
  sweep_run uuid;
  request_key uuid := gen_random_uuid();
  expired_request uuid := gen_random_uuid();
  receipt record;
  replay record;
  proposal text;
  candidate record;
  bad_claims jsonb;
  history_count bigint;
  oldest timestamptz := clock_timestamp() - interval '25 hours';
  start_at timestamptz;
  invalid_state text;
begin
  select * into strict actor_grant from public.memberships where company_id = home and user_id = actor;
  select * into strict wrong_grant from public.memberships
    where company_id = pg_temp.action_id('foreign') and user_id = actor;
  perform set_config('request.jwt.claims', claims::text, true);
  set local role authenticated;
  select r.run_id into main_run from public.create_agent_run(
    home, actor, actor_grant.id, actor_grant.updated_at, 'compliance', 'compliance_close', gen_random_uuid()
  ) as r;
  select r.run_id into other_run from public.create_agent_run(
    home, actor, actor_grant.id, actor_grant.updated_at, 'compliance', 'compliance_close', gen_random_uuid()
  ) as r;
  select r.run_id into read_run from public.create_agent_run(
    home, actor, actor_grant.id, actor_grant.updated_at, 'compliance', 'compliance_obligations', gen_random_uuid()
  ) as r;
  reset role;

  insert into opencharter_private.agent_runs (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task
  ) values (
    home, actor, actor_grant.id, actor_grant.updated_at, 'compliance', 'compliance_sweep', 'compliance_deadlines'
  ) returning id into sweep_run;

  proposal := pg_temp.action_call(actor_grant, main_run, claims, request_key, target, 1, document, version);
  select count(*) into history_count from public.events where company_id = home
    and kind like 'compliance.obligation.%';

  -- Record an expired but correctly bound fixture without sleeping or rewriting any proposal.
  insert into opencharter_private.agent_actions (
    company_id, run_id, request_id, actor_id, membership_id, membership_updated_at,
    obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
    proposed_at, expires_at
  ) values (home, main_run, expired_request, actor, actor_grant.id, actor_grant.updated_at,
    target, 1, document, version, oldest, oldest + interval '24 hours');

  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  start_at := clock_timestamp();
  execute proposal into strict receipt;
  execute proposal into strict replay;
  perform pg_temp.action_assert(to_jsonb(receipt) = to_jsonb(replay), 'exact retry returns the original receipt');
  perform pg_temp.action_assert(receipt.action_id is not null and receipt.company_id = home
    and receipt.run_id = main_run and receipt.actor_id = actor and receipt.membership_id = actor_grant.id
    and receipt.membership_updated_at = actor_grant.updated_at and receipt.effect = 'close_obligation'
    and receipt.obligation_id = target and receipt.obligation_revision = 1
    and receipt.evidence_document_id = document and receipt.evidence_document_version_id = version
    and receipt.proposed_at between start_at and clock_timestamp()
    and receipt.expires_at = receipt.proposed_at + interval '24 hours',
    'receipt binds the selected older version, revision, run, actor, grant and database timestamps');

  perform pg_temp.action_denied(pg_temp.action_call(actor_grant, main_run, claims, expired_request,
    target, 1, document, version), '42501', 'expired request never refreshes its proposal');
  perform pg_temp.action_denied(pg_temp.action_call(actor_grant, main_run, claims, request_key,
    target, 1, document, latest), '23505', 'a request cannot swap to a newer evidence version');
  perform pg_temp.action_denied(pg_temp.action_call(actor_grant, other_run, claims, request_key,
    target, 1, document, version), '23505', 'a request cannot be transferred to another run');
  perform pg_temp.action_denied(pg_temp.action_call(actor_grant, read_run, claims, gen_random_uuid(),
    target, 1, document, version), '42501', 'obligation read run cannot propose');
  perform pg_temp.action_denied(pg_temp.action_call(actor_grant, sweep_run, claims, gen_random_uuid(),
    target, 1, document, version), '42501', 'scheduled run cannot propose');
  perform pg_temp.action_denied(pg_temp.action_call(wrong_grant, main_run, claims, gen_random_uuid(),
    pg_temp.action_id('foreign-obligation'), 1, pg_temp.action_id('foreign-file'),
    pg_temp.action_id('foreign-file-1')), '42501', 'valid other company grant cannot claim this run');
  perform pg_temp.action_denied(pg_temp.action_call(actor_grant, main_run, claims, gen_random_uuid(),
    pg_temp.action_id('foreign-obligation'), 1, document, version), 'P0002', 'foreign obligation unavailable');
  perform pg_temp.action_denied(pg_temp.action_call(actor_grant, main_run, claims, gen_random_uuid(),
    target, 1, document, null), '22023', 'requires an exact evidence version');
  perform pg_temp.action_denied(pg_temp.action_call(actor_grant, main_run, claims, null,
    target, 1, document, version), '22023', 'requires a stable request ID');

  for candidate in select * from (values
    ('receipt', 'missing-version'), ('receipt', 'other-receipt-1'), ('receipt', 'foreign-file-1'),
    ('foreign-file', 'foreign-file-1'), ('record-file', 'record-file-1'), ('privileged-file', 'privileged-file-1')
  ) as cases(document_label, version_label) loop
    perform pg_temp.action_denied(pg_temp.action_call(actor_grant, main_run, claims, gen_random_uuid(),
      target, 1, pg_temp.action_id(candidate.document_label), pg_temp.action_id(candidate.version_label)),
      'P0002', candidate.document_label || ' / ' || candidate.version_label || ' cannot supply evidence');
  end loop;

  foreach bad_claims in array array[null::jsonb, claims - 'session_id',
      jsonb_set(claims, '{sub}', to_jsonb(pg_temp.action_id('member'))),
      jsonb_set(claims, '{session_id}', to_jsonb(pg_temp.action_id('member-session'))),
      jsonb_set(claims, '{is_anonymous}', 'true'),
      jsonb_set(claims, '{role}', '"service_role"')] loop
    perform pg_temp.action_denied(pg_temp.action_call(actor_grant, main_run, bad_claims, gen_random_uuid(),
      target, 1, document, version), '42501', 'substituted or missing actor claims');
  end loop;
  perform pg_temp.action_denied(format(
    'update opencharter_private.agent_runs set status = %L where company_id = %L and id = %L',
    'running', home, main_run), '42501', 'worker cannot fabricate a run status by direct mutation');
  reset role;

  perform pg_temp.action_assert((select count(*) = 1 from opencharter_private.agent_actions as a
      where a.company_id = home and a.request_id = request_key),
    'successful request and exact retry stored a single proposal');
  perform pg_temp.action_assert((select status = 'open' and revision = 1
      and evidence_document_id is null and evidence_document_version_id is null
      from public.obligations where company_id = home and id = target)
    and (select count(*) = history_count from public.events where company_id = home
      and kind like 'compliance.obligation.%'), 'proposal did not mutate the obligation or its history');
  perform pg_temp.action_denied(format('update opencharter_private.agent_actions set expires_at = now()
    where company_id = %L and id = %L', home, receipt.action_id), '55000', 'proposal cannot be rewritten');
  perform pg_temp.action_denied(format('delete from opencharter_private.agent_actions
    where company_id = %L and id = %L', home, receipt.action_id), '55000', 'proposal cannot be deleted');
  perform pg_temp.action_assert(exists (
    select 1 from pg_catalog.pg_trigger as t
    where t.tgrelid = 'opencharter_private.agent_actions'::regclass
      and (t.tgtype & 32) = 32 and t.tgenabled = 'O' and not t.tgisinternal and t.tgqual is null
      and t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
  ), 'proposal history has an unconditional truncate guard');

  foreach invalid_state in array array['failed', 'cancelled', 'succeeded'] loop
    update opencharter_private.agent_runs set status = invalid_state where company_id = home and id = main_run;
    set local role service_role;
    perform pg_temp.action_denied(proposal, '42501', invalid_state || ' run cannot return a proposal');
    reset role;
  end loop;
  update opencharter_private.agent_runs set status = 'running' where company_id = home and id = main_run;
  set local role service_role;
  execute proposal into strict replay;
  perform pg_temp.action_assert(to_jsonb(receipt) = to_jsonb(replay), 'running run still returns the exact receipt');
  reset role;

  update auth.sessions set not_after = clock_timestamp() where id = pg_temp.action_id('admin-session');
  set local role service_role;
  perform pg_temp.action_denied(proposal, '42501', 'expired session cannot replay');
  reset role;
  update auth.sessions set not_after = null where id = pg_temp.action_id('admin-session');

  perform set_config('request.jwt.claims', claims::text, true);
  set local role authenticated;
  perform public.save_obligation(home, 'Edited fictional filing', 'deadline', '2028-06-01',
    actor, 'Example rule 1', 'Fictional handbook', '2026-01-01', null, target, 1);
  reset role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  perform pg_temp.action_denied(proposal, 'P0002', 'old obligation revision cannot replay');
  perform pg_temp.action_denied(pg_temp.action_call(actor_grant, main_run, claims, request_key,
    target, 2, document, version), '23505', 'a request cannot adopt the changed revision');
  reset role;

  perform set_config('request.jwt.claims', claims::text, true);
  set local role authenticated;
  perform public.close_obligation(home, target, 2, document, version);
  reset role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  perform pg_temp.action_denied(pg_temp.action_call(actor_grant, main_run, claims, gen_random_uuid(),
    target, 3, document, version), 'P0002', 'completed obligation cannot be proposed again');
  reset role;

  update public.memberships set workspace_scopes = array['record'] where company_id = home and id = actor_grant.id
    returning * into wrong_grant;
  set local role service_role;
  perform pg_temp.action_denied(proposal, '42501', 'stale grant is rejected before resource lookup');
  perform pg_temp.action_denied(pg_temp.action_call(wrong_grant, main_run, claims, request_key,
    target, 1, document, version), '42501', 'current grant cannot be substituted into an existing run');
  reset role;
end;
$$;
