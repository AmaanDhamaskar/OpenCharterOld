-- Only the disposable runner loads these helpers. T199 committed the target
-- sessions and verified the real cookies, commands and T10 histories.
create function pg_temp.prepare_guest_notice(args jsonb, operation uuid, response_deadline bigint)
returns jsonb language sql volatile as $$
  select opencharter_private.prepare_verified_signing_guest_notice(
    (args->>'company')::uuid, args->>'origin', (args->>'proofKeyGeneration')::bigint, (args->>'flow')::uuid,
    (args->>'credentialKeyVersion')::bigint, (args->>'principal')::uuid, args->>'purpose',
    (args->>'session')::uuid, (args->>'authority')::bigint, response_deadline, operation);
$$;

create function pg_temp.finish_guest_notice(args jsonb, operation uuid, response_deadline bigint, verdict jsonb)
returns jsonb language sql volatile as $$
  select opencharter_private.finish_verified_signing_guest_notice(
    (args->>'company')::uuid, args->>'origin', (args->>'proofKeyGeneration')::bigint, (args->>'flow')::uuid,
    (args->>'credentialKeyVersion')::bigint, (args->>'principal')::uuid, args->>'purpose',
    (args->>'session')::uuid, (args->>'authority')::bigint, response_deadline, operation, verdict);
$$;

create function pg_temp.notice_verifier(operation uuid, label text)
returns text language sql immutable as $$
  select translate(encode(sha256(convert_to(operation::text || label, 'UTF8')), 'base64'), '+/=', '-_');
$$;

-- Synthetic attestation from the qualified fixture owner. T229's unit suite
-- checks the actual keyed binding and wrong-command verification.
create function pg_temp.guest_notice_verdict(prepared jsonb)
returns jsonb language sql immutable as $$
  select (prepared->'proofCheck') || jsonb_build_object(
    'verified', true, 'review', scope - 'journal',
    'progress', jsonb_build_object('scope', scope - 'journal', 'journal', scope->'journal', 'eligible', true,
      'stage', case scope->>'purpose' when 'sign' then 'individual-signing' else 'viewer-only' end),
    'verifiers', jsonb_build_object(
      'binding', pg_temp.notice_verifier(operation, 'binding'),
      'documents', jsonb_build_array(
        jsonb_build_object('preview', pg_temp.notice_verifier(operation, 'preview1'), 'download', null),
        jsonb_build_object('preview', pg_temp.notice_verifier(operation, 'preview2'),
          'download', pg_temp.notice_verifier(operation, 'download2'))),
      'consent', case scope->>'purpose' when 'sign' then pg_temp.notice_verifier(operation, 'consent') end))
  from (select prepared->'noticeScope' as scope, (prepared #>> '{proofCheck,operationId}')::uuid as operation) as p;
$$;

create function pg_temp.assert_guest_notice_denied(
  args jsonb, operation uuid, response_deadline bigint, verdict jsonb default null
)
returns void language plpgsql as $$
declare
  detail text;
  hint text;
begin
  if verdict is null then
    perform pg_temp.prepare_guest_notice(args, operation, response_deadline);
  else
    perform pg_temp.finish_guest_notice(args, operation, response_deadline, verdict);
  end if;
  raise exception 'An isolated guest notice denial succeeded';
exception when insufficient_privilege then
  get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
  if (sqlerrm, detail, hint) is distinct from ('Signing guest notice unavailable', '', '') then
    raise exception 'The guest notice did not use fixed diagnostics';
  end if;
end;
$$;

create function pg_temp.seed_guest_notice_documents()
returns void language sql volatile as $$
  with docs as (
    insert into opencharter_private.signing_envelope_documents
      (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
        document_slot, page_count, purpose, mode)
    select r.company_id, r.envelope_id, r.id, r.revision_number, gen_random_uuid(), gen_random_uuid(),
      slot, 1, e.purpose, r.mode
    from opencharter_private.signing_envelope_reviews as r
    join opencharter_private.signing_envelopes as e on (r.company_id, r.envelope_id) = (e.company_id, e.id)
    join public.companies as c on c.id = r.company_id
    cross join (values (2), (4), (5)) as slots(slot)
    where c.name in ('Fictional verify worker signer retry', 'Fictional verify worker viewer success')
    returning *
  )
  insert into opencharter_private.signing_envelope_document_grants
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, document_id,
      document_version_id, mode, access)
  select d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, a.assignment_id, d.document_id,
    d.document_version_id, d.mode, case d.document_slot when 2 then 'preview-only' else 'preview-and-download' end
  from docs as d
  join opencharter_private.signing_envelope_recipients as a
    using (company_id, envelope_id, review_revision_id, review_revision_number)
  where d.document_slot in (2, 5);
$$;

create function pg_temp.check_guest_notice_denials(fixture text, crossed_fixture text, deadline bigint)
returns void language plpgsql volatile as $$
declare
  target record;
  other record;
  op uuid := gen_random_uuid();
  prepared jsonb;
  verdict jsonb;
  crossed jsonb;
  selected opencharter_private.signing_verified_guest_flows;
  changed jsonb;
  before_lookup jsonb;
begin
  select * into strict target from pg_temp.guest_logout_target(fixture);
  select * into strict other from pg_temp.guest_logout_target(crossed_fixture);
  before_lookup := signing_verify_fixture.session_snapshot((target.args->>'company')::uuid, target.verify_operation);
  perform pg_temp.assert_guest_notice_denied(target.args, target.verify_operation, deadline);
  perform pg_temp.assert_guest_notice_denied(target.args || jsonb_build_object('session', other.args->'session'), op, deadline);
  perform pg_temp.assert_guest_notice_denied(target.args || jsonb_build_object('principal', gen_random_uuid()), op, deadline);
  select * into strict selected from opencharter_private.signing_verified_guest_flows
  where (company_id, flow_id) = ((target.args->>'company')::uuid, (target.args->>'flow')::uuid);
  begin
    with extra as (
      insert into opencharter_private.signing_envelope_documents
        (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id,
          document_slot, page_count, purpose, mode)
      select d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number,
        gen_random_uuid(), gen_random_uuid(), slot, 1, d.purpose, d.mode
      from opencharter_private.signing_envelope_documents as d cross join generate_series(6, 12) as slots(slot)
      where (d.company_id, d.envelope_id, d.review_revision_id, d.document_slot) =
        (selected.company_id, selected.envelope_id, selected.review_revision_id, 2)
      returning *
    )
    insert into opencharter_private.signing_envelope_document_grants
      (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, document_id,
        document_version_id, mode, access)
    select d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, selected.assignment_id,
      d.document_id, d.document_version_id, d.mode, 'preview-only' from extra as d;
    if not found then
      raise exception 'The isolated notice document limit fixture was not populated';
    end if;
    perform pg_temp.assert_guest_notice_denied(target.args, op, deadline);
    raise exception 'Roll back the oversized grant set' using errcode = 'OC224';
  exception when sqlstate 'OC224' then
    null;
  end;
  prepared := pg_temp.prepare_guest_notice(target.args, op, deadline);
  verdict := pg_temp.guest_notice_verdict(prepared);
  crossed := pg_temp.guest_notice_verdict(pg_temp.prepare_guest_notice(other.args, gen_random_uuid(), deadline));

  if jsonb_array_length(prepared #> '{noticeScope,documents}') <> 2
    or prepared #>> '{noticeScope,documents,0,access}' <> 'preview-only'
    or prepared #>> '{noticeScope,documents,1,access}' <> 'preview-and-download'
  then
    raise exception 'The isolated notice grants differed from the ordered assignment';
  end if;

  perform pg_temp.assert_guest_notice_denied(target.args, op, deadline, crossed);
  perform pg_temp.assert_guest_notice_denied(target.args, gen_random_uuid(), deadline, verdict);
  perform pg_temp.assert_guest_notice_denied(target.args, op, deadline + 1, verdict);
  perform pg_temp.assert_guest_notice_denied(target.args || jsonb_build_object('authority', (target.args->>'authority')::bigint - 1),
    op, deadline, verdict);
  perform pg_temp.assert_guest_notice_denied(target.args || jsonb_build_object('session', other.args->'session'),
    op, deadline, verdict);

  for changed in select v from (values
    (jsonb_set(verdict, '{verified}', 'false')),
    (jsonb_set(verdict, '{backendPid}', to_jsonb(pg_backend_pid() + 1))),
    (jsonb_set(verdict, '{xid}', to_jsonb('0'::text))),
    (jsonb_set(verdict, '{loginRole}', to_jsonb('authenticated'::text))),
    (jsonb_set(verdict, '{executionRole}', to_jsonb('authenticated'::text))),
    (jsonb_set(verdict, '{review,reviewRevisionNumber}', '2')),
    (jsonb_set(verdict, '{review,reviewRevisionId}', to_jsonb(gen_random_uuid()))),
    (jsonb_set(verdict, '{review,commitment}', to_jsonb(repeat('0', 64)))),
    (jsonb_set(verdict, '{review,policies,disclosure}', '2')),
    (jsonb_set(verdict, '{progress,eligible}', 'false')),
    (jsonb_set(verdict, '{progress,scope,assignmentId}', to_jsonb(gen_random_uuid()))),
    (jsonb_set(verdict, '{progress,journal,count}', '0')),
    (jsonb_set(verdict, '{progress,journal,head}', to_jsonb(repeat('0', 64)))),
    (jsonb_set(verdict, '{verifiers,binding}', to_jsonb('bad'::text))),
    (jsonb_set(verdict, '{verifiers,binding}', verdict #> '{verifiers,documents,0,preview}')),
    (jsonb_set(verdict, '{verifiers,binding}', prepared #> '{durable,tabVerifier}')),
    (jsonb_set(verdict, '{verifiers,consent}', case target.args->>'purpose'
      when 'view' then to_jsonb(pg_temp.notice_verifier(op, 'viewer-consent')) else 'null'::jsonb end)),
    (jsonb_set(verdict, '{verifiers,documents,0,download}', to_jsonb(pg_temp.notice_verifier(op, 'forbidden-download')))),
    (jsonb_set(verdict, '{verifiers,documents,1,download}', 'null')),
    (jsonb_set(verdict, '{verifiers,documents}', '[]')),
    (verdict || '{"extra":true}')
  ) as denials(v) loop
    perform pg_temp.assert_guest_notice_denied(target.args, op, deadline, changed);
  end loop;

  begin
    perform opencharter_private.append_signing_event(
      (target.args->>'company')::uuid, (prepared #>> '{noticeScope,envelopeId}')::uuid,
      (prepared #>> '{noticeScope,reviewRevisionId}')::uuid, 'failed', 'recipient',
      (prepared #>> '{noticeScope,assignmentId}')::uuid, decode(repeat('11', 32), 'hex'), gen_random_uuid());
    perform pg_temp.assert_guest_notice_denied(target.args, op, deadline, verdict);
    raise exception 'Roll back the alternate checkpoint' using errcode = 'OC224';
  exception when sqlstate 'OC224' then
    null;
  end;
  begin
    update opencharter_private.signing_guest_sessions set revoked_at = clock_timestamp()
    where (company_id, id) = ((target.args->>'company')::uuid, (target.args->>'session')::uuid);
    if not found then
      raise exception 'The isolated notice revocation did not affect the intended session';
    end if;
    perform pg_temp.assert_guest_notice_denied(target.args, op, deadline, verdict);
    raise exception 'Roll back the revocation probe' using errcode = 'OC224';
  exception when sqlstate 'OC224' then
    null;
  end;

  if exists (select 1 from opencharter_private.signing_guest_notice_audits)
    or signing_verify_fixture.session_snapshot((target.args->>'company')::uuid, target.verify_operation)
      - 4 is distinct from before_lookup - 4
  then
    raise exception 'A rejected notice changed durable verification or journal data';
  end if;
end;
$$;

create function pg_temp.record_guest_notice(args jsonb, operation uuid, deadline bigint, prepared jsonb)
returns void language plpgsql volatile as $$
declare
  verdict jsonb := pg_temp.guest_notice_verdict(prepared);
  result jsonb;
begin
  result := pg_temp.finish_guest_notice(args, operation, deadline, verdict);
  if result is distinct from '{"status":"recorded"}'::jsonb then
    raise exception 'The tentative guest notice reply was not bounded';
  end if;
  perform pg_temp.assert_guest_notice_denied(args, operation, deadline, verdict);
end;
$$;

create function pg_temp.assert_guest_notice_committed(
  args jsonb, verify_operation uuid, operation uuid, before_lookup jsonb, verdict jsonb
)
returns void language plpgsql volatile as $$
declare
  audit opencharter_private.signing_guest_notice_audits;
  scope jsonb := verdict->'review';
begin
  select a.* into strict audit
  from opencharter_private.signing_guest_notice_audits as a
  where (a.company_id, a.flow_id, a.session_id, a.operation_id) =
    ((args->>'company')::uuid, (args->>'flow')::uuid, (args->>'session')::uuid, operation);

  if (audit.envelope_id, audit.review_revision_id, audit.review_revision_number, audit.assignment_id, audit.service_principal_id,
      audit.login_role, audit.execution_role, audit.backend_pid, audit.transaction_id, audit.purpose, audit.mode,
      encode(audit.review_commitment, 'hex'), audit.journal_count, encode(audit.journal_head, 'hex'), audit.verifiers)
    is distinct from ((scope->>'envelopeId')::uuid, (scope->>'reviewRevisionId')::uuid,
      (scope->>'reviewRevisionNumber')::integer, (scope->>'assignmentId')::uuid, (args->>'principal')::uuid,
      session_user, current_user, (verdict->>'backendPid')::int, (verdict->>'xid')::xid8,
      args->>'purpose', scope->>'mode', scope->>'commitment', (verdict #>> '{progress,journal,count}')::int,
      verdict #>> '{progress,journal,head}', verdict->'verifiers')
    or (audit.disclosure_version, audit.access_logging_version, audit.consent_version, audit.retention_version, audit.retention_days,
      audit.review_expires_at, audit.checked_at, audit.workload_expires_at_ms, audit.response_expires_at_ms)
    is distinct from ((scope #>> '{policies,disclosure}')::int, (scope #>> '{policies,accessLogging}')::int,
      (scope #>> '{policies,consent}')::int, (scope #>> '{policies,retention}')::int, (scope #>> '{policies,retentionDays}')::int,
      (scope->>'expiresAt')::timestamptz, (verdict->>'checkedAt')::timestamptz,
      (args->>'authority')::bigint, (verdict->>'responseExpiresAt')::bigint)
    or audit.transaction_id = pg_current_xact_id()
    or signing_verify_fixture.session_snapshot((args->>'company')::uuid, verify_operation) is distinct from before_lookup
  then
    raise exception 'The notice audit changed its correlation, scope or original verification';
  end if;
  perform pg_temp.assert_guest_notice_denied(args, operation, audit.response_expires_at_ms, verdict);
  perform pg_temp.assert_guest_notice_denied(args, gen_random_uuid(), audit.response_expires_at_ms);
end;
$$;

-- Run inside the separate fixture transaction after both real audit commits.
create function pg_temp.assert_guest_notice_rls()
returns void language plpgsql volatile as $$
declare
  browser record;
  role_name name;
  target uuid;
  affected bigint;
  relation constant regclass := 'opencharter_private.signing_guest_notice_audits';
begin
  if (select count(distinct company_id) from opencharter_private.signing_guest_notice_audits) <> 2 then
    raise exception 'Owner controls require populated notices in both tenants';
  end if;
  create role oc_guest_notice_worker nologin noinherit;
  grant usage on schema opencharter_private to anon, authenticated, authenticator, service_role, oc_guest_notice_worker;

  foreach role_name in array array['anon', 'authenticated', 'authenticator', 'service_role', 'oc_guest_notice_worker']::name[] loop
    execute format('set local role %I', role_name);
    begin
      perform 1 from opencharter_private.signing_guest_notice_audits;
      raise exception 'An API or unqualified worker role read a notice without a grant';
    exception when insufficient_privilege then
      null;
    end;
    begin
      perform opencharter_private.prepare_verified_signing_guest_notice(null, null, null, null, null, null, null,
        null, null, null, null);
      raise exception 'An API or unqualified worker role could call notice prepare';
    exception when insufficient_privilege then
      if sqlerrm <> 'permission denied for function prepare_verified_signing_guest_notice' then
        raise;
      end if;
    end;
    reset role;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_guest_notice_audits
    to anon, authenticated, authenticator, oc_guest_notice_worker;

  -- Exercise RLS independently of missing ACLs, including an authenticated
  -- administrator of each populated tenant and an unqualified workload.
  for browser in
    select distinct m.company_id, m.user_id
    from public.memberships as m join opencharter_private.signing_guest_notice_audits as a using (company_id)
    where m.role = 'admin'
  loop
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', browser.user_id, 'role', 'authenticated')::text, true);
    foreach role_name in array array['anon', 'authenticated', 'authenticator', 'oc_guest_notice_worker']::name[] loop
      if (select rolbypassrls or rolsuper from pg_roles where rolname = role_name)
        or not has_table_privilege(role_name, relation, 'SELECT')
        or not has_table_privilege(role_name, relation, 'INSERT')
        or not has_table_privilege(role_name, relation, 'UPDATE')
        or not has_table_privilege(role_name, relation, 'DELETE')
      then
        raise exception 'Unexpected role profile in the isolated notice RLS probe';
      end if;
      for target in select distinct company_id from opencharter_private.signing_guest_notice_audits loop
        execute format('set local role %I', role_name);
        if exists (select 1 from opencharter_private.signing_guest_notice_audits where company_id = target) then
          raise exception 'A non-bypass role read a protected notice';
        end if;
        begin
          insert into opencharter_private.signing_guest_notice_audits (company_id) values (target);
          raise exception 'A non-bypass role inserted a protected notice';
        exception when insufficient_privilege then
          if sqlerrm <> 'new row violates row-level security policy for table "signing_guest_notice_audits"' then
            raise;
          end if;
        end;
        update opencharter_private.signing_guest_notice_audits set purpose = 'view';
        get diagnostics affected = row_count;
        if affected <> 0 then
          raise exception 'A non-bypass role changed a protected notice';
        end if;
        delete from opencharter_private.signing_guest_notice_audits;
        get diagnostics affected = row_count;
        if affected <> 0 then
          raise exception 'A non-bypass role removed a protected notice';
        end if;
        reset role;
      end loop;
    end loop;
  end loop;

  if (select count(*) from opencharter_private.signing_guest_notice_audits) <> 2 then
    raise exception 'Owner controls changed after the isolated RLS probe';
  end if;
end;
$$;
