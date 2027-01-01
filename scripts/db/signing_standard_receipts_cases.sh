# Run after installing the T266 execute-only role profile.
timeout --kill-after=2s 95s env -u APP_SIGNING_GUEST_KEY -u APP_SIGNING_GUEST_PROOF_KEY \
  -u APP_SIGNING_GUEST_LANDING_KEY -u NODE_OPTIONS \
  node packages/signing/src/guest-redemption/isolated-exchange.ts "$container" --standard-signature ||
  fail 'The disposable standard signature exchanges failed.'

if ! {
  printf '%s\n' '\set VERBOSITY verbose'
  cat supabase/tests/isolated/signing_standard_receipts_rls.sql || exit 1
} | sql signing_standard_receipts_rls -f - >"$work/signing-standard-receipts-rls.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:[0-9]+: ERROR:  P0001: (Standard receipt RLS probe [a-z-]+ SQLSTATE [0-9A-Z]{5})$/\1/p;
    s/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Standard receipt RLS input line \1 SQLSTATE \2/p' \
    "$work/signing-standard-receipts-rls.out" >&2
  fail 'The disposable standard receipt privilege and RLS controls failed.'
fi
echo 'Standard receipt forced RLS, effective privileges and immutable history controls passed.'

run_checked_document_exchange
