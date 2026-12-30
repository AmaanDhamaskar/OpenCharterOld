-- Reuse the real T163 issuance, T184 rotation and T195 committed admissions.
create function pg_temp.verification_prepare(a jsonb, p_hint jsonb, p_claim jsonb)
returns jsonb language sql volatile as $$
  select opencharter_private.prepare_signing_code_verification(
    (a->>'company')::uuid, a->>'origin', (a->>'proofKeyGeneration')::bigint, (a->>'flow')::uuid,
    (a->>'keyVersion')::bigint, (a->>'principal')::uuid, a->>'purpose', (a->>'challenge')::uuid,
    coalesce((a->>'liveUntil')::bigint, 9007199254740991), p_hint,
    (p_claim->>'operationId')::uuid, (p_claim->>'generation')::bigint, (p_claim->>'expiresAt')::bigint
  );
$$;

create function pg_temp.verification_prepare_call(a jsonb, p_hint jsonb, p_claim jsonb)
returns text language sql immutable as $$
  select format('select pg_temp.verification_prepare(%L, %L, %L)', a, p_hint, p_claim);
$$;

begin;
do $prepare_controls$
declare
  f record;
  claim jsonb;
  rejected constant text := 'Invalid signing code verification prepare';
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'racing';
  claim := pg_temp.verification_admission_finish(f.args, f.hint, gen_random_uuid());
  perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint || '{"retained":null}'::jsonb, claim),
    '23514', 'prepare refuses a same transaction admission', rejected);
end;
$prepare_controls$;
rollback;

begin;
do $prepare_families$
declare
  f record;
  other record;
  prepared jsonb;
  expected_code jsonb;
  review_deadline_ms bigint;
  challenge_deadline_ms bigint;
  workload_deadline_ms bigint;
  expected_deadline_ms bigint;
  rejected constant text := 'Invalid signing code verification prepare';
begin
  for f in select * from pg_temp.code_verify_fixture where name in ('prepare-signing', 'prepare-viewer') order by name loop
    select * into strict other from pg_temp.code_verify_fixture
      where name in ('prepare-signing', 'prepare-viewer') and name <> f.name;
    perform pg_temp.assert_signing_claim(f.args->>'company' <> other.args->>'company',
      'the verification prepare family fixtures span two tenants');
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(other.args, other.hint, f.claim),
      '23514', 'prepare refuses a crossed tenant admission', rejected);
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint,
      f.claim || jsonb_build_object('operationId', gen_random_uuid())),
      '23514', 'prepare refuses an unadmitted operation', rejected);
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args,
      f.hint #- '{binding,cookieVerifier}', f.claim), '23514', 'prepare rejects a changed binding projection', rejected);
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint,
      f.claim || jsonb_build_object('generation', 2)), '23514', 'prepare refuses a consumed generation', rejected);

    begin
      select jsonb_build_object('companyId', h.company_id, 'invitationId', v.issuance_id,
        'challengeId', h.id, 'credentialKeyVersion', v.key_version, 'verifier', h.verifier),
        floor(extract(epoch from t.expires_at) * 1000)::bigint,
        floor(extract(epoch from h.expires_at) * 1000)::bigint
      into strict expected_code, review_deadline_ms, challenge_deadline_ms
      from opencharter_private.signing_guest_challenges as h
      join opencharter_private.signing_guest_invitations as v
        on (v.company_id, v.verifier) = (h.company_id, h.invitation_verifier)
      join opencharter_private.signing_review_terms as t
        on (t.company_id, t.envelope_id, t.review_revision_id) = (v.company_id, v.envelope_id, v.review_revision_id)
      where (h.company_id, h.id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid);

      -- Review caps the signer session. Workload caps the viewer session.
      if f.name = 'prepare-signing' then
        workload_deadline_ms := review_deadline_ms + 60000;
        expected_deadline_ms := review_deadline_ms;
      else
        workload_deadline_ms := review_deadline_ms - 60000;
        expected_deadline_ms := workload_deadline_ms;
      end if;
      perform pg_temp.assert_signing_claim(challenge_deadline_ms < expected_deadline_ms,
        'the challenge expires before the independent session ceiling');
      prepared := pg_temp.verification_prepare(
        f.args || jsonb_build_object('liveUntil', workload_deadline_ms), f.hint, f.claim);
      perform pg_temp.assert_signing_claim(prepared->'claim' = f.claim and prepared->'code' = expected_code
        and prepared->'transaction' = jsonb_build_object(
          'backendPid', pg_backend_pid(), 'xid', pg_current_xact_id()::text, 'loginRole', session_user)
        and prepared #> '{pending,binding}' = f.hint->'binding'
        and prepared #> '{pending,current}' = f.hint->'current'
        and prepared #> '{pending,live,scope}' = f.hint #> '{current,context,challenge,scope}'
        and prepared #> '{pending,live,challenge}' = f.hint #> '{current,context,challenge}'
        and prepared #> '{pending,live,family}' = f.hint #> '{binding,family}'
        and prepared #>> '{pending,live,challengeState}' = 'pending'
        and prepared #>> '{pending,live,invitationState}' = 'redeemed'
        and prepared #> '{pending,live,challengeFailures}' = '0'::jsonb
        and prepared #> '{pending,live,assignmentFailures}' = '0'::jsonb
        and prepared #> '{pending,live,verificationAllowed}' = 'true'::jsonb
        and (prepared->>'finishBefore')::bigint - (prepared->>'checkedAt')::bigint between 1 and 500
        and (prepared->>'finishBefore')::bigint <= (f.claim->>'expiresAt')::bigint
        and (prepared->>'finishBefore')::bigint <= challenge_deadline_ms
        and (prepared #>> '{pending,live,authorityExpiresAt}')::bigint = expected_deadline_ms
        and (prepared #>> '{pending,live,sessionExpiresAt}')::bigint = expected_deadline_ms
        and not (prepared ? 'retained') and not (prepared->'pending' ? 'correlation'),
        'prepare returns the exact private worker projection under live locks');
      perform pg_temp.assert_signing_claim(exists (
        select 1 from opencharter_private.signing_code_verification_preparations as p
        where (p.company_id, p.flow_id, p.challenge_id, p.generation, p.operation_id, p.login_role,
          p.backend_pid, p.transaction_id, p.continuation_id, p.envelope_id, p.review_revision_id,
          p.assignment_id, p.invitation_id, p.service_principal_id, p.purpose,
          p.proof_key_generation, p.credential_key_version, p.checked_at_ms, p.finish_before_ms, p.authority_expires_at_ms) =
        ((f.args->>'company')::uuid, (f.args->>'flow')::uuid, (f.args->>'challenge')::uuid,
          (f.claim->>'generation')::bigint, (f.claim->>'operationId')::uuid, session_user,
          pg_backend_pid(), pg_current_xact_id(), (prepared->>'continuationId')::uuid,
          (f.args->>'envelope')::uuid, (f.args->>'review')::uuid, (f.args->>'assignment')::uuid,
          (f.args->>'issuance')::uuid, (f.args->>'principal')::uuid, f.args->>'purpose',
          (f.args->>'proofKeyGeneration')::bigint, (f.args->>'keyVersion')::bigint,
          (prepared->>'checkedAt')::bigint, (prepared->>'finishBefore')::bigint, expected_deadline_ms)
      ), 'prepare binds exact credential and operation to the backend and top level transaction');
      perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint, f.claim),
        '23514', 'duplicate prepare on one operation denies', rejected);
      perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(other.args, other.hint, other.claim),
        '23514', 'another admission cannot prepare in the same transaction', rejected);
      raise exception 'Roll back successful verification prepare' using errcode = 'OC200';
    exception when sqlstate 'OC200' then null;
    end;
    perform pg_temp.assert_signing_claim(not exists (
      select 1 from opencharter_private.signing_code_verification_preparations
    ) and pg_temp.verification_admission_snapshot(f.args) = f.snapshot,
      'rollback removes the preparation and preserves original metering and verification state');
    perform pg_temp.deny_signing_claim(format('select pg_temp.code_entry_read(%L)', f.args),
      '23514', 'rollback cannot restore the ordinary verification slot', 'Invalid signing initial code entry');
  end loop;
end;
$prepare_families$;
rollback;

begin;
do $prepare_denials$
declare
  f record;
  i integer;
  rejected constant text := 'Invalid signing code verification prepare';
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-signing';
  create role synthetic_wrong_prepare_login nologin superuser;
  set local session authorization synthetic_wrong_prepare_login;
  perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint, f.claim),
    '23514', 'another authenticated login cannot prepare a committed operation', rejected);
  reset session authorization;

  begin
    update public.memberships as m set updated_at = clock_timestamp()
    from opencharter_private.signing_review_terms as t
    where (m.company_id, m.id) = (t.company_id, t.reviewer_membership_id)
      and (t.company_id, t.envelope_id, t.review_revision_id) =
        ((f.args->>'company')::uuid, (f.args->>'envelope')::uuid, (f.args->>'review')::uuid);
    perform pg_temp.assert_signing_claim(found, 'the exact reviewer membership changed version');
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint, f.claim),
      '23514', 'prepare rechecks the grant version with unchanged role and scope', rejected);
    raise exception 'Roll back membership fixture' using errcode = 'OC200';
  exception when sqlstate 'OC200' then null;
  end;

  begin
    for i in 1..5 loop
      update opencharter_private.signing_guest_challenges as h set failed_attempts = i
      where (h.company_id, h.id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid);
    end loop;
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint, f.claim),
      '23514', 'prepare refuses an exhausted challenge', rejected);
    raise exception 'Roll back challenge failure fixture' using errcode = 'OC200';
  exception when sqlstate 'OC200' then null;
  end;

  begin
    for i in 1..10 loop
      perform pg_temp.assert_signing_claim(opencharter_private.meter_signing_guest_limit(
        (f.args->>'company')::uuid, (f.args->>'envelope')::uuid, (f.args->>'review')::uuid,
        (f.args->>'assignment')::uuid, 'record_failure', gen_random_uuid()
      ) = 'allowed', 'an existing assignment failure was recorded for the budget fixture');
    end loop;
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint, f.claim),
      '23514', 'prepare refuses a full assignment failure budget', rejected);
    raise exception 'Roll back assignment failure fixture' using errcode = 'OC200';
  exception when sqlstate 'OC200' then null;
  end;

  begin
    update opencharter_private.signing_guest_challenges as h set failed_attempts = 1
    where (h.company_id, h.id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid);
    perform pg_temp.assert_signing_claim(opencharter_private.meter_signing_guest_limit(
      (f.args->>'company')::uuid, (f.args->>'envelope')::uuid, (f.args->>'review')::uuid,
      (f.args->>'assignment')::uuid, 'record_failure', (f.claim->>'operationId')::uuid
    ) = 'allowed', 'the receipt fixture recorded the exact failure');
    insert into opencharter_private.signing_guest_code_receipts (
      company_id, envelope_id, review_revision_id, assignment_id, purpose, challenge_id,
      command, operation_id, guest_login, outcome
    ) values (
      (f.args->>'company')::uuid, (f.args->>'envelope')::uuid, (f.args->>'review')::uuid,
      (f.args->>'assignment')::uuid, f.args->>'purpose', (f.args->>'challenge')::uuid,
      'verify_code', (f.claim->>'operationId')::uuid, session_user, 'metered_denial'
    );
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint, f.claim),
      '23514', 'prepare cannot replay an operation with a T112 receipt', rejected);
    raise exception 'Roll back receipt fixture' using errcode = 'OC200';
  exception when sqlstate 'OC200' then null;
  end;

  begin
    update opencharter_private.signing_guest_challenges as h set revoked_at = clock_timestamp()
    where (h.company_id, h.id) = ((f.args->>'company')::uuid, (f.args->>'challenge')::uuid);
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint, f.claim),
      '23514', 'prepare rechecks challenge revocation', rejected);
    perform pg_temp.code_rotation_retire_invalid(f.args);
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint, f.claim),
      '23514', 'prepare refuses a permanently invalidated admission', rejected);
    raise exception 'Roll back revocation fixture' using errcode = 'OC200';
  exception when sqlstate 'OC200' then null;
  end;
  perform pg_temp.assert_signing_claim(pg_temp.verification_admission_snapshot(f.args) = f.snapshot,
    'prepare denials preserve the committed retirement and original verification state');
end;
$prepare_denials$;
rollback;

begin isolation level repeatable read;
do $prepare_isolation$
declare
  f record;
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-signing';
  perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(f.args, f.hint, f.claim),
    '25000', 'prepare requires Read Committed', 'Signing code verification prepare requires Read Committed');
end;
$prepare_isolation$;
rollback;

begin;
do $prepare_bare_commit$
declare
  f record;
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-signing';
  perform pg_temp.assert_signing_claim(pg_temp.verification_prepare(f.args, f.hint, f.claim)->>'continuationId'
    is not null, 'the guard fixture obtained a preparation before commit');
  perform pg_temp.deny_signing_claim('set constraints opencharter_private.signing_code_verification_requires_finish immediate',
    '23514', 'forcing the deferred check fails with fixed diagnostics', 'Incomplete signing code verification');
end;
$prepare_bare_commit$;
\set ON_ERROR_STOP off
commit;
\set prepare_commit_state :SQLSTATE
\set prepare_commit_message :LAST_ERROR_MESSAGE
\set ON_ERROR_STOP on
select pg_temp.assert_signing_claim(:'prepare_commit_state' = '23514'
  and :'prepare_commit_message' = 'Incomplete signing code verification',
  'bare commit fails with the incomplete verification diagnostic') is null as bare_commit_rejected \gset

do $prepare_post_commit$
declare
  f record;
begin
  select * into strict f from pg_temp.code_verify_fixture where name = 'prepare-signing';
  perform pg_temp.assert_signing_claim(not exists (
    select 1 from opencharter_private.signing_code_verification_preparations
  ) and exists (
    select 1 from opencharter_private.signing_code_verification_admissions as a
    join opencharter_private.signing_code_entry_current as c using (company_id, flow_id, generation)
    where a.operation_id = (f.claim->>'operationId')::uuid and c.retired_at is not null and c.pending is null
  ) and pg_temp.verification_admission_snapshot(f.args) = f.snapshot,
    'failed bare commit preserves the consumed admission with no verification effects');
end;
$prepare_post_commit$;

begin;
do $prepare_table_access$
declare
  f record;
  home record;
  away record;
  prepared opencharter_private.signing_code_verification_preparations;
  actor uuid;
  role_name text;
  affected integer;
  fixture_count integer := 0;
  insert_probe text;
  bad_fk_probe text;
  worker constant text := 'synthetic_verification_prepare_worker';
  relation constant text := 'opencharter_private.signing_code_verification_preparations';
begin
  for f in select * from pg_temp.code_verify_fixture where name in ('prepare-signing', 'prepare-viewer') order by name loop
    begin
      perform pg_temp.verification_prepare(f.args, f.hint, f.claim);
      select p.* into strict prepared
      from opencharter_private.signing_code_verification_preparations as p
      where (p.company_id, p.operation_id, p.transaction_id) =
        ((f.args->>'company')::uuid, (f.claim->>'operationId')::uuid, pg_current_xact_id());
      raise exception 'Roll back real prepare before installing table control' using errcode = 'OC200';
    exception when sqlstate 'OC200' then null;
    end;

    fixture_count := fixture_count + 1;
    prepared.transaction_id := fixture_count::text::xid8;
    insert_probe := format('insert into %s select (jsonb_populate_record(null::%s, %L)).*',
      relation, relation, to_jsonb(prepared));
    bad_fk_probe := format('insert into %s select (jsonb_populate_record(null::%s, %L)).*',
      relation, relation, to_jsonb(prepared) || jsonb_build_object('challenge_id', gen_random_uuid()));
    perform pg_temp.deny_signing_claim(bad_fk_probe, '23503', 'the owner cannot attach a different challenge');
    bad_fk_probe := format('insert into %s select (jsonb_populate_record(null::%s, %L)).*',
      relation, relation, to_jsonb(prepared) || jsonb_build_object('company_id', gen_random_uuid()));
    perform pg_temp.deny_signing_claim(bad_fk_probe, '23503', 'the owner cannot attach a different tenant');
    execute insert_probe;
  end loop;

  select * into strict home from pg_temp.code_verify_fixture where name = 'prepare-viewer';
  select * into strict away from pg_temp.code_verify_fixture where name = 'prepare-signing';
  select m.user_id into strict actor from public.memberships as m
    where m.company_id = (home.args->>'company')::uuid and m.role = 'admin' order by m.id limit 1;
  perform pg_temp.assert_signing_claim((select count(*) from opencharter_private.signing_code_verification_preparations
    where company_id in ((home.args->>'company')::uuid, (away.args->>'company')::uuid)) = 2,
    'privileged controls see both populated preparation rows');

  create role synthetic_verification_prepare_worker nologin;
  perform pg_temp.assert_signing_claim(not has_table_privilege(worker, relation,
    'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
    and not has_any_column_privilege(worker, relation, 'SELECT, INSERT, UPDATE, REFERENCES'),
    'worker has no direct preparation table privilege');
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator,
    synthetic_verification_prepare_worker;

  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator', worker] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', actor)::text, true);
    execute format('set local role %I', role_name);
    if role_name = 'authenticated' then
      perform pg_temp.assert_signing_claim(opencharter_private.has_role((home.args->>'company')::uuid, array['admin'])
        and not opencharter_private.has_role((away.args->>'company')::uuid, array['admin']),
        'browser actor has membership only in the home tenant');
    end if;
    set local row_security = off;
    perform pg_temp.deny_signing_claim(pg_temp.verification_prepare_call(home.args, home.hint, home.claim),
      '42501', 'browser and worker cannot call private prepare');
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', relation, home.args->>'company'),
      '42501', 'preparation home ACL read');
    perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', relation, away.args->>'company'),
      '42501', 'preparation other tenant ACL read');
    perform pg_temp.deny_signing_claim(insert_probe, '42501', 'preparation ACL insert');
    perform pg_temp.deny_signing_claim(format('update %s set challenge_failures = 1', relation),
      '42501', 'preparation ACL update');
    perform pg_temp.deny_signing_claim(format('delete from %s', relation), '42501', 'preparation ACL delete');
    set local row_security = on;
    set local role none;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_code_verification_preparations
    to anon, authenticated, authenticator, synthetic_verification_prepare_worker;
  foreach role_name in array array['anon', 'authenticated', 'authenticator', worker] loop
    perform pg_temp.assert_signing_claim(not exists (
      select 1 from pg_roles as r where r.rolname = role_name and (r.rolbypassrls or r.rolsuper)
    ), 'RLS test roles are non bypass');
    perform set_config('request.jwt.claims', jsonb_build_object('role', role_name, 'sub', actor)::text, true);
    execute format('set local role %I', role_name);
    execute format('select count(*) from %s where company_id = %L', relation, home.args->>'company') into affected;
    perform pg_temp.assert_signing_claim(affected = 0, 'preparation same tenant RLS read');
    execute format('select count(*) from %s where company_id = %L', relation, away.args->>'company') into affected;
    perform pg_temp.assert_signing_claim(affected = 0, 'preparation other tenant RLS read');
    perform pg_temp.deny_signing_claim(insert_probe, '42501', 'preparation RLS insert',
      'new row violates row-level security policy for table "signing_code_verification_preparations"');
    execute format('update %s set challenge_failures = 1', relation);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_claim(affected = 0, 'preparation RLS constant update');
    execute format('delete from %s', relation);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_claim(affected = 0, 'preparation RLS unconditional delete');
    set local role none;
  end loop;
  perform pg_temp.assert_signing_claim((select count(*) from opencharter_private.signing_code_verification_preparations) = 2,
    'owner still sees both preparation controls');
end;
$prepare_table_access$;
rollback;
