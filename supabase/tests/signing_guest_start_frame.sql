create function pg_temp.t179_frame(fields text[])
returns bytea
language sql
as $$
  select pg_catalog.convert_to(pg_catalog.array_to_string(fields, E'\n'), 'UTF8');
$$;

create function pg_temp.t179_edit(fields text[], first_slot integer, replacement text, second_slot integer default null)
returns bytea
language plpgsql
as $$
begin
  fields[first_slot] := replacement;
  if second_slot is not null then
    fields[second_slot] := replacement;
  end if;
  return pg_temp.t179_frame(fields);
end;
$$;

create function pg_temp.t179_deny(frame bytea, test_case text, expected_state text default '23514',
  expected_message text default 'Invalid signing guest start')
returns void
language plpgsql
as $$
declare
  message text;
  detail text;
  hint text;
  constraint_id text;
  schema_id text;
  table_id text;
  column_id text;
  type_id text;
begin
  perform opencharter_private.create_signing_guest_start_frame(frame);
  raise exception 'Guest start frame unexpectedly succeeded' using errcode = 'OC404';
exception when others then
  get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint,
    constraint_id = constraint_name, schema_id = schema_name, table_id = table_name,
    column_id = column_name, type_id = pg_datatype_name;
  if (sqlstate, message, detail, hint, constraint_id, schema_id, table_id, column_id, type_id)
    is distinct from (expected_state, expected_message, '', '', '', '', '', '', '') then
    raise exception 'Guest start frame denial failed: %', test_case;
  end if;
end;
$$;

do $guest_start_frame$
declare
  home constant uuid := 'd1790000-0000-4000-8000-000000000001';
  flow constant uuid := 'd1790000-0000-4000-8000-000000000002';
  away constant uuid := 'd1790000-0000-4000-8000-000000000004';
  expected_key_generation constant bigint := 4294967295;
  long_origin constant text := 'https://' || repeat(repeat('a', 62) || '.', 7) || repeat('a', 63);
  second_origin constant text := 'https://[::ffff:c000:201]:8443';
  fixture_started bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  fixture_expires bigint := fixture_started + 900000;
  target constant regprocedure := 'opencharter_private.create_signing_guest_start_frame(bytea)'::regprocedure;
  marker record;
  db_role name;
  extra_flow uuid;
  capacity_fields text[];
  live_fields text[];
  second_fields text[];
  -- Shared with the worker codec test. These are deliberately unrelated
  -- verifier markers and carry no associated key or bearer material.
  max_fields constant text[] := array[
    'oc-guest-start-v1', home::text, long_origin, 'viewer', flow::text, '4294967295',
    home::text, long_origin, 'viewer', flow::text, '4294967295', '1', '9007199253840991', '9007199254740991',
    repeat('A', 43), repeat('E', 43), 'redeem', flow::text, '1', '9007199253840991', '9007199254740991',
    repeat('I', 43), repeat('M', 43), repeat('Q', 43)
  ];
begin
  if not exists (select 1 from pg_catalog.pg_proc
    where oid = target and not prosecdef and provolatile = 'v'
      and proconfig = array['search_path=pg_catalog, pg_temp'])
    or exists (select 1 from pg_catalog.pg_proc as p
      cross join lateral pg_catalog.aclexplode(p.proacl) as acl
      where p.oid = target and acl.grantee = 0 and acl.privilege_type = 'EXECUTE')
  then
    raise exception 'Guest start frame requires a restricted invoker';
  end if;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
    if pg_catalog.has_function_privilege(db_role, target, 'EXECUTE') then
      raise exception 'Guest start frame granted application access';
    end if;
  end loop;

  begin
    insert into public.companies (id, name)
    values (home, 'Fictional guest start viewer'), (away, 'Fictional guest start signer');

    live_fields := max_fields;
    live_fields[13] := fixture_started::text;
    live_fields[14] := fixture_expires::text;
    live_fields[20:21] := live_fields[13:14];
    second_fields := live_fields;
    second_fields[2:4] := array[away::text, second_origin, 'signer'];
    second_fields[7:9] := second_fields[2:4];

    if octet_length(pg_temp.t179_frame(max_fields)) <> 1563 then
      raise exception 'Guest start frame vector has an unexpected byte length';
    end if;

    for marker in
      select * from (values
        ('null', null::bytea),
        ('empty', ''::bytea),
        ('maximum future time', pg_temp.t179_frame(max_fields)),
        ('one byte beyond bound', pg_temp.t179_frame(max_fields) || decode('61', 'hex')),
        ('next version', pg_temp.t179_edit(live_fields, 1, 'oc-guest-start-v2')),
        ('crossed company', pg_temp.t179_edit(live_fields, 2, away::text)),
        ('crossed origin', pg_temp.t179_edit(live_fields, 3, second_origin)),
        ('crossed family', pg_temp.t179_edit(live_fields, 4, 'signer')),
        ('crossed flow', pg_temp.t179_edit(live_fields, 5, gen_random_uuid()::text)),
        ('crossed key generation', pg_temp.t179_edit(live_fields, 6, '4294967294')),
        ('uppercase company UUID', pg_temp.t179_edit(live_fields, 2, upper(home::text), 7)),
        ('wrong flow version', pg_temp.t179_edit(live_fields, 5, 'd1790000-0000-1000-8000-000000000002', 10)),
        ('unknown family', pg_temp.t179_edit(live_fields, 4, 'observer', 9)),
        ('out of range key', pg_temp.t179_edit(live_fields, 6, '4294967296', 11)),
        ('zero key', pg_temp.t179_edit(live_fields, 6, '0', 11)),
        ('padded key', pg_temp.t179_edit(live_fields, 6, '01', 11)),
        ('origin too long', pg_temp.t179_edit(live_fields, 3, long_origin || 'a', 8)),
        ('default HTTPS port', pg_temp.t179_edit(live_fields, 3, 'https://start.example.test:443', 8)),
        ('origin credentials', pg_temp.t179_edit(live_fields, 3, 'https://user@start.example.test', 8)),
        ('origin has path', pg_temp.t179_edit(live_fields, 3, 'https://start.example.test/', 8)),
        ('uncanonical IPv4', pg_temp.t179_edit(live_fields, 3, 'https://127.1', 8)),
        ('uncanonical IPv6', pg_temp.t179_edit(live_fields, 3, 'https://[0:0:0:0:0:0:0:1]', 8)),
        ('uncanonical port', pg_temp.t179_edit(live_fields, 3, 'https://start.example.test:08443', 8)),
        ('binding generation', pg_temp.t179_edit(live_fields, 12, '2')),
        ('command generation', pg_temp.t179_edit(live_fields, 19, '2')),
        ('wrong stage', pg_temp.t179_edit(live_fields, 17, 'code')),
        ('crossed stage flow', pg_temp.t179_edit(live_fields, 18, away::text)),
        ('crossed stage time', pg_temp.t179_edit(live_fields, 20, '0')),
        ('out of range time', pg_temp.t179_edit(live_fields, 14, '9007199254740992', 21)),
        ('negative time', pg_temp.t179_edit(live_fields, 13, '-1', 20)),
        ('noncanonical time', pg_temp.t179_edit(live_fields, 13, '0' || live_fields[13], 20)),
        ('invalid lifetime', pg_temp.t179_edit(live_fields, 14, (fixture_expires - 1)::text, 21)),
        ('expired time', pg_temp.t179_frame(
          live_fields[1:12] || array['0', '900000'] || live_fields[15:19]
          || array['0', '900000'] || live_fields[22:24])),
        ('duplicate verifier', pg_temp.t179_edit(live_fields, 22, live_fields[15])),
        ('noncanonical verifier', pg_temp.t179_edit(live_fields, 24, repeat('A', 42) || 'B')),
        ('duplicate field', pg_temp.t179_frame(array_append(live_fields, live_fields[24]))),
        ('missing field', pg_temp.t179_frame(live_fields[1:23])),
        ('trailing delimiter', pg_temp.t179_frame(live_fields) || decode('0a', 'hex')),
        ('trailing data', pg_temp.t179_frame(live_fields) || decode('61', 'hex')),
        ('invalid UTF-8', pg_temp.t179_frame(live_fields) || decode('c0af', 'hex')),
        ('embedded NUL', decode('00', 'hex') || pg_temp.t179_frame(live_fields)),
        ('UTF-8 BOM', decode('efbbbf', 'hex') || pg_temp.t179_frame(live_fields))
      ) as rejected(label, frame)
    loop
      perform pg_temp.t179_deny(marker.frame, marker.label);
      if exists (select 1 from opencharter_private.signing_guest_starts where company_id in (home, away)) then
        raise exception 'Rejected guest start frame left a write';
      end if;
    end loop;

    if opencharter_private.create_signing_guest_start_frame(pg_temp.t179_frame(live_fields)) is distinct from 'created'
      or opencharter_private.create_signing_guest_start_frame(pg_temp.t179_frame(second_fields)) is distinct from 'created'
    then
      raise exception 'Guest start frame did not return its fixed success';
    end if;

    if (select count(*) from opencharter_private.signing_guest_starts where company_id in (home, away)) <> 2
      or exists (
        select 1
        from opencharter_private.signing_guest_starts as s
        join (values (home, long_origin, 'viewer'), (away, second_origin, 'signer')) as e(company, origin, family)
          on e.company = s.company_id
        where (s.flow_id, s.origin, s.family, s.key_generation, s.binding_generation,
          s.command_generation, s.started_at_ms, s.expires_at_ms, s.cookie_verifier, s.tab_verifier,
          s.redeem_verifier, s.continue_verifier, s.logout_verifier)
          is distinct from (flow, e.origin, e.family, expected_key_generation, 1, 1, fixture_started,
            fixture_expires, repeat('A', 43), repeat('E', 43), repeat('I', 43), repeat('M', 43), repeat('Q', 43))
      )
    then
      raise exception 'Guest start frame did not store the exact durable rows';
    end if;

    perform pg_temp.t179_deny(pg_temp.t179_frame(live_fields), 'repeat flow', '23505',
      'Signing guest start identity already used');

    -- Retain the T156 cap and classification on the same company.
    capacity_fields := live_fields;
    for start_number in 1..16 loop
      extra_flow := gen_random_uuid();
      capacity_fields[5] := extra_flow::text;
      capacity_fields[10] := capacity_fields[5];
      capacity_fields[18] := capacity_fields[5];
      for proof_number in 1..5 loop
        capacity_fields[(array[15, 16, 22, 23, 24])[proof_number]] :=
          rpad(to_hex(start_number * 5 + proof_number), 43, 'A');
      end loop;
      if start_number < 16 then
        perform opencharter_private.create_signing_guest_start_frame(pg_temp.t179_frame(capacity_fields));
      else
        perform pg_temp.t179_deny(pg_temp.t179_frame(capacity_fields), 'at capacity', 'OC156',
          'Signing guest start capacity reached');
      end if;
    end loop;
    if (select count(*) from opencharter_private.signing_guest_starts where company_id = home) <> 16
      or exists (select 1 from opencharter_private.signing_guest_starts
        where company_id = home and flow_id = extra_flow)
    then
      raise exception 'Guest start frame changed the capacity boundary';
    end if;

    raise exception 'Roll back guest start frame fixtures' using errcode = 'OC200';
  exception when sqlstate 'OC200' then
    null;
  end;

  if exists (select 1 from public.companies where id in (home, away))
    or exists (select 1 from opencharter_private.signing_guest_starts where company_id in (home, away))
  then
    raise exception 'Guest start frame fixtures persisted';
  end if;
end;
$guest_start_frame$;
