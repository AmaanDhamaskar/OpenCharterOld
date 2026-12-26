-- Seed an independent company for each committed race in the disposable harness.
-- Reuse the synthetic accounts and keep the generated lease binding in the harness.
begin isolation level read committed;
select md5('metering:' || :'scenario')::uuid as tenant,
  md5('metering:admin:' || :'scenario')::uuid as admin_grant,
  md5('metering:member:' || :'scenario')::uuid as member_grant,
  md5('metering:fence:' || :'scenario')::uuid as fence,
  jsonb_build_object('sub', md5('admin')::uuid, 'role', 'authenticated',
    'is_anonymous', false, 'session_id', md5('admin-session')::uuid) as admin_claims,
  jsonb_build_object('sub', md5('member')::uuid, 'role', 'authenticated',
    'is_anonymous', false, 'session_id', md5('member-session')::uuid) as member_claims
\gset

insert into public.companies (id, name) values (:'tenant', 'Fictional Metering Race Company');
insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at) values
  (:'admin_grant', :'tenant', md5('admin')::uuid, 'admin', '{}', '2026-01-01T00:00:00Z'),
  (:'member_grant', :'tenant', md5('member')::uuid, 'member', '{compliance}', '2026-01-01T00:00:00Z');

select set_config('request.jwt.claims', :'admin_claims', true) as claims \gset
set local role authenticated;
select schedule_id from public.change_sweep_schedule(
  :'tenant', md5('admin')::uuid, :'admin_grant', '2026-01-01T00:00:00Z',
  'compliance', 'compliance_deadlines', 'enroll', 0, 10, true
) \gset
reset role;

select run_id as sweep_run, job_id from opencharter_private.create_sweep_run_and_job(
  :'tenant', :'schedule_id', 1
) \gset

set local role service_role;
select public.claim_agent_job(:'tenant') as claim \gset
select :'claim'::jsonb ->> 'lease_token' as lease_token
where (:'claim'::jsonb ->> 'job_id')::uuid = :'job_id'::uuid
  and (:'claim'::jsonb ->> 'run_id')::uuid = :'sweep_run'::uuid
\gset
select public.acquire_agent_invocation(
  :'tenant', :'sweep_run', :'fence', null, :'job_id', :'lease_token'
) ->> 'invocation_id' as owner_id
\gset
reset role;

select set_config('request.jwt.claims', :'member_claims', true) as claims \gset
set local role authenticated;
select run_id as interactive_run from public.create_agent_run(
  :'tenant', md5('member')::uuid, :'member_grant', '2026-01-01T00:00:00Z',
  'compliance', 'compliance_obligations', md5('metering-seed-request:' || :'scenario')::uuid
) \gset
reset role;

-- The race consumes the last 70 micros of an already pinned 100-micro ceiling.
set local role service_role;
select month_start from public.reserve_agent_model_call(
  :'tenant', md5('member')::uuid, :'member_grant', '2026-01-01T00:00:00Z',
  'compliance', 'compliance_obligations', :'interactive_run', :'member_claims',
  md5('metering-seed-call')::uuid, 1, 2, 30, 10, 20, 100, 100
)
where created and state = 'reserved'
\gset
commit;

select :'sweep_run', :'job_id', :'lease_token', :'owner_id', :'interactive_run', :'month_start';
