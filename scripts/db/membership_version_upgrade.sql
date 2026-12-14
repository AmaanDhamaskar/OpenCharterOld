-- These synthetic grants exist before migration 02200.
insert into auth.users (id, email)
select md5(actor)::uuid, actor || '@example.test'
from unnest(array['legacy-audit', 'legacy-proposer', 'legacy-decider', 'legacy-floor']) as x(actor);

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
