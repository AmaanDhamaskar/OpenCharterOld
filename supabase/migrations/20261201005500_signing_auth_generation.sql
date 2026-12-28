-- Private provisioner evidence. Runtime roles receive no access.
create table opencharter_private.signing_auth_generations (
  company_id uuid not null references public.companies (company_id),
  generation bigint not null check (generation > 0),
  deployment_commitment bytea not null check (octet_length(deployment_commitment) = 32),
  auth_version text not null check (auth_version = 'v2.200.0'),
  auth_build_commitment bytea not null check (octet_length(auth_build_commitment) = 32),
  policy_commitment bytea not null check (octet_length(policy_commitment) = 32),
  issuer_commitment bytea not null check (octet_length(issuer_commitment) = 32),
  database_commitment bytea not null check (octet_length(database_commitment) = 32),
  timebox_configured boolean not null check (not timebox_configured),
  inactivity_timeout_configured boolean not null check (not inactivity_timeout_configured),
  low_aal_timeout_configured boolean not null check (not low_aal_timeout_configured),
  single_per_user boolean not null check (not single_per_user),
  activated_at timestamptz not null check (isfinite(activated_at)),
  disabled_at timestamptz check (isfinite(disabled_at) and disabled_at >= activated_at),
  primary key (company_id, generation)
);

create unique index signing_auth_generations_one_active
  on opencharter_private.signing_auth_generations (company_id) where disabled_at is null;

alter table opencharter_private.signing_auth_generations enable row level security;
alter table opencharter_private.signing_auth_generations force row level security;

revoke all on opencharter_private.signing_auth_generations
  from public, anon, authenticated, service_role, authenticator;

create policy signing_auth_generations_read on opencharter_private.signing_auth_generations
  for select using (false);
create policy signing_auth_generations_create on opencharter_private.signing_auth_generations
  for insert with check (false);
create policy signing_auth_generations_change on opencharter_private.signing_auth_generations
  for update using (false) with check (false);
create policy signing_auth_generations_remove on opencharter_private.signing_auth_generations
  for delete using (false);

create function opencharter_private.record_signing_auth_generation(
  p_company_id uuid, p_generation bigint, p_deployment bytea, p_auth_version text, p_auth_build bytea,
  p_policy bytea, p_issuer bytea, p_database bytea, p_timebox_configured boolean,
  p_inactivity_timeout_configured boolean, p_low_aal_timeout_configured boolean, p_single_per_user boolean
)
returns timestamptz
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
set row_security = off
as $$
declare
  recorded_at timestamptz;
begin
  insert into opencharter_private.signing_auth_generations (
    company_id, generation, deployment_commitment, auth_version, auth_build_commitment,
    policy_commitment, issuer_commitment, database_commitment, timebox_configured,
    inactivity_timeout_configured, low_aal_timeout_configured, single_per_user
  ) values (
    p_company_id, p_generation, p_deployment, p_auth_version, p_auth_build,
    p_policy, p_issuer, p_database, p_timebox_configured,
    p_inactivity_timeout_configured, p_low_aal_timeout_configured, p_single_per_user
  )
  returning activated_at into strict recorded_at;
  return recorded_at;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing Auth generation contention' using errcode = '40001';
  when others then
    raise exception 'Signing Auth generation unavailable' using errcode = '42501';
end;
$$;

create function opencharter_private.disable_signing_auth_generation(p_company_id uuid, p_generation bigint)
returns timestamptz
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
set row_security = off
as $$
declare
  recorded_at timestamptz;
begin
  -- This update conflicts with admission's FOR SHARE. The guard stamps the transition after the wait.
  update opencharter_private.signing_auth_generations as g
  set disabled_at = clock_timestamp()
  where g.company_id = p_company_id and g.generation = p_generation and g.disabled_at is null
  returning g.disabled_at into strict recorded_at;
  return recorded_at;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing Auth generation contention' using errcode = '40001';
  when others then
    raise exception 'Signing Auth generation unavailable' using errcode = '42501';
end;
$$;

create function opencharter_private.guard_signing_auth_generation()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise insufficient_privilege;
  end if;

  if tg_op = 'UPDATE' then
    if old.disabled_at is not null or new.disabled_at is null then
      raise insufficient_privilege;
    end if;
    new.disabled_at := old.disabled_at;
    if new is distinct from old then
      raise insufficient_privilege;
    end if;

    new.disabled_at := clock_timestamp();
    return new;
  end if;

  -- BEFORE INSERT runs before RLS. A caller with only table access cannot
  -- use the guard to consult previous evidence or stamp a valid record.
  if not has_function_privilege(
    'opencharter_private.record_signing_auth_generation(uuid,bigint,bytea,text,bytea,bytea,bytea,bytea,boolean,boolean,boolean,boolean)',
    'EXECUTE'
  ) then
    new.activated_at := null;
    return new;
  end if;

  if new.activated_at is not null or new.disabled_at is not null then
    raise insufficient_privilege;
  end if;

  if new.generation > 1 then
    perform 1 from opencharter_private.signing_auth_generations as g
    where g.company_id = new.company_id and g.generation = new.generation - 1
    for share of g;
    if not found then
      raise insufficient_privilege;
    end if;

    -- A fresh snapshot confirms the locked predecessor is disabled.
    perform 1 from opencharter_private.signing_auth_generations as g
    where g.company_id = new.company_id and g.generation = new.generation - 1
      and g.disabled_at is not null;
    if not found then
      raise insufficient_privilege;
    end if;
  end if;

  new.activated_at := clock_timestamp();
  return new;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing Auth generation contention' using errcode = '40001';
  when others then
    raise exception 'Signing Auth generation unavailable' using errcode = '42501';
end;
$$;

create trigger signing_auth_generations_guard
  before insert or update on opencharter_private.signing_auth_generations
  for each row execute function opencharter_private.guard_signing_auth_generation();
create trigger signing_auth_generations_keep_history
  before delete on opencharter_private.signing_auth_generations
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_auth_generations_keep_history_on_truncate
  before truncate on opencharter_private.signing_auth_generations
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_auth_generations
  enable always trigger signing_auth_generations_guard;
alter table opencharter_private.signing_auth_generations
  enable always trigger signing_auth_generations_keep_history;
alter table opencharter_private.signing_auth_generations
  enable always trigger signing_auth_generations_keep_history_on_truncate;

-- Call before acquiring company, grant or Auth locks. Success is valid only
-- inside this transaction and the shared generation lock survives this call.
create function opencharter_private.require_signing_auth_generation(
  p_company_id uuid, p_generation bigint, p_deployment bytea, p_auth_version text, p_auth_build bytea,
  p_policy bytea, p_issuer bytea, p_database bytea
)
returns void
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
set row_security = off
as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise insufficient_privilege;
  end if;

  perform 1 from opencharter_private.signing_auth_generations as g
  where g.company_id = p_company_id and g.generation = p_generation and g.disabled_at is null
  for share of g;
  if not found then
    raise insufficient_privilege;
  end if;

  -- Read the exact evidence again in a fresh statement after any wait.
  perform 1 from opencharter_private.signing_auth_generations as g
  where g.company_id = p_company_id and g.generation = p_generation and g.disabled_at is null
    and g.deployment_commitment = p_deployment and g.auth_version = p_auth_version
    and g.auth_build_commitment = p_auth_build and g.policy_commitment = p_policy
    and g.issuer_commitment = p_issuer and g.database_commitment = p_database;
  if not found then
    raise insufficient_privilege;
  end if;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing Auth generation contention' using errcode = '40001';
  when others then
    raise exception 'Signing Auth generation unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.record_signing_auth_generation(uuid, bigint, bytea, text, bytea, bytea, bytea, bytea, boolean, boolean, boolean, boolean),
  opencharter_private.disable_signing_auth_generation(uuid, bigint),
  opencharter_private.guard_signing_auth_generation(),
  opencharter_private.require_signing_auth_generation(uuid, bigint, bytea, text, bytea, bytea, bytea, bytea)
  from public, anon, authenticated, service_role, authenticator;
