-- The shared preparation measurement path must also pin the sealed original.
begin;
do $sealed_preparation$
declare
  reviewer public.memberships;
  envelope uuid := gen_random_uuid();
  review uuid := gen_random_uuid();
  document uuid := gen_random_uuid();
  document_version uuid := gen_random_uuid();
  source_resource uuid := gen_random_uuid();
  source_version uuid := gen_random_uuid();
  rendition_resource uuid := gen_random_uuid();
  rendition_version uuid := gen_random_uuid();
  upload uuid := gen_random_uuid();
  source_frame bytea := decode('4f43534c02000102030405060708090a0bfbff101112131415161718191a1b1c1d1e1f', 'hex');
  rendition_frame bytea := set_byte(source_frame, 17, 42);
  measured jsonb;
begin
  select m.* into strict reviewer
  from pg_temp.disclosed_signer_target() as t
  join public.memberships as m on (m.company_id, m.id) = ((t.args->>'company')::uuid, t.authority_grant);

  insert into opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version, retention_days)
  values (reviewer.company_id, 'signing', 'sealed', 'disclosure', 1, null),
    (reviewer.company_id, 'signing', 'sealed', 'access-logging', 1, null),
    (reviewer.company_id, 'signing', 'sealed', 'electronic-consent', 1, null),
    (reviewer.company_id, 'signing', 'sealed', 'private-evidence-retention', 1, 90);
  insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode)
  values (reviewer.company_id, envelope, 'signing', 'sealed');
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  values (reviewer.company_id, envelope, review, 1, 'sealed', sha256('fictional sealed review'::bytea),
    jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32)), 'parallel');
  insert into opencharter_private.signing_envelope_documents
    (company_id, envelope_id, review_revision_id, review_revision_number, document_slot, document_id,
      document_version_id, page_count, purpose, mode)
  values (reviewer.company_id, envelope, review, 1, 1, document, document_version, 2, 'signing', 'sealed');
  insert into opencharter_private.signing_reviewed_pdfs
    (company_id, envelope_id, review_revision_id, review_revision_number, document_slot, document_id,
      document_version_id, purpose, mode, artifact_purpose, resource_id, ciphertext_version_id,
      key_version, sealed_upload_id, frame, frame_sha256)
  values (reviewer.company_id, envelope, review, 1, 1, document, document_version, 'signing', 'sealed',
      'document', source_resource, source_version, null, upload, source_frame, sha256(source_frame)),
    (reviewer.company_id, envelope, review, 1, 1, document, document_version, 'signing', 'sealed',
      'normalized-pdf', rendition_resource, rendition_version, null, null, rendition_frame, sha256(rendition_frame));
  update opencharter_private.signing_envelopes set
    state = 'reviewed', current_review_revision_id = review, current_review_revision_number = 1
  where (company_id, id) = (reviewer.company_id, envelope);
  insert into opencharter_private.signing_review_terms
    (company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode,
      reviewer_id, reviewer_membership_id, reviewer_membership_updated_at,
      expires_at, disclosure_version, access_logging_version, electronic_consent_version,
      private_evidence_retention_version, assembler_id, assembler_membership_id, assembler_membership_updated_at)
  values (reviewer.company_id, envelope, review, 1, 'signing', 'sealed',
    reviewer.user_id, reviewer.id, reviewer.updated_at, clock_timestamp() + interval '1 hour',
    1, 1, 1, 1, reviewer.user_id, reviewer.id, reviewer.updated_at);

  measured := opencharter_private.measure_signing_document_preparation(reviewer.company_id, envelope, review);
  if measured is distinct from jsonb_build_array(
    jsonb_build_object('documentSlot', 1, 'documentId', document, 'documentVersionId', document_version,
      'pageCount', 2, 'artifactPurpose', 'document', 'resourceId', source_resource,
      'ciphertextVersionId', source_version, 'frameBytes', octet_length(source_frame),
      'frameSha256', encode(sha256(source_frame), 'hex'), 'keyVersion', null, 'sealedUploadId', upload),
    jsonb_build_object('documentSlot', 1, 'documentId', document, 'documentVersionId', document_version,
      'pageCount', 2, 'artifactPurpose', 'normalized-pdf', 'resourceId', rendition_resource,
      'ciphertextVersionId', rendition_version, 'frameBytes', octet_length(rendition_frame),
      'frameSha256', encode(sha256(rendition_frame), 'hex'), 'keyVersion', null, 'sealedUploadId', null)
  ) then
    raise exception 'Sealed preparation did not bind the exact keyless original and upload to its measurements';
  end if;
end;
$sealed_preparation$;
rollback;
