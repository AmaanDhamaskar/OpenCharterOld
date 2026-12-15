# 0014 Pin and verify the official Open Cap Format reference

Accepted on 2026-12-14 for M2-T01. This implements the reference material boundary in
[decision 0013](0013-equity-boundaries.md).

## Provenance and integrity

The Open Cap Table Coalition's [OCF v1.2.1 release](https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF/releases/tag/v1.2.1)
resolves to commit `44e46814da79e48708961b9fa1a019d68038a95b`. Its root Git tree is
`ac5813b5d1d800cad0869a624c6cf3deb47cad60`. The `schema/` tree
`6be307d0cd8bebff9ab4cf178fa183832d92eb97` contains 188 regular JSON Schema blobs, including schemas
under `versions/`. The `LICENSE.md` blob is `b494486efe6d6ccbc33cb7fba1f023e442b96183`. The release
metadata and Git blob IDs were verified using GitHub's public API for the Coalition repository.

The reference preserves the exact bytes and relative paths. Git checkout attributes disable newline
conversion for the upstream files. The same files alone are exempt from formatting.
`SHA256SUMS` lists a digest of every byte-for-byte copy, including the licence. The offline check
also reconstructs the Git tree from the local paths and bytes and compares it with the independently
pinned upstream tree. It verifies Draft 7 and the exact release-specific `$id` and `$comment` of each
schema. It checks the licence blob and regenerates the full notice and the inventory for comparison.
The standard unit suite runs this check and tests rejection of incomplete, extra and altered copies.

Git's SHA-1 object format identifies the already pinned upstream objects. SHA-256 provides the
per-file inventory. The scripts use Node.js 24 standard libraries. The existing Vitest 5.1.2 runs
the tests. This task adds no dependencies, runtime API or deployment configuration.

## Distribution terms

The [Schema and Documentation License](../../packages/equity/ocf-schema/LICENSE.md) is the
Coalition's custom Version 1.0.1, dated April 3, 2024. It permits copying and distribution with
attribution and restricts publication of derivatives as a technical specification. The licence
has separate Apache 2.0 terms for code components. This copy contains the official schema and
licence material, separately identified from OpenCharter's AGPL-3.0-or-later code.

All 188 upstream schemas include the required `$comment`, with copyright year 2026, Coalition
attribution and a link to the exact original path at the release tag. The
[full notice](../../packages/equity/ocf-schema/NOTICE.md) also identifies the original files via
immutable links and includes the 2024 licence attribution. Carry that notice and licence with the
schemas when redistributing the reference. No missing attribution was identified for this release.

## Maintainer update procedure

From the repository root, run the explicit release and commit below. The command uses unauthenticated
HTTPS for public GitHub API metadata and raw bytes at the immutable commit. The paths are restricted
to the official schema tree and licence. The script verifies each download and produces a complete
candidate in a new temporary directory. The committed copy supplies the reference during runtime,
installation and tests. If your network uses an HTTPS proxy, run the update with Node's
`NODE_USE_ENV_PROXY=1` to use the configured proxy.

```sh
candidate=$(node scripts/update-ocf-reference.mjs v1.2.1 44e46814da79e48708961b9fa1a019d68038a95b)
node scripts/check-ocf-reference.mjs "$candidate"
diff -r packages/equity/ocf-schema "$candidate"
```

For an approved release change, first verify the release tag, immutable commit, root and schema
trees, file count, licence blob and attribution terms independently. Update the explicit pins and
provenance in review, stage the candidate, and inspect the diff and every attribution change.
Replace the reference directory as a unit after reviewing the candidate, including any upstream
file deletions. Run the checker and standard unit suite before committing. Report any missing
attribution or incompatible licence change before publication.
