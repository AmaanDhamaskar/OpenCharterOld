-- T179 canonical unassigned guest start frame. The future T88 entry point
-- must authenticate the independent coordinates against its protected context.
create function opencharter_private.create_signing_guest_start_frame(p_frame pg_catalog.bytea)
returns pg_catalog.text
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  fields pg_catalog.text[] collate pg_catalog."C";
  origin_parts pg_catalog.text[] collate pg_catalog."C";
  origin_host pg_catalog.text collate pg_catalog."C";
  origin_port pg_catalog.text collate pg_catalog."C";
  ipv6 pg_catalog.inet;
  rendered_host pg_catalog.text collate pg_catalog."C";
  dotted_tail pg_catalog.text[];
  company_id pg_catalog.uuid;
  flow_id pg_catalog.uuid;
  key_generation pg_catalog.int8;
  started_at_ms pg_catalog.int8;
  expires_at_ms pg_catalog.int8;
  verifiers pg_catalog.text[] collate pg_catalog."C";
begin
  -- 17-byte version, twice (36 + 512 + 6 + 36 + 10) independent and
  -- durable coordinates, two 1-byte generations, four 16-byte times,
  -- 6-byte stage, 36-byte context UUID, five 43-byte verifiers and 23 LF.
  if p_frame is null or pg_catalog.octet_length(p_frame) not between 1 and 1563 then
    raise check_violation;
  end if;

  fields := pg_catalog.string_to_array(pg_catalog.convert_from(p_frame, 'UTF8'), E'\n');
  if pg_catalog.cardinality(fields) <> 24
    or fields[1] <> 'oc-guest-start-v1'
    or fields[2] !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or fields[4] not in ('signer', 'viewer')
    or fields[5] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or fields[6] !~ '^[1-9][0-9]{0,9}$'
    or fields[2:6] <> fields[7:11]
    or fields[12] <> '1'
    or fields[13] !~ '^(0|[1-9][0-9]{0,15})$'
    or fields[14] !~ '^(0|[1-9][0-9]{0,15})$'
    or fields[17] <> 'redeem'
    or fields[18] <> fields[5]
    or fields[19] <> '1'
    or fields[20] <> fields[13]
    or fields[21] <> fields[14]
  then
    raise check_violation;
  end if;

  -- The T155 worker validates the configured WHATWG origin. Here require
  -- its ASCII HTTPS representation with host and canonical optional port.
  if pg_catalog.octet_length(fields[3]) > 512 or fields[3] !~ '^https://[!-~]+$' then
    raise check_violation;
  end if;
  origin_parts := pg_catalog.regexp_match(fields[3],
    '^https://(\[[0-9a-f:]+\]|[^#%/:<>?@\[\]^\|]+)(:([1-9][0-9]{0,4}|0))?$');
  origin_host := origin_parts[1];
  origin_port := origin_parts[3];
  if origin_host is null or origin_host <> pg_catalog.lower(origin_host)
    or pg_catalog.strpos(origin_host, pg_catalog.chr(92)) <> 0
    or origin_port::pg_catalog.int4 = 443 or origin_port::pg_catalog.int4 > 65535
  then
    raise check_violation;
  end if;
  if pg_catalog.left(origin_host, 1) = '[' then
    ipv6 := pg_catalog.substr(origin_host, 2, pg_catalog.length(origin_host) - 2)::pg_catalog.inet;
    if pg_catalog.family(ipv6) <> 6 then
      raise check_violation;
    end if;
    rendered_host := pg_catalog.host(ipv6);
    -- PostgreSQL can render a dotted IPv4 tail where WHATWG uses two hextets.
    dotted_tail := pg_catalog.regexp_match(rendered_host, '^(.*:)([0-9]+)\.([0-9]+)\.([0-9]+)\.([0-9]+)
  elsif origin_host ~ '(^|\.)([0-9]+|0x[0-9a-f]*)\.?$' then
    if origin_host !~ '^(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){3}$' then
      raise check_violation;
    end if;
    perform origin_host::pg_catalog.inet;
  end if;

  company_id := fields[2]::pg_catalog.uuid;
  flow_id := fields[5]::pg_catalog.uuid;
  key_generation := fields[6]::pg_catalog.int8;
  started_at_ms := fields[13]::pg_catalog.int8;
  expires_at_ms := fields[14]::pg_catalog.int8;
  if key_generation > 4294967295
    or started_at_ms > 9007199254740991
    or expires_at_ms > 9007199254740991
    or expires_at_ms - started_at_ms <> 900000
  then
    raise check_violation;
  end if;

  verifiers := array[fields[15], fields[16], fields[22], fields[23], fields[24]];
  if (select pg_catalog.count(distinct proof collate pg_catalog."C")
      from pg_catalog.unnest(verifiers) as v(proof)
      where proof collate pg_catalog."C" ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$') <> 5
  then
    raise check_violation;
  end if;

  perform opencharter_private.create_signing_guest_start(
    company_id, fields[3], fields[4], flow_id, key_generation,
    pg_catalog.jsonb_build_object(
      'binding', pg_catalog.jsonb_build_object(
        'companyId', fields[7], 'origin', fields[8], 'family', fields[9], 'flowId', fields[10],
        'keyGeneration', key_generation, 'bindingGeneration', 1, 'startedAt', started_at_ms,
        'expiresAt', expires_at_ms, 'cookieVerifier', fields[15], 'tabVerifier', fields[16]
      ),
      'current', pg_catalog.jsonb_build_object(
        'context', pg_catalog.jsonb_build_object(
          'stage', fields[17], 'flowId', fields[18], 'generation', 1,
          'issuedAt', started_at_ms, 'expiresAt', expires_at_ms
        ),
        'redeem', fields[22], 'continue', fields[23], 'logout', fields[24]
      )
    )
  );
  return 'created';
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest start contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest start requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing guest start identity already used' using errcode = '23505';
  when sqlstate 'OC156' then
    raise exception 'Signing guest start capacity reached' using errcode = 'OC156';
  when assert_failure or others then
    raise exception 'Invalid signing guest start' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.create_signing_guest_start_frame(pg_catalog.bytea)
  from public, anon, authenticated, service_role, authenticator;
);
    if dotted_tail is not null then
      rendered_host := dotted_tail[1] ||
        pg_catalog.to_hex(256 * dotted_tail[2]::pg_catalog.int4 + dotted_tail[3]::pg_catalog.int4) || ':' ||
        pg_catalog.to_hex(256 * dotted_tail[4]::pg_catalog.int4 + dotted_tail[5]::pg_catalog.int4);
    end if;
    if origin_host <> '[' || rendered_host || ']' then
      raise check_violation;
    end if;
  elsif origin_host ~ '(^|\.)([0-9]+|0x[0-9a-f]*)\.?$' then
    if origin_host !~ '^(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){3}$' then
      raise check_violation;
    end if;
    perform origin_host::pg_catalog.inet;
  end if;

  company_id := fields[2]::pg_catalog.uuid;
  flow_id := fields[5]::pg_catalog.uuid;
  key_generation := fields[6]::pg_catalog.int8;
  started_at_ms := fields[13]::pg_catalog.int8;
  expires_at_ms := fields[14]::pg_catalog.int8;
  if key_generation > 4294967295
    or started_at_ms > 9007199254740991
    or expires_at_ms > 9007199254740991
    or expires_at_ms - started_at_ms <> 900000
  then
    raise check_violation;
  end if;

  verifiers := array[fields[15], fields[16], fields[22], fields[23], fields[24]];
  if (select pg_catalog.count(distinct proof collate pg_catalog."C")
      from pg_catalog.unnest(verifiers) as v(proof)
      where proof collate pg_catalog."C" ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$') <> 5
  then
    raise check_violation;
  end if;

  perform opencharter_private.create_signing_guest_start(
    company_id, fields[3], fields[4], flow_id, key_generation,
    pg_catalog.jsonb_build_object(
      'binding', pg_catalog.jsonb_build_object(
        'companyId', fields[7], 'origin', fields[8], 'family', fields[9], 'flowId', fields[10],
        'keyGeneration', key_generation, 'bindingGeneration', 1, 'startedAt', started_at_ms,
        'expiresAt', expires_at_ms, 'cookieVerifier', fields[15], 'tabVerifier', fields[16]
      ),
      'current', pg_catalog.jsonb_build_object(
        'context', pg_catalog.jsonb_build_object(
          'stage', fields[17], 'flowId', fields[18], 'generation', 1,
          'issuedAt', started_at_ms, 'expiresAt', expires_at_ms
        ),
        'redeem', fields[22], 'continue', fields[23], 'logout', fields[24]
      )
    )
  );
  return 'created';
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest start contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest start requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing guest start identity already used' using errcode = '23505';
  when sqlstate 'OC156' then
    raise exception 'Signing guest start capacity reached' using errcode = 'OC156';
  when assert_failure or others then
    raise exception 'Invalid signing guest start' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.create_signing_guest_start_frame(pg_catalog.bytea)
  from public, anon, authenticated, service_role, authenticator;
