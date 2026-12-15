create temporary table status_cases (
  label text primary key,
  attempt jsonb not null,
  receipt jsonb
);
select set_config('opencharter.posting_status_test', gen_random_uuid()::text, true);

create function pg_temp.status_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.posting_status_test') || p_label)::uuid;
$$;

create function pg_temp.status_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

insert into auth.users (id, email, email_confirmed_at)
select pg_temp.status_id(actor), pg_temp.status_id(actor)::text || '@example.test', now()
from unnest(array['approver', 'other-admin', 'proposer', 'foreign']) as actors(actor);

insert into public.companies (id, name)
select pg_temp.status_id(label), 'Fictional Posting Status Company'
from unnest(array['home', 'away']) as companies(label);

insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
select pg_temp.status_id(company), pg_temp.status_id(actor), role, scopes, '2026-01-02T03:04:05.123456Z'
from (values
  ('home', 'approver', 'admin', '{}'::text[]),
  ('home', 'other-admin', 'admin', '{}'::text[]),
  ('home', 'proposer', 'member', array['equity']),
  ('away', 'foreign', 'admin', '{}'::text[])
) as grants(company, actor, role, scopes);

create function pg_temp.status_claims(p_actor text, p_flags jsonb default '{"is_anonymous":false}')
returns text language sql volatile as $$
  select set_config('request.jwt.claims', (jsonb_build_object(
    'sub', pg_temp.status_id(p_actor), 'role', 'authenticated'
  ) || p_flags)::text, true);
$$;

create function pg_temp.status_prepare(p_label text, p_revision bigint, p_post boolean, p_decision text default 'approve')
returns void language plpgsql as $$
declare
  proposer public.memberships;
  approver public.memberships;
  proposal jsonb;
  decision jsonb;
  receipt jsonb;
  objects jsonb := case when p_revision = 0
    then '[{"id":"status-issuer","object_type":"ISSUER","legal_name":"Fictional Issuer",
      "formation_date":"2025-12-01","country_of_formation":"US","initial_shares_authorized":"1000"}]'::jsonb
    else jsonb_build_array(jsonb_build_object(
      'id', p_label, 'object_type', 'STAKEHOLDER', 'name', jsonb_build_object('legal_name', 'Fictional Holder'),
      'stakeholder_type', 'INSTITUTION'
    ))
  end;
begin
  select * into strict proposer from public.memberships
  where company_id = pg_temp.status_id('home') and user_id = pg_temp.status_id('proposer');
  select * into strict approver from public.memberships
  where company_id = proposer.company_id and user_id = pg_temp.status_id('approver');

  set local role service_role;
  proposal := public.record_equity_proposal(proposer.company_id, proposer.user_id,
    proposer.id, proposer.updated_at, pg_temp.status_id(p_label), 'post_native', p_revision, objects, '[]', null);
  reset role;
  perform pg_temp.status_claims('approver');
  set local role authenticated;
  decision := public.record_equity_decision(approver.company_id, (proposal ->> 'request_id')::uuid,
    proposal ->> 'review_sha256', p_decision, approver.id, approver.updated_at);
  reset role;
  if p_post then
    set local role service_role;
    receipt := public.commit_equity_posting(approver.company_id, approver.user_id,
      approver.id, approver.updated_at, (proposal ->> 'request_id')::uuid, (decision ->> 'decision_id')::uuid,
      p_revision, 'post_native', proposal ->> 'review_sha256', proposal ->> 'batch_sha256', objects);
    reset role;
  end if;
  insert into status_cases values (p_label, proposal || decision, receipt);
end;
$$;

create function pg_temp.status_lookup(
  p_label text, p_patch jsonb default '{}', p_role text default 'authenticated'
)
returns jsonb language plpgsql as $$
declare
  attempt jsonb := (select s.attempt from status_cases as s where label = p_label) || p_patch;
  receipt jsonb;
begin
  execute format('set local role %I', p_role);
  -- Plan the call under this invocation's role so the test exercises its EXECUTE grant.
  execute 'select public.read_equity_posting_status($1, $2, $3, $4, $5, $6, $7, $8, $9)'
    into receipt
    using (attempt ->> 'company_id')::uuid, (attempt ->> 'membership_id')::uuid,
      (attempt ->> 'membership_updated_at')::timestamptz, (attempt ->> 'request_id')::uuid,
      (attempt ->> 'decision_id')::uuid, (attempt ->> 'expected_revision')::bigint,
      attempt ->> 'intent', attempt ->> 'review_sha256', attempt ->> 'batch_sha256';
  reset role;
  return receipt;
end;
$$;

create function pg_temp.status_denied(p_patch jsonb default '{}', p_role text default 'authenticated')
returns void language plpgsql as $$
begin
  perform pg_temp.status_lookup('first', p_patch, p_role);
  raise exception 'Expected posting status permission denial';
exception when insufficient_privilege then
  null;
end;
$$;

select pg_temp.status_prepare('first', 0, true);
select pg_temp.status_assert(pg_temp.status_lookup('first') = (select receipt from status_cases where label = 'first'),
  'exact T23 receipt');
select pg_temp.status_prepare('unconsumed', 1, false);
select pg_temp.status_prepare('rejected', 1, false, 'reject');

create temporary table status_before as
select
  (select count(*) from public.equity_postings where company_id = pg_temp.status_id('home')) as postings,
  (select count(*) from public.ocf_objects where company_id = pg_temp.status_id('home')) as objects,
  (select count(*) from public.equity_proposals where company_id = pg_temp.status_id('home')) as proposals,
  (select count(*) from public.equity_decisions where company_id = pg_temp.status_id('home')) as decisions,
  (select count(*) from public.audit_log where company_id = pg_temp.status_id('home')) as audits,
  (select count(*) from public.events where company_id = pg_temp.status_id('home')) as events;

select pg_temp.status_assert(pg_temp.status_lookup('unconsumed') is null, 'valid unconsumed approval');
select pg_temp.status_assert(pg_temp.status_lookup('rejected') is null, 'rejected request');
select pg_temp.status_assert(pg_temp.status_lookup('first') = (select receipt from status_cases where label = 'first'),
  'repeated exact lookup');
select pg_temp.status_assert(
  pg_temp.status_lookup('first', jsonb_build_object('request_id', pg_temp.status_id('missing-request'))) is null
  and pg_temp.status_lookup('first', jsonb_build_object('decision_id', pg_temp.status_id('missing-decision'))) is null
  and pg_temp.status_lookup('first', '{"expected_revision":"1"}') is null
  and pg_temp.status_lookup('first', '{"intent":"import_ocf"}') is null
  and pg_temp.status_lookup('first', jsonb_build_object('batch_sha256', repeat('f', 64))) is null
  and pg_temp.status_lookup('first', jsonb_build_object('review_sha256', repeat('f', 64))) is null,
  'changed request, decision, revision, intent and digests'
);

select pg_temp.status_assert(
  postings = (select count(*) from public.equity_postings where company_id = pg_temp.status_id('home'))
  and objects = (select count(*) from public.ocf_objects where company_id = pg_temp.status_id('home'))
  and proposals = (select count(*) from public.equity_proposals where company_id = pg_temp.status_id('home'))
  and decisions = (select count(*) from public.equity_decisions where company_id = pg_temp.status_id('home'))
  and audits = (select count(*) from public.audit_log where company_id = pg_temp.status_id('home'))
  and events = (select count(*) from public.events where company_id = pg_temp.status_id('home')),
  'status queries leave the ledger, approval, audit and events unchanged'
) from status_before;

select pg_temp.status_prepare('later', 1, true);
select pg_temp.status_assert(pg_temp.status_lookup('first') = (select receipt from status_cases where label = 'first'),
  'original receipt after later posting');
select pg_temp.status_assert(pg_temp.status_lookup('later') = (select receipt from status_cases where label = 'later'),
  'later receipt matches its own posting');

select pg_temp.status_assert(
  has_function_privilege('authenticated', rpc, 'execute')
  and not has_function_privilege('anon', rpc, 'execute')
  and not has_function_privilege('service_role', rpc, 'execute'),
  'only authenticated callers may execute the status RPC'
) from (values ('public.read_equity_posting_status(uuid,uuid,timestamptz,uuid,uuid,bigint,text,text,text)')) as status_rpc(rpc);

select pg_temp.status_denied(p_role => 'anon');
select pg_temp.status_denied(p_role => 'service_role');
select pg_temp.status_denied(jsonb_build_object('company_id', pg_temp.status_id('away')));
select pg_temp.status_claims('approver', '{"is_anonymous":true}');
select pg_temp.status_denied();
select pg_temp.status_claims('approver', '{"is_anonymous":"false"}');
select pg_temp.status_denied();
select pg_temp.status_claims('approver', '{}');
select pg_temp.status_denied();
select pg_temp.status_claims('approver', '{"sub":"invalid"}');
select pg_temp.status_denied();

select pg_temp.status_claims('other-admin');
select pg_temp.status_denied();
select pg_temp.status_assert(pg_temp.status_lookup('first', (select jsonb_build_object(
  'membership_id', m.id, 'membership_updated_at', m.updated_at
) from public.memberships as m where m.user_id = pg_temp.status_id('other-admin'))) is null,
  'another administrator cannot read the original approver posting');
select pg_temp.status_claims('foreign');
select pg_temp.status_denied();

select pg_temp.status_claims('approver');
do $$
begin
  insert into public.companies (id, name) values ('00000000-0000-0000-0000-000000000000', 'Fictional Lower Workspace');
  insert into public.memberships (company_id, user_id, role)
  values ('00000000-0000-0000-0000-000000000000', pg_temp.status_id('approver'), 'admin');
  perform pg_temp.status_denied();
  raise sqlstate 'Z0001'; -- Roll back the temporary changed workspace fixture.
exception when sqlstate 'Z0001' then
  null;
end;
$$;

do $$
begin
  update auth.users set banned_until = now() + interval '1 hour' where id = pg_temp.status_id('approver');
  perform pg_temp.status_denied();
  raise sqlstate 'Z0001'; -- Roll back the temporary disabled account fixture.
exception when sqlstate 'Z0001' then
  null;
end;
$$;

do $$
begin
  update auth.users set deleted_at = now() where id = pg_temp.status_id('approver');
  perform pg_temp.status_denied();
  raise sqlstate 'Z0001'; -- Roll back the temporary deleted account fixture.
exception when sqlstate 'Z0001' then
  null;
end;
$$;

do $$
begin
  update auth.users set is_anonymous = true where id = pg_temp.status_id('approver');
  perform pg_temp.status_denied();
  raise sqlstate 'Z0001'; -- Roll back the temporary anonymous account fixture.
exception when sqlstate 'Z0001' then
  null;
end;
$$;

do $$
begin
  delete from public.memberships where company_id = pg_temp.status_id('home') and user_id = pg_temp.status_id('approver');
  insert into public.memberships (company_id, user_id, role, updated_at)
  values (pg_temp.status_id('home'), pg_temp.status_id('approver'), 'admin', '2026-01-02T03:04:05.123456Z');
  perform pg_temp.status_denied();
  perform pg_temp.status_assert(pg_temp.status_lookup('first', (select jsonb_build_object(
    'membership_id', m.id, 'membership_updated_at', m.updated_at
  ) from public.memberships as m where m.user_id = pg_temp.status_id('approver'))) is null,
    'the replacement grant cannot read the original grant receipt');
  raise sqlstate 'Z0001'; -- Roll back the temporary replacement fixture.
exception when sqlstate 'Z0001' then
  null;
end;
$$;

do $$
declare
  original_attempt jsonb := (select attempt from status_cases where label = 'first');
  original_membership_id uuid := (original_attempt ->> 'membership_id')::uuid;
  original_version timestamptz := (original_attempt ->> 'membership_updated_at')::timestamptz;
  current_grant public.memberships;
begin
  update public.memberships
  set updated_at = updated_at + interval '1 second'
  where id = original_membership_id
  returning * into strict current_grant;

  perform pg_temp.status_assert(
    current_grant.id = original_membership_id and current_grant.role = 'admin'
    and current_grant.updated_at <> original_version,
    'the original administrator retains the same membership ID with a changed version'
  );
  perform pg_temp.status_denied();
  perform pg_temp.status_assert(
    pg_temp.status_lookup('first', jsonb_build_object('membership_updated_at', current_grant.updated_at)) is null,
    'the current version of the same administrator grant cannot recover the original receipt'
  );
  raise sqlstate 'Z0001'; -- Roll back the temporary changed version fixture.
exception when sqlstate 'Z0001' then
  null;
end;
$$;

select pg_temp.status_assert(pg_temp.status_lookup('first') = (select receipt from status_cases where label = 'first'),
  'original grant remains eligible when denial fixtures are rolled back');
