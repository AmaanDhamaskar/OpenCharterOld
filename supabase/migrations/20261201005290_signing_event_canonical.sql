-- Encode typed signing events using the closed version 1 format in decision 0030.
create function opencharter_private.canonical_signing_event_bytes(
  p_version integer,
  p_company_id uuid,
  p_envelope_id uuid,
  p_review_revision_id uuid,
  p_sequence integer,
  p_occurred_at timestamptz,
  p_event_type text,
  p_principal_kind text,
  p_principal_id uuid,
  p_source_commitment bytea,
  p_evidence_id uuid,
  p_previous_digest bytea
)
returns bytea
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  utc_instant timestamp without time zone;
begin
  if p_version is distinct from 1
    or p_company_id is null or p_envelope_id is null or p_review_revision_id is null
    or p_sequence is null or p_sequence < 1
    or p_occurred_at is null
    or p_event_type is null or p_principal_kind is null
    or p_principal_id is null or p_evidence_id is null
    or octet_length(p_source_commitment) is distinct from 32
    or octet_length(p_previous_digest) is distinct from 32
  then
    raise exception 'Invalid signing event' using errcode = '22023';
  end if;

  -- Bound text before comparing it using the exact ASCII vocabulary.
  if octet_length(p_event_type) > 19 or octet_length(p_principal_kind) > 9 then
    raise exception 'Invalid signing event' using errcode = '22023';
  end if;
  if p_event_type collate pg_catalog."C" not in (
    'send_authorized', 'sent', 'delivery_accepted', 'delivered',
    'delivery_failed', 'delivery_unknown', 'verified', 'viewed', 'downloaded',
    'consented', 'signed', 'candidate_viewed', 'candidate_confirmed', 'seal_authorized',
    'seal_issued', 'completed', 'exported', 'permission_changed', 'revoked', 'expired',
    'cancelled', 'failed'
  ) or p_principal_kind collate pg_catalog."C" not in ('member', 'recipient', 'service') then
    raise exception 'Invalid signing event' using errcode = '22023';
  end if;

  utc_instant := p_occurred_at at time zone 'UTC';
  if utc_instant < timestamp '0001-01-01 00:00:00'
    or utc_instant >= timestamp '10000-01-01 00:00:00'
    or utc_instant <> date_trunc('milliseconds', utc_instant)
  then
    raise exception 'Invalid signing event' using errcode = '22023';
  end if;

  return convert_to(format(
    '{"version":1,"companyId":"%s","envelopeId":"%s","reviewRevisionId":"%s",'
    || '"sequence":%s,"occurredAt":"%s","type":"%s","principalKind":"%s",'
    || '"principalId":"%s","sourceCommitment":"%s","evidenceId":"%s","previousDigest":"%s"}',
    p_company_id, p_envelope_id, p_review_revision_id, p_sequence,
    to_char(utc_instant, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    p_event_type, p_principal_kind, p_principal_id, encode(p_source_commitment, 'hex'),
    p_evidence_id, encode(p_previous_digest, 'hex')
  ), 'UTF8');
end;
$$;

create function opencharter_private.signing_event_digest(
  p_version integer,
  p_company_id uuid,
  p_envelope_id uuid,
  p_review_revision_id uuid,
  p_sequence integer,
  p_occurred_at timestamptz,
  p_event_type text,
  p_principal_kind text,
  p_principal_id uuid,
  p_source_commitment bytea,
  p_evidence_id uuid,
  p_previous_digest bytea
)
returns bytea
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select sha256(opencharter_private.canonical_signing_event_bytes(
    p_version, p_company_id, p_envelope_id, p_review_revision_id, p_sequence,
    p_occurred_at, p_event_type, p_principal_kind, p_principal_id, p_source_commitment,
    p_evidence_id, p_previous_digest
  ));
$$;

revoke all on function
  opencharter_private.canonical_signing_event_bytes(
    integer, uuid, uuid, uuid, integer, timestamptz, text, text, uuid, bytea, uuid, bytea
  ),
  opencharter_private.signing_event_digest(
    integer, uuid, uuid, uuid, integer, timestamptz, text, text, uuid, bytea, uuid, bytea
  )
  from public, anon, authenticated, service_role, authenticator;
