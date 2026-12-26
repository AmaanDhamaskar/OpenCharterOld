-- The database runner rolls back all fictional data in this suite.
do $$ begin
  perform set_config('opencharter.inbox_test', gen_random_uuid()::text, true);
end; $$;

create function pg_temp.inbox_id(label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.inbox_test') || label)::uuid;
$$;

create function pg_temp.inbox_claims(actor uuid, session_id uuid)
returns text language sql as $$
  select jsonb_build_object('sub', actor, 'role', 'authenticated',
    'is_anonymous', false, 'session_id', session_id)::text;
$$;

create function pg_temp.inbox_assert(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'Agent inbox test failed: %', label;
  end if;
end;
$$;

create function pg_temp.inbox_deny(statement text, expected text, label text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Agent inbox test unexpectedly succeeded: %', label using errcode = 'OC076';
exception when others then
  if sqlstate <> expected then
    raise exception 'Agent inbox test failed: % (expected %, got %)', label, expected, sqlstate;
  end if;
end;
$$;

create function pg_temp.inbox_page(
  grant_row public.memberships, page_size integer default 25,
  before_time timestamptz default null, before_id uuid default null
)
returns uuid[] language sql as $$
  select array(select a.action_id from public.list_pending_agent_actions(grant_row.company_id,
    grant_row.user_id, grant_row.id, grant_row.updated_at, page_size, before_time, before_id) as a);
$$;

create function pg_temp.inbox_outcome(
  grant_row public.memberships, action_id uuid, review_id uuid, decision_id uuid default null
)
returns jsonb language sql as $$
  select public.read_agent_action_outcome(grant_row.company_id, grant_row.user_id,
    grant_row.id, grant_row.updated_at, action_id, review_id, decision_id);
$$;

create function pg_temp.inbox_receipt(
  grant_row public.memberships, action_id uuid, review_id uuid, decision_id uuid default null
)
returns jsonb language sql as $$
  select public.read_agent_action_receipt(grant_row.company_id, grant_row.user_id,
    grant_row.id, grant_row.updated_at, action_id, review_id, decision_id);
$$;

create function pg_temp.inbox_assert_snapshot(
  grant_row public.memberships, expected_review jsonb, label text,
  expected_replacement jsonb default null, decision_id uuid default null
)
returns void language sql as $$
  select pg_temp.inbox_assert(
    pg_temp.inbox_receipt(grant_row, (expected_review ->> 'action_id')::uuid,
      (expected_review ->> 'review_id')::uuid, decision_id) = jsonb_build_object(
        'proposal', expected_review, 'replacement', expected_replacement,
        'outcome', pg_temp.inbox_outcome(grant_row, (expected_review ->> 'action_id')::uuid,
          (expected_review ->> 'review_id')::uuid, decision_id)
      ), label);
$$;

-- These reviews predate the fixture's simulated clock window.
create function pg_temp.inbox_historical_review(company_id uuid, action_id uuid)
returns jsonb language sql set timezone = 'UTC' as $$
  select (to_jsonb(a) - array['id', 'request_id']) || jsonb_build_object(
    'action_id', a.id, 'review_id', r.id, 'reviewed_at', r.reviewed_at, 'reviewer_id', r.actor_id,
    'reviewer_membership_id', r.membership_id, 'reviewer_membership_updated_at', r.membership_updated_at
  )
  from opencharter_private.agent_actions as a
  join opencharter_private.agent_action_reviews as r on r.company_id = a.company_id and r.action_id = a.id
  where a.company_id = $1 and a.id = $2;
$$;

do $$
declare
  home uuid := pg_temp.inbox_id('home');
  foreign_company uuid := pg_temp.inbox_id('foreign');
  actor uuid := pg_temp.inbox_id('admin');
  session_id uuid := pg_temp.inbox_id('admin-session');
  claims text := pg_temp.inbox_claims(actor, session_id);
  proposal_time timestamptz := clock_timestamp() - interval '2 hours';
  admin_grant public.memberships;
  foreign_grant public.memberships;
  other_grant public.memberships;
  subject_grant public.memberships;
  approval_action uuid := pg_temp.inbox_id('approve');
  rollback_action uuid := pg_temp.inbox_id('rollback');
  edit_action uuid := pg_temp.inbox_id('edit');
  stale_action uuid := pg_temp.inbox_id('stale');
  approval_review uuid;
  approval_decision uuid;
  another_review uuid;
  review_id uuid;
  decision_id uuid;
  edit_decision uuid;
  replacement_id uuid;
  receipt jsonb;
  execution jsonb;
  job jsonb;
  expected_page uuid[];
  page uuid[];
  label text;
  run_name text;
  list_call text;
  outcome_call text;
  receipt_call text;
  approval_snapshot jsonb;
  reviewed_snapshot jsonb;
  edit_snapshot jsonb;
  edit_replacement jsonb;
  historical_snapshot jsonb;
  historical_replacement jsonb;
  historical_decision uuid;
  historical_action uuid;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select pg_temp.inbox_id(name), pg_temp.inbox_id(name)::text || '@example.test', now(), false
  from unnest(array['admin', 'second-admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember']) as users(name);
  insert into auth.sessions (id, user_id)
  select pg_temp.inbox_id(name || '-session'), pg_temp.inbox_id(name)
  from unnest(array['admin', 'second-admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember']) as users(name);
  insert into auth.sessions (id, user_id) values (pg_temp.inbox_id('other-session'), actor);
  insert into public.companies (id, name)
  values (home, 'Fictional Approvals Inbox'), (foreign_company, 'Fictional Other Inbox');
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
  select company, pg_temp.inbox_id(name), role, scopes from (values
    (home, 'admin', 'admin', '{}'::text[]), (home, 'second-admin', 'admin', '{}'::text[]),
    (home, 'member', 'member', array['compliance']), (home, 'finance', 'finance', array['compliance']),
    (home, 'counsel', 'counsel', array['legal']), (home, 'advisor', 'advisor', array['fundraising']),
    (foreign_company, 'admin', 'admin', '{}'::text[]), (foreign_company, 'member', 'member', array['compliance'])
  ) as grants(company, name, role, scopes);

  perform set_config('request.jwt.claims', claims, true);
  select m.* into strict admin_grant from public.memberships as m where m.company_id = home and m.user_id = actor;
  select m.* into strict foreign_grant from public.memberships as m where m.company_id = foreign_company and m.user_id = actor;
  select m.* into strict other_grant from public.memberships as m
  where m.company_id = home and m.user_id = pg_temp.inbox_id('second-admin');

  -- These encodings contain no document or key material.
  insert into public.company_keys (company_id, wrapped_key)
  select company, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
  from unnest(array[home, foreign_company]) as tenants(company);
  insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
  select company, pg_temp.inbox_id(name), 'Fictional evidence', 'compliance', scope, protected, actor
  from (values (home, 'document', 'compliance', false), (home, 'record-document', 'record', false),
    (home, 'replacement-document', 'compliance', false), (home, 'privileged-document', 'legal', true),
    (foreign_company, 'foreign-document', 'compliance', false)
  ) as documents(company, name, scope, protected);
  insert into public.document_versions (company_id, document_id, id, version_number,
    media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  select d.company_id, d.id, pg_temp.inbox_id(name || '-' || number), number, 'application/pdf', 0,
    repeat('0', 64), jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
      'ciphertext', '', 'tag', repeat('A', 22)), actor
  from (values ('document', 1), ('document', 2), ('record-document', 1), ('privileged-document', 1),
    ('replacement-document', 1), ('foreign-document', 1)) as versions(name, number)
  join public.documents as d on d.id = pg_temp.inbox_id(name);

  insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
    source_citation, last_reviewed_on, created_at, updated_at, created_by)
  select company, pg_temp.inbox_id(name || '-obligation'), 'Fictional filing', 'deadline', date '2028-06-01',
    actor, 'Example rule 1', 'Fictional handbook', date '2026-01-01', now(), now(), actor
  from (select home as company, name from unnest(array['approve', 'reject', 'edit', 'rollback', 'stale',
    'expired', 'expired-approval']) as targets(name) union all select foreign_company, 'foreign') as targets;

  insert into opencharter_private.agent_runs (company_id, id, workspace_scope, run_kind, task,
    request_id, actor_id, membership_id, membership_updated_at, status)
  select company, pg_temp.inbox_id('run-' || name), 'compliance', 'interactive', 'compliance_close',
    gen_random_uuid(), m.user_id, m.id, m.updated_at, status
  from (values (home, 'queued', 'queued'), (home, 'running', 'running'), (home, 'succeeded', 'succeeded'),
    (home, 'failed', 'failed'), (home, 'cancelled', 'cancelled'), (foreign_company, 'foreign', 'queued')
  ) as runs(company, name, status)
  join public.memberships as m on m.company_id = company and m.user_id = pg_temp.inbox_id('member');

  insert into opencharter_private.agent_actions (company_id, id, run_id, request_id, actor_id, membership_id,
    membership_updated_at, obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
    proposed_at, expires_at)
  select r.company_id, pg_temp.inbox_id(f.name), r.id, gen_random_uuid(), r.actor_id, r.membership_id,
    r.membership_updated_at, pg_temp.inbox_id(f.target || '-obligation'), f.revision,
    pg_temp.inbox_id(f.document), pg_temp.inbox_id(f.version), proposal_time + f.shift,
    proposal_time + f.shift + interval '24 hours'
  from (values
    ('approve', 'queued', 'approve', 1, 'document', 'document-1', interval '0 hours'),
    ('reject', 'running', 'reject', 1, 'document', 'document-1', interval '0 hours'),
    ('edit', 'succeeded', 'edit', 1, 'document', 'document-1', interval '0 hours'),
    ('rollback', 'queued', 'rollback', 1, 'document', 'document-1', interval '-1 hour'),
    ('stale', 'queued', 'stale', 1, 'document', 'document-1', interval '-1 hour'),
    ('wrong-revision', 'queued', 'stale', 2, 'document', 'document-1', interval '0 hours'),
    ('protected', 'queued', 'stale', 1, 'privileged-document', 'privileged-document-1', interval '0 hours'),
    ('wrong-scope', 'queued', 'stale', 1, 'record-document', 'record-document-1', interval '0 hours'),
    ('wrong-version', 'queued', 'stale', 1, 'document', 'record-document-1', interval '0 hours'),
    ('failed', 'failed', 'stale', 1, 'document', 'document-1', interval '0 hours'),
    ('cancelled', 'cancelled', 'stale', 1, 'document', 'document-1', interval '0 hours'),
    ('future', 'queued', 'stale', 1, 'document', 'document-1', interval '3 hours'),
    ('expired', 'queued', 'expired', 1, 'document', 'document-1', interval '-23 hours'),
    ('expired-approval', 'queued', 'expired-approval', 1, 'document', 'document-1', interval '-23 hours'),
    ('prior-edit', 'queued', 'approve', 1, 'document', 'document-2', interval '-23 hours'),
    ('expired-edit', 'queued', 'expired-approval', 1, 'document', 'document-2', interval '-24 hours'),
    ('foreign-action', 'foreign', 'foreign', 1, 'foreign-document', 'foreign-document-1', interval '0 hours')
  ) as f(name, run, target, revision, document, version, shift)
  join opencharter_private.agent_runs as r on r.id = pg_temp.inbox_id('run-' || f.run);

  insert into opencharter_private.agent_action_reviews (company_id, action_id, id, actor_id, membership_id,
    membership_updated_at, session_id, reviewed_at)
  select a.company_id, a.id, pg_temp.inbox_id(name || '-review'), actor, admin_grant.id, admin_grant.updated_at,
    session_id, a.proposed_at
  from unnest(array['expired', 'expired-approval', 'prior-edit', 'expired-edit', 'protected', 'wrong-scope',
    'wrong-version', 'failed', 'cancelled']) as fixtures(name)
  join opencharter_private.agent_actions as a on a.company_id = home and a.id = pg_temp.inbox_id(name);

  select array_agg(a.id order by a.proposed_at desc, a.id desc) into expected_page
  from opencharter_private.agent_actions as a where a.company_id = home and a.id = any (array[
    approval_action, pg_temp.inbox_id('reject'), edit_action, rollback_action, stale_action
  ]);

  set local role authenticated;
  page := pg_temp.inbox_page(admin_grant, 2);
  perform pg_temp.inbox_assert(page = expected_page[1:2], 'first page orders equal timestamps by UUID');
  page := pg_temp.inbox_page(admin_grant, 2, proposal_time, page[2]);
  perform pg_temp.inbox_assert(page = expected_page[3:4], 'next page crosses timestamp boundary without repeats');
  page := pg_temp.inbox_page(admin_grant, 2, proposal_time - interval '1 hour', page[2]);
  perform pg_temp.inbox_assert(page = expected_page[5:5], 'page returns remaining eligible action only');
  perform pg_temp.inbox_assert(pg_temp.inbox_page(admin_grant, 1, proposal_time - interval '1 hour', page[1]) = '{}'
    and pg_temp.inbox_page(foreign_grant) = array[pg_temp.inbox_id('foreign-action')],
    'end cursor is exclusive and each company sees its own actions');
  select to_jsonb(a) into strict receipt
  from public.list_pending_agent_actions(home, actor, admin_grant.id, admin_grant.updated_at) as a
  where a.action_id = approval_action;
  perform pg_temp.inbox_assert(receipt @> jsonb_build_object('company_id', home, 'action_id', approval_action,
    'actor_id', pg_temp.inbox_id('member'), 'effect', 'close_obligation', 'obligation_revision', 1,
    'evidence_document_id', pg_temp.inbox_id('document'), 'evidence_document_version_id', pg_temp.inbox_id('document-1'))
    and not receipt ?| array['session_id', 'lease_token', 'request_id', 'review_id', 'membership_id', 'encrypted_payload'],
    'only exact proposal metadata is returned and a newer document version leaves old evidence eligible');
  list_call := format('select * from public.list_pending_agent_actions(%L,%L,%L,%L',
    home, actor, admin_grant.id, admin_grant.updated_at);
  foreach label in array array[',0)', ',51)', ',null)', ',2,now())', format(',2,null,%L)', approval_action),
    format(',2,%L,%L)', 'infinity', approval_action)] loop
    perform pg_temp.inbox_deny(list_call || label, '22023', 'invalid page bound or cursor');
  end loop;
  reset role;

  perform pg_temp.inbox_assert(not exists (
    select 1 from opencharter_private.agent_action_reviews as r where r.company_id = home and r.action_id = approval_action
  ), 'listing never creates a review');
  set local role authenticated;
  approval_snapshot := public.review_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    approval_action);
  approval_review := (approval_snapshot ->> 'review_id')::uuid;
  perform pg_temp.inbox_assert_snapshot(admin_grant, approval_snapshot, 'pending receipt matches the full T14 review');
  another_review := (public.review_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    approval_action) ->> 'review_id')::uuid;
  receipt := pg_temp.inbox_outcome(admin_grant, approval_action, approval_review);
  perform pg_temp.inbox_assert(receipt @> jsonb_build_object('status', 'pending', 'decision_id', null,
    'execution_id', null, 'company_id', home, 'action_id', approval_action,
    'review_id', approval_review, 'reviewer_id', actor), 'exact review with no decision');
  outcome_call := format('select public.read_agent_action_outcome(%L,%L,%L,%L,%L,%L',
    home, actor, admin_grant.id, admin_grant.updated_at, approval_action, approval_review);
  receipt_call := format('select public.read_agent_action_receipt(%L,%L,%L,%L,%L,%L',
    home, actor, admin_grant.id, admin_grant.updated_at, approval_action, approval_review);
  perform pg_temp.inbox_deny(format('select public.execute_agent_action_job(%L,%L,%L,%L,%L,%L)',
    home, pg_temp.inbox_id('run-queued'), gen_random_uuid(), gen_random_uuid(), approval_action, gen_random_uuid()),
    '42501', 'inbox administrator cannot execute through the worker RPC');
  reset role;

  perform pg_temp.inbox_assert(not exists (
    select 1 from opencharter_private.agent_action_decisions as d where d.company_id = home
  ) and not exists (
    select 1 from opencharter_private.agent_action_executions as e where e.company_id = home
  ) and not exists (
    select 1 from opencharter_private.agent_jobs as j where j.company_id = home
  ) and not exists (
    select 1 from public.audit_log as a where a.company_id = home and a.action like 'agent.action.%'
  ), 'reading a review never decides, queues, audits a decision or executes');

  set local role authenticated;
  review_id := (public.review_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    rollback_action) ->> 'review_id')::uuid;
  begin
    decision_id := (public.decide_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
      rollback_action, review_id, 'approve') ->> 'decision_id')::uuid;
    raise exception 'Fictional lost decision before commit' using errcode = 'OC077';
  exception when sqlstate 'OC077' then
    null;
  end;
  perform pg_temp.inbox_assert(decision_id is not null and pg_temp.inbox_outcome(admin_grant, rollback_action, review_id)
    @> '{"status":"pending","decision_id":null,"execution_id":null}', 'rolled-back decision leaves only the exact review');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_outcome(%L,%L,%L,%L)',
    admin_grant, rollback_action, review_id, decision_id), 'P0002', 'rolled-back decision ID is unavailable');

  approval_decision := (public.decide_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    approval_action, approval_review, 'approve') ->> 'decision_id')::uuid;
  receipt := pg_temp.inbox_outcome(admin_grant, approval_action, approval_review);
  perform pg_temp.inbox_assert(receipt @> jsonb_build_object('status', 'approved', 'decision', 'approve',
    'decision_id', approval_decision, 'decided_by', actor, 'execution_id', null)
    and receipt = pg_temp.inbox_outcome(admin_grant, approval_action, approval_review, approval_decision)
    and not receipt ?| array['session_id', 'lease_token', 'membership_id', 'request_id']
    and not (approval_action = any (pg_temp.inbox_page(admin_grant))),
    'approval is independently recoverable without the lost ID and distinct from execution');
  perform pg_temp.inbox_assert_snapshot(admin_grant, approval_snapshot, 'recovered approval retains the exact review');
  perform pg_temp.inbox_assert_snapshot(admin_grant, approval_snapshot, 'approval with known decision ID', null,
    approval_decision);
  perform pg_temp.inbox_deny(receipt_call || format(',%L)', gen_random_uuid()), 'P0002', 'full receipt rejects wrong decision');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_receipt(%L,%L,%L)',
    admin_grant, approval_action, another_review), 'P0002', 'full receipt rejects wrong review');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_receipt(%L,%L,%L)',
    admin_grant, rollback_action, approval_review), 'P0002', 'full receipt rejects wrong action');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_receipt(%L,%L,%L)',
    foreign_grant, approval_action, approval_review), 'P0002', 'full receipt rejects wrong company despite same actor');
  perform pg_temp.inbox_deny(outcome_call || format(',%L)', gen_random_uuid()), 'P0002', 'wrong decision ID');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_outcome(%L,%L,%L)',
    admin_grant, approval_action, another_review), 'P0002', 'another review cannot recover the decision');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_outcome(%L,%L,%L)',
    admin_grant, rollback_action, approval_review), 'P0002', 'wrong action');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_outcome(%L,%L,%L)',
    foreign_grant, approval_action, approval_review), 'P0002', 'wrong company despite same actor');
  reset role;

  set local role service_role;
  job := public.claim_agent_job(home);
  execution := public.execute_agent_action_job(home, pg_temp.inbox_id('run-queued'), (job ->> 'job_id')::uuid,
    (job ->> 'lease_token')::uuid, approval_action, approval_decision);
  reset role;
  set local role authenticated;
  receipt := pg_temp.inbox_outcome(admin_grant, approval_action, approval_review, approval_decision);
  perform pg_temp.inbox_assert(receipt @> jsonb_build_object('status', 'executed', 'decision', 'approve',
    'decision_id', approval_decision, 'execution_id', execution -> 'execution_id', 'executed_at', execution -> 'executed_at')
    and execution ->> 'execution_id' is not null, 'exact execution receipt survives the resulting obligation change');

  perform pg_temp.inbox_assert_snapshot(admin_grant, approval_snapshot, 'execution retains the exact reviewed proposal',
    null, approval_decision);

  reviewed_snapshot := public.review_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    pg_temp.inbox_id('reject'));
  review_id := (reviewed_snapshot ->> 'review_id')::uuid;
  decision_id := (public.decide_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    pg_temp.inbox_id('reject'), review_id, 'reject') ->> 'decision_id')::uuid;
  perform pg_temp.inbox_assert(pg_temp.inbox_outcome(admin_grant, pg_temp.inbox_id('reject'), review_id, decision_id)
    @> '{"status":"rejected","decision":"reject","execution_id":null}', 'exact rejection');
  perform pg_temp.inbox_assert_snapshot(admin_grant, reviewed_snapshot, 'rejection retains the exact review',
    null, decision_id);

  edit_snapshot := public.review_agent_action(home, actor, admin_grant.id, admin_grant.updated_at, edit_action);
  review_id := (edit_snapshot ->> 'review_id')::uuid;
  receipt := public.decide_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    edit_action, review_id, 'edit', pg_temp.inbox_id('replacement-document'), pg_temp.inbox_id('replacement-document-1'));
  edit_decision := (receipt ->> 'decision_id')::uuid;
  replacement_id := (receipt ->> 'replacement_action_id')::uuid;
  edit_replacement := jsonb_build_object(
    'company_id', home, 'action_id', replacement_id, 'parent_action_id', edit_action, 'parent_decision_id', edit_decision,
    'evidence_document_id', pg_temp.inbox_id('replacement-document'),
    'evidence_document_version_id', pg_temp.inbox_id('replacement-document-1')
  );
  perform pg_temp.inbox_assert_snapshot(admin_grant, edit_snapshot, 'edit receipt binds both exact evidence pairs',
    edit_replacement);
  perform pg_temp.inbox_assert(pg_temp.inbox_outcome(admin_grant, edit_action, review_id, edit_decision)
    @> jsonb_build_object('status', 'edited', 'decision', 'edit', 'replacement_action_id', replacement_id,
      'execution_id', null) and replacement_id = any (pg_temp.inbox_page(admin_grant))
    and not (edit_action = any (pg_temp.inbox_page(admin_grant))), 'edit resolves original and lists exact pending replacement');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_outcome(%L,%L,%L,%L)',
    admin_grant, replacement_id, review_id, edit_decision), 'P0002', 'original review cannot recover replacement');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_receipt(%L,%L,%L,%L)',
    admin_grant, replacement_id, review_id, edit_decision), 'P0002', 'parent receipt cannot substitute replacement');
  another_review := (public.review_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    replacement_id) ->> 'review_id')::uuid;
  decision_id := (public.decide_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    replacement_id, another_review, 'reject') ->> 'decision_id')::uuid;
  perform pg_temp.inbox_assert(pg_temp.inbox_outcome(admin_grant, replacement_id, another_review, decision_id)
    @> '{"status":"rejected"}' and pg_temp.inbox_outcome(admin_grant, edit_action, review_id)
    @> jsonb_build_object('status', 'edited', 'decision_id', edit_decision),
    'replacement needs separate decision and never substitutes for original');
  perform pg_temp.inbox_assert(not (replacement_id = any (pg_temp.inbox_page(admin_grant))),
    'rejected replacement has left the pending inbox');
  perform pg_temp.inbox_assert_snapshot(admin_grant, edit_snapshot, 'edit recovery survives replacement rejection',
    edit_replacement, edit_decision);

  review_id := (public.review_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    stale_action) ->> 'review_id')::uuid;
  decision_id := (public.decide_agent_action(home, actor, admin_grant.id, admin_grant.updated_at,
    stale_action, review_id, 'approve') ->> 'decision_id')::uuid;
  perform public.save_obligation(home, 'Changed fictional filing', 'deadline', '2028-06-01',
    actor, 'Example rule 1', 'Fictional handbook', '2026-01-01', null, pg_temp.inbox_id('stale-obligation'), 1);
  perform pg_temp.inbox_assert(pg_temp.inbox_outcome(admin_grant, stale_action, review_id, decision_id)
    @> '{"status":"unavailable","decision":"approve","execution_id":null}',
    'a changed obligation revision preserves the decision but defeats execution eligibility');
  perform pg_temp.inbox_assert(pg_temp.inbox_outcome(admin_grant, pg_temp.inbox_id('expired'),
    pg_temp.inbox_id('expired-review')) @> '{"status":"expired","decision_id":null}', 'expiry without a decision');
  foreach run_name in array array['failed', 'cancelled'] loop
    perform pg_temp.inbox_assert(pg_temp.inbox_outcome(admin_grant, pg_temp.inbox_id(run_name),
      pg_temp.inbox_id(run_name || '-review')) @> '{"status":"unavailable","decision_id":null}',
      'terminal failure or cancellation prevents another decision');
  end loop;
  foreach label in array array['protected', 'wrong-scope', 'wrong-version'] loop
    perform pg_temp.inbox_deny(format('select pg_temp.inbox_outcome(%L,%L,%L)',
      admin_grant, pg_temp.inbox_id(label), pg_temp.inbox_id(label || '-review')), 'P0002', 'unavailable evidence');
    perform pg_temp.inbox_deny(format('select pg_temp.inbox_receipt(%L,%L,%L)',
      admin_grant, pg_temp.inbox_id(label), pg_temp.inbox_id(label || '-review')), 'P0002', 'full receipt hides ineligible evidence');
  end loop;
  reset role;

  insert into opencharter_private.agent_action_decisions (company_id, action_id, id, review_id,
    decided_by, decision, decided_at)
  values (home, pg_temp.inbox_id('expired-approval'), pg_temp.inbox_id('expired-decision'),
    pg_temp.inbox_id('expired-approval-review'), actor, 'approve', proposal_time - interval '23 hours');
  set local role authenticated;
  perform pg_temp.inbox_assert(pg_temp.inbox_outcome(admin_grant, pg_temp.inbox_id('expired-approval'),
    pg_temp.inbox_id('expired-approval-review'), pg_temp.inbox_id('expired-decision'))
    @> '{"status":"expired","decision":"approve","execution_id":null}', 'expiry retains the exact committed approval');
  reset role;

  historical_snapshot := pg_temp.inbox_historical_review(home, pg_temp.inbox_id('expired-approval'));
  set local role authenticated;
  perform pg_temp.inbox_assert_snapshot(admin_grant, historical_snapshot, 'expiry retains the exact approved snapshot',
    null, pg_temp.inbox_id('expired-decision'));
  reset role;

  -- Materialize historical edits with replacements that have already executed or expired.
  -- Their timestamps describe the original edit and the independent replacement's later state.
  insert into opencharter_private.agent_action_decisions (company_id, action_id, id, review_id,
    decided_by, decision, decided_at, replacement_action_id)
  values (home, pg_temp.inbox_id('prior-edit'), pg_temp.inbox_id('prior-edit-decision'),
    pg_temp.inbox_id('prior-edit-review'), actor, 'edit', proposal_time, approval_action),
    (home, pg_temp.inbox_id('expired-edit'), pg_temp.inbox_id('expired-edit-decision'),
      pg_temp.inbox_id('expired-edit-review'), actor, 'edit', proposal_time - interval '23 hours',
      pg_temp.inbox_id('expired-approval'));
  foreach label in array array['prior-edit', 'expired-edit'] loop
    historical_action := pg_temp.inbox_id(label);
    historical_decision := pg_temp.inbox_id(label || '-decision');
    historical_snapshot := pg_temp.inbox_historical_review(home, historical_action);
    historical_replacement := jsonb_build_object(
      'company_id', home, 'action_id', case when label = 'prior-edit' then approval_action
        else pg_temp.inbox_id('expired-approval') end,
      'parent_action_id', historical_action, 'parent_decision_id', historical_decision,
      'evidence_document_id', pg_temp.inbox_id('document'),
      'evidence_document_version_id', pg_temp.inbox_id('document-1')
    );
    set local role authenticated;
    perform pg_temp.inbox_assert_snapshot(admin_grant, historical_snapshot,
      'edit remains recoverable after replacement execution or expiry', historical_replacement, historical_decision);
    reset role;
  end loop;

  foreach label in array array['document', 'replacement-document'] loop
    begin
      -- The vault makes classification immutable. Simulate a withdrawn source
      -- on disposable fixture rows, then restore it by rolling back this block.
      alter table public.documents disable trigger documents_enforce_privilege;
      update public.documents set workspace_scope = 'legal', privileged = true
      where company_id = home and id = pg_temp.inbox_id(label);
      alter table public.documents enable trigger documents_enforce_privilege;
      set local role authenticated;
      perform pg_temp.inbox_deny(format('select pg_temp.inbox_receipt(%L,%L,%L,%L)', admin_grant, edit_action,
        (edit_snapshot ->> 'review_id')::uuid, edit_decision), 'P0002', 'full edit receipt hides withdrawn evidence');
      if label = 'replacement-document' then
        perform pg_temp.inbox_assert(pg_temp.inbox_outcome(admin_grant, edit_action,
          (edit_snapshot ->> 'review_id')::uuid, edit_decision)
          @> '{"status":"edited","replacement_action_id":null}', 'legacy receipt still hides withdrawn replacement');
      end if;
      reset role;
      raise exception 'Restore fictional evidence' using errcode = 'OC100';
    exception when sqlstate 'OC100' then
      null;
    end;
  end loop;

  foreach label in array array['anon', 'service_role'] loop
    execute format('set local role %I', label);
    perform pg_temp.inbox_deny(list_call || ')', '42501', label || ' cannot list');
    perform pg_temp.inbox_deny(outcome_call || ')', '42501', label || ' cannot read a receipt');
    perform pg_temp.inbox_deny(receipt_call || ')', '42501', label || ' cannot read a full receipt');
    reset role;
  end loop;
  foreach label in array array['member', 'finance', 'counsel', 'advisor', 'nonmember'] loop
    select m.* into subject_grant from public.memberships as m
    where m.company_id = home and m.user_id = pg_temp.inbox_id(label);
    if not found then
      subject_grant := admin_grant;
      subject_grant.user_id := pg_temp.inbox_id(label);
    end if;
    perform set_config('request.jwt.claims', pg_temp.inbox_claims(subject_grant.user_id,
      pg_temp.inbox_id(label || '-session')), true);
    set local role authenticated;
    perform pg_temp.inbox_deny(format('select pg_temp.inbox_page(%L)', subject_grant), '42501', label || ' cannot list');
    perform pg_temp.inbox_deny(format('select pg_temp.inbox_outcome(%L,%L,%L)',
      subject_grant, approval_action, approval_review), '42501', label || ' cannot read a receipt');
    perform pg_temp.inbox_deny(format('select pg_temp.inbox_receipt(%L,%L,%L)',
      subject_grant, approval_action, approval_review), '42501', label || ' cannot read a full receipt');
    reset role;
  end loop;

  perform set_config('request.jwt.claims', pg_temp.inbox_claims(other_grant.user_id,
    pg_temp.inbox_id('second-admin-session')), true);
  set local role authenticated;
  perform pg_temp.inbox_deny(list_call || ')', '42501', 'substituted actor');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_outcome(%L,%L,%L)',
    other_grant, approval_action, approval_review), 'P0002', 'other administrator cannot read this receipt');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_receipt(%L,%L,%L)',
    other_grant, approval_action, approval_review), 'P0002', 'other administrator cannot read this full receipt');
  reset role;

  perform set_config('request.jwt.claims', pg_temp.inbox_claims(actor, pg_temp.inbox_id('other-session')), true);
  set local role authenticated;
  perform pg_temp.inbox_assert(cardinality(pg_temp.inbox_page(admin_grant)) > 0, 'valid new session can list');
  perform pg_temp.inbox_deny(outcome_call || ')', 'P0002', 'different session cannot read the original review');
  perform pg_temp.inbox_deny(receipt_call || ')', 'P0002', 'different session cannot read the full receipt');
  reset role;

  perform set_config('request.jwt.claims', claims, true);
  update auth.sessions set not_after = clock_timestamp() where id = session_id;
  set local role authenticated;
  perform pg_temp.inbox_deny(list_call || ')', '42501', 'expired session cannot list');
  perform pg_temp.inbox_deny(outcome_call || ')', '42501', 'expired session cannot read the receipt');
  perform pg_temp.inbox_deny(receipt_call || ')', '42501', 'expired session cannot read the full receipt');
  reset role;
  update auth.sessions set not_after = null where id = session_id;

  update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = actor;
  set local role authenticated;
  perform pg_temp.inbox_deny(list_call || ')', '42501', 'suspended account cannot list');
  perform pg_temp.inbox_deny(outcome_call || ')', '42501', 'suspended account cannot read the receipt');
  perform pg_temp.inbox_deny(receipt_call || ')', '42501', 'suspended account cannot read the full receipt');
  reset role;
  update auth.users set banned_until = null where id = actor;

  update public.memberships set role = 'member', workspace_scopes = array['record']
  where id = admin_grant.id returning * into subject_grant;
  set local role authenticated;
  perform pg_temp.inbox_deny(list_call || ')', '42501', 'removed grant version cannot list');
  perform pg_temp.inbox_deny(outcome_call || ')', '42501', 'removed grant version cannot read the receipt');
  perform pg_temp.inbox_deny(receipt_call || ')', '42501', 'removed grant version cannot read the full receipt');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_page(%L)', subject_grant), '42501',
    'current member without Compliance cannot list');
  reset role;
  update public.memberships set role = 'admin', workspace_scopes = '{}'
  where id = admin_grant.id returning * into subject_grant;
  set local role authenticated;
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_outcome(%L,%L,%L)',
    subject_grant, approval_action, approval_review), 'P0002', 'restored admin version cannot reuse old review');
  perform pg_temp.inbox_deny(format('select pg_temp.inbox_receipt(%L,%L,%L)',
    subject_grant, approval_action, approval_review), 'P0002', 'restored admin cannot recover a full old receipt');
  reset role;
end;
$$;
