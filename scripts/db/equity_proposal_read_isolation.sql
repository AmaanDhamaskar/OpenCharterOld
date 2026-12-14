-- Use the same authenticated actor, current grant and revision in both transactions.
create function pg_temp.check_equity_list_isolation(p_expect_denial boolean)
returns void language plpgsql as $$
declare
  admin constant uuid := md5('admin')::uuid;
  grant_version constant timestamptz := equity_race.grant_version();
  result jsonb;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin,
    'role', 'authenticated', 'is_anonymous', false)::text, true);
  set local role authenticated;
  result := public.list_pending_equity_proposals(md5('home')::uuid, md5('admin-grant')::uuid, grant_version, 0);
  reset role;

  if p_expect_denial or result -> 'item_count' is distinct from '2'::jsonb then
    raise exception 'Unexpected result for the authorized Equity proposal list';
  end if;
exception when sqlstate '25000' then
  if not p_expect_denial or sqlerrm <> 'Equity read requires read committed isolation' then
    raise;
  end if;
end;
$$;

begin isolation level read committed;
select pg_temp.check_equity_list_isolation(false);
rollback;

begin isolation level repeatable read;
select pg_temp.check_equity_list_isolation(true);
rollback;
