-- Resolve one normalized T230 selection under the existing T206 authority locks.
-- The worker verifies the presented credentials and proofs outside SQL.
create function opencharter_private.lock_disclosed_signing_guest_command(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_session_id uuid, p_workload_expires_at_ms bigint, p_request_expires_at_ms bigint,
  p_selection jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  command text;
  ordinal integer;
  locked jsonb;
  scope jsonb;
  review jsonb;
  grant_entry jsonb;
  selection jsonb;
  receipt opencharter_private.signing_guest_notice_audits;
  envelope uuid;
  revision uuid;
  revision_number integer;
  assignment uuid;
  journal_count integer;
  journal_head bytea;
  review_expires_at timestamptz;
  checked_at timestamptz;
  checked_at_ms bigint;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if p_request_expires_at_ms is null or p_request_expires_at_ms not between 1 and 9007199254740991
    or p_selection is null or octet_length(p_selection::text) > 128
    or jsonb_typeof(p_selection) <> 'object'
  then
    raise check_violation;
  end if;

  command := p_selection->>'command';
  case command collate "C"
    when 'preview', 'download' then
      if p_selection - 'command' - 'ordinal' <> '{}'::jsonb
        or jsonb_typeof(p_selection->'ordinal') is distinct from 'number'
        or (p_selection->>'ordinal') collate "C" !~ '^[1-8]$'
      then
        raise check_violation;
      end if;
      ordinal := (p_selection->>'ordinal')::integer;
    when 'consent' then
      if p_purpose is distinct from 'sign'
        or p_selection is distinct from '{"command":"consent","version":1,"accepted":true}'::jsonb
        or (p_selection->>'version') collate "C" <> '1'
      then
        raise check_violation;
      end if;
    else
      raise check_violation;
  end case;

  -- T206 calls T141 and T77. They acquire the company first, then the
  -- exact membership rows in ID order and recheck their grant versions.
  -- Further statements recheck the approved decision, review, sources,
  -- assignment and live T36 session after waits. Retain locks through commit.
  locked := opencharter_private.lock_verified_signing_guest_session(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, 'open-notice', p_session_id, p_workload_expires_at_ms);
  scope := opencharter_private.read_locked_signing_guest_notice(locked);
  review := scope - 'journal';
  envelope := (scope->>'envelopeId')::uuid;
  revision := (scope->>'reviewRevisionId')::uuid;
  revision_number := (scope->>'reviewRevisionNumber')::integer;
  assignment := (scope->>'assignmentId')::uuid;
  journal_count := (scope #>> '{journal,count}')::integer;
  journal_head := decode(scope #>> '{journal,head}', 'hex');
  review_expires_at := (scope->>'expiresAt')::timestamptz;

  -- Read the immutable disclosure only after T206 has taken all its locks.
  -- The flow and session are independently unique. A crossed pair must
  -- fail even if each selector resolves a row on its own.
  select a.* into strict receipt
  from opencharter_private.signing_guest_notice_audits as a
  where a.company_id = p_company_id and (a.flow_id = p_flow_id or a.session_id = p_session_id);

  if receipt.transaction_id is not distinct from pg_current_xact_id_if_assigned()
    or (receipt.flow_id, receipt.session_id, receipt.envelope_id, receipt.review_revision_id,
      receipt.review_revision_number, receipt.assignment_id, receipt.service_principal_id,
      receipt.login_role, receipt.purpose, receipt.mode, receipt.review_commitment, receipt.review_expires_at,
      receipt.authority_expires_at_ms, receipt.session_expires_at_ms)
    is distinct from (p_flow_id, p_session_id, envelope, revision, revision_number, assignment,
      p_service_principal_id, session_user, p_purpose, scope->>'mode', decode(scope->>'commitment', 'hex'),
      review_expires_at, (locked #>> '{state,authorityExpiresAt}')::bigint,
      (locked #>> '{state,session,expiresAt}')::bigint)
    or (receipt.disclosure_version, receipt.access_logging_version, receipt.consent_version,
      receipt.retention_version, receipt.retention_days)
    is distinct from ((scope #>> '{policies,disclosure}')::integer, (scope #>> '{policies,accessLogging}')::integer,
      (scope #>> '{policies,consent}')::integer, (scope #>> '{policies,retention}')::integer,
      (scope #>> '{policies,retentionDays}')::integer)
    or receipt.journal_count > journal_count
    or not exists (
      select 1 from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id, e.sequence, e.event_digest) =
        (p_company_id, envelope, journal_count, journal_head)
    )
  then
    raise check_violation;
  end if;
  perform opencharter_private.check_signing_guest_notice_verifiers(scope, receipt.verifiers, locked);

  if command = 'consent' then
    if receipt.consent_version is distinct from 1 or exists (
      select 1 from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id, e.review_revision_id, e.event_type, e.principal_kind, e.principal_id) =
        (p_company_id, envelope, revision, 'signed', 'recipient', assignment)
        and e.sequence <= journal_count
    ) then
      raise check_violation;
    end if;
    selection := p_selection || jsonb_build_object('documents', scope->'documents');
  else
    -- T224 orders this array by review slot after filtering to the assignment.
    grant_entry := scope->'documents'->(ordinal - 1);
    if grant_entry is null
      or (command = 'download' and grant_entry->>'access' <> 'preview-and-download')
    then
      raise check_violation;
    end if;

    select p_selection || jsonb_build_object(
      'document', grant_entry || jsonb_build_object('slot', d.document_slot),
      'rendition', jsonb_build_object('artifactPurpose', p.artifact_purpose, 'resourceId', p.resource_id,
        'ciphertextVersionId', p.ciphertext_version_id, 'frameSha256', encode(p.frame_sha256, 'hex'),
        'keyVersion', p.key_version)
    )
    into strict selection
    from opencharter_private.signing_envelope_documents as d
    join opencharter_private.signing_reviewed_pdfs as p
      on (p.company_id, p.envelope_id, p.review_revision_id, p.review_revision_number, p.document_id,
        p.document_version_id, p.document_slot, p.purpose, p.mode) =
        (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.document_id,
          d.document_version_id, d.document_slot, d.purpose, d.mode)
    where (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number,
        d.document_id, d.document_version_id, d.mode) =
      (p_company_id, envelope, revision, revision_number,
        (grant_entry->>'documentId')::uuid, (grant_entry->>'documentVersionId')::uuid, scope->>'mode')
      and p.artifact_purpose = 'normalized-pdf';
  end if;

  -- The original disclosure's response deadline governed its own exchange.
  -- This command retains the same proof lifetime and has its own deadline.
  checked_at := clock_timestamp();
  checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  if checked_at < receipt.recorded_at or checked_at >= review_expires_at
    or checked_at_ms < (locked->>'checkedAt')::bigint
    or checked_at_ms >= least(receipt.authority_expires_at_ms, receipt.session_expires_at_ms, p_request_expires_at_ms)
  then
    raise check_violation;
  end if;

  return jsonb_build_object(
    'locked', locked,
    'access', jsonb_build_object('scope', locked #> '{state,slot,source,challenge,scope}',
      'expiresAt', scope->>'expiresAt',
      'checkedAt', to_char(checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
    'receipt', jsonb_build_object('operationId', receipt.operation_id, 'verifiers', receipt.verifiers),
    'review', review,
    'journal', scope->'journal' || jsonb_build_object('companyId', p_company_id, 'envelopeId', envelope),
    'selection', selection
  );
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing disclosed guest command contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing disclosed guest command requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing disclosed guest command unavailable' using errcode = '42501';
end;
$$;

revoke all on function opencharter_private.lock_disclosed_signing_guest_command(
  uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, bigint, jsonb
) from public, anon, authenticated, service_role, authenticator;
