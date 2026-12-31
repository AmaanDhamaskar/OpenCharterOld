# Run after the original single-role exercises on the network-free database.
if ! {
  printf '%s\n' '\set VERBOSITY verbose'
  cat supabase/tests/isolated/signing_guest_commit_roles.sql || exit 1
} | sql signing_guest_commit_roles -f - >"$work/signing-guest-commit-roles.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Guest commit roles input line \1 SQLSTATE \2/p' \
    "$work/signing-guest-commit-roles.out" >&2
  fail 'Could not install the disposable guest commit roles.'
fi

timeout --kill-after=2s 55s env -u APP_SIGNING_GUEST_KEY -u APP_SIGNING_GUEST_PROOF_KEY \
  -u APP_SIGNING_GUEST_LANDING_KEY -u NODE_OPTIONS \
  node packages/signing/src/guest-redemption/isolated-exchange.ts "$container" --guest-commit-roles ||
  fail 'The disposable guest commit role exchanges failed.'

if ! sql signing_guest_commit_receipts >/dev/null 2>&1 <<'SQL'
do $$
declare
  guest constant name := 'oc_guest_commit_login';
  executor constant name := 'oc_guest_commit_executor';
begin
  if (select count(*) from opencharter_private.signing_electronic_consents
      where (login_role, execution_role) = (guest, executor)) <> 1
    or (select count(*) from opencharter_private.signing_document_preparations
      where (login_role, execution_role) = (guest, executor)) <> 3
    or (select count(*) from opencharter_private.signing_document_releases r
      join opencharter_private.signing_document_preparations p using (company_id, preparation_id)
      where (r.login_role, p.login_role, p.execution_role) = (guest, guest, executor)
        and r.backend_pid > 0 and r.transaction_id <> p.transaction_id
        and (r.review_expires_at, r.deadline_ms) = (p.review_expires_at, p.deadline_ms)) <> 1
    or (select count(*) from opencharter_private.signing_code_entry_current c
      where signing_guest_commit_fixture.in_scope(c.company_id) and c.pending is not null) <> 0
  then
    raise exception 'Unexpected durable guest commit role state';
  end if;
end;
$$;
SQL
then
  fail 'Durable guest receipts did not agree with the split-role proof.'
fi
echo 'Split guest commit roles verified all three receipts, late rollback, pending work and forbidden writes.'
