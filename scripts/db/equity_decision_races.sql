create schema equity_race;

create function equity_race.grant_version()
returns timestamptz language sql immutable as $$
  select '2026-02-03T04:05:06.123456Z'::timestamptz;
$$;

insert into auth.users (id, email)
select md5(actor)::uuid, actor || '@example.test'
from unnest(array['admin', 'reviewer', 'member', 'foreign-admin']) as x(actor);

insert into public.companies (id, name)
values (md5('home')::uuid, 'Fictional Equity Home'), (md5('away')::uuid, 'Fictional Equity Away');

insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
select md5(actor || '-grant')::uuid, md5(tenant)::uuid, md5(actor)::uuid, role, scopes, equity_race.grant_version()
from (values
  ('home', 'admin', 'admin', '{}'::text[]),
  ('home', 'reviewer', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['equity']),
  ('away', 'foreign-admin', 'admin', '{}'::text[])
) as x(tenant, actor, role, scopes);

create function equity_race.issuer(p_id text)
returns jsonb language sql immutable as $$
  select jsonb_build_object('id', p_id, 'object_type', 'ISSUER', 'legal_name', 'Fictional Equity Issuer',
    'formation_date', '2025-12-01', 'country_of_formation', 'US', 'initial_shares_authorized', '1000');
$$;

select md5('home')::uuid as home, equity_race.grant_version() as grant_version,
  md5('admin')::uuid as admin, md5('admin-grant')::uuid as admin_grant,
  md5('member')::uuid as member, md5('member-grant')::uuid as member_grant,
  jsonb_build_array(equity_race.issuer('pending-issuer')) as pending_objects
\gset
set role service_role;
select public.record_equity_proposal(:'home', :'admin', :'admin_grant', :'grant_version',
  md5('admin-request')::uuid, 'post_native', 0, :'pending_objects', '[]', null);
select public.record_equity_proposal(:'home', :'member', :'member_grant', :'grant_version',
  md5('member-request')::uuid, 'post_native', 0, :'pending_objects', '[]', null);
reset role;

create function equity_race.expect_denial(
  p_request text, p_actor text, p_state text, p_message text,
  p_grant uuid default null, p_version timestamptz default equity_race.grant_version()
)
returns void language plpgsql as $$
declare
  proposal public.equity_proposals;
  failure_message text;
begin
  select * into strict proposal from public.equity_proposals
  where company_id = md5('home')::uuid and submission_id = md5(p_request)::uuid;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', md5(p_actor)::uuid,
    'role', 'authenticated', 'is_anonymous', false)::text, true);

  set local role authenticated;
  perform public.record_equity_decision(proposal.company_id, proposal.id, encode(proposal.review_sha256, 'hex'),
    'approve', coalesce(p_grant, md5(p_actor || '-grant')::uuid), p_version);
  raise exception 'Expected decision denial';
exception when others then
  get stacked diagnostics failure_message = message_text;
  if sqlstate is distinct from p_state or failure_message is distinct from p_message then raise; end if;
end;
$$;

-- Simulate a complete independent posting through the storage fixtures. The caller holds the company lock.
create function equity_race.advance_ledger()
returns void language plpgsql as $$
declare
  home constant uuid := md5('home')::uuid;
  admin constant uuid := md5('admin')::uuid;
  posting constant uuid := md5('independent-posting')::uuid;
  issuer jsonb := equity_race.issuer('posted-issuer');
begin
  insert into public.equity_postings (
    company_id, id, ledger_revision, request_id, approval_id, proposed_by, approved_by, proposed_at,
    approved_at, posted_at, intent, batch_size, batch_sha256
  ) values (home, posting, 1, gen_random_uuid(), gen_random_uuid(), admin, admin, '2026-01-01', '2026-01-02',
    '2026-01-03', 'post_native', 1,
    opencharter_private.equity_batch_sha256(home, 'post_native', 0, jsonb_build_array(issuer)));
  insert into public.ocf_objects (
    company_id, posting_id, ledger_revision, source, batch_size, position, object_type, ocf_id, payload
  ) values (home, posting, 1, 'native', 1, 1, 'ISSUER', issuer ->> 'id', issuer);
end;
$$;
