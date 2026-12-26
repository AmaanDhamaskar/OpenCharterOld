-- These fixtures live only in the disposable PostgreSQL harness.
create schema action_race;
revoke all on schema action_race from public, anon, authenticated, service_role;

-- Derive case IDs from the real, tenant-bound action journals.
create view action_race.cases with (security_invoker = true) as
select a.company_id, fixture.name, a.obligation_id, a.run_id, a.id as action_id,
  r.id as review_id, d.id as decision_id
from (values ('repeat'), ('human'), ('rejected'), ('expiry'), ('revoked'),
  ('finish-owner'), ('decision-first'), ('finish-first'), ('inbox')) as fixture(name)
join opencharter_private.agent_actions as a
  on a.company_id = md5('tenant')::uuid and a.obligation_id = md5(fixture.name || '-obligation')::uuid
join opencharter_private.agent_action_reviews as r
  on r.company_id = a.company_id and r.action_id = a.id
left join opencharter_private.agent_action_decisions as d
  on d.company_id = a.company_id and d.action_id = a.id and d.review_id = r.id;
revoke all on action_race.cases from public, anon, authenticated, service_role;

do $fixture_access$
declare
  caller text;
begin
  foreach caller in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', caller);
    begin
      perform name from action_race.cases;
      raise exception 'Fixture data must remain private';
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end;
$fixture_access$;

insert into auth.users (id, email_confirmed_at) values (md5('closer')::uuid, now());
insert into auth.sessions (id, user_id) values (md5('closer-session')::uuid, md5('closer')::uuid);
insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
values (md5('closer-grant')::uuid, md5('tenant')::uuid, md5('closer')::uuid, 'admin', '{}', '2026-01-01T00:00:00Z');

-- Placeholder envelopes contain no document or key material.
insert into public.company_keys (company_id, wrapped_key)
values (md5('tenant')::uuid, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
  'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));

insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
values (md5('tenant')::uuid, md5('evidence')::uuid, 'Fictional evidence', 'compliance', 'compliance', md5('admin')::uuid);

insert into public.document_versions (company_id, document_id, id, version_number, media_type,
  size_bytes, content_sha256, encrypted_payload, created_by)
select md5('tenant')::uuid, md5('evidence')::uuid, md5('evidence-' || version)::uuid, version,
  'application/pdf', 0, repeat('0', 64), jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', '', 'tag', repeat('A', 22)), md5('admin')::uuid
from generate_series(1, 2) as versions(version);

create function action_race.claims(p_actor text)
returns jsonb language sql as $$
  select jsonb_build_object('sub', md5(p_actor)::uuid, 'role', 'authenticated', 'is_anonymous', false,
    'session_id', md5(p_actor || '-session')::uuid);
$$;

create function action_race.decide(p_action uuid, p_review uuid, p_decision text)
returns uuid language plpgsql as $$
declare
  decision uuid;
begin
  perform set_config('request.jwt.claims', action_race.claims('admin')::text, true);
  set local role authenticated;
  decision := (public.decide_agent_action(md5('tenant')::uuid, md5('admin')::uuid, md5('admin-grant')::uuid,
    '2026-01-01T00:00:00Z', p_action, p_review, p_decision, null, null) ->> 'decision_id')::uuid;
  reset role;
  return decision;
end;
$$;

create function action_race.seed(p_name text, p_run_id uuid default null)
returns jsonb language plpgsql as $$
declare
  tenant constant uuid := md5('tenant')::uuid;
  proposer constant uuid := md5('member')::uuid;
  approver constant uuid := md5('admin')::uuid;
  grant_version constant timestamptz := '2026-01-01T00:00:00Z';
  target constant uuid := md5(p_name || '-obligation')::uuid;
  document constant uuid := md5('evidence')::uuid;
  version constant uuid := md5('evidence-1')::uuid;
  member_claims constant jsonb := action_race.claims('member');
  run_id uuid := p_run_id;
  action_id uuid;
  review_id uuid;
  review_snapshot jsonb;
  expiry timestamptz;
begin
  perform set_config('request.jwt.claims', action_race.claims('admin')::text, true);
  insert into public.obligations (id, company_id, title, kind, due_on, owner_id, rule_reference,
    source_citation, last_reviewed_on, created_at, updated_at, created_by)
  values (target, tenant, 'Fictional filing', 'deadline', '2028-06-01', approver,
    'Example rule 1', 'Fictional handbook', '2026-01-01', now(), now(), approver);

  if run_id is null then
    perform set_config('request.jwt.claims', member_claims::text, true);
    set local role authenticated;
    select r.run_id into strict run_id from public.create_agent_run(tenant, proposer, md5('member-grant')::uuid,
      grant_version, 'compliance', 'compliance_close', gen_random_uuid()) as r;
    reset role;
  end if;

  if p_name = 'expiry' then
    -- Backdate only this fixture's immutable records to exercise the real 24-hour boundary.
    expiry := clock_timestamp() + interval '15 seconds';
    insert into opencharter_private.agent_actions as a (company_id, run_id, request_id, actor_id, membership_id,
      membership_updated_at, obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
      proposed_at, expires_at)
    values (tenant, run_id, gen_random_uuid(), proposer, md5('member-grant')::uuid, grant_version,
      target, 1, document, version, expiry - interval '24 hours', expiry) returning a.id into strict action_id;
    insert into opencharter_private.agent_action_reviews as r
      (company_id, action_id, actor_id, membership_id, membership_updated_at, session_id, reviewed_at)
    values (tenant, action_id, approver, md5('admin-grant')::uuid, grant_version, md5('admin-session')::uuid,
      expiry - interval '2 minutes') returning r.id into strict review_id;
    insert into opencharter_private.agent_action_decisions
      (company_id, action_id, review_id, decided_by, decision, decided_at)
    values (tenant, action_id, review_id, approver, 'approve',
      expiry - interval '1 minute');
  else
    set local role service_role;
    select a.action_id into strict action_id from public.propose_obligation_closure(tenant, proposer,
      md5('member-grant')::uuid, grant_version, run_id, member_claims, gen_random_uuid(), target, 1, document, version) as a;
    reset role;
    perform set_config('request.jwt.claims', action_race.claims('admin')::text, true);
    set local role authenticated;
    review_snapshot := public.review_agent_action(tenant, approver, md5('admin-grant')::uuid, grant_version, action_id);
    reset role;
    if p_name not in ('rejected', 'decision-first', 'finish-first', 'inbox') then
      perform action_race.decide(action_id, (review_snapshot ->> 'review_id')::uuid, 'approve');
    end if;
  end if;
  return review_snapshot;
end;
$$;

create function action_race.execute_case(p_name text, p_decision uuid default null)
returns jsonb language plpgsql as $$
declare
  fixture action_race.cases;
  receipt jsonb;
begin
  select * into strict fixture from action_race.cases where company_id = md5('tenant')::uuid and name = p_name;
  set local role service_role;
  receipt := public.execute_obligation_closure(fixture.company_id, fixture.run_id, fixture.action_id,
    coalesce(p_decision, fixture.decision_id));
  reset role;
  return receipt;
end;
$$;

create function action_race.expect_denial(p_name text, p_code text, p_message text, p_decision uuid default null)
returns void language plpgsql as $$
begin
  perform action_race.execute_case(p_name, p_decision);
  raise exception 'Worker unexpectedly executed the closure';
exception when others then
  if sqlstate is distinct from p_code or sqlerrm is distinct from p_message then raise; end if;
end;
$$;

create function action_race.human_close()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', action_race.claims('closer')::text, true);
  set local role authenticated;
  perform public.close_obligation(md5('tenant')::uuid, md5('human-obligation')::uuid, 1,
    md5('evidence')::uuid, md5('evidence-2')::uuid);
  reset role;
end;
$$;

create function action_race.revoke_approver()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', action_race.claims('closer')::text, true);
  set local role authenticated;
  perform public.revoke_membership_access(md5('tenant')::uuid, md5('admin-grant')::uuid, '2026-01-01T00:00:00Z', true);
  reset role;
end;
$$;
