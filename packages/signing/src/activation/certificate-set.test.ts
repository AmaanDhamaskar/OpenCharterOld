// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { certificateSetSha256 } from "./certificate-set.ts";

const leaf = Buffer.from("3003020101", "hex");
const root = Buffer.from("300402020100", "hex");
const frame =
  "6f70656e636861727465723a646f63756d656e742d7365616c3a63657274696669636174652d7365743a7631000200000005300302010100000006300402020100";
const commitment =
  "802955261cf2784399d52cc1c44e9e8a4cba115c271661a14de17b505f92a78a";
const failure = "Invalid certificate set.";

describe("certificate set commitment", () => {
  it("matches the independent framed vector and preserves path order", () => {
    const independent = createHash("sha256")
      .update(Buffer.from(frame, "hex"))
      .digest("hex");
    expect(independent).toBe(commitment);
    expect(certificateSetSha256([leaf, root])).toBe(commitment);
    expect(certificateSetSha256([root, leaf])).not.toBe(commitment);
    expect(certificateSetSha256([leaf])).not.toBe(commitment);
    const changedRoot = Buffer.from(root);
    changedRoot[changedRoot.length - 1] = 1;
    expect(certificateSetSha256([leaf, changedRoot])).not.toBe(commitment);
  });

  it("accepts exact count and aggregate length boundaries", () => {
    const path = Array.from({ length: 8 }, (_, index) => {
      return Buffer.alloc(8192, index);
    });
    expect(certificateSetSha256(path)).toMatch(/^[0-9a-f]{64}$/u);
    expect(() => certificateSetSha256([...path, leaf])).toThrow(failure);
    expect(() => certificateSetSha256([Buffer.alloc(65536), leaf])).toThrow(
      failure,
    );
    expect(() => certificateSetSha256([Buffer.alloc(65537)])).toThrow(failure);
  });

  it("uses the exact bounded views and rejects ambiguous or shared inputs", () => {
    const padded = Buffer.concat([Buffer.from([1]), leaf, Buffer.from([2])]);
    const view = padded.subarray(1, -1);
    expect(certificateSetSha256([view, root])).toBe(commitment);
    view.fill(0);
    expect(certificateSetSha256([view, root])).not.toBe(commitment);

    let called = false;
    const getter = Object.defineProperty([leaf], "0", {
      get() {
        called = true;
        return leaf;
      },
    });
    for (const path of [
      [],
      [Buffer.alloc(0)],
      [leaf, Buffer.from(leaf)],
      [new Uint8Array(new SharedArrayBuffer(4))],
      [leaf.buffer],
      [leaf.toString("hex")],
      new Array(1),
      Object.assign([leaf], { extra: root }),
      getter,
    ]) {
      expect(() => certificateSetSha256(path)).toThrow(new Error(failure));
    }
    expect(called).toBe(false);
  });
});
