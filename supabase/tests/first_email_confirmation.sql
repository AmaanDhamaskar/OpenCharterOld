-- The DB runner wraps these fixtures and checks in a rollback-only transaction.
do $$
declare
  pending uuid := gen_random_uuid();
  pending_without_password uuid := gen_random_uuid();
  confirmed uuid := gen_random_uuid();
  -- These opaque markers test the row transition without storing a usable credential.
  original_marker text := gen_random_uuid()::text;
  changed_marker text := gen_random_uuid()::text;
  stored_marker text;
  confirmed_at timestamptz;
  guard_function regprocedure :=
    'opencharter_private.clear_password_at_first_email_confirmation()'::regprocedure;
begin
  if has_function_privilege('anon', guard_function, 'execute')
    or has_function_privilege('authenticated', guard_function, 'execute')
    or has_function_privilege('service_role', guard_function, 'execute')
    or has_function_privilege('supabase_auth_admin', guard_function, 'execute')
    or not exists (
      select 1 from pg_catalog.pg_proc
      where oid = guard_function and not prosecdef and proconfig = array['search_path=""']
    )
  then
    raise exception 'First-confirmation trigger function is not restricted';
  end if;

  insert into auth.users (id, email, encrypted_password, email_confirmed_at)
  values (pending, pending || '@example.test', original_marker, null),
         (pending_without_password, pending_without_password || '@example.test', null, null),
         (confirmed, confirmed || '@example.test', original_marker, now());

  update auth.users set updated_at = now() where id = pending
    returning encrypted_password into stored_marker;
  if stored_marker is distinct from original_marker then
    raise exception 'An unrelated update changed an unconfirmed credential';
  end if;

  update auth.users set email_confirmed_at = now() where id = pending
    returning email_confirmed_at, encrypted_password into confirmed_at, stored_marker;
  if confirmed_at is null or stored_marker is not null then
    raise exception 'First email confirmation must clear the password atomically';
  end if;

  update auth.users set email_confirmed_at = now(), encrypted_password = original_marker
    where id = pending_without_password
    returning encrypted_password into stored_marker;
  if stored_marker is not null then
    raise exception 'First email confirmation must discard a password from the same write';
  end if;

  update auth.users set encrypted_password = changed_marker where id = pending
    returning encrypted_password into stored_marker;
  if stored_marker is distinct from changed_marker then
    raise exception 'An already verified user could not establish a password';
  end if;

  update auth.users set email_confirmed_at = now() + interval '1 second' where id = confirmed
    returning encrypted_password into stored_marker;
  if stored_marker is distinct from original_marker then
    raise exception 'A confirmation timestamp update changed an established credential';
  end if;
end;
$$;
