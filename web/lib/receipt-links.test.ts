import { describe, expect, it } from "vitest";
import { devnetTransactionPath, parseReceiptReference, receiptLinks } from "./receipt-links";

const hash = "a3".repeat(32);
const local = "http://127.0.0.1:4632";
const hosted = "https://payments.example";
const lookup = { ok: true, hash, index: 0 };
const invalid = { ok: false, reason: "format" };

describe("Document links", () => {
  it("links Devnet to the exact public receipt and the whole local transaction", () => {
    const proof = local + "/devnet/explore/proof?receipt=" + hash;
    expect(receiptLinks("devnet", hash.toUpperCase(), local + "/", 0)).toEqual({
      proof: proof + "%230",
      explorer: local + "/devnet/explore/transaction/" + hash + "#0",
      external: false,
      reference: hash + "#0",
    });
    for (const origin of ["", hosted, "https://cexplorer.io", local + "/bad"]) {
      const links = receiptLinks("devnet", hash, origin);
      expect(links.proof).toBe("/devnet/explore/proof?receipt=" + hash);
      expect(links.explorer).toBe("/devnet/explore/transaction/" + hash);
      expect(links.external).toBe(false);
    }
  });

  it.each([
    ["mainnet", "https://cexplorer.io"],
    ["preprod", "https://preprod.cexplorer.io"],
  ] as const)("uses %s's own explorer and retains the precise reference", (network, explorer) => {
    const links = receiptLinks(network, hash, hosted, 27);
    expect(links).toEqual({
      proof: hosted + "/" + network + "/explore/proof?receipt=" + hash + "%2327",
      explorer: explorer + "/tx/" + hash,
      external: true,
      reference: hash + "#27",
    });
    expect(parseReceiptReference(network, links.proof, hosted)).toEqual({ ...lookup, index: 27 });
    expect(parseReceiptReference(network, links.explorer)).toEqual({ ...lookup, index: null });
    for (const origin of ["", "https://someone@site.test", "http://site.test", "https://site.test/path", "javascript:alert(1)"])
      expect(receiptLinks(network, hash, origin, 27)).toEqual({ ...links, proof: links.explorer });
  });

  it("rejects bad references before issuing any links", () => {
    for (const value of ["", hash + "#4", "g".repeat(64), hash + "/other"]) {
      expect(() => receiptLinks("preprod", value, hosted)).toThrow();
      expect(() => devnetTransactionPath(value)).toThrow();
    }
    for (const index of [-1, 0.1, 1_000_000, Infinity, NaN]) expect(() => receiptLinks("devnet", hash, local, index)).toThrow();
  });
});

describe("Public proof lookup", () => {
  it("reads signed-out Devnet explorer links on loopback or the current site only", () => {
    const path = devnetTransactionPath(hash.toUpperCase());
    expect(path).toBe("/devnet/explore/transaction/" + hash);
    for (const origin of ["", local, "http://localhost:4600", "https://[::1]:9000"]) {
      expect(parseReceiptReference("devnet", origin + path)).toEqual({ ...lookup, index: null });
      expect(parseReceiptReference("devnet", origin + path + "#25")).toEqual({ ...lookup, index: 25 });
      for (const network of ["mainnet", "preprod"] as const)
        expect(parseReceiptReference(network, origin + path)).toEqual({ ok: false, reason: "network", network: "devnet" });
    }
  });

  it("rejects remote hosts, other network paths, ambiguous links and invalid Devnet transaction IDs", () => {
    const path = devnetTransactionPath(hash);
    for (const value of [
      hosted + path,
      "http://localhost.example" + path,
      "//127.0.0.1" + path,
      "http://user@localhost" + path,
      path.replace("devnet", "mainnet"),
      "/mainnet/.." + path,
      path.slice(0, -1),
      path + "0",
      path + "/more",
      path.replace(hash, "z".repeat(64)),
      path + "%230",
      path + "?output=0",
      path + "#-1",
      path + "#01",
    ])
      expect(parseReceiptReference("devnet", value, hosted)).toEqual(invalid);
  });

  it("accepts raw references, the first output, signed-out links and a literal output fragment", () => {
    const links = receiptLinks("devnet", hash, local, 0);
    for (const input of [
      hash.toUpperCase() + "#0",
      links.proof,
      receiptLinks("devnet", hash, local).proof + "#0",
      links.explorer,
      receiptLinks("devnet", hash, local).explorer + "#0",
      links.proof.slice(local.length),
      links.proof.replace("127.0.0.1", "localhost"),
      links.proof.replace("127.0.0.1", "[::1]"),
    ])
      expect(parseReceiptReference("devnet", "  " + input + "  ")).toEqual(lookup);
    expect(parseReceiptReference("devnet", links.explorer + "#0")).toEqual(invalid);
    expect(parseReceiptReference("devnet", hash)).toEqual({ ...lookup, index: null });
    expect(parseReceiptReference("devnet", hash + "#999999")).toEqual({ ...lookup, index: 999999 });
    expect(parseReceiptReference("preprod", "https://preprod.cexplorer.io/tx/" + hash + "/#0")).toEqual(lookup);
  });

  it("reports the network before looking up any transaction", () => {
    const preprod = receiptLinks("preprod", hash, hosted, 0);
    for (const link of [preprod.proof, preprod.explorer]) {
      for (const network of ["mainnet", "devnet"] as const)
        expect(parseReceiptReference(network, link, hosted)).toEqual({ ok: false, reason: "network", network: "preprod" });
    }
    expect(parseReceiptReference("preprod", receiptLinks("devnet", hash, local).proof)).toEqual({ ok: false, reason: "network", network: "devnet" });
    expect(parseReceiptReference("preprod", receiptLinks("mainnet", hash, hosted).explorer)).toEqual({
      ok: false,
      reason: "network",
      network: "mainnet",
    });
  });

  it("does not silently widen a malformed single-output lookup to the entire transaction", () => {
    const proof = receiptLinks("mainnet", hash, hosted, 0).proof;
    const explorer = "https://cexplorer.io/tx/" + hash;
    for (const input of [
      hash + "#",
      hash + "#01",
      hash + "#1000000",
      hash + "#-1",
      hash + "#0#1",
      hash.slice(1),
      hash + "%230",
      proof + "#1",
      proof + "&receipt=" + hash,
      proof + "&output=2",
      proof.replace("%23", "%2523"),
      proof.replace(hosted, "https://unknown.example"),
      proof.replace(hosted, "https://user@payments.example"),
      proof.replace("/proof", "/other"),
      proof.replace("https:", "javascript:"),
      proof + "a".repeat(1025),
      explorer + "#",
      explorer + "#bad",
      explorer + "?output=1",
      explorer + "/more",
      explorer.replace(".io", ".io.bad.example"),
      explorer.replace("https:", "http:"),
      explorer.replace("tx", "address"),
      "//cexplorer.io/tx/" + hash,
    ])
      expect(parseReceiptReference("mainnet", input, hosted)).toEqual(invalid);
  });
});
