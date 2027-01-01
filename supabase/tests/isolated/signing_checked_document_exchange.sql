-- Dedicated tenant scope after the T266 isolated roles have been installed.
create or replace function signing_guest_commit_fixture.in_scope(tenant uuid)
returns boolean language sql immutable strict security invoker
set search_path = pg_catalog, pg_temp
return tenant in ('00000000-0000-4000-8000-000000000266'::uuid,
  '00000000-0000-4000-8000-000000000267'::uuid,
  '00000000-0000-4000-8000-000000000249'::uuid,
  '00000000-0000-4000-8000-000000000250'::uuid,
  '00000000-0000-4000-8000-000000000251'::uuid,
  '00000000-0000-4000-8000-000000000257'::uuid,
  '00000000-0000-4000-8000-000000000258'::uuid,
  '00000000-0000-4000-8000-000000000259'::uuid,
  '00000000-0000-4000-8000-000000000260'::uuid);

-- Exercise an actual failed COMMIT after a successful T240 finish.
create function signing_guest_commit_fixture.fail_checked_document_commit()
returns trigger language plpgsql security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.company_id = '00000000-0000-4000-8000-000000000257'::uuid
    and current_setting('oc_fixture.fail_checked_document_commit', true) = 'on'
  then
    raise check_violation;
  end if;
  return null;
end;
$$;
revoke all on function signing_guest_commit_fixture.fail_checked_document_commit() from public;
create constraint trigger fail_checked_document_commit
  after insert on opencharter_private.signing_document_preparations
  deferrable initially deferred for each row
  execute function signing_guest_commit_fixture.fail_checked_document_commit();
