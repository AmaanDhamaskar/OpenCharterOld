-- Use the real committed audits produced by the T199 credential fixture.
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
  if prepared is null then
    raise exception 'The signer could not prepare an exact preview';
  end if;
  perform pg_temp.assert_document_denied(signer, operation, preview, deadline, null, true);
end;
$$;

create function pg_temp.check_committed_document(args jsonb)
returns void language plpgsql as $$
declare
  audit opencharter_private.signing_document_preparations;
  positions text[];
  artifacts jsonb;
begin
  select p.* into strict audit from opencharter_private.signing_document_preparations as p
  where (p.company_id, p.flow_id, p.session_id) =
    ((args->>'company')::uuid, (args->>'flow')::uuid, (args->>'session')::uuid);

  select array_agg(a->>'documentSlot' || ':' || (a->>'artifactPurpose') order by ordinality) into positions
  from jsonb_array_elements(audit.artifacts) with ordinality as arr(a, ordinality);
  select jsonb_agg(jsonb_build_object(
    'documentSlot', p.document_slot, 'documentId', p.document_id, 'documentVersionId', p.document_version_id,
    'pageCount', d.page_count, 'artifactPurpose', p.artifact_purpose, 'resourceId', p.resource_id,
    'ciphertextVersionId', p.ciphertext_version_id, 'frameBytes', octet_length(p.frame),
    'frameSha256', encode(sha256(p.frame), 'hex'), 'keyVersion', p.key_version, 'sealedUploadId', p.sealed_upload_id
  ) order by p.document_slot, p.artifact_purpose) into artifacts
  from opencharter_private.signing_reviewed_pdfs as p
  join opencharter_private.signing_envelope_documents as d using (company_id, envelope_id, review_revision_id, document_slot)
  where (p.company_id, p.envelope_id, p.review_revision_id) = (audit.company_id, audit.envelope_id, audit.review_revision_id);

  if positions is distinct from array['1:input-pdf', '1:normalized-pdf', '2:input-pdf',
      '2:normalized-pdf', '3:input-pdf', '3:normalized-pdf']
    or audit.artifacts is distinct from artifacts
    or not exists (
      select 1 from jsonb_array_elements(artifacts) as a
      where (a->>'documentSlot', a->>'artifactPurpose', a->>'documentVersionId',
        a->>'resourceId', a->>'ciphertextVersionId')
        = (audit.document_slot::text, 'normalized-pdf', audit.document_version_id::text,
          audit.rendition_resource_id::text, audit.rendition_ciphertext_version_id::text)
    )
    or (args->>'purpose' = 'view' and (audit.command, audit.ordinal, audit.document_slot, audit.access)
      is distinct from ('download', 2, 3::smallint, 'preview-and-download'))
    or (args->>'purpose' = 'sign' and (audit.command, audit.ordinal, audit.document_slot, audit.access)
      is distinct from ('preview', 1, 1::smallint, 'preview-only'))
    or not exists (
      select 1 from opencharter_private.signing_envelopes as e
      where (e.company_id, e.id, e.journal_head_sequence, e.journal_head_digest) =
        (audit.company_id, audit.envelope_id, audit.journal_count, audit.journal_head)
    )
    or exists (
      select 1 from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id) = (audit.company_id, audit.envelope_id)
        and e.event_type in ('viewed', 'downloaded', 'signed')
    )
  then
    raise exception 'Document preparation did not preserve selected scope, independent measurements and journal';
  end if;
end;
$$;
