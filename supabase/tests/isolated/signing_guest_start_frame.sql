-- Separate from the shared Read Committed tests. T156 rejects this isolation
-- level before its clock check, so its fixed error proves the decoder passed.
begin isolation level repeatable read;

do $guest_start_frame_bounds$
declare
  home constant uuid := 'd1790000-0000-4000-8000-000000000001';
  flow constant uuid := 'd1790000-0000-4000-8000-000000000002';
  long_origin constant text := 'https://' || repeat(repeat('a', 62) || '.', 7) || repeat('a', 63);
  -- Exact maximum vector from the worker codec test, with synthetic verifier
  -- markers that have no associated key or bearer material.
  maximum_frame constant bytea := convert_to(array_to_string(array[
    'oc-guest-start-v1', home::text, long_origin, 'viewer', flow::text, '4294967295',
    home::text, long_origin, 'viewer', flow::text, '4294967295', '1', '9007199253840991', '9007199254740991',
    repeat('A', 43), repeat('E', 43), 'redeem', flow::text, '1', '9007199253840991', '9007199254740991',
    repeat('I', 43), repeat('M', 43), repeat('Q', 43)
  ], E'\n'), 'UTF8');
  fixture record;
begin
  for fixture in
    select * from (values
      (maximum_frame, 1563, '25000', 'Signing guest start requires Read Committed'),
      (maximum_frame || decode('61', 'hex'), 1564, '23514', 'Invalid signing guest start')
    ) as boundaries(frame, expected_length, expected_state, expected_message)
  loop
    if octet_length(fixture.frame) <> fixture.expected_length then
      raise exception 'Guest start frame boundary fixture has an unexpected byte length';
    end if;

    begin
      perform opencharter_private.create_signing_guest_start_frame(fixture.frame);
      raise exception 'Guest start frame unexpectedly succeeded';
    exception when others then
      if (sqlstate, sqlerrm) is distinct from (fixture.expected_state, fixture.expected_message) then
        raise exception 'Guest start frame returned the wrong classification at % bytes', fixture.expected_length;
      end if;
    end;
  end loop;

  if exists (select 1 from opencharter_private.signing_guest_starts where company_id = home) then
    raise exception 'Guest start frame boundary test left a write';
  end if;
end;
$guest_start_frame_bounds$;

rollback;
