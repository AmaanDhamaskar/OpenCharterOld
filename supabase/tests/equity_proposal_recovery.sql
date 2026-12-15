-- The database test runner rolls all fixtures back.
select set_config('opencharter.proposal_status_test', gen_random_uuid()::text, true);

create function pg_temp.proposal_status_id(label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.proposal_status_test') || label)::uuid;
$$;

create function pg_temp.proposal_status_assert(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Failed: %', label; end if;
end;
$$;

insert into auth.users (id, email, email_confirmed_at)
select pg_temp.proposal_status_id(label), pg_temp.proposal_status_id(label)::text || '@example.test', now()
from unnest(array['proposer', 'approver']) as actors(label);

insert into public.companies (id, name)
select pg_temp.proposal_status_id(label), 'Fictional Proposal Status Company'
from unnest(array['home', 'away']) as companies(label);

insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
select pg_temp.proposal_status_id('home'), pg_temp.proposal_status_id(actor),
  role, scopes, '2026-01-02T03:04:05.123456Z'
from (values
  ('proposer', 'member', array['equity']),
  ('approver', 'admin', '{}'::text[])
) as grants(actor, role, scopes);

create function pg_temp.proposal_status_claims(actor text, flags jsonb default '{"is_anonymous":false}')
returns text language sql volatile as $$
  select set_config('request.jwt.claims', (jsonb_build_object(
    'sub', pg_temp.proposal_status_id(actor), 'role', 'authenticated'
  ) || flags)::text, true);
$$;

create function pg_temp.proposal_status_counts()
returns bigint[] language sql stable as $$
  select array[
    (select count(*) from public.equity_proposals where company_id = pg_temp.proposal_status_id('home')),
    (select count(*) from public.equity_decisions where company_id = pg_temp.proposal_status_id('home')),
    (select count(*) from public.equity_postings where company_id = pg_temp.proposal_status_id('home')),
    (select count(*) from public.ocf_objects where company_id = pg_temp.proposal_status_id('home')),
    (select count(*) from public.audit_log where company_id = pg_temp.proposal_status_id('home')),
    (select count(*) from public.events where company_id = pg_temp.proposal_status_id('home'))
  ];
$$;

create function pg_temp.proposal_status_stage(label text, revision bigint, actor text default 'proposer')
returns void language plpgsql as $$
declare
  proposer public.memberships;
  objects jsonb := case when revision = 0
    then '[{"id":"recovery-issuer","object_type":"ISSUER","legal_name":"Fictional Issuer",
      "formation_date":"2025-12-01","country_of_formation":"US","initial_shares_authorized":"1000"}]'::jsonb
    else jsonb_build_array(jsonb_build_object(
      'id', label, 'object_type', 'STAKEHOLDER', 'name', jsonb_build_object('legal_name', 'Fictional Holder'),
      'stakeholder_type', 'INSTITUTION'
    ))
  end;
begin
  select * into strict proposer from public.memberships
  where company_id = pg_temp.proposal_status_id('home') and user_id = pg_temp.proposal_status_id(actor);
  set local role service_role;
  perform public.record_equity_proposal(proposer.company_id, proposer.user_id,
    proposer.id, proposer.updated_at, pg_temp.proposal_status_id(label), 'post_native', revision, objects, '[]', null);
  reset role;
end;
$$;

create function pg_temp.proposal_status_decide(label text, choice text)
returns void language plpgsql as $$
declare
  approver public.memberships;
  proposal public.equity_proposals;
begin
  select * into strict approver from public.memberships
  where company_id = pg_temp.proposal_status_id('home') and user_id = pg_temp.proposal_status_id('approver');
  select * into strict proposal from public.equity_proposals
  where company_id = approver.company_id and submission_id = pg_temp.proposal_status_id(label);
  perform pg_temp.proposal_status_claims('approver');
  set local role authenticated;
  perform public.record_equity_decision(approver.company_id, proposal.id,
    encode(proposal.review_sha256, 'hex'), choice, approver.id, approver.updated_at);
  reset role;
end;
$$;

create function pg_temp.proposal_status_post(label text)
returns void language plpgsql as $$
declare
  proposal public.equity_proposals;
  approval public.equity_decisions;
begin
  select * into strict proposal from public.equity_proposals
  where company_id = pg_temp.proposal_status_id('home') and submission_id = pg_temp.proposal_status_id(label);
  select * into strict approval from public.equity_decisions
  where company_id = proposal.company_id and request_id = proposal.id;
  set local role service_role;
  perform public.commit_equity_posting(proposal.company_id, approval.decided_by,
    approval.decider_membership_id, approval.decider_membership_updated_at, proposal.id, approval.id,
    proposal.expected_revision, proposal.intent, encode(proposal.review_sha256, 'hex'),
    encode(proposal.batch_sha256, 'hex'), proposal.objects);
  reset role;
end;
$$;

create function pg_temp.proposal_status_lookup(
  label text, grant_actor text default 'proposer', company text default 'home',
  caller_role text default 'authenticated', grant_id uuid default null, grant_version timestamptz default null
)
returns jsonb language plpgsql as $$
declare
  live_grant public.memberships;
  before_counts bigint[] := pg_temp.proposal_status_counts();
  receipt jsonb;
begin
  select * into strict live_grant from public.memberships
  where company_id = pg_temp.proposal_status_id('home') and user_id = pg_temp.proposal_status_id(grant_actor);
  execute format('set local role %I', caller_role);
  execute 'select public.read_equity_proposal_status($1, $2, $3, $4)' into receipt
    using pg_temp.proposal_status_id(company), coalesce(grant_id, live_grant.id),
      coalesce(grant_version, live_grant.updated_at), pg_temp.proposal_status_id(label);
  reset role;
  perform pg_temp.proposal_status_assert(before_counts = pg_temp.proposal_status_counts(),
    'read leaves proposals, decisions, postings, ledger, audit and events unchanged');
  return receipt;
end;
$$;

create function pg_temp.proposal_status_expect(label text, state text, actor text default 'proposer')
returns void language plpgsql as $$
declare
  expected jsonb;
begin
  select jsonb_build_object('company_id', p.company_id, 'submission_id', p.submission_id,
    'intent', p.intent, 'request_id', p.id, 'expected_revision', p.expected_revision::text, 'state', state)
  into strict expected from public.equity_proposals as p
  where p.company_id = pg_temp.proposal_status_id('home') and p.submission_id = pg_temp.proposal_status_id(label);
  perform pg_temp.proposal_status_claims(actor);
  perform pg_temp.proposal_status_assert(pg_temp.proposal_status_lookup(label, actor) = expected, label || ': ' || state);
end;
$$;

create function pg_temp.proposal_status_denied(
  company text default 'home', caller_role text default 'authenticated', grant_id uuid default null,
  grant_version timestamptz default null
)
returns void language plpgsql as $$
begin
  perform pg_temp.proposal_status_lookup('first', company => company, caller_role => caller_role,
    grant_id => grant_id, grant_version => grant_version);
  raise exception 'Expected proposal status permission denial';
exception when insufficient_privilege then
  null;
end;
$$;

select pg_temp.proposal_status_stage('first', 0);
select pg_temp.proposal_status_stage('stale', 0);
select pg_temp.proposal_status_stage('rejected', 0);
select pg_temp.proposal_status_stage('approved', 0);
select pg_temp.proposal_status_stage('administrator', 0, 'approver');
select pg_temp.proposal_status_expect('first', 'recorded');
select pg_temp.proposal_status_expect('stale', 'recorded');
select pg_temp.proposal_status_expect('administrator', 'recorded', 'approver');

select pg_temp.proposal_status_decide('first', 'approve');
select pg_temp.proposal_status_decide('rejected', 'reject');
select pg_temp.proposal_status_decide('approved', 'approve');
select pg_temp.proposal_status_expect('first', 'approved');
select pg_temp.proposal_status_expect('rejected', 'rejected');

select pg_temp.proposal_status_post('first');
select pg_temp.proposal_status_expect('first', 'posted');
select pg_temp.proposal_status_expect('stale', 'stale');
select pg_temp.proposal_status_expect('approved', 'approved');
select pg_temp.proposal_status_stage('later', 1, 'approver');
select pg_temp.proposal_status_decide('later', 'approve');
select pg_temp.proposal_status_post('later');
select pg_temp.proposal_status_expect('later', 'posted', 'approver');
select pg_temp.proposal_status_expect('first', 'posted');
select pg_temp.proposal_status_expect('rejected', 'rejected');
select pg_temp.proposal_status_expect('stale', 'stale');

select pg_temp.proposal_status_assert(
  has_function_privilege('authenticated', rpc, 'execute')
  and not has_function_privilege('anon', rpc, 'execute')
  and not has_function_privilege('service_role', rpc, 'execute'),
  'only authenticated callers have execute access'
) from (values ('public.read_equity_proposal_status(uuid,uuid,timestamptz,uuid)')) as functions(rpc);

select pg_temp.proposal_status_assert(pg_temp.proposal_status_lookup('missing') is null, 'unknown submission');
select pg_temp.proposal_status_denied(company => 'away');
select pg_temp.proposal_status_denied(caller_role => 'anon');
select pg_temp.proposal_status_denied(caller_role => 'service_role');
select pg_temp.proposal_status_claims('approver');
select pg_temp.proposal_status_assert(pg_temp.proposal_status_lookup('first', 'approver') is null, 'another administrator');
select pg_temp.proposal_status_claims('proposer', '{"is_anonymous":true}');
select pg_temp.proposal_status_denied();
select pg_temp.proposal_status_claims('proposer', '{"sub":"invalid"}');
select pg_temp.proposal_status_denied();
select pg_temp.proposal_status_claims('proposer', '{"role":"anon"}');
select pg_temp.proposal_status_denied();
select pg_temp.proposal_status_claims('proposer');

do $$
begin
  update auth.users set banned_until = now() + interval '1 hour'
  where id = pg_temp.proposal_status_id('proposer');
  perform pg_temp.proposal_status_denied();
  raise sqlstate 'Z0001';
exception when sqlstate 'Z0001' then null;
end;
$$;

do $$
declare
  original public.memberships;
begin
  select * into strict original from public.memberships
  where company_id = pg_temp.proposal_status_id('home') and user_id = pg_temp.proposal_status_id('proposer');

  update public.memberships set updated_at = original.updated_at + interval '1 microsecond' where id = original.id;
  perform pg_temp.proposal_status_denied(grant_version => original.updated_at);
  perform pg_temp.proposal_status_assert(pg_temp.proposal_status_lookup('first') is null, 'changed grant version');

  update public.memberships set workspace_scopes = '{}' where id = original.id;
  perform pg_temp.proposal_status_assert(pg_temp.proposal_status_lookup('first') is null, 'lost proposal scope');

  delete from public.memberships where id = original.id;
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
  values (original.company_id, original.user_id, 'member', array['equity'], original.updated_at);
  perform pg_temp.proposal_status_denied(grant_id => original.id);
  perform pg_temp.proposal_status_assert(pg_temp.proposal_status_lookup('first') is null, 'replacement grant');
  raise sqlstate 'Z0001';
exception when sqlstate 'Z0001' then null;
end;
$$;

select pg_temp.proposal_status_expect('first', 'posted');
