-- Use T199's committed T233 signer and viewer notices. The verdict builder
-- models the private SQL adapter; T199 separately exercises real T229 proofs.
create function pg_temp.prepare_document(args jsonb, operation uuid, selection jsonb, deadline bigint)
returns jsonb language sql volatile as $$
  select opencharter_private.prepare_signing_document(
    (args->>'company')::uuid, args->>'origin', (args->>'proofKeyGeneration')::bigint, (args->>'flow')::uuid,
    (args->>'credentialKeyVersion')::bigint, (args->>'principal')::uuid, args->>'purpose',
    (args->>'session')::uuid, (args->>'authority')::bigint, deadline, operation, selection);
$$;

create function pg_temp.finish_document(args jsonb, operation uuid, selection jsonb, deadline bigint, verdict jsonb)
returns jsonb language sql volatile as $$
  select opencharter_private.finish_signing_document_preparation(
    (args->>'company')::uuid, args->>'origin', (args->>'proofKeyGeneration')::bigint, (args->>'flow')::uuid,
    (args->>'credentialKeyVersion')::bigint, (args->>'principal')::uuid, args->>'purpose',
    (args->>'session')::uuid, (args->>'authority')::bigint, deadline, operation, selection, verdict);
$$;

create function pg_temp.document_verdict(prepared jsonb)
returns jsonb language sql immutable as $$
  select prepared->'proofCheck' || jsonb_build_object('verified', true, 'review', prepared->'review',
    'journal', prepared->'journal', 'link', prepared->'link', 'recipient', prepared->'recipient',
    'disclosureOperationId', prepared #>> '{receipt,operationId}', 'stageResult', prepared->'stageResult',
    'eligible', true, 'selection', prepared->'selection');
$$;

create function pg_temp.assert_document_denied(
  args jsonb, operation uuid, selection jsonb, deadline bigint, verdict jsonb default null, finish boolean default false
)
returns void language plpgsql as $$
declare
  detail text;
  hint text;
begin
  if finish then
    perform pg_temp.finish_document(args, operation, selection, deadline, verdict);
  else
    perform pg_temp.prepare_document(args, operation, selection, deadline);
  end if;
  raise exception 'An unauthorized document preparation resolved';
exception when insufficient_privilege then
  get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
  if (sqlerrm, detail, hint) is distinct from ('Signing document preparation unavailable', '', '') then
    raise exception 'Unexpected document preparation diagnostic';
  end if;
end;
$$;

create function pg_temp.check_document_controls()
returns void language plpgsql as $$
declare
  signer jsonb;
  viewer jsonb;
  deadline bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000;
  operation uuid := gen_random_uuid();
  preview constant jsonb := '{"command":"preview","ordinal":1}';
  download constant jsonb := '{"command":"download","ordinal":2}';
  prepared jsonb;
  verdict jsonb;
  changed jsonb;
begin
  select args into strict signer from pg_temp.disclosed_signer_target();
  select args into strict viewer from pg_temp.guest_logout_target('viewer committed notice');

  perform pg_temp.assert_document_denied(signer, operation, preview, deadline, '{}'::jsonb, true);
  perform pg_temp.assert_document_denied(signer, operation, preview, floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  for changed in select v from (values
    ('{"command":"consent","version":1,"accepted":true}'::jsonb), ('{"command":"sign","ordinal":1}'),
    ('{"command":"download","ordinal":1}'), ('{"command":"preview","ordinal":9}'),
    ('{"command":"preview","ordinal":1.0}'), ('{"command":"preview","ordinal":1,"access":"preview-and-download"}')
  ) as invalid(v) loop
    perform pg_temp.assert_document_denied(viewer, operation, changed, deadline);
  end loop;
  perform pg_temp.assert_document_denied(signer || jsonb_build_object('session', viewer->'session'), operation, preview, deadline);
  perform pg_temp.assert_document_denied(viewer || '{"purpose":"sign"}'::jsonb, operation, preview, deadline);

  prepared := pg_temp.prepare_document(signer, operation, preview, deadline);
  verdict := pg_temp.document_verdict(prepared);
  perform pg_temp.assert_document_denied(signer, operation, preview, deadline, null, true);
  perform pg_temp.assert_document_denied(signer, gen_random_uuid(), preview, deadline, verdict, true);
  perform pg_temp.assert_document_denied(signer, operation, download, deadline, verdict, true);
  perform pg_temp.assert_document_denied(signer, operation, preview, deadline + 1, verdict, true);
  perform pg_temp.assert_document_denied(viewer, operation, preview, deadline, verdict, true);
  for changed in select v from (values
    ('{"verified":false}'::jsonb), ('{"eligible":false}'), ('{"stageResult":"viewer-only"}'),
    ('{"link":{"kind":"grant"}}'), ('{"journal":{}}'), ('{"review":{}}'), ('{"recipient":{}}'),
    ('{"selection":{}}'), ('{"xid":"0"}'), ('{"backendPid":1}'), ('{"executionRole":"anon"}'),
    ('{"loginRole":"anon"}'), ('{"checkedAt":"2000-01-01T00:00:00.000000Z"}')
  ) as changed_verdict(v) loop
    perform pg_temp.assert_document_denied(signer, operation, preview, deadline, verdict || changed, true);
  end loop;

  -- Even a legitimate T10 append in the same transaction invalidates a verdict.
  perform opencharter_private.append_signing_event(
    (signer->>'company')::uuid, (prepared #>> '{review,envelopeId}')::uuid,
    (prepared #>> '{review,reviewRevisionId}')::uuid, 'failed', 'recipient',
    (prepared #>> '{recipient,assignmentId}')::uuid, decode(prepared #>> '{review,commitment}', 'hex'), gen_random_uuid());
  perform pg_temp.assert_document_denied(signer, operation, preview, deadline, verdict, true);
end;
$$;

create function pg_temp.check_document_success(args jsonb, selection jsonb, operation uuid, deadline bigint)
returns void language plpgsql as $$
declare
  prepared jsonb;
  receipt jsonb;
  audit opencharter_private.signing_document_preparations;
  positions text[];
  artifacts jsonb;
begin
  prepared := pg_temp.prepare_document(args, operation, selection, deadline);
  receipt := pg_temp.finish_document(args, operation, selection, deadline, pg_temp.document_verdict(prepared));
  select p.* into strict audit from opencharter_private.signing_document_preparations as p
  where (p.company_id, p.operation_id) = ((args->>'company')::uuid, operation);

  select array_agg(a->>'documentSlot' || ':' || (a->>'artifactPurpose') order by ordinality) into positions
  from jsonb_array_elements(receipt->'artifacts') with ordinality as arr(a, ordinality);
  select jsonb_agg(jsonb_build_object(
    'documentSlot', p.document_slot, 'documentId', p.document_id, 'documentVersionId', p.document_version_id,
    'pageCount', d.page_count, 'artifactPurpose', p.artifact_purpose, 'resourceId', p.resource_id,
    'ciphertextVersionId', p.ciphertext_version_id, 'frameBytes', octet_length(p.frame),
    'frameSha256', encode(sha256(p.frame), 'hex'), 'keyVersion', p.key_version, 'sealedUploadId', p.sealed_upload_id
  ) order by p.document_slot, p.artifact_purpose) into artifacts
  from opencharter_private.signing_reviewed_pdfs as p
  join opencharter_private.signing_envelope_documents as d using (company_id, envelope_id, review_revision_id, document_slot)
  where (p.company_id, p.envelope_id, p.review_revision_id) = (audit.company_id, audit.envelope_id, audit.review_revision_id);

  if (receipt->>'status', receipt->>'operationId', receipt->>'preparationId') is distinct from
      ('prepared', operation::text, audit.preparation_id::text)
    or (receipt->'selection', receipt->'journal', receipt->'artifacts') is distinct from
      (prepared->'selection', prepared->'journal', artifacts)
    or positions is distinct from array['1:input-pdf', '1:normalized-pdf', '2:input-pdf',
      '2:normalized-pdf', '3:input-pdf', '3:normalized-pdf']
    or (audit.artifacts, audit.document_version_id, audit.access, audit.rendition_resource_id, audit.rendition_ciphertext_version_id)
      is distinct from (artifacts, (prepared #>> '{selection,document,documentVersionId}')::uuid,
        prepared #>> '{selection,document,access}', (prepared #>> '{selection,rendition,resourceId}')::uuid,
        (prepared #>> '{selection,rendition,ciphertextVersionId}')::uuid)
    or (args->>'purpose' = 'view' and (audit.ordinal, audit.document_slot, audit.access, prepared->>'stageResult')
      is distinct from (2, 3::smallint, 'preview-and-download', 'viewer-only'))
    or (args->>'purpose' = 'sign' and (audit.ordinal, audit.document_slot, audit.access, prepared->>'stageResult')
      is distinct from (1, 1::smallint, 'preview-only', 'individual-signing'))
    or (select count(*) from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id) = (audit.company_id, audit.envelope_id)) <> audit.journal_count
  then
    raise exception 'Document preparation did not preserve exact selected scope and independent measurements';
  end if;
end;
$$;
