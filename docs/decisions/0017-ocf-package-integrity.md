# 0017 OCF package integrity

The pinned OCF v1.2.1 manifest requires an MD5 checksum for every referenced data file. The
offline package decoder uses Node.js 24 `node:crypto` to verify those legacy checksums against
the exact file bytes. A runtime with MD5 disabled rejects packages requiring that check.

The decoder uses the platform's SHA-256 implementation for package identity in the Equity
proposal import context. The digest includes the manifest and every referenced sibling file.
Hash the ASCII prefix `opencharter.ocf.package.v1` followed by a zero byte, then each file in
ascending ASCII name order. Each entry consists of the exact ASCII name, a zero byte, the file
size as an unsigned four-byte big-endian integer, and the exact file bytes. Encode the digest
as lowercase hexadecimal. Since names cannot contain zero bytes and the content length is
framed, the same sequence of bytes cannot represent different file sets. Whitespace changes
and file renames change package identity. Neither hash establishes source authenticity or
approval authority.

[Equity boundaries and approval](0013-equity-boundaries.md)
