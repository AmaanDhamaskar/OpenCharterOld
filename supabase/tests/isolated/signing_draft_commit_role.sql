-- The fixture exercises the production deferred trigger through a bounded
-- definer write, with no grants on real signing tables to either fixture role.
create role oc_draft_commit_login login noinherit nosuperuser nobypassrls;
create role oc_draft_commit_executor nologin noinherit nosuperuser nobypassrls;
create schema signing_draft_commit_fixture;
revoke all on schema signing_draft_commit_fixture from public;
grant usage on schema signing_draft_commit_fixture
  to oc_draft_commit_login, oc_draft_commit_executor;

create table signing_draft_commit_fixture.transitions
  (like opencharter_private.signing_draft_transitions);
alter table signing_draft_commit_fixture.transitions enable row level security;
alter table signing_draft_commit_fixture.transitions force row level security;
revoke all on signing_draft_commit_fixture.transitions from public, oc_draft_commit_login, oc_draft_commit_executor;
create policy read_none on signing_draft_commit_fixture.transitions for select using (false);
create policy insert_scoped on signing_draft_commit_fixture.transitions for insert to oc_draft_commit_executor
  with check (company_id = '00000000-0000-4000-8000-000000000255'::uuid);
create policy update_none on signing_draft_commit_fixture.transitions for update using (false) with check (false);
create policy delete_none on signing_draft_commit_fixture.transitions for delete using (false);
grant insert (
  company_id, flow_id, operation_id, request_id, consent_receipt_id, action,
  service_principal_id, login_role, execution_role, backend_pid, transaction_id,
  recorded_at_ms, workload_expires_at_ms, response_expires_at_ms, deadline_ms
) on signing_draft_commit_fixture.transitions to oc_draft_commit_executor;
create constraint trigger check_original_commit
  after insert on signing_draft_commit_fixture.transitions
  deferrable initially deferred for each row
  execute function opencharter_private.check_signing_draft_commit();

create function signing_draft_commit_fixture.write_transition()
returns void language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  recorded bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if (session_user, current_user) is distinct from
    ('oc_draft_commit_login'::name, 'oc_draft_commit_executor'::name)
  then
    raise exception 'Unexpected draft commit fixture roles';
  end if;
  insert into signing_draft_commit_fixture.transitions (
    company_id, flow_id, operation_id, request_id, consent_receipt_id, action,
    service_principal_id, login_role, execution_role, backend_pid, transaction_id,
    recorded_at_ms, workload_expires_at_ms, response_expires_at_ms, deadline_ms
  ) values (
    '00000000-0000-4000-8000-000000000255', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), 'field-plan', gen_random_uuid(), session_user, current_user,
    pg_backend_pid(), pg_current_xact_id(), recorded, recorded + 10000, recorded + 10000, recorded + 10000
  );
end;
$$;
alter function signing_draft_commit_fixture.write_transition() owner to oc_draft_commit_executor;
revoke all on function signing_draft_commit_fixture.write_transition() from public;
grant execute on function signing_draft_commit_fixture.write_transition() to oc_draft_commit_login;

do $$
declare
  guest constant name := 'oc_draft_commit_login';
begin
  if has_table_privilege(guest, 'signing_draft_commit_fixture.transitions', 'SELECT, INSERT, UPDATE, DELETE')
    or has_table_privilege(guest, 'opencharter_private.signing_draft_issuances', 'SELECT, INSERT, UPDATE, DELETE')
    or has_table_privilege(guest, 'opencharter_private.signing_draft_transitions', 'SELECT, INSERT, UPDATE, DELETE')
    or pg_has_role(guest, 'oc_draft_commit_executor', 'MEMBER')
  then
    raise exception 'Unexpected draft commit fixture privileges';
  end if;
end;
$$;

-- Switch only the effective role for this negative policy probe.
set role oc_draft_commit_executor;
\set ON_ERROR_STOP off
insert into signing_draft_commit_fixture.transitions (company_id) values (gen_random_uuid());
\set draft_scope_state :SQLSTATE
\set ON_ERROR_STOP on
reset role;
select :'draft_scope_state' = '42501' as draft_scope_denied \gset
\if :draft_scope_denied
\else
do $$ begin raise exception 'The draft commit fixture crossed tenant scope'; end; $$;
\endif

set session authorization oc_draft_commit_login;
begin;
select signing_draft_commit_fixture.write_transition();
select (current_user, session_user) =
  ('oc_draft_commit_login'::name, 'oc_draft_commit_login'::name) as draft_login_restored \gset
\if :draft_login_restored
\else
rollback;
select 1 / 0;
\endif
commit;
reset session authorization;

do $$
begin
  if (select count(*) from signing_draft_commit_fixture.transitions
    where login_role = 'oc_draft_commit_login' and execution_role = 'oc_draft_commit_executor') <> 1
  then
    raise exception 'Missing committed fixture transition';
  end if;
end;
$$;
