-- Apply after T129, in table creation order. ALTER TABLE takes ACCESS EXCLUSIVE
-- locks through commit. Schedule the migration with Signing and consent traffic idle.
alter table opencharter_private.signing_envelopes force row level security;
alter table opencharter_private.signing_envelope_reviews force row level security;
alter table opencharter_private.signing_envelope_recipients force row level security;
alter table opencharter_private.signing_envelope_documents force row level security;
alter table opencharter_private.signing_envelope_document_grants force row level security;
alter table opencharter_private.signing_envelope_fields force row level security;
alter table opencharter_private.signing_events force row level security;
alter table opencharter_private.signing_guest_invitations force row level security;
alter table opencharter_private.signing_guest_challenges force row level security;
alter table opencharter_private.signing_guest_sessions force row level security;
alter table opencharter_private.signing_guest_limits force row level security;
alter table opencharter_private.signing_address_evidence force row level security;
alter table opencharter_private.signing_director_contact_revisions force row level security;
alter table opencharter_private.governance_consent_approval_revisions force row level security;
alter table opencharter_private.governance_consent_requirements force row level security;
alter table opencharter_private.governance_consent_sources force row level security;
alter table opencharter_private.governance_consent_review_links force row level security;
alter table opencharter_private.signing_reviewed_pdfs force row level security;
alter table opencharter_private.signing_review_policy_versions force row level security;
alter table opencharter_private.signing_review_terms force row level security;
alter table opencharter_private.signing_delivery_decisions force row level security;
