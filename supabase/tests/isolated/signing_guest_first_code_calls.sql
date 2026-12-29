-- Synthetic worker calls shared by the rollback and two-session cases.
create function pg_temp.first_code_input(p_company uuid, p_verifier text, p_flow uuid)
returns jsonb language sql volatile as $$
  select jsonb_build_object(
    'company', i.company_id, 'envelope', i.envelope_id, 'review', i.review_revision_id,
    'assignment', i.assignment_id, 'purpose', i.purpose, 'attempt', i.attempt_id,
    'expiry', (extract(epoch from i.expires_at) * 1000)::bigint, 'verifier', i.verifier,
    'keyVersion', i.key_version, 'issuance', i.issuance_id, 'flow', s.flow_id, 'origin', s.origin,
    'family', s.family, 'proofKeyGeneration', s.key_generation, 'binding', s.binding_generation,
    'generation', s.command_generation, 'operation', gen_random_uuid(), 'command', gen_random_uuid(),
    'challenge', gen_random_uuid(), 'principal', gen_random_uuid(), 'worker', gen_random_uuid(),
    'custody', gen_random_uuid(), 'custodyExpiry', clock_timestamp() + interval '20 seconds',
    'challengeVerifier', replace(gen_random_uuid()::text, '-', '') || repeat('A', 11)
  )
  from opencharter_private.signing_guest_invitations as i
  join opencharter_private.signing_guest_starts as s on s.company_id = i.company_id and s.flow_id = p_flow
  where (i.company_id, i.verifier) = (p_company, p_verifier);
$$;

create function pg_temp.first_code_prepare(a jsonb, p_bound bigint default 9007199254740991)
returns jsonb language sql volatile as $$
  select to_jsonb(p) from opencharter_private.prepare_signing_guest_first_code(
    (a->>'company')::uuid, coalesce(a->>'scopeCompany', a->>'company')::uuid, (a->>'envelope')::uuid,
    (a->>'review')::uuid, (a->>'assignment')::uuid, a->>'purpose', (a->>'attempt')::uuid,
    (a->>'expiry')::bigint, a->>'verifier', (a->>'keyVersion')::bigint, a->>'origin', a->>'family',
    (a->>'flow')::uuid, (a->>'proofKeyGeneration')::bigint, (a->>'binding')::integer, (a->>'generation')::integer,
    (a->>'operation')::uuid, (a->>'command')::uuid, (a->>'challenge')::uuid, p_bound
  ) as p;
$$;

create function pg_temp.first_code_issue(a jsonb, p jsonb, p_confirmed boolean default true)
returns jsonb language sql volatile as $$
  select to_jsonb(i) from opencharter_private.issue_signing_guest_first_code(
    (a->>'company')::uuid, (a->>'operation')::uuid, (p->>'continuation_id')::uuid,
    p_confirmed, a->>'challengeVerifier', (a->>'principal')::uuid, (a->>'worker')::uuid,
    (a->>'custody')::uuid, (a->>'custodyExpiry')::timestamptz
  ) as i;
$$;

create function pg_temp.first_code_bundle(a jsonb, i jsonb)
returns jsonb language sql volatile as $$
  select jsonb_build_object('current', jsonb_build_object(
    'context', jsonb_build_object(
      'stage', 'code', 'flowId', a->'flow', 'generation', 2, 'issuedAt', i->'issued_at_ms',
      'expiresAt', i->'bundle_expires_at_ms',
      'challenge', jsonb_build_object(
        'scope', jsonb_build_object('companyId', a->'company', 'envelopeId', a->'envelope',
          'reviewRevisionId', a->'review', 'assignmentId', a->'assignment', 'purpose', a->'purpose', 'attemptId', a->'attempt'),
        'invitationId', a->'issuance', 'invitationVerifier', a->'verifier', 'invitationExpiresAt', a->'expiry',
        'challengeId', a->'challenge', 'issuedAt', i->'issued_at_ms', 'expiresAt', i->'challenge_expires_at_ms'
      )
    ),
    'verify', replace(gen_random_uuid()::text, '-', '') || repeat('A', 11),
    'resend', replace(gen_random_uuid()::text, '-', '') || repeat('A', 11),
    'continue', replace(gen_random_uuid()::text, '-', '') || repeat('A', 11),
    'logout', replace(gen_random_uuid()::text, '-', '') || repeat('A', 11)
  ));
$$;

create function pg_temp.first_code_finish(a jsonb, p jsonb, p_bundle jsonb)
returns void language sql volatile as $$
  select opencharter_private.finish_signing_guest_first_code(
    (a->>'company')::uuid, (a->>'operation')::uuid, (p->>'continuation_id')::uuid,
    (a->>'principal')::uuid, (a->>'worker')::uuid, (a->>'custody')::uuid, p_bundle
  );
$$;
