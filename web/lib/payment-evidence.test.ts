import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { evidenceLabel, evidenceOfMetadata, evidenceOfTx, fileEvidence, linkEvidence, paymentEvidence } from "./payment-evidence";

const fingerprint = { kind: "file", sha256: "a".repeat(64) };
// Mesh transaction prototype from off-chain/src/payment-evidence.test.ts.
// No payment inputs, outputs, witnesses or wallet data.
const prototype =
  "84a30180021a00027100075820b74d9b3363727388105e6fa5a2c9f03e872552fd6938e876dc70e3b15657ecf4a0f5a11a594b5355836b79616b75736f6b752d76316466696c657840" +
  "61".repeat(64);

describe("Payment evidence", () => {
  it("hashes original file bytes and ignores filename, type and timestamp", async () => {
    const file = new File(["a", "bc"], "private.pdf", { type: "application/pdf" });
    const digest = await fileEvidence(file);
    expect(digest).toEqual({ kind: "file", sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" });
    expect(await fileEvidence(new Blob(["abc"]))).toEqual(digest);
    expect(await fileEvidence(new Blob(["abc\n"]))).not.toEqual(digest);
  });

  it("hashes the supplied HTTPS text locally with the query and fragment intact", async () => {
    const text = "https://Example.invalid/資料?id=2&order=3#page=1";
    const digest = await linkEvidence(" \t" + text + "  ");
    expect(digest).toEqual({ kind: "link", sha256: createHash("sha256").update(text).digest("hex") });
    expect(await linkEvidence(new URL(text).href)).not.toEqual(digest);
    for (const url of [
      "http://a.test",
      "a.test",
      "https:/site",
      "https:///a.test",
      "https://@a.test",
      "https://a.test/path a",
      "https://user:pw@a.test",
    ])
      await expect(linkEvidence(url)).rejects.toThrow();
  });

  it("rejects malformed values and extra fields such as a raw link", () => {
    expect(paymentEvidence(fingerprint)).toEqual(fingerprint);
    for (const value of [
      null,
      { ...fingerprint, kind: "pdf" },
      { ...fingerprint, sha256: "1" },
      { ...fingerprint, sha256: "A".repeat(64) },
      { ...fingerprint, url: "https://a.test/" },
    ])
      expect(() => paymentEvidence(value)).toThrow();
  });

  it("accepts only one recognized metadata entry for this label", () => {
    const entry = { label: String(evidenceLabel), json_metadata: ["yakusoku-v1", "file", fingerprint.sha256] };
    expect(evidenceOfMetadata([{ label: 721 }, entry])).toEqual(fingerprint);
    expect(evidenceOfMetadata([entry, entry])).toBeNull();
    expect(evidenceOfMetadata([{ ...entry, label: "721" }])).toBeNull();
    expect(evidenceOfMetadata([{ ...entry, json_metadata: [...entry.json_metadata, "other"] }])).toBeNull();
    expect(evidenceOfMetadata([{ ...entry, json_metadata: ["future", "file", fingerprint.sha256] }])).toBeNull();
  });

  it("checks both the bytes and the signed body's auxiliary-data commitment", () => {
    expect(evidenceOfTx(prototype)).toEqual(fingerprint);
    expect(evidenceOfTx(prototype.slice(0, -2) + "62")).toBeNull();
    expect(evidenceOfTx(prototype.replace("20b74d", "20b74e"))).toBeNull();
    expect(evidenceOfTx(prototype.replace("f5a11a", "f4a11a"))).toBeNull();
    expect(evidenceOfTx("84a0a0f5f6")).toBeNull();
    expect(evidenceOfTx("not hex")).toBeNull();
  });
});
