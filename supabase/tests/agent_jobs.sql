-- The repository database runner rolls back this suite and its fictional fixtures.
create temporary table agent_job_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.agent_job_test', gen_random_uuid()::text, true);
end; $$;

create function pg_temp.agent_job_fixture(label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.agent_job_test') || label)::uuid;
$$;

create function pg_temp.agent_job_assert(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Agent job test failed: %', label; end if;
end;
$$;

create function pg_temp.agent_job_denied(statement text, expected_code text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Agent job operation unexpectedly succeeded';
exception when others then
  if sqlstate <> expected_code then
    raise exception 'Agent job denial expected %, got %', expected_code, sqlstate;
  end if;
end;
$$;

insert into auth.users (id, email, email_confirmed_at, is_anonymous)
select actor, actor::text || '@example.test', now(), false
from (select pg_temp.agent_job_fixture(label) as actor
  from unnest(array['admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember']) as f(label)) as actors;

insert into auth.sessions (id, user_id)
select pg_temp.agent_job_fixture(label || '-session'), pg_temp.agent_job_fixture(label)
from unnest(array['admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember']) as f(label);

insert into public.companies (id, name)
select pg_temp.agent_job_fixture(label), 'Fictional Agent Queue Company'
from unnest(array['home', 'away']) as f(label);

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.agent_job_fixture(tenant), pg_temp.agent_job_fixture(actor), actor, scopes
from (values ('home', 'admin', '{}'::text[]), ('away', 'admin', '{}'::text[]),
  ('home', 'member', array['compliance']), ('home', 'finance', array['compliance']),
  ('home', 'counsel', array['legal']), ('home', 'advisor', array['fundraising'])) as f(tenant, actor, scopes);

do $$
declare
  home uuid := pg_temp.agent_job_fixture('home');
  away uuid := pg_temp.agent_job_fixture('away');
  actor uuid := pg_temp.agent_job_fixture('member');
  run_id uuid := pg_temp.agent_job_fixture('interactive');
  sweep_id uuid;
  sweep_schedule_id uuid;
  admin_grant public.memberships;
  other_run uuid := pg_temp.agent_job_fixture('another');
  crash_run uuid := pg_temp.agent_job_fixture('crash');
  job_id uuid;
  first_claim jsonb;
  claim jsonb;
  receipt jsonb;
  token uuid;
  poll_home text := format('select public.claim_agent_job(%L)', home);
  enq text := format('select public.enqueue_interactive_agent_job(%L, %L)', home, run_id);
  role_name text;
  test_actor text;
  operation text;
  attempt_number integer;
  test_started timestamptz;
begin
  insert into opencharter_private.agent_runs
    (company_id, id, workspace_scope, run_kind, task, request_id, actor_id, membership_id, membership_updated_at)
  select home, f.id, f.scope, f.kind, f.task, f.request_id, m.user_id, m.id, m.updated_at
  from (values (run_id, 'compliance', 'interactive', 'compliance_close', gen_random_uuid(), actor),
    (other_run, 'compliance', 'interactive', 'compliance_close', gen_random_uuid(), actor),
    (crash_run, 'compliance', 'interactive', 'compliance_close', gen_random_uuid(), actor)
  ) as f(id, scope, kind, task, request_id, owner_id)
  join public.memberships as m on m.company_id = home and m.user_id = f.owner_id;

  perform pg_temp.agent_job_denied(format(
    'select opencharter_private.enqueue_agent_job(%L, %L, %L)', away, run_id, 'interactive'), '42501');
  perform pg_temp.agent_job_denied(format(
    'select opencharter_private.enqueue_agent_job(%L, %L, %L)', home, run_id, 'record_integrity_sweep'), '42501');
  perform pg_temp.agent_job_denied(format(
    'select opencharter_private.enqueue_agent_job(%L, %L, %L, %L)', home, run_id, 'action_resume', gen_random_uuid()
  ), '42501');

  -- Deny direct table operations and privileged calls to each JWT and SQL role.
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    foreach operation in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
      perform pg_temp.agent_job_assert(not has_table_privilege(role_name, 'opencharter_private.agent_jobs', operation),
        'private table ACL ' || role_name || ' ' || operation);
    end loop;
    perform pg_temp.agent_job_assert(not has_function_privilege(role_name,
      'opencharter_private.enqueue_agent_job(uuid,uuid,text,uuid)', 'EXECUTE'), 'no direct private enqueue');
    perform pg_temp.agent_job_assert(not has_function_privilege(role_name,
      'opencharter_private.lock_agent_job_lease(uuid,uuid,uuid,uuid)', 'EXECUTE'), 'no direct lease authority');
  end loop;
  set local role anon;
  perform pg_temp.agent_job_denied(enq, '42501');
  perform pg_temp.agent_job_denied(poll_home, '42501');
  perform pg_temp.agent_job_denied('select public.finish_agent_job(null, null, null, null, ''complete'')', '42501');
  reset role;
  set local role service_role;
  perform pg_temp.agent_job_denied(enq, '42501');
  reset role;

  select m.* into strict admin_grant from public.memberships as m
  where m.company_id = home and m.user_id = pg_temp.agent_job_fixture('admin');
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', admin_grant.user_id, 'role', 'authenticated', 'is_anonymous', false,
    'session_id', pg_temp.agent_job_fixture('admin-session'))::text, true);
  set local role authenticated;
  select s.schedule_id into strict sweep_schedule_id from public.change_sweep_schedule(
    home, admin_grant.user_id, admin_grant.id, admin_grant.updated_at,
    'equity', 'record_integrity', 'enroll', 0, 10, true
  ) as s;
  reset role;
  select created.run_id, created.job_id into strict sweep_id, job_id
  from opencharter_private.create_sweep_run_and_job(home, sweep_schedule_id, 1) as created;
  -- Keep the sweep behind all interactive lease and recovery cases.
  update opencharter_private.agent_jobs as j set available_at = clock_timestamp() + interval '1 day'
  where j.company_id = home and j.id = job_id;

  foreach test_actor in array array['admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember'] loop
    perform set_config('request.jwt.claims', jsonb_build_object(
      'sub', pg_temp.agent_job_fixture(test_actor), 'role', 'authenticated', 'is_anonymous', false,
      'session_id', pg_temp.agent_job_fixture(test_actor || '-session'))::text, true);
    set local role authenticated;
    perform pg_temp.agent_job_denied(poll_home, '42501');
    perform pg_temp.agent_job_denied('select public.finish_agent_job(null, null, null, null, ''complete'')', '42501');
    perform pg_temp.agent_job_denied(format('select public.enqueue_interactive_agent_job(%L, %L)', home, sweep_id),
      '42501');
    if test_actor = 'member' then
      execute enq into job_id;
      perform pg_temp.agent_job_assert(job_id = public.enqueue_interactive_agent_job(home, run_id),
        'same interactive request returns the same job');
      perform pg_temp.agent_job_denied(format('select public.enqueue_interactive_agent_job(%L, %L)', away, run_id),
        '42501');
    else
      perform pg_temp.agent_job_denied(enq, '42501');
    end if;
    reset role;
  end loop;

  -- Prove RLS independently of the ACL, with temporary grants to non-bypass roles.
  grant usage on schema opencharter_private to anon;
  grant select, insert, update, delete on opencharter_private.agent_jobs to anon, authenticated;
  foreach test_actor in array array['admin', 'member', 'finance', 'counsel', 'advisor', 'nonmember', 'anon'] loop
    if test_actor = 'anon' then
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      set local role anon;
    else
      perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', pg_temp.agent_job_fixture(test_actor), 'role', 'authenticated', 'is_anonymous', false,
        'session_id', pg_temp.agent_job_fixture(test_actor || '-session'))::text, true);
      set local role authenticated;
    end if;
    perform pg_temp.agent_job_assert(row_security_active('opencharter_private.agent_jobs'), 'queue RLS is active');
    perform pg_temp.agent_job_assert((select count(*) = 0 from opencharter_private.agent_jobs),
      'RLS hides queue rows from ' || test_actor);
    perform pg_temp.agent_job_denied(format(
      'insert into opencharter_private.agent_jobs (company_id, run_id, kind) values (%L, %L, %L)',
      home, other_run, 'interactive'), '42501');
    update opencharter_private.agent_jobs as j set available_at = now() where j.id = job_id;
    perform pg_temp.agent_job_assert(not found, 'RLS hides updates from ' || test_actor);
    delete from opencharter_private.agent_jobs as j where j.id = job_id;
    perform pg_temp.agent_job_assert(not found, 'RLS hides deletes from ' || test_actor);
    reset role;
  end loop;
  revoke select, insert, update, delete on opencharter_private.agent_jobs from anon, authenticated;
  revoke usage on schema opencharter_private from anon;

  set local role service_role;
  perform pg_temp.agent_job_assert(public.claim_agent_job(away) is null, 'foreign tenant queue is empty');
  first_claim := public.claim_agent_job(home);
  perform pg_temp.agent_job_assert(first_claim @> jsonb_build_object(
    'company_id', home, 'job_id', job_id, 'run_id', run_id, 'attempt', 1, 'kind', 'interactive'),
    'first claimant gets the exact job');
  perform pg_temp.agent_job_assert(public.claim_agent_job(home) is null, 'second claimant cannot take a live lease');
  token := (first_claim ->> 'lease_token')::uuid;
  perform pg_temp.agent_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''complete'')',
    away, run_id, job_id, token), 'P0002');
  perform pg_temp.agent_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''complete'')',
    home, other_run, job_id, token), 'P0002');
  perform pg_temp.agent_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''complete'')',
    home, run_id, job_id, gen_random_uuid()), 'P0002');
  reset role;

  -- Move just the fixture clock fields to simulate worker loss, with no wall-clock sleeps.
  update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp() - interval '1 second'
  where j.company_id = home and j.id = job_id;
  set local role service_role;
  perform pg_temp.agent_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''complete'')',
    home, run_id, job_id, token), 'P0002');
  claim := public.claim_agent_job(home);
  perform pg_temp.agent_job_assert(claim @> jsonb_build_object('job_id', job_id, 'attempt', 2)
    and claim ->> 'lease_token' <> first_claim ->> 'lease_token', 'crash recovery rotates the lease');
  perform pg_temp.agent_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''complete'')',
    home, run_id, job_id, token), 'P0002');
  token := (claim ->> 'lease_token')::uuid;
  perform pg_temp.agent_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''unexpected'')',
    home, run_id, job_id, token), '22023');
  receipt := public.finish_agent_job(home, run_id, job_id, token, 'complete');
  perform pg_temp.agent_job_assert(receipt @> jsonb_build_object('status', 'succeeded'), 'current lease completes');
  perform pg_temp.agent_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''complete'')',
    home, run_id, job_id, token), 'P0002');
  perform pg_temp.agent_job_assert(public.claim_agent_job(home) is null, 'terminal work is never reclaimed');
  reset role;
  perform pg_temp.agent_job_assert(job_id = opencharter_private.enqueue_agent_job(home, run_id, 'interactive'),
    'deduplication survives completion');

  job_id := opencharter_private.enqueue_agent_job(home, other_run, 'interactive');
  for attempt_number in 1..4 loop
    set local role service_role;
    claim := public.claim_agent_job(home);
    perform pg_temp.agent_job_assert(claim @> jsonb_build_object('job_id', job_id, 'attempt', attempt_number),
      'retry attempt is bounded and monotonic');
    test_started := clock_timestamp();
    receipt := public.finish_agent_job(home, other_run, job_id, (claim ->> 'lease_token')::uuid, 'retry');
    if attempt_number < 4 then
      perform pg_temp.agent_job_assert(receipt @> jsonb_build_object('status', 'queued')
        and (receipt ->> 'available_at')::timestamptz between
          test_started + interval '5 seconds' * (1 << (attempt_number - 1))
          and clock_timestamp() + interval '5 seconds' * (1 << (attempt_number - 1)),
        'retry stores exponential availability');
      perform pg_temp.agent_job_assert(public.claim_agent_job(home) is null, 'backoff prevents immediate claim');
    else
      perform pg_temp.agent_job_assert(receipt @> jsonb_build_object('status', 'failed',
        'terminal_code', 'attempts_exhausted'), 'fourth failed attempt is terminal');
    end if;
    reset role;
    update opencharter_private.agent_jobs as j set available_at = clock_timestamp() - interval '1 second'
    where j.company_id = home and j.id = job_id and j.status = 'queued';
  end loop;

  -- A worker can lose every lease without reporting an outcome.
  job_id := opencharter_private.enqueue_agent_job(home, crash_run, 'interactive');
  for attempt_number in 1..4 loop
    set local role service_role;
    claim := public.claim_agent_job(home);
    perform pg_temp.agent_job_assert(claim @> jsonb_build_object('job_id', job_id, 'attempt', attempt_number),
      'each expired lease consumes an attempt');
    reset role;
    update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp() - interval '1 second'
    where j.company_id = home and j.id = job_id;
  end loop;
  for poll_number in 1..2 loop
    set local role service_role;
    perform pg_temp.agent_job_assert(public.claim_agent_job(home) is null, 'fourth expiry cannot issue a lease');
    reset role;
    perform pg_temp.agent_job_assert((select j.status = 'failed' and j.terminal_code = 'attempts_exhausted'
      and j.attempt = 4 and j.lease_expires_at is null and j.lease_digest is null and j.finished_at is not null
      from opencharter_private.agent_jobs as j where j.company_id = home and j.id = job_id),
      'fourth expiry stays terminal with its lease fence cleared');
  end loop;

  job_id := opencharter_private.enqueue_agent_job(home, sweep_id, 'record_integrity_sweep');
  update opencharter_private.agent_jobs as j set available_at = clock_timestamp()
  where j.company_id = home and j.id = job_id;
  set local role service_role;
  claim := public.claim_agent_job(home);
  perform pg_temp.agent_job_assert(claim @> jsonb_build_object('job_id', job_id, 'kind', 'record_integrity_sweep'),
    'trusted sweep reservation is claimable');
  reset role;

  update public.memberships set workspace_scopes = array['record']
  where company_id = home and user_id = pg_temp.agent_job_fixture('admin');
  set local role service_role;
  token := (claim ->> 'lease_token')::uuid;
  perform pg_temp.agent_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''complete'')',
    home, sweep_id, job_id, token), 'P0002');
  reset role;
  update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp() - interval '1 second'
  where j.company_id = home and j.id = job_id;
  set local role service_role;
  perform pg_temp.agent_job_assert(public.claim_agent_job(home) is null, 'revoked grant prevents recovery');
  reset role;
  perform pg_temp.agent_job_assert((select j.status = 'cancelled' and j.terminal_code = 'authority_revoked'
    and j.lease_digest is null from opencharter_private.agent_jobs as j where j.company_id = home and j.id = job_id),
    'poll records cancellation without exposing it to a claimant');
end;
$$;

do $$
<<decision_fixture>>
declare
  home uuid := pg_temp.agent_job_fixture('home');
  away uuid := pg_temp.agent_job_fixture('away');
  run_id uuid := pg_temp.agent_job_fixture('interactive');
  other_run uuid := pg_temp.agent_job_fixture('another');
  action_id uuid := pg_temp.agent_job_fixture('action');
  review_id uuid := pg_temp.agent_job_fixture('review');
  decision_id uuid := pg_temp.agent_job_fixture('decision');
  revoke_action_id uuid := pg_temp.agent_job_fixture('revoke-action');
  revoke_review_id uuid := pg_temp.agent_job_fixture('revoke-review');
  revoke_decision_id uuid := pg_temp.agent_job_fixture('revoke-decision');
  obligation_id uuid := pg_temp.agent_job_fixture('obligation');
  document_id uuid := pg_temp.agent_job_fixture('document');
  version_id uuid := pg_temp.agent_job_fixture('version');
  admin uuid := pg_temp.agent_job_fixture('admin');
  actor uuid := pg_temp.agent_job_fixture('member');
  job_id uuid;
  claim jsonb;
  receipt jsonb;
  happened_at timestamptz := clock_timestamp();
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin, 'role', 'authenticated')::text, true);
  insert into public.company_keys (company_id, wrapped_key)
  values (home, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
    'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));
  insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by)
  values (document_id, home, 'Fictional evidence', 'compliance', 'compliance', false, admin);
  insert into public.document_versions (id, company_id, document_id, version_number,
    media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  values (version_id, home, document_id, 1, 'application/pdf', 0, repeat('0', 64),
    jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)), admin);
  insert into public.obligations
    (id, company_id, title, kind, due_on, owner_id, rule_reference, source_citation, last_reviewed_on,
     created_at, updated_at, created_by)
  values (obligation_id, home, 'Fictional filing', 'deadline', date '2028-06-01', admin, 'Example rule 1',
    'Fictional handbook', date '2026-01-01', happened_at, happened_at, admin);

  insert into opencharter_private.agent_actions (company_id, id, run_id, request_id, actor_id,
    membership_id, membership_updated_at, obligation_id, obligation_revision, evidence_document_id,
    evidence_document_version_id, proposed_at, expires_at)
  select home, f.action_id, f.run_id, gen_random_uuid(), actor, m.id, m.updated_at,
    obligation_id, 1, document_id, version_id, happened_at, happened_at + interval '24 hours'
  from public.memberships as m
  cross join (values (action_id, run_id), (revoke_action_id, other_run)) as f(action_id, run_id)
  where m.company_id = home and m.user_id = actor;
  insert into opencharter_private.agent_action_reviews
    (company_id, action_id, id, actor_id, membership_id, membership_updated_at, session_id, reviewed_at)
  select home, f.action_id, f.review_id, admin, m.id, m.updated_at,
    pg_temp.agent_job_fixture('admin-session'), happened_at
  from public.memberships as m
  cross join (values (action_id, review_id), (revoke_action_id, revoke_review_id)) as f(action_id, review_id)
  where m.company_id = home and m.user_id = admin;
  insert into opencharter_private.agent_action_decisions
    (company_id, action_id, id, review_id, decided_by, decision, decided_at)
  values (home, action_id, decision_id, review_id, admin, 'approve', happened_at),
    (home, revoke_action_id, revoke_decision_id, revoke_review_id, admin, 'approve', happened_at);

  perform pg_temp.agent_job_denied(format('select opencharter_private.enqueue_agent_job(%L, %L, %L, %L)',
    away, run_id, 'action_resume', decision_id), '42501');
  perform pg_temp.agent_job_denied(format('select opencharter_private.enqueue_agent_job(%L, %L, %L, %L)',
    home, other_run, 'action_resume', decision_id), '42501');
  update opencharter_private.agent_runs set status = 'succeeded' where company_id = home and id = run_id;

  -- Both inserted decisions already have a queue entry. Poll this decision first.
  select j.id into strict job_id from opencharter_private.agent_jobs as j
  where j.company_id = home and j.run_id = decision_fixture.run_id and j.kind = 'action_resume'
    and j.decision_id = decision_fixture.decision_id;
  update opencharter_private.agent_jobs as j set available_at = clock_timestamp() - interval '1 second'
  where j.company_id = home and j.id = job_id;

  -- The exact decision can be claimed even after the reviewer session ends.
  delete from auth.sessions where id = pg_temp.agent_job_fixture('admin-session');
  perform pg_temp.agent_job_assert(job_id = opencharter_private.enqueue_agent_job(home, run_id, 'action_resume',
    decision_id), 'exact decision deduplicates');
  set local role service_role;
  claim := public.claim_agent_job(home);
  perform pg_temp.agent_job_assert(claim @> jsonb_build_object('job_id', job_id, 'kind', 'action_resume',
    'decision_id', decision_id, 'run_id', run_id), 'continuation lease carries the immutable decision ID');
  receipt := public.finish_agent_job(home, run_id, job_id, (claim ->> 'lease_token')::uuid, 'fail');
  perform pg_temp.agent_job_assert(receipt @> jsonb_build_object('status', 'failed', 'terminal_code', 'worker_failed'),
    'explicit permanent failure is terminal');
  reset role;

  select j.id into strict job_id from opencharter_private.agent_jobs as j
  where j.company_id = home and j.run_id = other_run and j.kind = 'action_resume'
    and j.decision_id = revoke_decision_id;
  set local role service_role;
  claim := public.claim_agent_job(home);
  perform pg_temp.agent_job_assert(claim @> jsonb_build_object('job_id', job_id, 'kind', 'action_resume',
    'decision_id', revoke_decision_id, 'run_id', other_run, 'attempt', 1),
    'continuation can be claimed with the distinct reviewer grant');
  reset role;

  -- Revoke the reviewer's admin grant while the run actor keeps their grant.
  update public.memberships set role = 'member', workspace_scopes = array['compliance']
  where company_id = home and user_id = admin;
  perform pg_temp.agent_job_assert(opencharter_private.lock_agent_job_authority(home, other_run, 'interactive', null),
    'the run actor still has authority');
  set local role service_role;
  perform pg_temp.agent_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''complete'')',
    home, other_run, job_id, (claim ->> 'lease_token')::uuid), 'P0002');
  reset role;

  update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp() - interval '1 second'
  where j.company_id = home and j.id = job_id;
  set local role service_role;
  perform pg_temp.agent_job_assert(public.claim_agent_job(home) is null, 'revoked reviewer grant prevents recovery');
  reset role;
  perform pg_temp.agent_job_assert((select j.status = 'cancelled' and j.terminal_code = 'authority_revoked'
    and j.attempt = 1 and j.lease_expires_at is null and j.lease_digest is null
    from opencharter_private.agent_jobs as j where j.company_id = home and j.id = job_id),
    'poll cancels the continuation and clears its lease fence');
end;
$$;
