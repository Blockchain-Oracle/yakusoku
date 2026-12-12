import { describe, expect, it } from "vitest";
import { hexToBech32 } from "./address";
import { addressCode, compareAddressCode } from "./address-check";

const key = "0a".repeat(28);
const wallet = hexToBech32("60" + key);
const code = "6390 9774 1585";

describe("PAY-16 address cross-check", () => {
  it("reproduces the same code for the wallet, including uppercase Bech32 and outer whitespace", () => {
    expect(addressCode("devnet", wallet)).toBe(code);
    expect(addressCode("devnet", "  " + wallet.toUpperCase() + "\n")).toBe(code);
    expect(addressCode("preprod", wallet)).toBe("1787 1384 0059");
    expect(addressCode("mainnet", hexToBech32("61" + key))).toMatch(/^\d{4} \d{4} \d{4}$/);
  });

  it("checks the entire address even when the payment credential is the same", () => {
    const first = hexToBech32("00" + key + "01".repeat(28));
    const other = hexToBech32("00" + key + "01".repeat(27) + "02");
    const codes = [first, other, wallet].map((a) => addressCode("devnet", a));
    expect(codes.every(Boolean)).toBe(true);
    expect(new Set(codes).size).toBe(3);
  });

  it("has no code for a malformed address, wrong network, script, or the check code itself", () => {
    for (const input of ["", code, wallet.slice(0, -1), "A" + wallet.slice(1), hexToBech32("70" + key),
      hexToBech32("61" + key), hexToBech32("62" + key), hexToBech32("60" + key.slice(2))]) {
      expect(addressCode("devnet", input)).toBeNull();
    }
    expect(addressCode("mainnet", wallet)).toBeNull();
  });

  it("accepts exact grouped or ungrouped digits and rejects partial, decorated and extra text", () => {
    expect(compareAddressCode(code, "   ")).toBe("empty");
    for (const text of [code, "639097741585", " 6390-9774-1585\n"]) expect(compareAddressCode(code, text)).toBe("match");
    expect(compareAddressCode("0001 0023 0000", "000100230000")).toBe("match");
    expect(compareAddressCode(code, "6390 9774 1584")).toBe("mismatch");
    expect(compareAddressCode(addressCode("preprod", wallet), code)).toBe("mismatch");
    expect(compareAddressCode(null, code)).toBe("invalid");
    for (const text of [wallet, "6390", code + "1", code + "x", "6390 9774 158O", "6390\u200b97741585"]) {
      expect(compareAddressCode(code, text)).toBe("invalid");
    }
  });
});
