-- Drop any password hash in the same write that first confirms the mailbox.
-- The invoker-rights trigger only edits the row already being written by Auth.
create function opencharter_private.clear_password_at_first_email_confirmation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.encrypted_password := null;
  return new;
end;
$$;

revoke all on function opencharter_private.clear_password_at_first_email_confirmation()
  from public, anon, authenticated, service_role, supabase_auth_admin;

create trigger opencharter_clear_password_at_first_email_confirmation
  before update on auth.users
  for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function opencharter_private.clear_password_at_first_email_confirmation();
