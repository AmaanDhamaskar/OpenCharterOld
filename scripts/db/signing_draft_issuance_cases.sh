# Exercise the deferred trigger under an execute-only login in the disposable database.
if ! {
  printf '%s\n' '\set VERBOSITY verbose'
  cat supabase/tests/isolated/signing_draft_commit_role.sql || exit 1
} | sql signing_draft_commit_role -f - >"$work/signing-draft-commit-role.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Draft commit role input line \1 SQLSTATE \2/p' \
    "$work/signing-draft-commit-role.out" >&2
  fail 'The disposable draft commit role fixture failed.'
fi

# Use committed synthetic signer and viewer fixtures in the disposable T241 harness.
timeout --kill-after=2s 75s env -u APP_SIGNING_GUEST_KEY -u APP_SIGNING_GUEST_PROOF_KEY \
  -u APP_SIGNING_GUEST_LANDING_KEY -u NODE_OPTIONS \
  node packages/signing/src/guest-redemption/isolated-exchange.ts "$container" --draft-issuance ||
  fail 'The disposable draft issuance exchange failed.'

if ! {
  printf '%s\n' '\set VERBOSITY verbose'
  cat supabase/tests/signing_draft_issuance.sql || exit 1
  cat supabase/tests/isolated/signing_draft_issuance_rls.sql || exit 1
} | sql signing_draft_issuance_controls -f - >"$work/signing-draft-issuance.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:[0-9]+: ERROR:  P0001: (Draft issuance RLS probe [a-z-]+ SQLSTATE [0-9A-Z]{5})$/\1/p;
    t;
    s/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Draft issuance input line \1 SQLSTATE \2/p' \
    "$work/signing-draft-issuance.out" >&2
  fail 'The disposable draft issuance privilege and RLS controls failed.'
fi

echo 'Draft issuance transaction, populated forced RLS and effective privileges passed.'
