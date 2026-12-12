# M1-T08 Isolated file inspection, text extraction and conversion

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | todo |
| Branch | task/M1-T08-safe-conversion |
| Base | milestone/M1 |
| Depends on | T04, T25 |
| Requirements | REC-3, REC-4, REC-5 |
| Security-sensitive | yes |

## Goal

Convert supported office files and PDFs to bounded, ordered source pages within a network-isolated worker process.

## Scope

apps/worker/src/documents/conversion*, its conversion.py entry script and synthetic tests, conversion setup docs. No bootstrap, transport or provider code. Coordinate dependencies before changing manifests.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Handle PDF and common Office source documents including DOCX. Validate by content and restrict embedded and active material, archive expansion, input and output size and page counts. Deliver canonical PDF bytes for Office inputs, page-numbered text for T04 and explicit unsupported/scanned states. Preserve original signed bytes. No inline untrusted HTML.
- [ ] Run extraction and conversion with no network, no inherited secrets, minimal filesystem access, timeout and resource limits. Fail closed if isolation is unavailable. Document real supported dependencies and licences. Exercise valid synthetic PDF and DOCX, masquerading, bad files and timeout or resource failures. Provide an integration command using the actual converters.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04 and T25. Use T25’s reviewed process isolation and exercise it with real converters. Supply separate inspect and convert operations. The former checks input safety for T09 without performing the slow conversion.
