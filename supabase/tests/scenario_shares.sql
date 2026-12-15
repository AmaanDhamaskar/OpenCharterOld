-- Fixtures, test privileges and test-only triggers are rolled back by the local runner.
select set_config('opencharter.share_test', gen_random_uuid()::text, true);
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim', '', true);
set local timezone = 'UTC';

create function pg_temp.share_id(label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.share_test') || label)::uuid;
$$;

create function pg_temp.share_assert(condition boolean, label text)
returns void language plpgsql as $$
begin
  if condition is distinct from true then raise exception 'Failed: %', label; end if;
end;
$$;

create function pg_temp.share_audits()
returns bigint language sql stable as $$
  select count(*) from public.audit_log
  where company_id in (pg_temp.share_id('home'), pg_temp.share_id('away'))
    and resource_type = 'equity_scenario_share';
$$;

create function pg_temp.share_denied(query text, state text, label text)
returns void language plpgsql as $$
declare
  before_count bigint := pg_temp.share_audits();
begin
  begin
    execute query;
    raise exception 'Unexpected success' using errcode = 'P0099';
  exception when others then
    if sqlstate <> state then
      raise exception 'Failed: % (expected SQLSTATE %, got %)', label, state, sqlstate;
    end if;
  end;
  perform pg_temp.share_assert(pg_temp.share_audits() = before_count, 'denial recorded no successful operation');
end;
$$;

insert into auth.users (id, email, email_confirmed_at, is_anonymous)
select pg_temp.share_id(actor), pg_temp.share_id(actor)::text || '@example.test',
  case when actor <> 'unconfirmed' then now() end, actor = 'anonymous-user'
from unnest(array['owner', 'member', 'admin', 'recipient', 'finance', 'advisor', 'unscoped',
  'guest', 'unconfirmed', 'anonymous-user']) as users(actor);

insert into public.companies (id, name)
select pg_temp.share_id(tenant), 'Fictional Share Company'
from unnest(array['home', 'away']) as companies(tenant);

create temporary table scenario_share_grants (
  label text primary key, company_id uuid, user_id uuid, id uuid, updated_at timestamptz
);

with fixtures as (
  select * from (values
    ('owner', 'home', 'owner', 'member', array['equity']),
    ('member', 'home', 'member', 'member', array['equity']),
    ('admin', 'home', 'admin', 'admin', '{}'::text[]),
    ('recipient', 'home', 'recipient', 'counsel', array['equity']),
    ('finance', 'home', 'finance', 'finance', array['equity']),
    ('advisor', 'home', 'advisor', 'advisor', array['fundraising']),
    ('unscoped', 'home', 'unscoped', 'member', array['record']),
    ('unconfirmed', 'home', 'unconfirmed', 'admin', '{}'::text[]),
    ('anonymous-user', 'home', 'anonymous-user', 'admin', '{}'::text[]),
    ('away-admin', 'away', 'admin', 'admin', '{}'::text[]),
    ('away-owner', 'away', 'owner', 'member', array['equity']),
    ('away-recipient', 'away', 'recipient', 'counsel', array['equity']),
    ('away-finance', 'away', 'finance', 'finance', array['equity'])
  ) as grants(label, tenant, actor, role, scopes)
), inserted as (
  insert into public.memberships (id, company_id, user_id, role, workspace_scopes)
  select pg_temp.share_id(label || '-grant'), pg_temp.share_id(tenant), pg_temp.share_id(actor), role, scopes
  from fixtures returning company_id, user_id, id, updated_at
)
insert into scenario_share_grants
select f.label, m.* from inserted as m join fixtures as f on m.id = pg_temp.share_id(f.label || '-grant');

insert into scenario_share_grants values
  ('guest', pg_temp.share_id('home'), pg_temp.share_id('guest'), pg_temp.share_id('guest-grant'), now());

-- The two tenants deliberately have the same scenario UUID. Only the owner can request a share.
insert into public.scenarios (company_id, id, owner_id, owner_membership_id, owner_membership_updated_at,
  submission_id, name, ledger_revision, envelope)
select company_id, pg_temp.share_id('snapshot'), user_id, id, updated_at, pg_temp.share_id('submission'),
  'Fictional Plan', 0, jsonb_build_object('version', 1, 'engine_version', 'fixture-v1',
    'inputs', jsonb_build_object('price', case when label = 'owner' then '1.25' else '3.75' end))
from scenario_share_grants where label in ('owner', 'away-owner');

insert into public.scenarios (company_id, id, owner_id, owner_membership_id, owner_membership_updated_at,
  submission_id, name, ledger_revision, envelope)
select company_id, pg_temp.share_id('other-snapshot'), user_id, id, updated_at, pg_temp.share_id('other-submission'),
  'Fictional Unshared Plan', 0, '{"version":1,"engine_version":"fixture-v1","inputs":{"price":"2.25"}}'
from scenario_share_grants where label = 'owner';

create function pg_temp.share_call(op text, actor_label text, overrides jsonb default '{}')
returns jsonb language plpgsql as $$
declare
  actor_grant scenario_share_grants;
  recipient_grant scenario_share_grants;
  args jsonb;
  result jsonb;
begin
  select * into strict actor_grant from scenario_share_grants where label = actor_label;
  select * into strict recipient_grant from scenario_share_grants
  where label = coalesce(overrides ->> 'recipient_label', 'recipient');
  args := jsonb_build_object(
    'company', actor_grant.company_id, 'grant', actor_grant.id, 'updated_at', actor_grant.updated_at,
    'claims', jsonb_build_object('sub', actor_grant.user_id, 'is_anonymous', false),
    'request', pg_temp.share_id('request'), 'snapshot', pg_temp.share_id('snapshot'),
    'engine', 'fixture-v1', 'revision', '0', 'expires', now() + interval '1 hour'
  ) || overrides;
  perform set_config('request.jwt.claims', (args -> 'claims')::text, true);
  execute format('set local role %I', coalesce(args ->> 'role', 'authenticated'));

  case op
    when 'request' then
      result := public.request_scenario_share((args ->> 'company')::uuid, (args ->> 'grant')::uuid,
        (args ->> 'updated_at')::timestamptz, (args ->> 'request')::uuid, (args ->> 'snapshot')::uuid,
        args ->> 'engine', (args ->> 'revision')::bigint, recipient_grant.user_id, recipient_grant.id,
        recipient_grant.updated_at, (args ->> 'expires')::timestamptz);
    when 'review' then
      result := public.review_scenario_share((args ->> 'company')::uuid, (args ->> 'grant')::uuid,
        (args ->> 'updated_at')::timestamptz, (args ->> 'request')::uuid);
    when 'approve' then
      result := to_jsonb(public.approve_scenario_share((args ->> 'company')::uuid, (args ->> 'grant')::uuid,
        (args ->> 'updated_at')::timestamptz, (args ->> 'request')::uuid, args -> 'review'));
    when 'open' then
      result := public.open_shared_scenario((args ->> 'company')::uuid, (args ->> 'grant')::uuid,
        (args ->> 'updated_at')::timestamptz, (args ->> 'request')::uuid);
    when 'receipt' then
      result := public.read_scenario_share_receipt((args ->> 'company')::uuid, (args ->> 'grant')::uuid,
        (args ->> 'updated_at')::timestamptz, (args ->> 'request')::uuid);
    when 'revoke' then
      perform public.revoke_scenario_share((args ->> 'company')::uuid, (args ->> 'grant')::uuid,
        (args ->> 'updated_at')::timestamptz, (args ->> 'request')::uuid);
  end case;
  reset role;
  return result;
end;
$$;

create function pg_temp.share_reject(op text, actor_label text, overrides jsonb, state text, label text)
returns void language sql as $$
  select pg_temp.share_denied(format('select pg_temp.share_call(%L, %L, %L)', op, actor_label, overrides), state, label);
$$;

create function pg_temp.share_skip_audit()
returns trigger language plpgsql as $$
begin
  if current_setting('opencharter.share_audit_failure', true) = 'on' then return null; end if;
  return new;
end;
$$;

create trigger share_test_skip_audit before insert on public.audit_log
for each row when (new.resource_type = 'equity_scenario_share') execute function pg_temp.share_skip_audit();

do $$
declare
  caller text;
  patch jsonb;
  scope jsonb;
  away_scope jsonb;
  receipt jsonb;
  approved_receipt jsonb;
  expired_receipt jsonb;
  decision_receipt jsonb;
  audit_count bigint;
  current_version timestamptz;
  expired jsonb := jsonb_build_object('request', pg_temp.share_id('already-expired'));
  alternate jsonb := jsonb_build_object('request', pg_temp.share_id('same-snapshot-other-request'));
begin
  -- Keep the existing T43 tests independent of the receipt fixtures.
  scope := pg_temp.share_call('request', 'owner');
  perform pg_temp.share_call('request', 'owner', alternate || '{"recipient_label":"finance"}');

  foreach caller in array array['advisor', 'unscoped', 'guest', 'unconfirmed', 'anonymous-user'] loop
    perform pg_temp.share_reject('receipt', caller, '{}', '42501', caller || ' cannot read a receipt');
  end loop;
  foreach caller in array array['anon', 'service_role'] loop
    perform pg_temp.share_reject('receipt', 'admin', jsonb_build_object('role', caller),
      '42501', caller || ' has no receipt execute privilege');
  end loop;
  foreach caller in array array['member', 'recipient', 'finance'] loop
    perform pg_temp.share_reject('receipt', caller, '{}', 'P0002', caller || ' cannot manage this request');
  end loop;
  foreach patch in array array['{}'::jsonb, '{"is_anonymous":true}', '{"is_anonymous":"false"}'] loop
    perform pg_temp.share_reject('receipt', 'admin',
      jsonb_build_object('claims', jsonb_build_object('sub', pg_temp.share_id('admin')) || patch),
      '42501', 'receipt requires a strict signed-in session');
  end loop;
  perform pg_temp.share_reject('receipt', 'owner',
    jsonb_build_object('claims', jsonb_build_object('sub', pg_temp.share_id('admin'), 'is_anonymous', false)),
    '42501', 'receipt grant is bound to the session subject');
  perform pg_temp.share_reject('receipt', 'away-admin', jsonb_build_object('company', pg_temp.share_id('home')),
    '42501', 'foreign grant cannot manage the home request');
  perform pg_temp.share_reject('receipt', 'away-admin', '{}', 'P0002', 'foreign manager cannot resolve the home request');
  foreach patch in array array['{"request":null}'::jsonb, jsonb_build_object('request', pg_temp.share_id('snapshot'))] loop
    perform pg_temp.share_reject('receipt', 'owner', patch, 'P0002', 'receipt requires the exact request UUID');
  end loop;

  receipt := pg_temp.share_call('receipt', 'owner');
  perform pg_temp.share_assert(receipt = jsonb_build_object(
    'request', scope, 'approval', null::jsonb, 'revocation', null::jsonb, 'eligible_to_open', false
  ), 'receipt confirms a request alone and discloses only its exact metadata');
  audit_count := pg_temp.share_audits();
  perform pg_temp.share_assert(pg_temp.share_call('receipt', 'admin') = receipt, 'a repeated read is unambiguous');
  perform pg_temp.share_assert(pg_temp.share_audits() = audit_count + 1, 'each receipt read is audited');
  perform pg_temp.share_assert(pg_temp.share_call('receipt', 'owner', alternate) #>> '{request,recipient_id}'
    = pg_temp.share_id('finance')::text, 'another request for the same snapshot resolves independently');
  perform pg_temp.share_assert(not exists (
    select 1 from opencharter_private.scenario_share_decisions
    where company_id = pg_temp.share_id('home')
  ), 'receipt reads do not decide a request');

  perform set_config('opencharter.share_audit_failure', 'on', true);
  perform pg_temp.share_reject('receipt', 'owner', '{}', 'P0001', 'receipt requires a successful audit insert');
  perform set_config('opencharter.share_audit_failure', 'off', true);

  perform pg_temp.share_call('approve', 'admin', jsonb_build_object('review', scope));
  approved_receipt := pg_temp.share_call('receipt', 'owner');
  select to_jsonb(d) - array['company_id', 'request_id', 'decision'] into strict decision_receipt
  from opencharter_private.scenario_share_decisions as d
  where d.company_id = pg_temp.share_id('home') and d.request_id = pg_temp.share_id('request')
    and d.decision = 'approve';
  perform pg_temp.share_assert(approved_receipt = jsonb_build_object(
    'request', scope, 'approval', decision_receipt, 'revocation', null::jsonb, 'eligible_to_open', true
  ), 'approval receipt includes the exact recorded admin grant and decision time');
  perform pg_temp.share_reject('open', 'owner', '{}', 'P0002', 'a receipt does not give its reader recipient rights');

  -- The same subject has different tenant grants. The scenario and request UUIDs overlap.
  away_scope := pg_temp.share_call('request', 'away-owner', '{"recipient_label":"away-finance"}');
  perform pg_temp.share_call('revoke', 'away-admin');
  receipt := pg_temp.share_call('receipt', 'away-owner');
  select to_jsonb(d) - array['company_id', 'request_id', 'decision'] into strict decision_receipt
  from opencharter_private.scenario_share_decisions as d
  where d.company_id = pg_temp.share_id('away') and d.request_id = pg_temp.share_id('request')
    and d.decision = 'revoke';
  perform pg_temp.share_assert(receipt = jsonb_build_object(
    'request', away_scope, 'approval', null::jsonb, 'revocation', decision_receipt, 'eligible_to_open', false
  ), 'a cancelled pending request reports only the second tenant revocation for the shared UUID');
  perform pg_temp.share_assert(pg_temp.share_call('receipt', 'admin') = approved_receipt,
    'second-tenant revocation leaves the overlapping home receipt unchanged');

  -- Create a historical approval without relying on sleeps or on transaction time advancing.
  insert into opencharter_private.scenario_share_requests
  select company_id, pg_temp.share_id('already-expired'), scenario_id, owner_id, owner_membership_id,
    owner_membership_updated_at, engine_version, ledger_revision, recipient_id, recipient_membership_id,
    recipient_membership_updated_at, now() - interval '1 hour', now() - interval '2 hours'
  from opencharter_private.scenario_share_requests
  where company_id = pg_temp.share_id('home') and id = pg_temp.share_id('request');
  insert into opencharter_private.scenario_share_decisions
  select company_id, pg_temp.share_id('already-expired'), decision, actor_id, membership_id, membership_updated_at,
    now() - interval '90 minutes'
  from opencharter_private.scenario_share_decisions
  where company_id = pg_temp.share_id('home') and request_id = pg_temp.share_id('request');
  expired_receipt := pg_temp.share_call('receipt', 'admin', expired);
  perform pg_temp.share_assert(expired_receipt -> 'eligible_to_open' = 'false'
    and expired_receipt #> '{approval,actor_id}' = approved_receipt #> '{approval,actor_id}'
    and expired_receipt #>> '{approval,decided_at}' is not null,
    'expiry preserves the exact historical approval and ends eligibility');

  foreach caller in array array['owner', 'admin', 'recipient'] loop
    begin
      update auth.users set banned_until = now() + interval '1 hour' where id = pg_temp.share_id(caller);
      if caller <> 'recipient' then
        perform pg_temp.share_reject('receipt', caller, '{}', '42501', caller || ' must stay verified to read receipts');
      end if;
      receipt := pg_temp.share_call('receipt', case when caller = 'admin' then 'owner' else 'admin' end);
      perform pg_temp.share_assert(receipt = approved_receipt || '{"eligible_to_open":false}',
        caller || ' must stay verified for recipient eligibility');
      raise sqlstate 'P0098';
    exception when sqlstate 'P0098' then null;
    end;
    begin
      update public.memberships set workspace_scopes = workspace_scopes where id = pg_temp.share_id(caller || '-grant')
      returning updated_at into current_version;
      if caller <> 'recipient' then
        perform pg_temp.share_reject('receipt', caller, '{}', '42501', caller || ' must supply the current grant version');
        receipt := pg_temp.share_call('receipt', caller, jsonb_build_object('updated_at', current_version));
      else
        receipt := pg_temp.share_call('receipt', 'admin');
      end if;
      perform pg_temp.share_assert(receipt = approved_receipt || '{"eligible_to_open":false}',
        caller || ' must retain the recorded grant version for recipient eligibility');
      raise sqlstate 'P0098';
    exception when sqlstate 'P0098' then null;
    end;
  end loop;

  begin
    delete from public.memberships where id = pg_temp.share_id('owner-grant');
    insert into public.memberships (id, company_id, user_id, role, workspace_scopes)
    select pg_temp.share_id('replacement-owner-grant'), company_id, user_id, 'member', array['equity']
    from scenario_share_grants where label = 'owner' returning updated_at into current_version;
    perform pg_temp.share_reject('receipt', 'owner', '{}', '42501', 'removed owner grant no longer authenticates');
    perform pg_temp.share_reject('receipt', 'owner',
      jsonb_build_object('grant', pg_temp.share_id('replacement-owner-grant'), 'updated_at', current_version),
      'P0002', 'replacement owner grant cannot manage the old request');
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then null;
  end;

  begin
    perform pg_temp.share_call('revoke', 'admin');
    receipt := pg_temp.share_call('receipt', 'owner');
    perform pg_temp.share_assert(receipt -> 'eligible_to_open' = 'false'
      and receipt -> 'approval' = approved_receipt -> 'approval'
      and receipt #>> '{revocation,actor_id}' = pg_temp.share_id('admin')::text,
      'permanent revocation ends eligibility even while every grant is current');
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then null;
  end;

  delete from public.memberships where id = pg_temp.share_id('recipient-grant');
  perform pg_temp.share_assert(pg_temp.share_call('receipt', 'owner') = approved_receipt || '{"eligible_to_open":false}',
    'recipient removal preserves prior approval for the requester');
  perform pg_temp.share_call('revoke', 'admin', expired);
  receipt := pg_temp.share_call('receipt', 'owner', expired);
  perform pg_temp.share_assert(receipt -> 'eligible_to_open' = 'false'
    and receipt -> 'approval' = expired_receipt -> 'approval'
    and receipt #>> '{revocation,actor_id}' = pg_temp.share_id('admin')::text,
    'management can confirm a revocation after both expiry and removal of the recipient');

  perform pg_temp.share_call('revoke', 'owner');
  receipt := pg_temp.share_call('receipt', 'admin');
  select to_jsonb(d) - array['company_id', 'request_id', 'decision'] into strict decision_receipt
  from opencharter_private.scenario_share_decisions as d
  where d.company_id = pg_temp.share_id('home') and d.request_id = pg_temp.share_id('request')
    and d.decision = 'revoke';
  perform pg_temp.share_assert(receipt = approved_receipt || jsonb_build_object(
    'revocation', decision_receipt, 'eligible_to_open', false
  ), 'revocation keeps the exact approval and the separate revoking actor, grant and time');
  perform pg_temp.share_assert((
    select count(*) = 6
      and count(*) filter (where created_by = pg_temp.share_id('owner')) = 3
      and count(*) filter (where created_by = pg_temp.share_id('admin')) = 3
    from public.audit_log where company_id = pg_temp.share_id('home') and resource_id = pg_temp.share_id('request')
      and resource_type = 'equity_scenario_share' and action = 'equity.scenario.share.receipt.read'
  ), 'every successful receipt emits one audit attributed to the calling manager');
  perform pg_temp.share_assert(not exists (
    select 1 from public.audit_log
    where company_id in (pg_temp.share_id('home'), pg_temp.share_id('away'))
      and action = 'equity.scenario.share.receipt.read'
      and (details <> '{}' or resource_type <> 'equity_scenario_share' or created_at is null)
  ) and (select count(*) = 1 from public.audit_log
    where company_id = pg_temp.share_id('away') and resource_id = pg_temp.share_id('request')
      and action = 'equity.scenario.share.receipt.read' and created_by = pg_temp.share_id('owner')
  ), 'each audit records only the read actor, tenant, request and time');
  audit_count := pg_temp.share_audits();
  perform pg_temp.share_assert(pg_temp.share_call('receipt', 'owner') = receipt,
    'revocation receipt is unchanged on a repeated read');
  perform pg_temp.share_assert(pg_temp.share_audits() = audit_count + 1, 're-reading a revocation adds one audit');
  perform pg_temp.share_assert((
    select count(*) = 5 from opencharter_private.scenario_share_decisions
    where company_id in (pg_temp.share_id('home'), pg_temp.share_id('away'))
  ) and not exists (
    select 1 from public.equity_postings where company_id in (pg_temp.share_id('home'), pg_temp.share_id('away'))
  ) and not exists (
    select 1 from public.ocf_objects where company_id in (pg_temp.share_id('home'), pg_temp.share_id('away'))
  ), 'receipt reads write no decisions or ledger rows');
  raise sqlstate 'P0098';
exception when sqlstate 'P0098' then null;
end;
$$;

do $$
declare
  caller text;
  op text;
  patch jsonb;
  scope jsonb;
  opened jsonb;
  away_scope jsonb;
  away_opened jsonb;
  opt jsonb;
  alt jsonb := jsonb_build_object('request', pg_temp.share_id('alternate'));
  state text;
begin
  foreach caller in array array['advisor', 'unscoped', 'guest', 'unconfirmed', 'anonymous-user'] loop
    foreach op in array array['request', 'review', 'approve', 'open', 'revoke'] loop
      perform pg_temp.share_reject(op, caller, '{}', '42501', caller || ' cannot use ' || op);
    end loop;
    perform pg_temp.share_reject('request', 'owner', jsonb_build_object('recipient_label', caller),
      '42501', 'owner cannot authorize ineligible recipient');
  end loop;

  foreach op in array array['request', 'review', 'approve', 'open', 'revoke'] loop
    foreach caller in array array['anon', 'service_role'] loop
      perform pg_temp.share_reject(op, 'admin', jsonb_build_object('role', caller), '42501', caller || ' has no execute grant');
    end loop;
    foreach patch in array array['{}'::jsonb, '{"is_anonymous":true}', '{"is_anonymous":"false"}'] loop
      perform pg_temp.share_reject(op, 'admin',
        jsonb_build_object('claims', jsonb_build_object('sub', pg_temp.share_id('admin')) || patch),
        '42501', 'missing, anonymous or malformed signed-in flag');
    end loop;
  end loop;

  perform pg_temp.share_reject('request', 'owner', '{"recipient_label":"away-recipient"}', '42501', 'foreign recipient grant');
  perform pg_temp.share_reject('request', 'owner', '{"recipient_label":"owner"}', '22023', 'self-share');
  perform pg_temp.share_reject('request', 'owner', '{"expires":"infinity"}', '22023', 'nonfinite expiry');
  perform pg_temp.share_reject('request', 'owner', '{"expires":"2000-01-01T00:00:00Z"}', '22023', 'past expiry');
  perform pg_temp.share_reject('request', 'owner', '{"engine":"fixture-v2"}', 'P0002', 'altered engine');
  perform pg_temp.share_reject('request', 'owner', '{"revision":"1"}', 'P0002', 'altered revision');

  perform set_config('opencharter.share_audit_failure', 'on', true);
  perform pg_temp.share_reject('request', 'owner', '{}', 'P0001', 'request fails closed without audit');
  perform set_config('opencharter.share_audit_failure', 'off', true);
  scope := pg_temp.share_call('request', 'owner');
  perform pg_temp.share_assert(scope ->> 'owner_id' = pg_temp.share_id('owner')::text
    and scope ->> 'recipient_id' = pg_temp.share_id('recipient')::text
    and scope ->> 'scenario_id' = pg_temp.share_id('snapshot')::text
    and scope ->> 'engine_version' = 'fixture-v1' and scope ->> 'ledger_revision' = '0'
    and not (scope ?| array['envelope', 'inputs']), 'request records only the exact authorized scope');
  perform pg_temp.share_reject('request', 'owner', '{}', '23505', 'request UUID cannot be replayed');
  perform pg_temp.share_reject('request', 'owner', '{"recipient_label":"finance"}', '23505', 'request UUID cannot target another user');
  perform pg_temp.share_reject('open', 'recipient', '{}', 'P0002', 'owner request alone cannot share');
  perform pg_temp.share_reject('revoke', 'recipient', '{}', 'P0002', 'recipient cannot revoke');
  perform pg_temp.share_reject('request', 'admin', alt, 'P0002', 'admin cannot authorize another owner snapshot');

  perform pg_temp.share_assert(pg_temp.share_call('review', 'admin') = scope, 'admin reviews the exact stored metadata');
  opt := jsonb_build_object('review', scope);
  foreach caller in array array['owner', 'member', 'recipient', 'finance', 'away-admin', 'away-owner', 'away-recipient'] loop
    foreach op in array array['request', 'review', 'approve', 'open', 'revoke'] loop
      if (caller = 'owner' and op in ('request', 'revoke')) or (caller = 'recipient' and op = 'open') then continue; end if;
      -- Away grants must not authorize access to a home request, including for the same user.
      if caller like 'away-%' then
        perform pg_temp.share_reject(op, caller, opt || jsonb_build_object('company', pg_temp.share_id('home')),
          '42501', caller || ' cannot use a foreign company grant');
      else
        state := case
          when op in ('review', 'approve') or (op = 'request' and caller in ('recipient', 'finance')) then '42501'
          else 'P0002'
        end;
        perform pg_temp.share_reject(op, caller, opt || alt || case when op <> 'request'
          then jsonb_build_object('request', pg_temp.share_id('request')) else '{}'::jsonb end,
          state, caller || ' cannot use ' || op || ' outside authority');
      end if;
    end loop;
  end loop;
  perform pg_temp.share_reject('review', 'away-admin', '{}', 'P0002', 'same user cannot review request through other tenant');

  foreach patch in array array[
    jsonb_build_object('scenario_id', pg_temp.share_id('other-snapshot')),
    jsonb_build_object('owner_id', pg_temp.share_id('member')),
    jsonb_build_object('recipient_id', pg_temp.share_id('finance')),
    '{"engine_version":"fixture-v2"}'::jsonb, '{"ledger_revision":"1"}'::jsonb,
    '{"expires_at":"2099-01-01T00:00:00Z"}'::jsonb
  ] loop
    perform pg_temp.share_reject('approve', 'admin', jsonb_build_object('review', scope || patch),
      'P0002', 'approval must match immutable request scope');
  end loop;
  perform pg_temp.share_reject('approve', 'admin', '{}', 'P0002', 'approval requires exact review');
  perform set_config('opencharter.share_audit_failure', 'on', true);
  perform pg_temp.share_reject('review', 'admin', '{}', 'P0001', 'review fails closed without audit');
  perform pg_temp.share_reject('approve', 'admin', opt, 'P0001', 'approval fails closed without audit');
  perform set_config('opencharter.share_audit_failure', 'off', true);
  perform pg_temp.share_reject('open', 'recipient', '{}', 'P0002', 'failed approval remains pending');
  perform pg_temp.share_assert(pg_temp.share_call('approve', 'admin', opt) = scope -> 'id', 'admin approves exactly one share');
  perform pg_temp.share_reject('approve', 'admin', opt, '23505', 'approval replay denied');
  opened := pg_temp.share_call('open', 'recipient');
  perform pg_temp.share_assert(opened = (select jsonb_build_object(
    'id', s.id, 'name', s.name, 'ledger_revision', '0', 'created_at', s.created_at, 'envelope', s.envelope
  ) from public.scenarios as s where s.company_id = pg_temp.share_id('home') and s.id = pg_temp.share_id('snapshot')),
    'recipient sees only the five fields of the exact historical snapshot');
  perform pg_temp.share_reject('open', 'recipient', jsonb_build_object('request', pg_temp.share_id('other-snapshot')),
    'P0002', 'a scenario UUID is insufficient to open a share');
  perform pg_temp.share_reject('open', 'admin', '{}', 'P0002', 'approval gives an admin no recipient rights');
  perform pg_temp.share_denied(format(
    'select pg_temp.share_call(%L, %L)', 'open', 'away-recipient'), 'P0002', 'foreign tenant does not resolve a home share');

  perform set_config('opencharter.share_audit_failure', 'on', true);
  perform pg_temp.share_reject('open', 'recipient', '{}', 'P0001', 'read fails closed without audit');
  perform pg_temp.share_reject('revoke', 'owner', '{}', 'P0001', 'revocation fails closed without audit');
  perform set_config('opencharter.share_audit_failure', 'off', true);
  perform pg_temp.share_assert(pg_temp.share_call('open', 'recipient') = opened, 'a failed revocation leaves the share intact');

  -- Reuse the home scenario and request UUIDs in the second tenant with different inputs.
  away_scope := pg_temp.share_call('request', 'away-owner', '{"recipient_label":"away-finance"}');
  perform pg_temp.share_assert(
    away_scope -> 'id' = scope -> 'id' and away_scope -> 'scenario_id' = scope -> 'scenario_id'
    and away_scope ->> 'company_id' = pg_temp.share_id('away')::text
    and away_scope ->> 'recipient_id' = pg_temp.share_id('finance')::text,
    'second-tenant owner authorizes finance for the overlapping identifiers');
  perform pg_temp.share_assert(pg_temp.share_call('review', 'away-admin') = away_scope,
    'second-tenant admin reviews the exact second-tenant scope');
  perform pg_temp.share_reject('approve', 'away-admin', opt, 'P0002', 'home approval scope cannot approve away share');
  perform pg_temp.share_reject('approve', 'admin', jsonb_build_object('review', away_scope), 'P0002',
    'away approval scope cannot approve home share');
  perform pg_temp.share_assert(pg_temp.share_call('approve', 'away-admin',
    jsonb_build_object('review', away_scope)) = away_scope -> 'id', 'second-tenant admin approves finance access');

  perform pg_temp.share_reject('open', 'finance', '{}', 'P0002', 'finance cannot open the home share');
  perform pg_temp.share_reject('open', 'away-recipient', '{}', 'P0002', 'home recipient cannot open the away share');
  away_opened := pg_temp.share_call('open', 'away-finance');
  perform pg_temp.share_assert(away_opened = (select jsonb_build_object(
    'id', s.id, 'name', s.name, 'ledger_revision', '0', 'created_at', s.created_at, 'envelope', s.envelope
  ) from public.scenarios as s where s.company_id = pg_temp.share_id('away') and s.id = pg_temp.share_id('snapshot'))
    and away_opened #>> '{envelope,inputs,price}' = '3.75'
    and opened #>> '{envelope,inputs,price}' = '1.25',
    'finance reads exactly the second-tenant inputs');

  perform pg_temp.share_call('revoke', 'away-owner');
  perform pg_temp.share_reject('open', 'away-finance', '{}', 'P0002', 'second-tenant revocation denies finance');
  perform pg_temp.share_assert(pg_temp.share_call('open', 'recipient') = opened,
    'second-tenant revocation leaves the overlapping home share intact');
  perform pg_temp.share_assert((
    select count(*) = 5 and bool_and(details = '{}') and jsonb_object_agg(action, created_by) = jsonb_build_object(
      'equity.scenario.share.requested', pg_temp.share_id('owner'),
      'equity.scenario.share.reviewed', pg_temp.share_id('admin'),
      'equity.scenario.share.approved', pg_temp.share_id('admin'),
      'equity.scenario.share.opened', pg_temp.share_id('finance'),
      'equity.scenario.share.revoked', pg_temp.share_id('owner')
    ) from public.audit_log
    where company_id = pg_temp.share_id('away') and resource_id = pg_temp.share_id('request')
      and resource_type = 'equity_scenario_share'
  ), 'second-tenant history records each operation and its actor');

  -- Cancel a pending request independently of revoking an approved share.
  scope := pg_temp.share_call('request', 'owner', alt || '{"recipient_label":"finance"}');
  perform pg_temp.share_call('revoke', 'admin', alt);
  perform pg_temp.share_reject('approve', 'admin', alt || jsonb_build_object('review', scope), 'P0002', 'cancelled request');
  perform pg_temp.share_reject('open', 'finance', alt, 'P0002', 'cancelled finance share grants no access');
  perform pg_temp.share_reject('request', 'owner', alt, '23505', 'cancelled identifier cannot be repurposed');

  perform pg_temp.share_assert(not exists (
    select 1 from public.equity_postings where company_id in (pg_temp.share_id('home'), pg_temp.share_id('away'))
  ) and not exists (
    select 1 from public.ocf_objects where company_id in (pg_temp.share_id('home'), pg_temp.share_id('away'))
  ), 'share operations do not post ledger rows');
end;
$$;

do $$
declare
  caller text;
  current_version timestamptz;
  review jsonb;
  opts jsonb;
begin
  -- Exercise an expired fixture without depending on scheduler timing.
  insert into opencharter_private.scenario_share_requests
  select company_id, pg_temp.share_id('expired'), scenario_id, owner_id, owner_membership_id,
    owner_membership_updated_at, engine_version, ledger_revision, recipient_id, recipient_membership_id,
    recipient_membership_updated_at, now() - interval '1 hour', now() - interval '2 hours'
  from opencharter_private.scenario_share_requests
  where company_id = pg_temp.share_id('home') and id = pg_temp.share_id('request');
  insert into opencharter_private.scenario_share_decisions
  select company_id, pg_temp.share_id('expired'), decision, actor_id, membership_id, membership_updated_at,
    now() - interval '90 minutes'
  from opencharter_private.scenario_share_decisions
  where company_id = pg_temp.share_id('home') and request_id = pg_temp.share_id('request');
  opts := jsonb_build_object('request', pg_temp.share_id('expired'));
  select to_jsonb(r) || jsonb_build_object('ledger_revision', r.ledger_revision::text) into strict review
  from opencharter_private.scenario_share_requests as r
  where r.company_id = pg_temp.share_id('home') and r.id = pg_temp.share_id('expired');
  perform pg_temp.share_reject('approve', 'admin', opts || jsonb_build_object('review', review), 'P0002', 'expired request');
  perform pg_temp.share_reject('open', 'recipient', opts, 'P0002', 'expired approval');
  perform pg_temp.share_call('revoke', 'admin', opts);

  foreach caller in array array['owner', 'admin', 'recipient'] loop
    begin
      update auth.users set banned_until = now() + interval '1 hour' where id = pg_temp.share_id(caller);
      perform pg_temp.share_reject('open', 'recipient', '{}', '42501', caller || ' verification no longer current');
      raise sqlstate 'P0098';
    exception when sqlstate 'P0098' then null;
    end;
    begin
      update public.memberships set workspace_scopes = workspace_scopes where id = pg_temp.share_id(caller || '-grant')
      returning updated_at into current_version;
      opts := case when caller = 'recipient' then jsonb_build_object('updated_at', current_version) else '{}'::jsonb end;
      perform pg_temp.share_reject('open', 'recipient', opts, case when caller = 'recipient' then 'P0002' else '42501' end,
        caller || ' grant version changed');
      raise sqlstate 'P0098';
    exception when sqlstate 'P0098' then null;
    end;
  end loop;

  begin
    perform pg_temp.share_call('revoke', 'owner');
    perform pg_temp.share_reject('open', 'recipient', '{}', 'P0002', 'the revoked link denies the original recipient');
    perform pg_temp.share_reject('review', 'admin', '{}', 'P0002', 'a revoked request cannot be reviewed for approval');
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then null;
  end;

  delete from public.memberships where id = pg_temp.share_id('recipient-grant');
  perform pg_temp.share_reject('open', 'recipient', '{}', '42501', 'removed recipient');
  insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
  select pg_temp.share_id('recipient-grant-v2'), company_id, user_id, 'counsel', array['equity'], updated_at
  from scenario_share_grants where label = 'recipient';
  update scenario_share_grants set id = pg_temp.share_id('recipient-grant-v2') where label = 'recipient';
  perform pg_temp.share_reject('open', 'recipient', '{}', 'P0002', 'replacement recipient grant');
  review := pg_temp.share_call('review', 'admin');
  perform pg_temp.share_reject('approve', 'admin', jsonb_build_object('review', review),
    '42501', 'replacement recipient grant cannot reapprove prior scope');

  perform pg_temp.share_call('revoke', 'owner');
  perform pg_temp.share_reject('revoke', 'admin', '{}', '23505', 'revocation is recorded once');
  perform pg_temp.share_assert((select count(*) = 3 from public.audit_log
    where company_id = pg_temp.share_id('home') and resource_id = pg_temp.share_id('request')
      and action = 'equity.scenario.share.opened' and created_by = pg_temp.share_id('recipient'))
    and (select count(*) = 1 from public.audit_log
      where company_id = pg_temp.share_id('home') and resource_id = pg_temp.share_id('request')
        and action = 'equity.scenario.share.revoked' and created_by = pg_temp.share_id('owner'))
    and not exists (select 1 from public.audit_log
      where company_id = pg_temp.share_id('home') and resource_type = 'equity_scenario_share' and details <> '{}'),
    'records each authorized read and one revocation without sensitive contents');
end;
$$;

do $$
declare
  relation text;
  table_name text;
  db_role text;
  privilege text;
  policy record;
  fixture jsonb;
  visible_rows bigint;
  rejected boolean;
  update_plan jsonb;
  delete_plan jsonb;
begin
  foreach table_name in array array['scenario_share_requests', 'scenario_share_decisions'] loop
    relation := 'opencharter_private.' || table_name;
    perform pg_temp.share_assert(exists (select 1 from pg_catalog.pg_class
      where oid = relation::regclass and relrowsecurity and relowner = current_user::regrole)
      and not row_security_active(relation::regclass), table_name || ' owned by independent append-only test role');
    perform pg_temp.share_assert((select count(*) = 4 from pg_catalog.pg_policy
      where polrelid = relation::regclass), table_name || ' has four RLS policies');
    for policy in select * from (values
      ('_read', 'r', 'false', null),
      ('_create', 'a', null, 'false'),
      ('_change', 'w', 'false', 'false'),
      ('_remove', 'd', 'false', null)
    ) as expected(suffix, command, using_expr, check_expr) loop
      perform pg_temp.share_assert(exists (
        select 1 from pg_catalog.pg_policy as p where p.polrelid = relation::regclass
          and p.polname::text = table_name || policy.suffix and p.polcmd::text = policy.command
          and p.polroles = array[0::oid] and p.polpermissive
          and pg_get_expr(p.polqual, p.polrelid) is not distinct from policy.using_expr
          and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from policy.check_expr
      ), table_name || policy.suffix || ' denies its operation under RLS');
    end loop;

    perform pg_temp.share_assert(exists (select 1 from pg_catalog.pg_trigger
      where tgrelid = relation::regclass and tgname::text = table_name || '_append_only'
        and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
        and tgenabled in ('O', 'A') and tgtype = (2 | 8 | 16 | 32)
        and tgqual is null and tgattr = ''::int2vector and not tgisinternal
    ), table_name || ' has the unconditional append-only statement trigger');
    perform pg_temp.share_denied(format('update %s set company_id = company_id', relation), '55000', 'table owner update');
    perform pg_temp.share_denied(format('delete from %s', relation), '55000', 'table owner delete');

    foreach db_role in array array['anon', 'authenticated', 'service_role'] loop
      foreach privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] loop
        perform pg_temp.share_assert(not has_table_privilege(db_role, relation, privilege),
          db_role || ' lacks direct ' || privilege || ' on ' || table_name);
      end loop;
    end loop;

    execute format('select to_jsonb(row_data) from %s as row_data where company_id = $1 limit 1', relation)
    into strict fixture using pg_temp.share_id('home');
    begin
      grant usage on schema opencharter_private to anon, authenticated;
      execute format('grant select, insert, update, delete on %s to anon, authenticated', relation);
      foreach db_role in array array['anon', 'authenticated'] loop
        perform set_config('request.jwt.claims', case when db_role = 'authenticated'
          then jsonb_build_object('sub', pg_temp.share_id('owner'), 'is_anonymous', false)::text else '{}' end, true);
        execute format('set local role %I', db_role);
        perform pg_temp.share_assert(row_security_active(relation::regclass), db_role || ' exercises RLS');
        foreach privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
          perform pg_temp.share_assert(has_table_privilege(relation, privilege), db_role || ' has temporary grant');
        end loop;
        execute format('select count(*) from %s', relation) into visible_rows;
        rejected := false;
        begin
          execute format('insert into %s select * from jsonb_populate_record(null::%s, $1)', relation, relation)
          using fixture;
        exception when insufficient_privilege then
          rejected := sqlerrm = format('new row violates row-level security policy for table "%s"', table_name);
        end;
        execute format('explain (format json) update %s set company_id = %L', relation, pg_temp.share_id('home'))
          into update_plan;
        execute format('explain (format json) delete from %s', relation) into delete_plan;
        reset role;
        perform pg_temp.share_assert(visible_rows = 0 and rejected, db_role || ' cannot select or insert under RLS');
        perform pg_temp.share_assert(update_plan #>> '{0,Plan,Plans,0,One-Time Filter}' = 'false',
          db_role || ' UPDATE plan denies all rows under RLS');
        perform pg_temp.share_assert(delete_plan #>> '{0,Plan,Plans,0,One-Time Filter}' = 'false',
          db_role || ' DELETE plan denies all rows under RLS');
      end loop;
      raise sqlstate 'P0098';
    exception when sqlstate 'P0098' then null;
    end;
  end loop;
end;
$$;
