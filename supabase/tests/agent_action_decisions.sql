-- The database runner rolls back all fictional data and temporary grants in this suite.
create temporary table agent_decision_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.agent_decision_test', gen_random_uuid()::text, true);
end; $$;

create function pg_temp.closure_fixture_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.agent_decision_test') || p_label)::uuid;
$$;

create function pg_temp.closure_fixture_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'Agent action test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.closure_fixture_denied(p_sql text, p_code text, p_label text)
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

create function pg_temp.closure_fixture_claims(p_actor uuid)
returns jsonb language sql stable as $$
  select jsonb_build_object('role', 'authenticated', 'sub', p_actor, 'is_anonymous', false,
    'session_id', s.id)
  from auth.sessions as s where s.user_id = p_actor;
$$;

create function pg_temp.closure_fixture_call(
  p_grant public.memberships, p_run uuid, p_claims jsonb, p_request uuid, p_target uuid,
  p_revision integer, p_document uuid, p_version uuid
)
returns text language sql as $$
  select format('select * from public.propose_obligation_closure(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    p_grant.company_id, p_grant.user_id, p_grant.id, p_grant.updated_at, p_run, p_claims,
    p_request, p_target, p_revision, p_document, p_version);
$$;

insert into auth.users (id, email, email_confirmed_at, is_anonymous)
select pg_temp.closure_fixture_id(actor), pg_temp.closure_fixture_id(actor)::text || '@example.test', now(), false
from unnest(array['admin', 'second-admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember']) as clients(actor);

insert into auth.sessions (id, user_id)
select pg_temp.closure_fixture_id(actor || '-session'), pg_temp.closure_fixture_id(actor)
from unnest(array['admin', 'second-admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember']) as clients(actor);

insert into public.companies (id, name)
select pg_temp.closure_fixture_id(label), 'Fictional Closure Decision Company'
from unnest(array['home', 'foreign']) as tenants(label);

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.closure_fixture_id(tenant), pg_temp.closure_fixture_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', '{}'::text[]), ('home', 'second-admin', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['compliance']),
  ('home', 'finance', 'finance', array['compliance']), ('home', 'counsel', 'counsel', array['legal']),
  ('home', 'advisor', 'advisor', array['fundraising']), ('foreign', 'admin', 'admin', '{}'::text[])
) as grants(tenant, actor, role, scopes);

-- Dummy encodings match the vault fixture shape and contain no key or document material.
insert into public.company_keys (company_id, wrapped_key)
select pg_temp.closure_fixture_id(tenant), jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
  'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
from unnest(array['home', 'foreign']) as tenants(tenant);

insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
select pg_temp.closure_fixture_id(tenant), pg_temp.closure_fixture_id(label), 'Fictional ' || label, 'compliance',
  scope, privileged, pg_temp.closure_fixture_id('admin')
from (values
  ('home', 'receipt', 'compliance', false), ('home', 'other-receipt', 'compliance', false),
  ('home', 'record-file', 'record', false), ('home', 'privileged-file', 'legal', true),
  ('foreign', 'foreign-receipt', 'compliance', false)
) as fixtures(tenant, label, scope, privileged);

insert into public.document_versions (company_id, document_id, id, version_number,
  media_type, size_bytes, content_sha256, encrypted_payload, created_by)
select d.company_id, d.id, pg_temp.closure_fixture_id(label || '-' || version_number), version_number,
  'application/pdf', 0, repeat('0', 64), jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', '', 'tag', repeat('A', 22)), d.created_by
from (values ('receipt', 1), ('receipt', 2), ('other-receipt', 1), ('record-file', 1),
  ('privileged-file', 1), ('foreign-receipt', 1)) as fixtures(label, version_number)
join public.documents as d on d.id = pg_temp.closure_fixture_id(label);

do $$
declare
  actor uuid := pg_temp.closure_fixture_id('admin');
  tenant text;
begin
  perform set_config('request.jwt.claims', pg_temp.closure_fixture_claims(actor)::text, true);
  foreach tenant in array array['home', 'foreign'] loop
    insert into public.obligations (id, company_id, title, kind, due_on, owner_id, rule_reference,
      source_citation, last_reviewed_on, created_at, updated_at, created_by)
    values (pg_temp.closure_fixture_id(tenant || '-obligation'), pg_temp.closure_fixture_id(tenant), 'Fictional filing',
      'deadline', date '2028-06-01', actor, 'Example rule 1', 'Fictional handbook',
      date '2026-01-01', now(), now(), actor);
  end loop;
end;
$$;

create function pg_temp.review_call(p_grant public.memberships, p_action uuid)
returns text language sql as $$
  select format('select public.review_agent_action(%L, %L, %L, %L, %L)', p_grant.company_id,
    p_grant.user_id, p_grant.id, p_grant.updated_at, p_action);
$$;

create function pg_temp.decision_call(
  p_grant public.memberships, p_action uuid, p_review uuid, p_decision text,
  p_document uuid default null, p_version uuid default null
)
returns text language sql as $$
  select format('select public.decide_agent_action(%L, %L, %L, %L, %L, %L, %L, %L, %L)',
    p_grant.company_id, p_grant.user_id, p_grant.id, p_grant.updated_at, p_action, p_review,
    p_decision, p_document, p_version);
$$;

do $$
declare
  home uuid := pg_temp.closure_fixture_id('home');
  foreign_company uuid := pg_temp.closure_fixture_id('foreign');
  actor uuid := pg_temp.closure_fixture_id('admin');
  proposer uuid := pg_temp.closure_fixture_id('member');
  second_admin uuid := pg_temp.closure_fixture_id('second-admin');
  target uuid := pg_temp.closure_fixture_id('home-obligation');
  document uuid := pg_temp.closure_fixture_id('receipt');
  version uuid := pg_temp.closure_fixture_id('receipt-1');
  newer uuid := pg_temp.closure_fixture_id('receipt-2');
  session_id uuid := pg_temp.closure_fixture_id('admin-session');
  claims jsonb := pg_temp.closure_fixture_claims(actor);
  proposer_claims jsonb := pg_temp.closure_fixture_claims(proposer);
  admin_grant public.memberships;
  proposer_grant public.memberships;
  subject_grant public.memberships;
  other_grant public.memberships;
  foreign_grant public.memberships;
  run_id uuid;
  action_ids uuid[] := array[]::uuid[];
  candidate_id uuid;
  expired_id uuid;
  future_id uuid;
  expiry_edge_id uuid;
  replacement_id uuid;
  review_id uuid;
  expired_review_id uuid;
  other_review_id uuid;
  reviewed jsonb;
  receipt jsonb;
  operation text;
  role_name text;
  actor_label text;
  journal text;
  sql text;
  affected bigint;
  index integer;
  boundary timestamptz := clock_timestamp();
  case_row record;
  stored opencharter_private.agent_action_decisions;
begin
  select * into strict admin_grant from public.memberships where company_id = home and user_id = actor;
  select * into strict proposer_grant from public.memberships where company_id = home and user_id = proposer;
  select * into strict other_grant from public.memberships where company_id = home and user_id = second_admin;
  select * into strict foreign_grant from public.memberships where company_id = foreign_company and user_id = actor;
  perform set_config('request.jwt.claims', pg_temp.closure_fixture_claims(proposer)::text, true);
  set local role authenticated;
  select r.run_id into strict run_id from public.create_agent_run(home, proposer, proposer_grant.id,
    proposer_grant.updated_at, 'compliance', 'compliance_close', gen_random_uuid()) as r;
  reset role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  for index in 1..3 loop
    execute pg_temp.closure_fixture_call(proposer_grant, run_id, proposer_claims, gen_random_uuid(),
      target, 1, document, version) into strict case_row;
    action_ids := array_append(action_ids, case_row.action_id);
  end loop;
  reset role;

  -- Equal-to-expiry, past-expiry and future-proposal fixtures without waits or history mutations.
  expiry_edge_id := pg_temp.closure_fixture_id('expiry-edge');
  expired_id := pg_temp.closure_fixture_id('expired');
  future_id := pg_temp.closure_fixture_id('future');
  insert into opencharter_private.agent_actions (
    company_id, id, run_id, request_id, actor_id, membership_id, membership_updated_at,
    obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id, proposed_at, expires_at
  )
  select home, id, run_id, gen_random_uuid(), proposer, proposer_grant.id, proposer_grant.updated_at,
    target, 1, document, version, starts, starts + interval '24 hours'
  from (values (expiry_edge_id, boundary - interval '24 hours'),
    (expired_id, boundary - interval '25 hours'), (future_id, boundary + interval '1 hour')) as times(id, starts);

  -- Simulate a receipt that was valid one microsecond before its action expired.
  insert into opencharter_private.agent_action_reviews (
    company_id, action_id, actor_id, membership_id, membership_updated_at, session_id, reviewed_at
  ) values (home, expiry_edge_id, actor, admin_grant.id, admin_grant.updated_at, session_id,
    boundary - interval '1 microsecond') returning id into strict expired_review_id;

  perform set_config('request.jwt.claims', claims::text, true);
  set local role authenticated;
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, expiry_edge_id, expired_review_id, 'approve'),
    '42501', 'a valid review cannot outlive its action');
  execute pg_temp.review_call(admin_grant, action_ids[1]) into strict reviewed;
  review_id := (reviewed ->> 'review_id')::uuid;
  perform pg_temp.closure_fixture_assert(reviewed @> jsonb_build_object('action_id', action_ids[1], 'company_id', home,
    'run_id', run_id, 'actor_id', proposer, 'reviewer_id', actor, 'reviewer_membership_id', admin_grant.id,
    'reviewer_membership_updated_at', admin_grant.updated_at, 'effect', 'close_obligation',
    'obligation_id', target, 'obligation_revision', 1, 'evidence_document_id', document,
    'evidence_document_version_id', version), 'review binds exact proposal and distinct administrator');
  perform pg_temp.closure_fixture_assert((reviewed ->> 'expires_at')::timestamptz =
    (reviewed ->> 'proposed_at')::timestamptz + interval '24 hours'
    and (reviewed ->> 'reviewed_at')::timestamptz >= (reviewed ->> 'proposed_at')::timestamptz,
    'review discloses the database proposal and expiry boundary');
  foreach candidate_id in array array[expiry_edge_id, expired_id, future_id] loop
    perform pg_temp.closure_fixture_denied(pg_temp.review_call(admin_grant, candidate_id), '42501', 'outside action window');
  end loop;
  perform pg_temp.closure_fixture_denied(pg_temp.review_call(foreign_grant, action_ids[1]), 'P0002', 'foreign action');
  perform pg_temp.closure_fixture_denied(pg_temp.review_call(other_grant, action_ids[1]), '42501', 'substituted actor');
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[1], null, 'approve'), 'P0002',
    'a real review is required');
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[2], review_id, 'approve'), 'P0002',
    'receipt cannot be used for a different action with identical effect');
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(foreign_grant, action_ids[1], review_id, 'approve'), 'P0002',
    'receipt cannot be used in a foreign company');
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[1], review_id, 'approve', document,
    newer), '22023', 'approval cannot substitute inputs');
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[1], review_id, 'execute'), '22023',
    'no execution decision');
  reset role;

  -- A review from a verified administrator cannot be passed to another administrator or session.
  perform set_config('request.jwt.claims', pg_temp.closure_fixture_claims(second_admin)::text, true);
  set local role authenticated;
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(other_grant, action_ids[1], review_id, 'reject'), 'P0002',
    'other administrator cannot reuse receipt');
  reset role;
  insert into auth.sessions (id, user_id) values (pg_temp.closure_fixture_id('other-session'), actor);
  perform set_config('request.jwt.claims',
    jsonb_set(claims, '{session_id}', to_jsonb(pg_temp.closure_fixture_id('other-session')))::text, true);
  set local role authenticated;
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[1], review_id, 'approve'), 'P0002',
    'other session cannot reuse receipt');
  reset role;

  foreach actor_label in array array['member', 'finance', 'counsel', 'advisor', 'nonmember'] loop
    select * into subject_grant from public.memberships
    where company_id = home and user_id = pg_temp.closure_fixture_id(actor_label);
    if not found then
      subject_grant := admin_grant;
      subject_grant.user_id := pg_temp.closure_fixture_id(actor_label);
    end if;
    perform set_config('request.jwt.claims', pg_temp.closure_fixture_claims(subject_grant.user_id)::text, true);
    set local role authenticated;
    perform pg_temp.closure_fixture_denied(pg_temp.review_call(subject_grant, action_ids[1]), '42501', actor_label);
    perform pg_temp.closure_fixture_denied(pg_temp.decision_call(subject_grant, action_ids[1], review_id, 'edit',
      document, newer), '42501', actor_label);
    reset role;
  end loop;

  perform set_config('request.jwt.claims', claims::text, true);
  sql := pg_temp.decision_call(admin_grant, action_ids[1], review_id, 'approve');
  update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = actor;
  set local role authenticated;
  perform pg_temp.closure_fixture_denied(sql, '42501', 'blocked account cannot decide');
  perform pg_temp.closure_fixture_denied(pg_temp.review_call(admin_grant, action_ids[1]), '42501', 'blocked account cannot review');
  reset role;
  update auth.users set banned_until = clock_timestamp() where id = actor;
  update auth.sessions set not_after = clock_timestamp() where id = session_id;
  set local role authenticated;
  perform pg_temp.closure_fixture_denied(sql, '42501', 'expired session cannot decide');
  reset role;
  update auth.sessions set not_after = null where id = session_id;

  set local role authenticated;
  execute sql into strict receipt;
  perform pg_temp.closure_fixture_denied(sql, '23505', 'duplicate approval');
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[1], review_id, 'reject'), '23505',
    'conflicting decision');
  execute pg_temp.review_call(admin_grant, action_ids[2]) into strict reviewed;
  other_review_id := (reviewed ->> 'review_id')::uuid;
  reset role;
  select * into strict stored from opencharter_private.agent_action_decisions as d
  where d.company_id = home and d.action_id = action_ids[1];
  perform pg_temp.closure_fixture_assert(stored.review_id = review_id and stored.decided_by = actor
    and stored.decision = 'approve' and receipt ->> 'decision_id' = stored.id::text
    and stored.decided_at = (receipt ->> 'decided_at')::timestamptz and exists (
      select 1 from public.audit_log as l where l.company_id = home and l.resource_id = action_ids[1]
        and l.action = 'agent.action.approve' and l.created_by = actor and l.created_at = stored.decided_at
    ), 'approval history and audit share exact actor, resource and time');

  update public.memberships set role = 'member', workspace_scopes = array['compliance']
  where company_id = home and id = admin_grant.id returning * into subject_grant;
  set local role authenticated;
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[2], other_review_id, 'edit',
    document, newer), '42501', 'revoked exact admin version');
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(subject_grant, action_ids[2], other_review_id, 'reject'),
    '42501', 'new member grant cannot decide');
  reset role;
  update public.memberships set role = 'admin', workspace_scopes = '{}'::text[]
  where company_id = home and id = admin_grant.id returning * into admin_grant;

  set local role authenticated;
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[2], other_review_id, 'reject'),
    'P0002', 'restoration needs a fresh review under the new grant');
  execute pg_temp.review_call(admin_grant, action_ids[2]) into strict reviewed;
  review_id := (reviewed ->> 'review_id')::uuid;
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[2], review_id, 'edit',
    document, version), '22023', 'edit must change evidence');
  for case_row in select * from (values ('receipt', 'other-receipt-1'), ('record-file', 'record-file-1'),
    ('privileged-file', 'privileged-file-1'), ('foreign-receipt', 'foreign-receipt-1')) as cases(doc, ver) loop
    perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[2], review_id, 'edit',
      pg_temp.closure_fixture_id(case_row.doc), pg_temp.closure_fixture_id(case_row.ver)), 'P0002', 'invalid edit evidence');
  end loop;
  execute pg_temp.decision_call(admin_grant, action_ids[2], review_id, 'edit', document, newer) into strict receipt;
  replacement_id := (receipt ->> 'replacement_action_id')::uuid;
  perform pg_temp.closure_fixture_denied(pg_temp.review_call(admin_grant, action_ids[2]), '23505', 'edited original is terminal');
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, replacement_id, review_id, 'approve'), 'P0002',
    'replacement requires its own review');
  execute pg_temp.review_call(admin_grant, replacement_id) into strict reviewed;
  perform pg_temp.closure_fixture_assert(reviewed @> jsonb_build_object('action_id', replacement_id, 'run_id', run_id,
    'actor_id', proposer, 'obligation_id', target, 'obligation_revision', 1, 'evidence_document_id', document,
    'evidence_document_version_id', newer) and (reviewed ->> 'proposed_at')::timestamptz =
    (receipt ->> 'decided_at')::timestamptz, 'new pending proposal preserves provenance with explicit new evidence');
  execute pg_temp.decision_call(admin_grant, replacement_id, (reviewed ->> 'review_id')::uuid, 'reject')
    into strict receipt;
  perform pg_temp.closure_fixture_denied(pg_temp.review_call(admin_grant, replacement_id), '23505', 'rejected replacement is terminal');

  execute pg_temp.review_call(admin_grant, action_ids[3]) into strict reviewed;
  perform public.save_obligation(home, 'Edited fictional filing', 'deadline', '2028-06-01',
    actor, 'Example rule 1', 'Fictional handbook', '2026-01-01', null, target, 1);
  perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[3], (reviewed ->> 'review_id')::uuid,
    'approve'), 'P0002', 'obligation revision has changed since review');
  reset role;

  perform pg_temp.closure_fixture_assert((select status = 'open' and revision = 2 and evidence_document_id is null
    from public.obligations as o where o.company_id = home and o.id = target)
    and (select count(*) = 3 from opencharter_private.agent_action_decisions as d where d.company_id = home)
    and (select count(*) = 3 from public.audit_log as l where l.company_id = home and l.action like 'agent.action.%'),
    'only approve, edit and reject produced audit rows and the manual edit alone changed the obligation');

  foreach role_name in array array['anon', 'service_role'] loop
    execute format('set local role %I', role_name);
    perform pg_temp.closure_fixture_denied(pg_temp.review_call(admin_grant, action_ids[1]), '42501', role_name);
    perform pg_temp.closure_fixture_denied(pg_temp.decision_call(admin_grant, action_ids[1], review_id, 'approve'), '42501',
      role_name || ' cannot record a human decision even with administrator claims');
    reset role;
  end loop;

  foreach journal in array array['agent_action_reviews', 'agent_action_decisions'] loop
    perform pg_temp.closure_fixture_assert(exists (
      select 1 from pg_catalog.pg_trigger as t
      where t.tgrelid = ('opencharter_private.' || journal)::regclass
        and (t.tgtype & 32) = 32 and t.tgenabled = 'O' and not t.tgisinternal and t.tgqual is null
        and t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
    ), 'journal history has an unconditional truncate guard');
    foreach operation in array array['select * from %s', 'insert into %s default values',
        'update %s set id = gen_random_uuid()', 'delete from %s'] loop
      sql := format(operation, 'opencharter_private.' || journal);
      foreach role_name in array array['authenticated', 'anon', 'service_role'] loop
        execute format('set local role %I', role_name);
        perform pg_temp.closure_fixture_denied(sql, '42501', role_name || ' direct ' || operation);
        reset role;
      end loop;
      if operation like 'update%' or operation like 'delete%' then
        perform pg_temp.closure_fixture_denied(sql, '55000', 'immutable journal ' || journal);
      end if;
      -- Test the policies independently of table grants for every client role.
      grant usage on schema opencharter_private to anon;
      execute format('grant select, insert, update, delete on opencharter_private.%I to authenticated, anon', journal);
      foreach actor_label in array array['admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember', 'anon'] loop
        if actor_label = 'anon' then
          perform set_config('request.jwt.claims', '{"role":"anon"}', true);
          set local role anon;
        else
          select jsonb_build_object('role', 'authenticated', 'sub', pg_temp.closure_fixture_id(actor_label),
            'session_id', pg_temp.closure_fixture_id(actor_label || '-session'), 'is_anonymous', false)
            into reviewed;
          perform set_config('request.jwt.claims', reviewed::text, true);
          set local role authenticated;
        end if;
        perform pg_temp.closure_fixture_assert(row_security_active('opencharter_private.' || journal), 'journal RLS enabled');
        if operation like 'insert%' then
          perform pg_temp.closure_fixture_denied(sql, '42501', actor_label || ' RLS denies insert');
        else
          execute sql;
          get diagnostics affected = row_count;
          perform pg_temp.closure_fixture_assert(affected = 0, actor_label || ' RLS hides rows');
        end if;
        reset role;
      end loop;
      execute format('revoke select, insert, update, delete on opencharter_private.%I from authenticated, anon', journal);
      revoke usage on schema opencharter_private from anon;
    end loop;
  end loop;
end;
$$;
