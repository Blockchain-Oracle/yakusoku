import { describe, expect, it } from "vitest";
import { journal, period, presets, statementCsv, type Change, type Movement, type Statement } from "./statement";

const hash = "b".repeat(64);
const movement: Movement = {
  hash,
  block: 12,
  time: "2026-12-01T23:59:59.000Z",
  title: "Payment",
  reference: "",
  reason: "",
  proposer: null,
  signers: [],
  rules: [],
  evidence: "",
  invoice: "",
  payment: "",
  fee: "123457",
  feeSource: "treasury",
};
const token = "f".repeat(56);
const value = (ada: bigint, q: bigint) =>
  new Map([
    ["lovelace", ada],
    [token, q],
  ]);
const labels = new Map([[token, { ticker: "YRC", decimals: 2 }]]);
const before = value(15_000_000n, 9007199254740993123n);
const after = value(11_876_543n, 9007199254740993116n);
const common = { label: "=Payee", address: "recipient", output: 0 };
const event: Change = {
  movement,
  before,
  after,
  parts: [
    { ...common, unit: token, amount: -7n },
    { ...common, unit: "lovelace", amount: -3000000n },
  ],
};
function example(): Statement {
  return {
    project: "one",
    name: "Studio",
    from: "2026-12-01",
    through: "2026-12-31",
    network: "devnet",
    account: "account",
    anchor: hash + "#1",
    fingerprint: "a".repeat(64),
    ...journal(before, after, [event], labels),
  };
}
describe("treasury reconciliation", () => {
  it("keeps integers above 2^53, charges one fee and separates an attached ADA minimum from tokens", () => {
    const s = example();
    expect(s.assets[1]).toMatchObject({ opening: "9007199254740993123", closing: "9007199254740993116", debits: "7", fees: "0" });
    expect(s.assets[0]).toMatchObject({ debits: "3000000", fees: "123457", closing: "11876543" });
    const file = statementCsv(s, "journal", "");
    expect(file).toContain("90071992547409931.16");
    expect(file).toContain("'=Payee");
    expect(statementCsv(s, "xero", "", token)).toContain("01/12/2026,-0.07,'=Payee");
    expect(statementCsv(s, "quickbooks", "")).toContain(",-0.123457\r\n");
    expect(statementCsv(s, "koinly", "").match(/,cost,/g)).toHaveLength(1);
  });
  it("rejects a missing output, a duplicated transition and an unreconciled closing balance", () => {
    expect(() => journal(before, after, [{ ...event, parts: event.parts.slice(1) }], labels)).toThrow();
    expect(() => journal(before, after, [event, event], labels)).toThrow();
    expect(() => journal(before, before, [event], labels)).toThrow();
  });
  it("carries balances unchanged across empty periods and never charges the submitter's fee to the treasury", () => {
    const empty = journal(before, before, [], labels);
    expect(empty.assets.map((a) => a.closing)).toEqual(empty.assets.map((a) => a.opening));
    expect(empty.entries).toHaveLength(0);
    const changed = value(24_000_000n, 9007199254740993123n);
    const j = journal(
      before,
      changed,
      [
        {
          before,
          after: changed,
          movement: { ...movement, feeSource: "separate" },
          parts: [{ ...common, unit: "lovelace", amount: 9_000_000n }],
        },
      ],
      labels,
    );
    expect(j.assets[0]).toMatchObject({ credits: "9000000", fees: "0", closing: "24000000" });
  });
  it("does not merge assets with ambiguous symbols or assume a missing precision", () => {
    const s = example();
    s.assets[1].ticker = "ada";
    expect(() => statementCsv(s, "koinly", "")).toThrow();
    s.assets[1].decimals = null;
    expect(() => statementCsv(s, "xero", "", token)).toThrow();
  });
  it("applies reporting boundaries at UTC month transitions and rejects calendar rollover", () => {
    const now = Date.parse("2024-03-01T00:00:00.000Z");
    expect(presets(now)[1]).toMatchObject({ from: "2024-02-01", through: "2024-02-29" });
    expect(() => period("2024-02-30", "2024-03-01", now)).toThrow();
    expect(() => period("2024-02-01", "2024-03-02", now)).toThrow();
  });
});
