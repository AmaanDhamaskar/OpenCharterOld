-- Use the independently committed T224 fixtures on disposable PostgreSQL.
create function pg_temp.disclosed_lookup(
  args jsonb, selected jsonb, deadline bigint default floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000
)
returns jsonb language sql volatile as $$
  select opencharter_private.lock_disclosed_signing_guest_command(
    (args->>'company')::uuid, args->>'origin', (args->>'proofKeyGeneration')::bigint, (args->>'flow')::uuid,
    (args->>'credentialKeyVersion')::bigint, (args->>'principal')::uuid, args->>'purpose',
    (args->>'session')::uuid, (args->>'authority')::bigint, deadline, selected);
$$;

create function pg_temp.assert_disclosed_denied(
  args jsonb, selected jsonb, deadline bigint default floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000,
  expected_code text default '42501', expected_message text default 'Signing disclosed guest command unavailable'
)
returns void language plpgsql as $$
declare
  detail text;
  hint text;
begin
  perform pg_temp.disclosed_lookup(args, selected, deadline);
  raise exception 'A disclosed guest command unexpectedly resolved';
exception when others then
  get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
  if (sqlstate, sqlerrm, detail, hint) is distinct from (expected_code, expected_message, '', '') then
    raise exception 'Unexpected disclosed guest command diagnostic';
  end if;
end;
$$;

-- The parallel review now has two independently verified guests. Use the
-- flow that committed the latest consent for the disclosed command races.
create function pg_temp.disclosed_signer_target()
returns table (args jsonb, authority_grant uuid, consent_sequence integer)
language sql stable as $$
  select t.args, t.authority_grant, c.event_sequence
  from pg_temp.guest_logout_target('signer committed notice') as t
  join opencharter_private.signing_electronic_consents as c
    on (c.company_id, c.flow_id) = ((t.args->>'company')::uuid, (t.args->>'flow')::uuid)
  order by c.event_sequence desc
  limit 1;
$$;

create function pg_temp.check_disclosed_controls()
returns void language plpgsql as $$
declare
  signer jsonb;
  viewer jsonb;
  selected jsonb;
  preview constant jsonb := '{"command":"preview","ordinal":1}';
  consent constant jsonb := '{"command":"consent","version":1,"accepted":true}';
  signer_receipt jsonb;
  viewer_receipt jsonb;
  changed jsonb;
begin
  select args into strict signer from pg_temp.disclosed_signer_target();
  select args into strict viewer from pg_temp.guest_logout_target('viewer committed notice');
  signer_receipt := pg_temp.disclosed_lookup(signer, consent)->'receipt';
  viewer_receipt := pg_temp.disclosed_lookup(viewer, preview)->'receipt';
  if signer_receipt is null or viewer_receipt is null
    or signer_receipt->>'operationId' = viewer_receipt->>'operationId'
  then
    raise exception 'Distinct guest notices did not resolve their own receipt';
  end if;

  perform pg_temp.assert_disclosed_denied(viewer, consent);
  for selected in select v from (values
    (null::jsonb), ('null'), ('[]'), ('{}'),
    ('{"command":"open-notice"}'), ('{"command":"logout"}'), ('{"command":"sign"}'),
    ('{"command":"PREVIEW","ordinal":1}'), ('{"command":"preview","ordinal":0}'),
    ('{"command":"preview","ordinal":9}'), ('{"command":"preview","ordinal":"1"}'),
    ('{"command":"preview","ordinal":1.0}'), ('{"command":"preview","ordinal":1,"version":1}'),
    ('{"command":"preview","ordinal":1,"documentVersionId":null}'),
    ('{"command":"consent","version":1}'), ('{"command":"consent","version":1,"accepted":false}'),
    ('{"command":"consent","version":1.0,"accepted":true}'),
    ('{"command":"consent","version":"1","accepted":true}'),
    ('{"command":"consent","version":2,"accepted":true}'),
    ('{"command":"consent","version":1,"accepted":true,"ordinal":1}')
  ) as invalid(v) loop
    perform pg_temp.assert_disclosed_denied(signer, selected);
  end loop;

  for changed in select v from (values
    (jsonb_build_object('company', viewer->'company')),
    (jsonb_build_object('session', viewer->'session')),
    (jsonb_build_object('flow', viewer->'flow')),
    (jsonb_build_object('origin', 'https://another.example.test')),
    (jsonb_build_object('purpose', 'view')),
    (jsonb_build_object('proofKeyGeneration', (signer->>'proofKeyGeneration')::bigint + 1)),
    (jsonb_build_object('credentialKeyVersion', (signer->>'credentialKeyVersion')::bigint + 1)),
    (jsonb_build_object('principal', gen_random_uuid())),
    (jsonb_build_object('authority', (signer->>'authority')::bigint - 1))
  ) as crossed(v) loop
    perform pg_temp.assert_disclosed_denied(signer || changed, preview);
  end loop;

  if pg_temp.disclosed_lookup(viewer, preview)->'receipt' is distinct from viewer_receipt
    or pg_temp.disclosed_lookup(signer, preview)->'receipt' is distinct from signer_receipt
  then
    raise exception 'A rejected command affected a committed disclosure';
  end if;
end;
$$;
