insert into auth.users (id, email)
select md5(actor)::uuid, actor || '@example.test' from unnest(array['admin', 'member', 'foreign']) as actors(actor);

insert into public.companies (id, name)
values (md5('home')::uuid, 'Fictional Equity Race Home'), (md5('away')::uuid, 'Fictional Equity Race Away');

insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
select md5(actor || '-grant')::uuid, md5(tenant)::uuid, md5(actor)::uuid, role, scopes, '2026-02-03T04:05:06.123456Z'
from (values
  ('home', 'admin', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['equity']),
  ('away', 'foreign', 'admin', '{}'::text[])
) as grants(tenant, actor, role, scopes);

create table equity_race.posting_inputs (
  label text primary key,
  proposal jsonb not null,
  approval jsonb not null,
  objects jsonb not null
);

create table equity_race.committed_receipts (
  label text primary key,
  receipt jsonb not null
);

create function equity_race.prepare(p_label text, p_revision bigint)
returns void
language plpgsql
as $$
declare
  tenant constant uuid := md5('home')::uuid;
  proposer public.memberships;
  approver public.memberships;
  objects jsonb := jsonb_build_array(jsonb_build_object('id', p_label, 'object_type', 'STAKEHOLDER',
    'name', jsonb_build_object('legal_name', 'Fictional Holder'), 'stakeholder_type', 'INSTITUTION'));
  proposal jsonb;
  approval jsonb;
begin
  select * into strict proposer from public.memberships where company_id = tenant and id = md5('member-grant')::uuid;
  select * into strict approver from public.memberships where company_id = tenant and id = md5('admin-grant')::uuid;
  set local role service_role;
  proposal := public.record_equity_proposal(tenant, proposer.user_id, proposer.id, proposer.updated_at,
    md5(p_label)::uuid, 'post_native', p_revision, objects, '[]', null);
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', approver.user_id,
    'role', 'authenticated', 'is_anonymous', false)::text, true);
  set local role authenticated;
  approval := public.record_equity_decision(tenant, (proposal ->> 'request_id')::uuid, proposal ->> 'review_sha256',
    'approve', approver.id, approver.updated_at);
  reset role;
  insert into equity_race.posting_inputs values (p_label, proposal, approval, objects);
end;
$$;

create function equity_race.commit_posting(p_label text, p_actor text default 'admin', p_recovery boolean default false)
returns jsonb
language plpgsql
as $$
declare
  input equity_race.posting_inputs;
  actor_grant public.memberships;
  result jsonb;
begin
  select * into strict input from equity_race.posting_inputs where label = p_label;
  if p_actor <> 'admin' then
    select * into strict actor_grant from public.memberships where user_id = md5(p_actor)::uuid;
    input.approval := input.approval || jsonb_build_object('actor_id', actor_grant.user_id,
      'membership_id', actor_grant.id, 'membership_updated_at', actor_grant.updated_at);
  end if;
  set local role service_role;
  result := public.commit_equity_posting((input.proposal ->> 'company_id')::uuid, (input.approval ->> 'actor_id')::uuid,
    (input.approval ->> 'membership_id')::uuid, (input.approval ->> 'membership_updated_at')::timestamptz,
    (input.proposal ->> 'request_id')::uuid, (input.approval ->> 'decision_id')::uuid,
    (input.proposal ->> 'expected_revision')::bigint, input.proposal ->> 'intent', input.proposal ->> 'review_sha256',
    input.proposal ->> 'batch_sha256', case when p_recovery then null else input.objects end);
  reset role;
  return result;
end;
$$;

create function equity_race.expect_denial(p_label text, p_state text, p_actor text default 'admin')
returns void
language plpgsql
as $$
begin
  perform equity_race.commit_posting(p_label, p_actor);
  raise exception 'Expected posting denial';
exception when others then
  if sqlstate is distinct from p_state then raise; end if;
end;
$$;

create function equity_race.expect_same_receipt(p_label text, p_recovery boolean default false)
returns void
language plpgsql
as $$
declare
  result jsonb;
begin
  result := equity_race.commit_posting(p_label, p_recovery => p_recovery);
  if result is distinct from (select receipt from equity_race.committed_receipts where label = p_label) then
    raise exception 'Expected original committed receipt';
  end if;
end;
$$;

select equity_race.prepare('first', 0);
select equity_race.prepare('competing-approval', 0);
