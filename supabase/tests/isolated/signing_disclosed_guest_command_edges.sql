-- Run only on the disposable signer fixture. Roll back the test clock and
-- the one function setting that binds it. Calls inside T206 keep their clocks.
begin;
create schema signing_disclosed_test;
create function signing_disclosed_test.clock_timestamp()
returns timestamptz
language sql stable
as $clock$
  select pg_catalog.statement_timestamp() + interval '10 seconds';
$clock$;

-- The accepting entry delegates to an invoker body with a pinned search path.
alter function opencharter_private.serial_body_lock_disclosed_signing_guest_command(
  uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, bigint, jsonb
) set search_path = signing_disclosed_test, pg_catalog, pg_temp;

do $deadline$
declare
  signer jsonb;
  preview constant jsonb := '{"command":"preview","ordinal":1}';
  checked_at constant timestamptz := signing_disclosed_test.clock_timestamp();
  deadline constant bigint := floor(extract(epoch from checked_at) * 1000)::bigint;
  projection jsonb;
begin
  select args into strict signer from pg_temp.disclosed_signer_target();
  projection := pg_temp.disclosed_lookup(signer, preview, deadline + 1);
  if (projection #>> '{access,checkedAt}')::timestamptz is distinct from checked_at then
    raise exception 'The disclosed command did not use the pinned check time';
  end if;
  perform pg_temp.assert_disclosed_denied(signer, preview, deadline);
end;
$deadline$;
rollback;

-- Establish that consent is available immediately before the signature and
-- append the synthetic event through the normal journal writer.
begin;
do $sign$
declare
  signer jsonb;
  consent constant jsonb := '{"command":"consent","version":1,"accepted":true}';
  projection jsonb;
begin
  select args into strict signer from pg_temp.disclosed_signer_target();
  projection := pg_temp.disclosed_lookup(signer, consent);
  perform opencharter_private.append_signing_event(
    (projection #>> '{journal,companyId}')::uuid, (projection #>> '{journal,envelopeId}')::uuid,
    (projection #>> '{review,reviewRevisionId}')::uuid, 'signed', 'recipient',
    (projection #>> '{review,assignmentId}')::uuid, decode(projection #>> '{review,commitment}', 'hex'),
    gen_random_uuid());
end;
$sign$;
commit;

do $signed$
declare
  signer jsonb;
  consent constant jsonb := '{"command":"consent","version":1,"accepted":true}';
  preview constant jsonb := '{"command":"preview","ordinal":1}';
  projection jsonb;
begin
  select args into strict signer from pg_temp.disclosed_signer_target();
  projection := pg_temp.disclosed_lookup(signer, preview);
  if not exists (
    select 1 from opencharter_private.signing_events as e
    where (e.company_id, e.envelope_id, e.review_revision_id, e.principal_id) =
      ((projection #>> '{journal,companyId}')::uuid, (projection #>> '{journal,envelopeId}')::uuid,
        (projection #>> '{review,reviewRevisionId}')::uuid, (projection #>> '{review,assignmentId}')::uuid)
      and e.event_type = 'signed' and e.principal_kind = 'recipient'
      and (e.sequence, e.event_digest) =
        ((projection #>> '{journal,count}')::integer, decode(projection #>> '{journal,head}', 'hex'))
  ) then
    raise exception 'The disclosed command did not resolve the committed signature checkpoint';
  end if;
  perform pg_temp.assert_disclosed_denied(signer, consent);
end;
$signed$;
