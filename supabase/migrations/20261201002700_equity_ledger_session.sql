create function opencharter_private.has_equity_ledger_session()
returns boolean
language sql
stable
set search_path = ''
as $$
  -- A missing flag is compatible with legacy Auth sessions. JSON null and
  -- other non-boolean values are present claims and do not permit reads.
  select auth.uid() is not null
    and coalesce((auth.jwt() -> 'is_anonymous') = 'false'::jsonb, true);
$$;

revoke all on function opencharter_private.has_equity_ledger_session()
  from public, anon, authenticated, service_role;
grant execute on function opencharter_private.has_equity_ledger_session() to authenticated;

alter policy ocf_objects_read on public.ocf_objects
  using (
    (select opencharter_private.has_equity_ledger_session())
    and opencharter_private.has_scope(company_id, 'equity')
  );
