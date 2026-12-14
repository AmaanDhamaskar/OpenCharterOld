# 0011 Encrypted extraction and term decisions

Accepted on 2026-12-13 by the orchestrator for M1.

## Extraction identity

T38 publishes immutable results for the exact successful version job under [decision 0010](0010-extraction-jobs.md). Store one ordered array of page objects and one ordered array of verified proposals in separate encrypted envelopes. Use UTF-8 JSON. A scanned version still has numbered pages and an empty proposal array. Keep the encrypted canonical PDF for Office sources. Never replace the original. Record bounded page and proposal counts alongside the envelopes. Use the original T04 page limits, 1 to 256 pages and 0 to 128 proposals. Each proposal's stable index is its zero-based position in the immutable array. The worker checks counts and source spans when opening the results. An index is meaningful only with its company, document and version.

Each encrypted payload has at most 8 MiB of ciphertext before Base64url encoding under [decision 0008](0008-document-encryption.md). Three maximum payloads occupy slightly more than 32 MiB in JSON. T42 permits a 33 MiB body only for worker-to-database completion. Limit all other T42 requests and successful responses to 12 MiB. Limit errors to 64 KiB. Use bounded concurrency. Preserve the T07, T28 and T31 limits for user operations. Use separate reads for bulky derivatives. The browser sees only authorized results for the requested page or operation.

## Human review

T13 records at most one decision per company, document, version and proposal index. Only allow decisions on a current, eligible version. Use an immutable UUID for each decision and take the actor from the verified session. The action must be one of `confirm`, `correct` and `dismiss`. Check the proposal count in SQL. T14 must verify the exact proposal against the decrypted result and its original page before accepting a decision. Derive all source fields from that result. A user can supply a corrected value but cannot substitute a different source. Keep the original suggestion, locators and reviewed value together in an authenticated encrypted payload. Audit and event records can reference a decision by ID. Do not copy source text or user corrections into plaintext event payloads.

T43 adds a `decision` purpose under decision 0008. Continue using the same AES-256-GCM envelope with HKDF-SHA-256, nonce generation and key cleanup. Use the UTF-8 context below for both authenticated data and HKDF info. Canonicalize UUIDs to lowercase hyphenated form and use unsigned decimal digits without padding for the integer index from 0 through 127. The explicit fields prevent moving one approved value to another proposal on the same version or changing its reviewer or action.

```text
opencharter:document-payload:1:<companyId>:<documentId>:<versionId>:decision:<decisionId>:<proposalIndex>:<action>:<actorId>
```

Preserve historical read access under current authorization. Recheck source authorization on every read and at decision time. Never treat extraction as a user decision or as authority to change an equity ledger.

### Bound for reading a version’s decisions

Limit a single decision ciphertext to 16 KiB in T13 and T14. Use at most 512 UTF-16 code units for each quote, suggested value and reviewed value. Even at six UTF-8 bytes per unit after JSON escaping, those three strings need at most 9,216 bytes, leaving room for the fixed proposal fields and source locators. T43 still supports the general envelope limit. This narrower storage contract lets T39 return all 128 decisions for one version within one 12 MiB response, with no more than 2 MiB of ciphertext before encoding. Read the decision envelopes separately from page text, proposals and any generated PDF.

## Audited page navigation

Accepted on 2026-12-14 for M1 vault review (T73 and T17).

A thumbnail strip would require reading other pages before the reviewer requests them. In the
vault, show one page of extracted text at a time and label the search field “Search this page”.
Keep the title, page number, page count and navigation controls visible alongside the suggestions.
A citation opens the specified version and page. Highlight only the exact span after verifying the
quote. A repeated phrase elsewhere on the page cannot stand in for the cited occurrence.

The shared viewer still supports thumbnails for documents already loaded in full. Revisit vault
thumbnails when the worker can serve authorized page previews with explicit audit semantics.
