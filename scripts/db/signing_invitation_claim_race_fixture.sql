-- Each race participant creates its own synthetic tenant and T124 intent.
create function pg_temp.signing_claim_race_intent(p_company_id uuid, p_separate_authorizer boolean default false)
returns uuid language plpgsql as $$
declare
  actor uuid := gen_random_uuid();
  decision_actor uuid := actor;
  authority public.memberships;
  authorizer public.memberships;
  envelope uuid := gen_random_uuid();
  review uuid := gen_random_uuid();
  decision uuid := gen_random_uuid();
  intent uuid;
  commitment bytea := decode(repeat('ac', 32), 'hex');
  wrapper jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', clock_timestamp(), false);
  insert into public.companies (id, name) values (p_company_id, 'Fictional Invitation Race Company');
  insert into public.memberships (company_id, user_id, role) values (p_company_id, actor, 'admin')
  returning * into authority;

  authorizer := authority;
  if p_separate_authorizer then
    decision_actor := gen_random_uuid();
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (decision_actor, decision_actor::text || '@example.test', clock_timestamp(), false);
    insert into public.memberships (company_id, user_id, role)
    values (p_company_id, decision_actor, 'admin') returning * into authorizer;
  end if;

  insert into public.company_keys (company_id, wrapped_key, created_by)
  values (p_company_id, wrapper || '{"masterKeyVersion":1}'::jsonb, actor);

  insert into opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version)
  values (p_company_id, 'secure-send', 'standard', 'disclosure', 1),
    (p_company_id, 'secure-send', 'standard', 'access-logging', 1);
  insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values (p_company_id, envelope, 'secure-send', 'standard', 1, wrapper);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, recipient_routing)
  values (p_company_id, envelope, review, 1, 'standard', commitment, 'parallel');
  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
      contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
  values (p_company_id, envelope, review, 1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    'secure-send', 'standard', 'viewer', 'parallel', wrapper);
  update opencharter_private.signing_envelopes
  set state = 'reviewed', current_review_revision_id = review, current_review_revision_number = 1
  where (company_id, id) = (p_company_id, envelope);

  insert into opencharter_private.signing_review_terms
    (company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode,
      reviewer_id, reviewer_membership_id, reviewer_membership_updated_at, expires_at,
      disclosure_version, access_logging_version)
  values (p_company_id, envelope, review, 1, 'secure-send', 'standard', actor, authority.id,
    authority.updated_at, clock_timestamp() + interval '1 hour', 1, 1);
  insert into opencharter_private.signing_delivery_decisions
    (company_id, envelope_id, review_revision_id, review_revision_number, purpose, mode, review_commitment,
      administrator_id, administrator_membership_id, administrator_membership_updated_at, action, operation_id, evidence_id)
  values (p_company_id, envelope, review, 1, 'secure-send', 'standard', commitment, decision_actor, authorizer.id,
    authorizer.updated_at, 'approve_share', decision, gen_random_uuid());

  select i.operation_id into strict intent from opencharter_private.signing_invitation_intents as i
  where (i.company_id, i.envelope_id, i.review_revision_id, i.decision_operation_id) =
    (p_company_id, envelope, review, decision);
  return intent;
end;
$$;
