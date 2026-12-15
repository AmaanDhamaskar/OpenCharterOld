#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { echo "$*" >&2; exit 1; }
[[ $# -eq 0 ]] || fail 'Usage: bash scripts/db/holder_mapping_races.sh'

replay_migration=supabase/migrations/20261201002900_holder_replay_authority.sql
[[ -f "$replay_migration" ]] || fail 'The holder replay migration is missing.'
share_migration=supabase/migrations/20261201003100_scenario_shares.sql
[[ -f "$share_migration" ]] || fail 'The scenario share migration is missing.'
instrument_migration=supabase/migrations/20261201003300_holder_instruments.sql
[[ -f "$instrument_migration" ]] || fail 'The holder instrument migration is missing.'
image=public.ecr.aws/supabase/postgres:17.12.0.006
local_docker=(docker --host unix:///var/run/docker.sock)
"${local_docker[@]}" image inspect "$image" >/dev/null 2>&1 || fail "The local Docker image $image is required."

work=$(mktemp -d)
container=''
writer_pid=''
contender_pid=''
cleanup() {
  local status=$?
  exec 3>&-
  if [[ -n "$container" ]] && ! "${local_docker[@]}" rm --force --volumes "$container" >/dev/null 2>&1; then
    echo 'Could not remove the disposable holder mapping test container.' >&2
    status=1
  fi
  if [[ -n "$writer_pid" ]]; then wait "$writer_pid" || true; fi
  if [[ -n "$contender_pid" ]]; then wait "$contender_pid" || true; fi
  rm -r -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Use only a new container, a private Unix socket, and synthetic fixtures.
container=$("${local_docker[@]}" run --pull=never --detach --network=none --log-driver=none --user postgres \
  --tmpfs /tmp:rw,nosuid,nodev,size=300m,mode=1777 --entrypoint /bin/sh "$image" -ec '
    initdb -D /tmp/holder-mapping-test -E UTF8 --locale=C -U postgres --auth-local=trust --auth-host=reject >/dev/null
    exec postgres -D /tmp/holder-mapping-test -k /tmp -c listen_addresses="" -c shared_buffers=32MB \
      -c statement_timeout=25000 -c idle_in_transaction_session_timeout=60000
  ' 2>/dev/null) || fail 'Could not create the disposable holder mapping test container.'

sql() {
  local session=$1
  shift
  "${local_docker[@]}" exec -i -u postgres "$container" env PGAPPNAME="$session" PGCONNECT_TIMEOUT=5 \
    psql -XqAtw -h /tmp -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate "$@"
}

ready=false
for attempt in {1..100}; do
  if sql setup -c 'select 1' </dev/null >/dev/null 2>&1; then ready=true; break; fi
  sleep 0.2
done
[[ "$ready" == true ]] || fail 'The disposable holder mapping database did not start.'

{
  cat <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create role supabase_auth_admin;
create schema auth;
grant usage on schema auth to authenticated, service_role;
create table auth.users (
  id uuid primary key, email text, email_confirmed_at timestamptz, encrypted_password text,
  is_anonymous boolean not null default false, deleted_at timestamptz, banned_until timestamptz
);
create function auth.jwt() returns jsonb language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
$$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid; $$;
SQL
  for migration in supabase/migrations/*.sql; do
    cat "$migration"
    printf '\n'
    if [[ "$migration" == "$instrument_migration" ]]; then break; fi
  done
  cat <<'SQL'
create schema holder_race;
insert into auth.users (id, email_confirmed_at)
select md5(who)::uuid, '2026-01-01' from unnest(array['admin', 'member', 'advisor']) as x(who);
insert into public.companies (id, name) values (md5('home')::uuid, 'Fictional Company');
insert into public.memberships (company_id, user_id, id, role, updated_at)
select md5('home')::uuid, md5(who)::uuid, md5(who || '-grant')::uuid, who, '2026-02-03T04:05:06.123456Z'
from unnest(array['admin', 'member', 'advisor']) as x(who);

create function holder_race.post_stakeholder(p_revision bigint, p_ocf_id text)
returns void language plpgsql as $$
begin
  -- Use the same company lock as the posting RPC.
  perform 1 from public.companies where id = md5('home')::uuid for no key update;
  with fixture as (
    select md5('home')::uuid as company_id, jsonb_build_array(
      jsonb_build_object('id', p_ocf_id, 'object_type', 'STAKEHOLDER', 'stakeholder_type', 'INDIVIDUAL',
        'name', jsonb_build_object('legal_name', 'Fictional Holder'))
    ) as objects
  ), posting as (
    insert into public.equity_postings (company_id, ledger_revision, request_id, approval_id, proposed_by, approved_by,
      proposed_at, approved_at, posted_at, intent, batch_size, batch_sha256)
    select company_id, p_revision, gen_random_uuid(), gen_random_uuid(), md5('admin')::uuid, md5('admin')::uuid,
      '2026-01-01', '2026-01-02', '2026-01-03', 'post_native', 1,
      opencharter_private.equity_batch_sha256(company_id, 'post_native', p_revision - 1, objects)
    from fixture returning company_id, id
  )
  insert into public.ocf_objects (company_id, id, posting_id, ledger_revision, source, batch_size, position,
    object_type, ocf_id, payload)
  select posting.company_id, md5(p_ocf_id)::uuid, posting.id, p_revision, 'native', 1, 1,
    'STAKEHOLDER', p_ocf_id, fixture.objects -> 0
  from posting join fixture using (company_id);
end;
$$;

select holder_race.post_stakeholder(1, 'stakeholder');

create function holder_race.decide(
  p_revision bigint, p_recipient text default 'member', p_action text default 'assign',
  p_mapping_id uuid default null, p_actor text default 'admin'
)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', md5(p_actor)::uuid,
    'role', 'authenticated', 'is_anonymous', false)::text, true);
  set local role authenticated;
  perform public.record_holder_mapping_decision(md5('home')::uuid, md5(p_actor)::uuid, md5(p_actor || '-grant')::uuid,
    '2026-02-03T04:05:06.123456Z', md5(p_recipient)::uuid, md5(p_recipient || '-grant')::uuid,
    '2026-02-03T04:05:06.123456Z', md5('stakeholder')::uuid, p_revision, p_action, p_mapping_id, true);
  reset role;
end;
$$;


create function holder_race.replay(
  p_mapping uuid, p_confirm boolean, p_revision bigint default 1, p_row_count integer default 1
)
returns void language plpgsql as $$
begin
  set local role service_role;
  if p_confirm then
    if public.confirm_holder_replay(md5('home')::uuid, md5('member')::uuid, md5('member-grant')::uuid,
      '2026-02-03T04:05:06.123456Z', p_mapping, md5('stakeholder')::uuid,
      jsonb_build_object('sub', md5('member')::uuid), p_revision, p_row_count) is distinct from true then
      raise exception 'Expected exact replay confirmation';
    end if;
  else
    if public.read_holder_replay_page(md5('home')::uuid, md5('member')::uuid, md5('member-grant')::uuid,
      '2026-02-03T04:05:06.123456Z', p_mapping, md5('stakeholder')::uuid,
      jsonb_build_object('sub', md5('member')::uuid), 0, p_revision, p_row_count) #>> '{objects,0,payload,id}'
      is distinct from 'stakeholder' then
      raise exception 'Expected one snapshot across an uncommitted change';
    end if;
  end if;
  reset role;
end;
$$;

create function holder_race.expect_denial(p_query text, p_state text, p_message text)
returns void language plpgsql as $$
begin
  execute p_query;
  raise exception 'Expected holder decision denial';
exception when others then
  if sqlstate is distinct from p_state or sqlerrm is distinct from p_message then raise; end if;
end;
$$;
SQL
} 2>/dev/null | sql setup >/dev/null 2>&1 || fail 'Could not migrate or seed the disposable holder mapping database.'

start_writer() {
  local setup=$1 attempt
  mkfifo "$work/writer.in"
  : > "$work/writer.out"
  sql writer < "$work/writer.in" > "$work/writer.out" 2>/dev/null &
  writer_pid=$!
  exec 3> "$work/writer.in"
  printf '%s\n' 'begin;' "$setup" '\echo ready' >&3
  for attempt in {1..100}; do
    if grep -Fxq ready "$work/writer.out"; then return; fi
    kill -0 "$writer_pid" 2>/dev/null || break
    sleep 0.05
  done
  fail 'The holder mapping writer did not reach its pause before commit.'
}

finish_writer() {
  local end_transaction=${1:-commit}
  printf '%s\n' "$end_transaction;" '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail 'The holder mapping writer could not finish.'
  writer_pid=''
  rm -- "$work/writer.in" "$work/writer.out"
}

race() {
  local label=$1 setup=$2 check=$3 end_transaction=${4:-commit} blocked=false attempt
  start_writer "$setup"
  sql contender -c "$check" 3>&- >/dev/null 2> "$work/contender.err" &
  contender_pid=$!
  for attempt in {1..100}; do
    if [[ $(sql observer 3>&- 2>/dev/null <<'SQL'
select exists (
  select 1 from pg_stat_activity as contender, pg_stat_activity as writer
  where contender.application_name = 'contender' and writer.application_name = 'writer'
    and writer.pid = any (pg_blocking_pids(contender.pid))
);
SQL
    ) == t ]]; then blocked=true; break; fi
    kill -0 "$contender_pid" 2>/dev/null || break
    sleep 0.05
  done
  if [[ "$blocked" != true ]]; then
    local sqlstate
    sqlstate=$(sed -nE 's/^ERROR:  ([0-9A-Z]{5})$/\1/p' "$work/contender.err")
    fail "The contender did not wait for the writer during $label${sqlstate:+ ($sqlstate)}."
  fi
  finish_writer "$end_transaction"
  wait "$contender_pid" || fail "The waiting contender failed during $label."
  contender_pid=''
}

start_writer "select id from public.companies where id = md5('home')::uuid for no key update;"
sql contender 3>&- >/dev/null 2>&1 <<'SQL' || fail 'An unauthorized decision did not return before lock release.'
set lock_timeout = '500ms';
select holder_race.expect_denial($q$select holder_race.decide(0, p_actor => 'member')$q$,
  '42501', 'Holder mapping approval unavailable');
SQL
finish_writer

race 'two assignments for one stakeholder' 'select holder_race.decide(0);' \
  "select holder_race.expect_denial(\$q\$select holder_race.decide(0, 'advisor')\$q\$,
    'P0002', 'Holder mapping revision changed');"

mapping_id=$(sql observer 2>/dev/null -c 'select id from public.holder_mapping_decisions where revision = 1')
[[ "$mapping_id" =~ ^[[:xdigit:]-]{36}$ ]] || fail 'Could not resolve the synthetic holder mapping.'

read_replay="select holder_race.replay('$mapping_id', false)"
confirm_replay="select holder_race.replay('$mapping_id', true)"
race 'replay waits for a concurrent grant edit' \
  "update public.memberships set workspace_scopes = array['record'] where id = md5('member-grant')::uuid;" \
  "$read_replay; $confirm_replay" rollback
race 'replay waits for a concurrent Auth edit' \
  "update auth.users set email_confirmed_at = null where id = md5('member')::uuid;" \
  "$read_replay; $confirm_replay" rollback

if ! sql contender -v "read_replay=$read_replay" -v "confirm_replay=$confirm_replay" >/dev/null 2>&1 <<'SQL'
begin isolation level repeatable read;
select holder_race.expect_denial(:'read_replay', '25000', 'Holder replay requires read committed isolation');
rollback;
begin isolation level serializable;
select holder_race.expect_denial(:'confirm_replay', '25000', 'Holder replay requires read committed isolation');
rollback;
SQL
then
  fail 'Holder replay did not reject stronger snapshot isolation.'
fi

race 'replay rejects the prior snapshot after a concurrent posting commits' \
  "select holder_race.post_stakeholder(2, 'posted-stakeholder');" \
  "$read_replay;
    select holder_race.expect_denial(\$q\$${confirm_replay}\$q\$, 'P0002', 'Holder replay ledger changed');"

read_replay="select holder_race.replay('$mapping_id', false, 2, 2)"
confirm_replay="select holder_race.replay('$mapping_id', true, 2, 2)"
sql contender -c "$read_replay; $confirm_replay" >/dev/null 2>&1 ||
  fail 'Holder replay did not accept the snapshot after the posting.'

revoke="select holder_race.decide(1, 'member', 'revoke', '$mapping_id')"
race 'duplicate revocation' "$revoke;" \
  "$read_replay;
    select holder_race.expect_denial(\$q\$${confirm_replay}\$q\$, '42501', 'Holder replay authority unavailable');
    select holder_race.expect_denial(\$q\$${revoke}\$q\$, 'P0002', 'Holder mapping revision changed');"

race 'recipient membership edited while assignment waits' \
  "update public.memberships set workspace_scopes = array['record'] where id = md5('member-grant')::uuid;" \
  "select holder_race.expect_denial('select holder_race.decide(2)', 'P0002', 'Holder mapping recipient unavailable');"
race 'recipient verification withdrawn while assignment waits' \
  "update auth.users set email_confirmed_at = null where id = md5('advisor')::uuid;" \
  "select holder_race.expect_denial(\$q\$select holder_race.decide(2, 'advisor')\$q\$,
    'P0002', 'Holder mapping recipient unavailable');"
race 'admin demoted while assignment waits' \
  "update public.memberships set role = 'member' where id = md5('admin-grant')::uuid;" \
  "select holder_race.expect_denial('select holder_race.decide(2)', '42501', 'Holder mapping approval unavailable');"

sql observer >/dev/null 2>&1 <<'SQL' || fail 'The holder mapping race fixtures did not retain the expected decisions and audits.'
do $$
begin
  if (select array_agg(revision order by revision) from public.holder_mapping_decisions) is distinct from array[1,2]::bigint[]
    or (select array_agg(action order by action) from public.audit_log where resource_type = 'holder_mapping')
      is distinct from array['equity.holder_mapping.assigned', 'equity.holder_mapping.revoked']
    or exists (select 1 from opencharter_private.current_holder_assignments(md5('home')::uuid, md5('member')::uuid, null))
  then
    raise exception 'Unexpected holder mapping race state';
  end if;
end;
$$;

begin isolation level repeatable read;
select holder_race.expect_denial('select holder_race.decide(2)', '25000',
  'Holder mapping requires read committed isolation');
select holder_race.expect_denial('select public.read_holder_mapping(null,null,null,null,null)', '25000',
  'Holder mapping requires read committed isolation');
rollback;
SQL
echo 'Holder mapping and replay races passed for concurrent decisions, grants, Auth verification, postings and transaction isolation.'

# Share races use separate synthetic grants in the same disposable database.
sql setup >/dev/null 2>&1 <<'SQL' || fail 'Could not seed the disposable scenario share fixtures.'
insert into auth.users (id, email_confirmed_at)
select md5('share-' || who)::uuid, now() from unnest(array['admin', 'owner', 'recipient', 'finance']) as x(who);
insert into public.companies (id, name) values (md5('share-home')::uuid, 'Fictional Share Company');
insert into public.memberships (company_id, user_id, id, role, workspace_scopes, updated_at)
select md5('share-home')::uuid, md5('share-' || who)::uuid, md5('share-' || who || '-grant')::uuid, role,
  case when role = 'admin' then '{}'::text[] else array['equity'] end, '2026-02-03T04:05:06.123456Z'
from (values ('admin', 'admin'), ('owner', 'member'), ('recipient', 'counsel'), ('finance', 'finance')) as x(who, role);

insert into public.scenarios (company_id, id, owner_id, owner_membership_id, owner_membership_updated_at,
  submission_id, name, ledger_revision, envelope)
values (md5('share-home')::uuid, md5('share-scenario')::uuid, md5('share-owner')::uuid,
  md5('share-owner-grant')::uuid, '2026-02-03T04:05:06.123456Z', md5('share-submission')::uuid,
  'Fictional Share Plan', 0, '{"version":1,"engine_version":"fixture-v1","inputs":{"price":"1.25"}}');

create function holder_race.share_call(p_operation text, p_actor text, p_request text, p_review jsonb default null)
returns jsonb language plpgsql as $$
declare
  company_id uuid := md5('share-home')::uuid;
  actor_grant uuid := md5('share-' || p_actor || '-grant')::uuid;
  grant_version timestamptz := '2026-02-03T04:05:06.123456Z';
  request_id uuid := md5('share-' || p_request)::uuid;
  result jsonb;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', md5('share-' || p_actor)::uuid, 'is_anonymous', false)::text, true);
  set local role authenticated;
  case p_operation
    when 'request' then
      result := public.request_scenario_share(company_id, actor_grant, grant_version, request_id,
        md5('share-scenario')::uuid, 'fixture-v1', 0,
        md5('share-' || p_request)::uuid, md5('share-' || p_request || '-grant')::uuid,
        grant_version, clock_timestamp() + interval '1 hour');
    when 'approve' then
      result := to_jsonb(public.approve_scenario_share(company_id, actor_grant, grant_version, request_id, p_review));
    when 'open' then
      result := public.open_shared_scenario(company_id, actor_grant, grant_version, request_id);
      if result #>> '{envelope,inputs,price}' is distinct from '1.25' then
        raise exception 'Unexpected share projection';
      end if;
    when 'revoke' then
      perform public.revoke_scenario_share(company_id, actor_grant, grant_version, request_id);
  end case;
  reset role;
  return result;
end;
$$;

create table holder_race.scenario_share_scopes as
  select who, holder_race.share_call('request', 'owner', who) as scope
  from unnest(array['recipient', 'finance']) as recipients(who);
SQL

approve_recipient="select holder_race.share_call('approve', 'admin', 'recipient',
  (select scope from holder_race.scenario_share_scopes where who = 'recipient'))"
open_recipient="select holder_race.share_call('open', 'recipient', 'recipient')"
revoke_recipient="select holder_race.share_call('revoke', 'owner', 'recipient')"
approve_finance="select holder_race.share_call('approve', 'admin', 'finance',
  (select scope from holder_race.scenario_share_scopes where who = 'finance'))"

race 'a waiting scenario read sees the committed approval' "$approve_recipient;" "$open_recipient;"
race 'a waiting scenario read rechecks the approver Auth user' \
  "update auth.users set email_confirmed_at = null where id = md5('share-admin')::uuid;" \
  "$open_recipient;" rollback
race 'a waiting scenario approval rejects the changed recipient grant' \
  "update public.memberships set workspace_scopes = '{}' where id = md5('share-finance-grant')::uuid;" \
  "select holder_race.expect_denial(\$q\$$approve_finance\$q\$, '42501', 'Scenario share authority unavailable');"
race 'a waiting scenario read rejects the committed revocation' "$revoke_recipient;" \
  "select holder_race.expect_denial(\$q\$$open_recipient\$q\$, 'P0002', 'Scenario share unavailable');"

sql observer >/dev/null 2>&1 <<'SQL' || fail 'Unexpected scenario sharing race decisions or audits.'
do $$
begin
  if (select count(*) from opencharter_private.scenario_share_decisions
      where company_id = md5('share-home')::uuid) <> 2
    or (select count(*) from public.audit_log
      where company_id = md5('share-home')::uuid and action = 'equity.scenario.share.opened') <> 2
    or exists (select 1 from public.equity_postings where company_id = md5('share-home')::uuid)
  then
    raise exception 'Unexpected scenario share race state';
  end if;
end;
$$;
SQL
echo 'Scenario share races passed for approval, Auth verification, current grants and revocation.'

# Reuse the synthetic share company's verified recipient and exact Equity grant.
sql setup >/dev/null 2>&1 <<'SQL' || fail 'Could not seed the disposable holder instrument fixtures.'
do $$
declare
  tenant uuid := md5('share-home')::uuid;
  actor uuid := md5('share-admin')::uuid;
  grant_id uuid := md5('share-admin-grant')::uuid;
  grant_version timestamptz := '2026-02-03T04:05:06.123456Z';
  doc uuid := md5('race-instrument')::uuid;
  ver uuid := md5('race-instrument-version')::uuid;
  request_id uuid := md5('race-instrument-request')::uuid;
  approval_id uuid := md5('race-instrument-approval')::uuid;
  posting_id uuid := md5('race-instrument-posting')::uuid;
  objects jsonb := '[
    {"id":"race-holder","object_type":"STAKEHOLDER"},
    {"id":"race-issuance","object_type":"TX_STOCK_ISSUANCE","stakeholder_id":"race-holder","security_id":"race-security"}
  ]';
  links jsonb := jsonb_build_array(jsonb_build_object('transaction_id', 'race-issuance', 'kind', 'instrument',
    'document_id', doc, 'document_version_id', ver));
  batch_hash bytea := opencharter_private.equity_batch_sha256(tenant, 'post_native', 0, objects);
  review_hash bytea := opencharter_private.equity_review_sha256(
    request_id, request_id, actor, grant_id, grant_version, '2026-01-01', batch_hash, links, null);
  envelope jsonb := jsonb_build_object(
    'formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', '');
begin
  insert into public.company_keys (company_id, wrapped_key)
  values (tenant, envelope || jsonb_build_object('ciphertext', repeat('A', 43), 'masterKeyVersion', 1));
  insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
  values (tenant, doc, 'Fictional Race Instrument', 'equity', 'equity', actor);
  insert into public.document_versions (company_id, document_id, id, version_number, media_type,
    size_bytes, content_sha256, encrypted_payload, created_by)
  values (tenant, doc, ver, 1, 'application/pdf', 0, repeat('0', 64), envelope, actor);

  insert into public.equity_proposals (company_id, id, submission_id, proposed_by, proposer_membership_id,
    proposer_membership_updated_at, proposed_at, intent, expected_revision, objects, evidence, batch_sha256, review_sha256)
  values (tenant, request_id, request_id, actor, grant_id, grant_version, '2026-01-01', 'post_native',
    0, objects, links, batch_hash, review_hash);
  insert into public.equity_decisions (company_id, id, request_id, review_sha256, decided_by, decider_membership_id,
    decider_membership_updated_at, decision, decided_at)
  values (tenant, approval_id, request_id, review_hash, actor, grant_id, grant_version, 'approve', '2026-01-02');
  insert into public.equity_postings (company_id, id, ledger_revision, request_id, approval_id, proposed_by, approved_by,
    proposed_at, approved_at, posted_at, intent, batch_size, batch_sha256)
  values (tenant, posting_id, 1, request_id, approval_id, actor, actor, '2026-01-01', '2026-01-02',
    '2026-01-03', 'post_native', 2, batch_hash);
  insert into public.ocf_objects (company_id, id, posting_id, ledger_revision, source, batch_size, position,
    object_type, ocf_id, payload)
  select tenant, md5(obj ->> 'id')::uuid, posting_id, 1, 'native', 2, ordinality, obj ->> 'object_type', obj ->> 'id', obj
  from jsonb_array_elements(objects) with ordinality as rows(obj, ordinality);
end;
$$;

create function holder_race.instrument_decision(p_action text, p_revision bigint, p_assignment uuid default null)
returns uuid language plpgsql as $$
declare
  actor uuid := md5('share-admin')::uuid;
  version timestamptz := '2026-02-03T04:05:06.123456Z';
  result jsonb;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'is_anonymous', false)::text, true);
  set local role authenticated;
  result := public.record_holder_mapping_decision(md5('share-home')::uuid, actor, md5('share-admin-grant')::uuid,
    version, md5('share-recipient')::uuid, md5('share-recipient-grant')::uuid, version,
    md5('race-holder')::uuid, p_revision, p_action, p_assignment, true);
  reset role;
  return (result ->> 'mapping_id')::uuid;
end;
$$;

create function holder_race.instrument(p_mapping uuid, p_confirm boolean)
returns void language plpgsql as $$
declare
  tenant uuid := md5('share-home')::uuid;
  actor uuid := md5('share-recipient')::uuid;
  grant_id uuid := md5('share-recipient-grant')::uuid;
  version timestamptz := '2026-02-03T04:05:06.123456Z';
  claims jsonb := jsonb_build_object('sub', actor);
  result jsonb;
begin
  set local role service_role;
  if p_confirm then
    result := public.confirm_holder_instrument(tenant, actor, grant_id, version, p_mapping, md5('race-holder')::uuid,
      claims, md5('race-issuance')::uuid, 'race-security', md5('race-instrument')::uuid, md5('race-instrument-version')::uuid);
  else
    result := public.list_holder_instruments(tenant, actor, grant_id, version, p_mapping, md5('race-holder')::uuid, claims);
  end if;
  reset role;
  if result #>> '{references,0,document_version_id}' is distinct from md5('race-instrument-version')::uuid::text then
    raise exception 'Expected the exact holder instrument';
  end if;
end;
$$;

create function holder_race.post_instrument_consent()
returns void language plpgsql as $$
declare
  tenant uuid := md5('share-home')::uuid;
  actor uuid := md5('share-admin')::uuid;
  grant_id uuid := md5('share-admin-grant')::uuid;
  grant_version timestamptz := '2026-02-03T04:05:06.123456Z';
  objects jsonb := '[
    {"id":"race-later-issuance","object_type":"TX_STOCK_ISSUANCE","stakeholder_id":"race-holder","security_id":"race-later-security"}
  ]';
  links jsonb := jsonb_build_array(jsonb_build_object('transaction_id', 'race-later-issuance', 'kind', 'consent',
    'document_id', md5('race-instrument')::uuid, 'document_version_id', md5('race-instrument-version')::uuid));
  proposal jsonb;
  approval jsonb;
begin
  set local role service_role;
  proposal := public.record_equity_proposal(tenant, actor, grant_id, grant_version,
    md5('race-consent-submission')::uuid, 'post_native', 1, objects, links);
  reset role;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'is_anonymous', false)::text, true);
  set local role authenticated;
  approval := public.record_equity_decision(tenant, (proposal ->> 'request_id')::uuid,
    proposal ->> 'review_sha256', 'approve', grant_id, grant_version);
  reset role;

  set local role service_role;
  perform public.commit_equity_posting(tenant, actor, grant_id, grant_version, (proposal ->> 'request_id')::uuid,
    (approval ->> 'decision_id')::uuid, 1, 'post_native', proposal ->> 'review_sha256', proposal ->> 'batch_sha256', objects);
  reset role;
end;
$$;
SQL

instrument_mapping=$(sql setup -c "select holder_race.instrument_decision('assign', 0)" 2>/dev/null)
[[ "$instrument_mapping" =~ ^[[:xdigit:]-]{36}$ ]] || fail 'Could not assign the synthetic instrument holder.'
list_instruments="select holder_race.instrument('$instrument_mapping', false)"
confirm_instrument="select holder_race.instrument('$instrument_mapping', true)"
revoke_instrument_mapping="select holder_race.instrument_decision('revoke', 1, '$instrument_mapping')"

race 'instrument discovery waits for an Auth edit' \
  "update auth.users set email_confirmed_at = null where id = md5('share-recipient')::uuid;" \
  "select holder_race.expect_denial(\$q\$$list_instruments\$q\$, '42501', 'Holder instrument authority unavailable');"
sql setup -c "update auth.users set email_confirmed_at = now() where id = md5('share-recipient')::uuid" >/dev/null 2>&1 ||
  fail 'Could not restore the synthetic instrument verification.'

race 'instrument confirmation waits for a catalog edit' \
  "update public.documents set title = 'Renamed Fictional Instrument' where id = md5('race-instrument')::uuid;" \
  "$confirm_instrument;"
race 'instrument confirmation waits for a grant edit' \
  "update public.memberships set workspace_scopes = array['legal'] where id = md5('share-recipient-grant')::uuid;" \
  "$confirm_instrument;" rollback
race 'instrument confirmation denies a committed mapping revocation' "$revoke_instrument_mapping;" \
  "select holder_race.expect_denial(\$q\$$confirm_instrument\$q\$, '42501', 'Holder replay authority unavailable');"

instrument_replacement=$(sql setup -c "select holder_race.instrument_decision('assign', 2)" 2>/dev/null)
[[ "$instrument_replacement" =~ ^[[:xdigit:]-]{36}$ && "$instrument_replacement" != "$instrument_mapping" ]] ||
  fail 'Could not replace the synthetic instrument holder assignment.'
sql contender >/dev/null 2>&1 <<SQL || fail 'Holder instrument confirmation did not require the replacement assignment.'
select holder_race.expect_denial(\$q\$$confirm_instrument\$q\$, '42501', 'Holder replay authority unavailable');
select holder_race.instrument('$instrument_replacement', true);
SQL

confirm_replacement="select holder_race.instrument('$instrument_replacement', true)"
race 'instrument confirmation rejects a committed consent citation of the same version' \
  'select holder_race.post_instrument_consent();' \
  "select holder_race.expect_denial(\$q\$$confirm_replacement\$q\$, 'P0002', 'Holder instrument unavailable');"

if ! sql contender -v "list_instruments=$list_instruments" >/dev/null 2>&1 <<'SQL'
begin isolation level repeatable read;
select holder_race.expect_denial(:'list_instruments', '25000', 'Holder replay requires read committed isolation');
rollback;
do $$
begin
  if (select count(*) from public.audit_log where company_id = md5('share-home')::uuid
    and action = 'equity.holder_instrument.confirmed') <> 3
    or not exists (select 1 from public.equity_postings where company_id = md5('share-home')::uuid
      and ledger_revision = 2)
    or exists (select 1 from public.audit_log where company_id = md5('share-home')::uuid
      and action = 'equity.holder_instrument.listed') then
    raise exception 'Unexpected instrument race audit results';
  end if;
end;
$$;
SQL
then
  fail 'Unexpected instrument race isolation or audits.'
fi
echo 'Holder instrument races passed for Auth verification, catalog edits, grants, mapping revocation and posting ambiguity.'
