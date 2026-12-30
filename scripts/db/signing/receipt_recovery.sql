-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Private installer component. The disposable harness supplies the LOGIN roles
-- and provisions their tenant bindings before granting the command signatures.
create role oc_receipt_tables nologin noinherit;
create role oc_receipt_context nologin noinherit;
create role oc_receipt_lock nologin noinherit;
create role oc_receipt_reader nologin noinherit;

create schema signing_receipt_recovery;
revoke all on schema signing_receipt_recovery from public, anon, authenticated, service_role, authenticator;
-- Foreign-key checks resolve the referenced table as its owner.
grant usage on schema signing_receipt_recovery to oc_receipt_tables, oc_receipt_context, oc_receipt_lock, oc_receipt_reader;
grant usage on schema opencharter_private to oc_receipt_reader;

create table signing_receipt_recovery.workload (
  guest_login name primary key,
  company_id uuid not null references public.companies (id),
  unique (company_id, guest_login)
);

create table signing_receipt_recovery.read_context (
  company_id uuid not null,
  guest_login name not null,
  backend_pid integer not null,
  transaction_id xid8 not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  assignment_id uuid not null,
  purpose text collate "C" not null check (purpose in ('sign', 'view')),
  challenge_id uuid not null,
  operation_id uuid not null,
  primary key (company_id, guest_login, backend_pid, transaction_id),
  foreign key (company_id, guest_login)
    references signing_receipt_recovery.workload (company_id, guest_login)
);

alter table signing_receipt_recovery.workload owner to oc_receipt_tables;
alter table signing_receipt_recovery.read_context owner to oc_receipt_tables;
alter table signing_receipt_recovery.workload enable row level security;
alter table signing_receipt_recovery.workload force row level security;
alter table signing_receipt_recovery.read_context enable row level security;
alter table signing_receipt_recovery.read_context force row level security;
revoke all on signing_receipt_recovery.workload, signing_receipt_recovery.read_context
  from public, anon, authenticated, service_role, authenticator;
grant select (company_id, guest_login) on signing_receipt_recovery.workload to oc_receipt_context;
grant select, insert, delete on signing_receipt_recovery.read_context to oc_receipt_context;

create policy workload_read on signing_receipt_recovery.workload for select to oc_receipt_context
  using (guest_login = session_user);
create policy workload_insert on signing_receipt_recovery.workload for insert with check (false);
create policy workload_update on signing_receipt_recovery.workload for update using (false) with check (false);
create policy workload_delete on signing_receipt_recovery.workload for delete using (false);

create policy context_read on signing_receipt_recovery.read_context for select to oc_receipt_context using (
  guest_login = session_user and backend_pid = pg_backend_pid()
  and transaction_id = pg_current_xact_id_if_assigned()
);
create policy context_insert on signing_receipt_recovery.read_context for insert to oc_receipt_context with check (
  guest_login = session_user and backend_pid = pg_backend_pid()
  and transaction_id = pg_current_xact_id_if_assigned()
  and company_id = (select w.company_id from signing_receipt_recovery.workload as w
    where w.guest_login = session_user)
);
create policy context_update on signing_receipt_recovery.read_context for update using (false) with check (false);
create policy context_delete on signing_receipt_recovery.read_context for delete to oc_receipt_context using (
  guest_login = session_user and backend_pid = pg_backend_pid()
  and transaction_id = pg_current_xact_id_if_assigned()
);

-- The frame carries five fixed-width UUIDs only. The login and tenant are
-- provisioned, the command and purpose are fixed, and the attempt is null.
create function signing_receipt_recovery.open_context(p_purpose text, p_frame bytea)
returns uuid language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $open$
declare
  tenant uuid;
  top_level_xid xid8;
begin
  if octet_length(p_frame) is distinct from 80 then
    raise insufficient_privilege;
  end if;

  select w.company_id into strict tenant
  from signing_receipt_recovery.workload as w
  where w.guest_login = session_user;

  top_level_xid := pg_current_xact_id();

  insert into signing_receipt_recovery.read_context (
    company_id, guest_login, backend_pid, transaction_id, envelope_id,
    review_revision_id, assignment_id, purpose, challenge_id, operation_id
  ) values (
    tenant, session_user, pg_backend_pid(), top_level_xid,
    encode(substring(p_frame from 1 for 16), 'hex')::uuid,
    encode(substring(p_frame from 17 for 16), 'hex')::uuid,
    encode(substring(p_frame from 33 for 16), 'hex')::uuid,
    p_purpose,
    encode(substring(p_frame from 49 for 16), 'hex')::uuid,
    encode(substring(p_frame from 65 for 16), 'hex')::uuid
  );
  return tenant;
end;
$open$;

create function signing_receipt_recovery.close_context()
returns void language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $close$
begin
  delete from signing_receipt_recovery.read_context
  where guest_login = session_user and backend_pid = pg_backend_pid()
    and transaction_id = pg_current_xact_id_if_assigned();
  if not found then
    raise insufficient_privilege;
  end if;
end;
$close$;

create function signing_receipt_recovery.company_in_context(p_company uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, pg_temp
as $company$
  select exists (
    select 1 from signing_receipt_recovery.read_context as c where c.company_id = p_company
  );
$company$;

create function signing_receipt_recovery.receipt_in_context(
  p_company uuid, p_envelope uuid, p_review uuid, p_assignment uuid,
  p_purpose text, p_attempt uuid, p_challenge uuid, p_command text,
  p_operation uuid, p_login name
)
returns boolean language sql stable security definer
set search_path = pg_catalog, pg_temp
as $receipt$
  select p_command = 'verify_code' and p_attempt is not distinct from null::uuid
    and exists (
      select 1 from signing_receipt_recovery.read_context as c
      where (c.company_id, c.envelope_id, c.review_revision_id, c.assignment_id, c.purpose,
        c.challenge_id, c.operation_id, c.guest_login) =
        (p_company, p_envelope, p_review, p_assignment, p_purpose, p_challenge, p_operation, p_login)
    );
$receipt$;

grant usage on schema public to oc_receipt_lock;
grant select (id), update (id) on public.companies to oc_receipt_lock;
create policy signing_receipt_recovery_company_select on public.companies for select to oc_receipt_lock
  using (signing_receipt_recovery.company_in_context(id));
create policy signing_receipt_recovery_company_lock on public.companies for update to oc_receipt_lock
  using (signing_receipt_recovery.company_in_context(id)) with check (false);

create function signing_receipt_recovery.lock_company(p_company uuid)
returns void language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $lock$
begin
  perform id from public.companies where id = p_company for update;
  if not found then
    raise insufficient_privilege;
  end if;
end;
$lock$;

grant select (company_id, envelope_id, review_revision_id, assignment_id, purpose,
  attempt_id, challenge_id, command, operation_id, guest_login, outcome)
  on opencharter_private.signing_guest_code_receipts to oc_receipt_reader;
create policy signing_receipt_recovery_read on opencharter_private.signing_guest_code_receipts
  for select to oc_receipt_reader using (
    signing_receipt_recovery.receipt_in_context(company_id, envelope_id, review_revision_id,
      assignment_id, purpose, attempt_id, challenge_id, command, operation_id, guest_login)
  );

create function signing_receipt_recovery.recover(p_purpose text, p_frame bytea)
returns text language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $recover$
declare
  tenant uuid;
  recovered text;
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or current_setting('transaction_read_only') <> 'off'
    or current_setting('row_security') <> 'on'
    or current_setting('role') <> 'none'
    or pg_is_in_recovery()
  then
    raise insufficient_privilege;
  end if;

  tenant := signing_receipt_recovery.open_context(p_purpose, p_frame);

  -- A separate volatile statement waits on the original writer's company
  -- row. The following statement obtains its Read Committed snapshot after
  -- the wait, including any receipt the writer just committed.
  perform signing_receipt_recovery.lock_company(tenant);

  select r.outcome into recovered
  from opencharter_private.signing_guest_code_receipts as r
  where (r.company_id, r.operation_id) =
    (tenant, encode(substring(p_frame from 65 for 16), 'hex')::uuid);

  perform signing_receipt_recovery.close_context();
  if recovered in ('metered_denial', 'session_created') then
    return recovered;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest code receipt contention' using errcode = '40001';
  when others then
    raise exception 'Signing guest code receipt unavailable' using errcode = '42501';
end;
$recover$;

create function signing_receipt_recovery.recover_sign(p_frame bytea)
returns text language sql volatile security definer
set search_path = pg_catalog, pg_temp
return signing_receipt_recovery.recover('sign', p_frame);

create function signing_receipt_recovery.recover_view(p_frame bytea)
returns text language sql volatile security definer
set search_path = pg_catalog, pg_temp
return signing_receipt_recovery.recover('view', p_frame);

alter function signing_receipt_recovery.open_context(text, bytea) owner to oc_receipt_context;
alter function signing_receipt_recovery.close_context() owner to oc_receipt_context;
alter function signing_receipt_recovery.company_in_context(uuid) owner to oc_receipt_context;
alter function signing_receipt_recovery.receipt_in_context(uuid,uuid,uuid,uuid,text,uuid,uuid,text,uuid,name)
  owner to oc_receipt_context;
alter function signing_receipt_recovery.lock_company(uuid) owner to oc_receipt_lock;
alter function signing_receipt_recovery.recover(text, bytea) owner to oc_receipt_reader;
alter function signing_receipt_recovery.recover_sign(bytea) owner to oc_receipt_reader;
alter function signing_receipt_recovery.recover_view(bytea) owner to oc_receipt_reader;

revoke all on all functions in schema signing_receipt_recovery
  from public, anon, authenticated, service_role, authenticator;
grant execute on function signing_receipt_recovery.open_context(text,bytea),
  signing_receipt_recovery.close_context(), signing_receipt_recovery.lock_company(uuid),
  signing_receipt_recovery.receipt_in_context(uuid,uuid,uuid,uuid,text,uuid,uuid,text,uuid,name)
  to oc_receipt_reader;
grant execute on function signing_receipt_recovery.company_in_context(uuid) to oc_receipt_lock;
