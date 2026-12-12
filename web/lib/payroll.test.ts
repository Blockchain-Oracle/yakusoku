import { describe, expect, it } from "vitest";
import { tokenOf } from "./format";
import { checkRun, displayAmount, parsePayroll, paymentAmount, readTemplates, roster } from "./payroll";

const asset = "a".repeat(56) + "0101";
const payees = [
  { address: "first", label: "Yaa" },
  { address: "second", label: 'Kofi, "Jr"' },
];
const tokens = [tokenOf("lovelace"), { unit: asset, ticker: "K", decimals: 2, name: "Kofi" }];
const parse = (text: string) => parsePayroll(text, payees, tokens, "lovelace");

describe("Payroll files", () => {
  it("keeps exact mixed units and quoted cells when a roster goes out and comes back", () => {
    const text = roster(payees, asset)
      .replace("first,,", "first,90071992547409.93,")
      .replace("second,,", "second,0.000001,")
      .replace("second,0.000001," + asset + ",", 'second,0.000001,ADA,"Ops, Support"');
    const result = parse("\uFEFF" + text);
    expect(result.errors).toEqual([]);
    expect(result.lines).toEqual([
      { address: "first", amount: "9007199254740993", tag: "", unit: asset },
      { address: "second", amount: "1", tag: "Ops, Support", unit: "lovelace" },
    ]);
    expect(displayAmount(result.lines[0], tokens[1])).toBe("90071992547409.93");
    expect(displayAmount(result.lines[1], tokens[0])).toBe("0.000001");
  });

  it("accepts a unique approved name or exact address, refuses ambiguous names and mismatches", () => {
    expect(parse("Name\tAmount\nYaa\t1.250003").lines[0].amount).toBe("1250003");
    expect(parse("Address,Amount\nsecond,1").lines[0].address).toBe("second");
    expect(parse("Address,Name,Amount\nsecond,Yaa,1").lines).toEqual([]);
    expect(parse("Address,Name,Amount\n,Yaa,1").lines).toEqual([]);
    expect(
      parsePayroll("Name,Amount\nYaa,1", [...payees, { label: "yaa", address: "third" }], tokens, "lovelace").errors[0].message,
    ).toContain("share");
  });

  it("does not partially import a broken file and exports a safe complete retry", () => {
    const result = parse("Address,Amount,Tag\nfirst,2,Team\nfirst,3,=SUM(A1)\nwrong,5,Ops\nsecond,0.0000001,Ops");
    expect(result.lines).toEqual([]);
    expect(result.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    expect(result.correction).toContain("first,2,Team");
    expect(result.correction).toContain("'=SUM(A1)");
  });

  it("rejects bad precision, grouping, quotes, oversize quantities, ticker-only tokens and duplicate headings", () => {
    const values = ["0", "-1", "1.0000001", "1 00", "1,5", '"1,5"', "1e6", '"1', "18446744073710"];
    for (const value of values) expect(parse("Name,Amount\nYaa," + value).errors).toHaveLength(1);
    expect(parse("Name,Amount,Asset\nYaa,1,K").lines).toEqual([]);
    expect(parse("Name,Amount,Asset\nYaa,1.005," + asset).lines).toEqual([]);
    expect(parse("Name,Amount,Amount\nYaa,3,4").lines).toEqual([]);
    expect(paymentAmount("1,25", 6)).toBeNull();
    expect(paymentAmount("1,250.005", 6)).toBe(1250005000n);
  });
});

describe("Reusing a run", () => {
  it("rechecks approved addresses and asset IDs even when a name or ticker matches", () => {
    const line = { address: "first", amount: "5", unit: asset };
    expect(checkRun([line], payees, tokens).lines).toEqual([line]);
    expect(checkRun([line], [{ label: "Yaa", address: "replacement" }], tokens).lines).toEqual([]);
    expect(checkRun([line], payees, [{ ...tokens[1], unit: "different" }]).lines).toEqual([]);
    expect(checkRun([line, line], payees, tokens).lines).toEqual([]);
    expect(checkRun([{ ...line, amount: "0" }], payees, tokens).lines).toEqual([]);
    expect(() => readTemplates('[{"name":"Other","lines":[null]}]')).toThrow();
  });
});
