-- These synthetic grants exist before migration 02200.
insert into auth.users (id, email)
select md5(actor)::uuid, actor || '@example.test'
from unnest(array[
  'legacy-audit', 'legacy-proposer', 'legacy-decider', 'legacy-floor',
  'legacy-equal-proposer', 'legacy-equal-decider'
]) as x(actor);

insert into public.companies (id, name)
values (md5('legacy-tenant')::uuid, 'Fictional Membership Upgrade');

-- This identity survives only in membership audit evidence.
insert into public.memberships (id, company_id, user_id, role)
values (md5('legacy-audit-grant')::uuid, md5('legacy-tenant')::uuid, md5('legacy-audit')::uuid, 'member');
delete from public.memberships where id = md5('legacy-audit-grant')::uuid;

-- Model imported history with proposal and decision records as the only surviving
-- evidence of these IDs. The live grant has a version from before a clock correction.
alter table public.memberships disable trigger memberships_audit;
insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
select md5(actor || '-grant')::uuid, md5('legacy-tenant')::uuid, md5(actor)::uuid, role, scopes,
  '2100-02-03T04:05:06.123456Z'
from (values
  ('legacy-proposer', 'member', array['equity']),
  ('legacy-decider', 'admin', '{}'::text[]),
  ('legacy-floor', 'member', array['equity'])
) as x(actor, role, scopes);

select jsonb_build_array(equity_race.issuer('legacy-issuer')) as legacy_objects
\gset
set role service_role;
select public.record_equity_proposal(
  md5('legacy-tenant')::uuid, md5(actor)::uuid, md5(actor || '-grant')::uuid, '2100-02-03T04:05:06.123456Z',
  md5(actor || '-request')::uuid, 'post_native', 0, :'legacy_objects', '[]', null)
from unnest(array['legacy-proposer', 'legacy-floor']) as x(actor);
reset role;

select id as request, encode(review_sha256, 'hex') as digest
from public.equity_proposals where submission_id = md5('legacy-proposer-request')::uuid
\gset
select set_config('request.jwt.claims', jsonb_build_object('sub', md5('legacy-decider')::uuid,
  'role', 'authenticated', 'is_anonymous', false)::text, false);
set role authenticated;
select public.record_equity_decision(md5('legacy-tenant')::uuid, :'request', :'digest', 'reject',
  md5('legacy-decider-grant')::uuid, '2100-02-03T04:05:06.123456Z');
reset role;
reset request.jwt.claims;

delete from public.memberships where id in (md5('legacy-proposer-grant')::uuid, md5('legacy-decider-grant')::uuid);
update public.memberships set workspace_scopes = array['equity', 'record'] where id = md5('legacy-floor-grant')::uuid;
alter table public.memberships enable trigger memberships_audit;

-- These two grants are revoked and reinstated with the same IDs and versions.
-- The audit trail shows the break in continuity, but lacks the exact timestamp.
insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
select md5(actor || '-grant')::uuid, md5('legacy-tenant')::uuid, md5(actor)::uuid, role, scopes,
  '2100-02-03T04:05:06.123456Z'
from (values
  ('legacy-equal-proposer', 'member', array['equity']),
  ('legacy-equal-decider', 'admin', '{}'::text[])
) as x(actor, role, scopes);

set role service_role;
select public.record_equity_proposal(
  md5('legacy-tenant')::uuid, md5('legacy-equal-proposer')::uuid, md5('legacy-equal-proposer-grant')::uuid,
  '2100-02-03T04:05:06.123456Z', md5(submission)::uuid, 'post_native', 0, :'legacy_objects', '[]', null)
from unnest(array['legacy-equal-pending', 'legacy-equal-approved']) as x(submission);
reset role;

select id as request, encode(review_sha256, 'hex') as digest
from public.equity_proposals where submission_id = md5('legacy-equal-approved')::uuid
\gset
select set_config('request.jwt.claims', jsonb_build_object('sub', md5('legacy-equal-decider')::uuid,
  'role', 'authenticated', 'is_anonymous', false)::text, false);
set role authenticated;
select public.record_equity_decision(md5('legacy-tenant')::uuid, :'request', :'digest', 'approve',
  md5('legacy-equal-decider-grant')::uuid, '2100-02-03T04:05:06.123456Z');
reset role;
reset request.jwt.claims;

do $$
declare
  grant_row public.memberships;
begin
  for grant_row in
    select * from public.memberships
    where id in (md5('legacy-equal-proposer-grant')::uuid, md5('legacy-equal-decider-grant')::uuid)
  loop
    delete from public.memberships where id = grant_row.id;
    insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
    values (grant_row.id, grant_row.company_id, grant_row.user_id, grant_row.role,
      grant_row.workspace_scopes, grant_row.updated_at);
  end loop;
end;
$$;

create function equity_race.check_reinstated_grants(p_upgraded boolean)
returns void language plpgsql as $$
declare
  tenant constant uuid := md5('legacy-tenant')::uuid;
  admin constant uuid := md5('legacy-equal-decider')::uuid;
  admin_grant constant uuid := md5('legacy-equal-decider-grant')::uuid;
  expected_version timestamptz := '2100-02-03T04:05:06.123456Z';
  pending public.equity_proposals;
  approved public.equity_proposals;
  decision_id uuid;
begin
  if p_upgraded then
    expected_version := expected_version + interval '1 microsecond';
  end if;
  if (select count(*) from public.memberships
    where id in (admin_grant, md5('legacy-equal-proposer-grant')::uuid)
      and updated_at = expected_version) <> 2
    or (select count(*) from public.audit_log where resource_type = 'memberships'
      and resource_id in (admin_grant, md5('legacy-equal-proposer-grant')::uuid) and action = 'delete') <> 2
  then
    raise exception 'Unexpected reinstated grant versions or audit evidence';
  end if;

  select * into strict pending from public.equity_proposals
    where company_id = tenant and submission_id = md5('legacy-equal-pending')::uuid;
  select * into strict approved from public.equity_proposals
    where company_id = tenant and submission_id = md5('legacy-equal-approved')::uuid;
  select id into strict decision_id from public.equity_decisions
    where company_id = tenant and request_id = approved.id;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin,
    'role', 'authenticated', 'is_anonymous', false)::text, true);
  set local role authenticated;
  begin
    perform public.read_pending_equity_proposal(tenant, admin_grant, expected_version, pending.id, 0,
      encode(pending.review_sha256, 'hex'));
    if p_upgraded then raise exception 'Reinstated proposer remained authorized'; end if;
  exception when sqlstate 'P0002' then
    if not p_upgraded or sqlerrm <> 'Equity review unavailable' then raise; end if;
  end;

  begin
    perform public.read_equity_decision_status(tenant, admin_grant, expected_version, approved.id, 0,
      encode(approved.review_sha256, 'hex'));
    if p_upgraded then raise exception 'Reinstated decider recovered an old receipt'; end if;
  exception when sqlstate 'P0002' then
    if not p_upgraded or sqlerrm <> 'Equity decision status unavailable' then raise; end if;
  end;

  if p_upgraded then
    begin
      perform public.record_equity_decision(tenant, pending.id, encode(pending.review_sha256, 'hex'),
        'approve', admin_grant, expected_version);
      raise exception 'Reinstated proposal could still be approved';
    exception when insufficient_privilege then
      if sqlerrm <> 'Equity decision authority unavailable' then raise; end if;
    end;
  end if;

  set local role service_role;
  begin
    perform public.read_approved_equity_proposal(tenant, admin, admin_grant, expected_version,
      approved.id, decision_id, 0, encode(approved.review_sha256, 'hex'));
    if p_upgraded then raise exception 'Reinstated decision remained executable'; end if;
  exception when sqlstate 'P0002' then
    if not p_upgraded or sqlerrm <> 'Equity execution input unavailable' then raise; end if;
  end;
end;
$$;

select equity_race.check_reinstated_grants(false);
