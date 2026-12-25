-- Each case uses a separate company with no key or journal events.
begin isolation level read committed;
insert into public.companies (id, name) values (:company, 'Fictional Journal Key Company');
insert into auth.sessions (id, user_id) values (:session, md5('admin')::uuid);
insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
values (:membership, :company, md5('admin')::uuid, 'admin', '{}', :'grant_version');

select set_config('request.jwt.claims', (:claims)::text, true) as fixture_claims
\gset
set local role authenticated;
select run_id from public.create_agent_run(:binding, :request)
\gset

set local role service_role;
select :'run_id'::uuid, receipt ->> 'invocation_id'
from public.acquire_agent_invocation(:company, :'run_id'::uuid, :fence, :claims) as receipt;
commit;
