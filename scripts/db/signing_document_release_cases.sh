# Use distinct synthetic tenants after the independent T240 checks.
timeout --kill-after=2s 40s env -u APP_SIGNING_GUEST_KEY -u APP_SIGNING_GUEST_PROOF_KEY \
  -u APP_SIGNING_GUEST_LANDING_KEY -u NODE_OPTIONS \
  node packages/signing/src/guest-redemption/isolated-exchange.ts "$container" --document-release ||
  fail 'The disposable document release exchange failed.'

if ! {
  printf '%s\n' '\set VERBOSITY verbose'
  cat supabase/tests/signing_document_release.sql \
    supabase/tests/isolated/signing_document_release_rls.sql
} | sql signing_document_release_controls -f - >"$work/signing-document-release.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Document release input line \1 SQLSTATE \2/p' \
    "$work/signing-document-release.out" >&2
  fail 'The disposable document release controls failed.'
fi
echo 'Document release output bindings, populated forced RLS and role privileges passed.'
