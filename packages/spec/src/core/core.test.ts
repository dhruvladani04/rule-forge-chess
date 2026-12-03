import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJSON } from "./canonical.js";
import { sha256, utf8 } from "./sha256.js";

// Node crypto is used only here, as an independent oracle. The implementation never touches it.
const nodeSha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

describe("FR-SPEC-9: pure sha256", () => {
  it("FR-SPEC-9: NIST vector empty string", () => {
    expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  it("FR-SPEC-9: NIST vector abc", () => {
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("FR-SPEC-9: NIST 448-bit vector", () => {
    expect(sha256("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });
  it("FR-SPEC-9: NIST one million 'a'", () => {
    expect(sha256("a".repeat(1_000_000))).toBe(
      "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
    );
  });
  it("FR-SPEC-9: matches node crypto on random bytes of every length 0..200", () => {
    for (let n = 0; n <= 200; n++) {
      const b = new Uint8Array(randomBytes(n));
      expect(sha256(b)).toBe(nodeSha(b));
    }
  });
  it("FR-SPEC-9: UTF-8 encoding matches Node for non-ASCII text", () => {
    const text = "Kamel 🐪 – ñ 漢字 \u{1F600}";
    expect(Buffer.from(utf8(text)).equals(Buffer.from(text, "utf8"))).toBe(true);
    expect(sha256(text)).toBe(nodeSha(text));
  });
});

describe("FR-SPEC-9: canonicalJSON", () => {
  it("FR-SPEC-9: key order does not change the output", () => {
    expect(canonicalJSON({ b: 1, a: { d: [1, 2], c: null } })).toBe(
      canonicalJSON({ a: { c: null, d: [1, 2] }, b: 1 }),
    );
    expect(canonicalJSON({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });
  it("FR-SPEC-9: -0 is written as 0 and undefined properties are dropped", () => {
    expect(canonicalJSON({ x: -0, y: undefined })).toBe('{"x":0}');
  });
  it("FR-SPEC-9: rejects values JSON cannot represent", () => {
    expect(() => canonicalJSON({ x: Number.NaN })).toThrow(/non-finite/);
    expect(() => canonicalJSON([undefined])).toThrow(/undefined/);
    expect(() => canonicalJSON({ d: new Date(0) })).toThrow(/plain objects/);
    expect(() => canonicalJSON(() => 1)).toThrow(/unsupported/);
  });
  it("FR-SPEC-9: round-trips through JSON.parse", () => {
    const v = { s: 'quote " and \\ and \n', n: [1.5, -2, 0], o: {} };
    expect(JSON.parse(canonicalJSON(v))).toEqual(v);
  });
});
