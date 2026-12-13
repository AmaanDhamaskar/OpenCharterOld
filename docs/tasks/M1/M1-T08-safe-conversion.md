# M1-T08 Isolated file inspection, text extraction and conversion

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T08-safe-conversion |
| Base | milestone/M1 |
| Depends on | T25 |
| Requirements | REC-3, REC-4, REC-5 |
| Security-sensitive | yes |

## Goal

Convert supported office files and PDFs to bounded, ordered source pages within a network-isolated worker process.

## Scope

apps/worker/src/documents/conversion*, its conversion.py entry script and synthetic tests, conversion setup docs. No bootstrap, transport or provider code. Use only the same worker dependency on Zod 4.6.7 as the T07 and T04 candidates, including the identical lockfile entry. Coordinate other manifest changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Handle PDF and common Office source documents including DOCX. Validate by content and restrict embedded and active material, archive expansion, input and output size and page counts. Deliver canonical PDF bytes for Office inputs, page-numbered text for T04 and explicit unsupported/scanned states. Preserve original signed bytes. No inline untrusted HTML.
- [ ] Run extraction and conversion with no network, no inherited secrets, minimal filesystem access, timeout and resource limits. Fail closed if isolation is unavailable. Document real supported dependencies and licences. Exercise valid synthetic PDF and DOCX, masquerading, bad files and timeout or resource failures. Provide an integration command using the actual converters.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 3

I reviewed all six changed files in the integrated branch at 4905917 after two fixes. The sandbox and the outer protocol consistently fail closed. The Office path still relies on permissive decoder behavior for two related classes of input. Keep the isolation and original-byte contract. Rewrite the Office part checks around the explicit rules below, with tests in both inspection and conversion. Keep the branch unmerged until fresh approval.

- [ ] Define the PNG header profile explicitly. Validate dimensions, allowed color type and depth combinations, and the existing method limits. Enforce palette presence for indexed color, absence for grayscale with and without alpha, and the permitted number of entries by depth. Keep existing ordering, CRC, pixel and decoding checks. Cover both reported errors, indexed palette overflow, and valid palette and grayscale controls.
- [ ] Handle malformed XML declarations in the common XML parsing boundary for all Office parts. Treat unknown and unsupported encodings as invalid uploads. Cover both cases. Keep configuration, isolation and child process failures distinguishable from invalid input.
- [ ] Document the limited validation guarantees. This is a bounded upload policy for the supported subset of files. It does not promise formal standards conformance or a successful render for every accepted file. Preserve previous tests and run the full real converter suite with the unchanged sandbox limits.

## Log

- todo — T25 merged. The T04 source format is fixed independent of scalar recognition. Produce an array of {page, text} with one-based integer page numbers. Support up to 256 pages, 65,536 UTF-16 units per page and 1,048,576 per document. The T12 job calls T04 after T08. No direct T04 import. Use T25’s reviewed process isolation and exercise it with real converters. Supply separate inspect and convert operations. The former checks input safety for T09 without performing the slow conversion.

- in_progress — Executor assigned conversion and content inspection using T25 isolation. Verify real Office files, synthetic PDFs and the fail-closed path.

- in_progress — The real PDF, DOCX and PPTX paths passed the initial sandbox check. Calc stopped on XLSX. Retest under unchanged limits and decline XLSX explicitly if it cannot run safely.

- in_progress — Resumed executor at 44f2b5f. Confirm parser checks in the real sandbox. XLSX declined after the installed Calc build stopped under the limits.

- in_review — PR #37 at 6cc96ca. Fresh reviewer assigned to repeat the 27 real converter tests. PDF, DOCX and PPTX supported within the documented limits. XLSX declined because Calc failed isolation checks.

- changes_requested — Round 1. First fix executor assigned to verify ZIP record consistency and image structure before Office acceptance, retaining the isolation and resource limits.

- in_review — PR #37 at 6dadd3d. Fresh second review assigned to check ZIP records and bounded image decoding with distribution Pillow. The executor passed 47 converter checks.

- changes_requested — Round 2. Second fix executor assigned to enforce relationship path and MIME agreement and check PNG header methods before decoding. All 47 converter tests and hosted run 49061259092 passed on the prior candidate.

- in_review — PR #37 at 095e0ec. Fresh third review assigned for the complete conversion branch, relationship paths and PNG headers. All 54 real converter tests passed for the executor.

- in_review — PR #37 at 39b9400. Resolved the manifest and lockfile conflict using the approved milestone Zod pin and T34 signing dependency. Round 3 reviewer will verify the integrated result and repeat the frozen install.

- changes_requested — Round 3. I read the full diff and rewrote the remaining work to specify PNG palette and XML failure handling. Executor assigned on PR #37. All 54 existing integration tests and hosted run 49066446553 passed.

- in_review — PR #37 at 2a63e16. Fresh fourth review assigned following the Office input rewrite. All 68 real converter integration tests passed under the unchanged limits.

- changes_requested — Round 4. First fix of the rewrite assigned to enforce a shared XML encoding profile and separate worker I/O failures from invalid input. Both unit retries, all 68 real converter checks and hosted run 49071890916 passed.

- in_review — PR #37 at e074650. Fresh fifth review assigned to verify the shared UTF-8 profile and classification of Poppler failures. The executor passed 81 real converter tests.

- changes_requested — Round 5. Second fix after rewrite assigned to classify unsupported ZIP extraction versions at the archive input boundary. All 81 converter checks and hosted run 49078946846 passed.

- in_review — PR #37 at d7126d6. Fresh sixth review assigned to verify the complete converter including unsupported ZIP versions. The executor passed 83 sandboxed converter checks.

- in_review — APPROVE. Hosted run 49083320266 passed. The executor and reviewer passed 83 real sandboxed converter checks each and the 586-test unit suite.

- done — PR #37 squash-merged. PDF, DOCX and PPTX accepted under the documented restrictions. XLSX remains excluded after Calc failed under the same isolation limits. No OCR.
