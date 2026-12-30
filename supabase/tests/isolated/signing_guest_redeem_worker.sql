-- Additional independent authorizations using the same T163 fixture builder.
-- The Node fixture issues the T13 credentials and records prior dispatches.
do $redeem_worker$
declare
  tenant uuid;
  actor uuid;
  administrator public.memberships;
  fixture record;
begin
  for fixture in select * from (values
    ('Fictional redeem worker signer', 'signer'),
    ('Fictional redeem worker viewer', 'viewer'),
    ('Fictional continue worker signer', 'signer'),
    ('Fictional continue worker viewer', 'viewer'),
    ('Fictional verify worker signer retry', 'signer'),
    ('Fictional verify worker viewer success', 'viewer'),
    ('Fictional verify worker exhausted attempts', 'viewer'),
    ('Fictional verify worker changed authority', 'signer'),
    ('Fictional verify worker forced rollback', 'signer'),
    ('Fictional verify worker lost session commit', 'signer'),
    ('Fictional verify worker lost denial commit', 'viewer'),
    ('Fictional verify worker lost receipt recovery', 'viewer'),
    ('Fictional verify worker expired receipt recovery', 'signer'),
    ('Fictional verify worker crossed receipt recovery', 'viewer'),
    ('Fictional logout worker signer pending', 'signer'),
    ('Fictional logout worker viewer pending', 'viewer'),
    ('Fictional logout worker signer sessions', 'signer'),
    ('Fictional logout worker viewer sessions', 'viewer')
  ) as fixtures(name, family) loop
    tenant := gen_random_uuid();
    actor := gen_random_uuid();
    insert into public.companies (id, name)
    values (tenant, fixture.name);
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (actor, actor::text || '@example.test', clock_timestamp(), false);
    insert into public.memberships (company_id, user_id, role)
    values (tenant, actor, 'admin') returning * into administrator;
    insert into public.company_keys (company_id, wrapped_key, created_by)
    values (tenant, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
      'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), actor);
    perform pg_temp.signing_claim_fixture(administrator, administrator, null,
      case fixture.family when 'signer' then 'signing' else 'secure-send' end, 'parallel',
      clock_timestamp() + interval '1 hour',
      case fixture.family when 'signer' then 'approve_send' else 'approve_share' end);
  end loop;
end;
$redeem_worker$;
