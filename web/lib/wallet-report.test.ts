import { describe, expect, it } from "vitest";
import { hexToBech32 } from "./address";
import { canImport, during, walletCsv } from "./wallet-report";
import { verifyReceipts, type Candidate, type LedgerBody } from "./server/wallet-receipts";

const key = "01".repeat(28);
const me = hexToBech32("60" + key);
const other = hexToBech32("60" + "02".repeat(28));
const unit = "ac".repeat(28) + "01";
const hash = "ab".repeat(32);
const source = "de".repeat(32);
const time = Date.UTC(2026, 11, 12, 23, 59, 59);

function output(output_index: number, address: string, ada: string, token?: string) {
  const amount = [{ unit: "lovelace", quantity: ada }];
  if (token) amount.push({ unit, quantity: token });
  return { output_index, address, amount };
}

const candidate: Candidate = {
  hash,
  kind: "Campaign reward",
  project: '  =CMD("abc")',
  lines: [0, 1].map((index) => ({ address: me, unit: "lovelace", amount: "3000000", index, source: source + "#" + index })),
};

const body: LedgerBody = {
  hash,
  inputs: [{ ...output(1, me, "3000000"), tx_hash: "ff".repeat(32) }, ...[0, 1].map((i) => ({ ...output(i, other, "3000000"), tx_hash: source }))],
  outputs: [output(0, me, "3000000"), output(1, me, "3000000"), output(4, me, "2800000")],
};

function verify(item = candidate, tx = body) {
  return verifyReceipts("devnet", key, item, tx, 10, time, "200000", new Map([[unit, { ticker: "ABC", decimals: 8 }]]));
}

describe("Recipient export", () => {
  it("retains separate references for identical rewards and excludes change, even when the output order differs", () => {
    const receipts = verify(candidate, { ...body, outputs: [...body.outputs].reverse() });
    expect(receipts.map((r) => [r.index, r.assets[0].amount, r.fee])).toEqual([
      [0, "3000000", "200000"],
      [1, "3000000", undefined],
    ]);
    const rows = walletCsv("devnet", receipts, "koinly", "https://app.example").split("\r\n");
    expect(rows[1]).toContain("2026-12-12 23:59:59,,,3.0,ADA,0.2,ADA,");
    expect(rows[2]).toContain(",,,3.0,ADA,,,");
    expect(rows[1]).toContain(hash + "%230");
    expect(rows[2]).toContain(hash + "%231");
    expect(during(receipts, "2026-12-12", "2026-12-12")).toHaveLength(2);
    expect(during(receipts, "2026-12-13", "")).toHaveLength(0);
    expect(walletCsv("devnet", receipts, "detailed", "https://app.example")).toContain(`"'=CMD(""abc"")"`);
  });

  it("rejects the wrong output, an unconsumed source, another wallet, or unbalanced receipts", () => {
    expect(() => verify(candidate, { ...body, outputs: [output(0, other, "3000000"), ...body.outputs.slice(1)] })).toThrow();
    expect(() => verify(candidate, { ...body, inputs: body.inputs.slice(0, 2) })).toThrow();
    expect(() => verify({ ...candidate, lines: [{ ...candidate.lines[0], address: other }] })).toThrow();
    expect(() => verify(candidate, { ...body, outputs: body.outputs.slice(0, 2) })).toThrow();
    expect(() => verifyReceipts("mainnet", key, candidate, body, 10, time, "200000", new Map())).toThrow();
  });

  it("preserves native asset precision, attached ADA and only the recipient’s own payment", () => {
    const amount = "123456789123456789";
    const receipts = verify(
      { ...candidate, kind: "Payment", lines: [{ address: me, unit, amount }] },
      {
        hash,
        inputs: [],
        outputs: [output(0, other, "1200000", amount), output(1, me, "1200000", amount)],
      },
    );
    expect(receipts).toHaveLength(1);
    expect(receipts[0].index).toBe(1);
    expect(receipts[0].assets.map((a) => a.amount)).toEqual([amount, "1200000"]);
    expect(walletCsv("devnet", receipts, "koinly", "https://app.example")).toContain("1234567891.23456789,ABC");
    receipts[0].assets[0].decimals = null;
    expect(canImport(receipts)).toBe(false);
    expect(() => walletCsv("devnet", receipts, "koinly", "https://app.example")).toThrow();
    expect(walletCsv("devnet", receipts, "detailed", "https://app.example")).toContain(amount + "," + unit);
  });

  it("requires a real spending input for the account on a payslip", () => {
    const item: Candidate = { ...candidate, kind: "Payment", lines: [{ address: me, unit: "lovelace", amount: "3000000" }] };
    const input = { ...output(0, other, "3200000"), tx_hash: source };
    const read = (flags: { reference?: boolean; collateral?: boolean }) =>
      verifyReceipts(
        "devnet",
        key,
        item,
        { hash, inputs: [{ ...input, ...flags }], outputs: [body.outputs[0]] },
        10,
        time,
        "200000",
        new Map(),
        other,
      );
    expect(read({})).toHaveLength(1);
    expect(() => read({ reference: true })).toThrow();
    expect(() => read({ collateral: true })).toThrow();
  });

  it("doesn’t count a recipient's own ADA top-up or change as earnings", () => {
    const item: Candidate = { ...candidate, kind: "Schedule release", lines: [{ address: me, unit: "lovelace", amount: "800000", index: 0 }] };
    const receipts = verify(item, {
      hash,
      inputs: [{ ...output(0, me, "2000000"), tx_hash: source }],
      outputs: [output(0, me, "1200000"), output(1, me, "1400000")],
    });
    expect(receipts[0].assets[0]).toMatchObject({ amount: "800000", output: "1200000" });
    expect(receipts[0].fee).toBe("200000");
  });

  it("keeps a vesting's released reserve, delivered ADA, and fee distinct", () => {
    const receipts = verify(
      { ...candidate, kind: "Schedule release", lines: [{ address: me, unit, amount: "42", releasedAda: "2000000", index: 0 }] },
      { hash, inputs: [{ ...output(0, other, "2000000", "42"), tx_hash: source }], outputs: [output(0, me, "1800000", "42")] },
    );
    expect(receipts[0].assets[1]).toMatchObject({ unit: "lovelace", amount: "2000000", output: "1800000" });
    expect(receipts[0].fee).toBe("200000");
  });
});

describe("Stream stop receipts", () => {
  const stream = hexToBech32("70" + "31".repeat(28));
  const account = hexToBech32("70" + "32".repeat(28));
  const line = {
    address: me,
    unit: "lovelace",
    amount: "1200000",
    index: 2,
    earned: "800000",
    stopTopUp: "400000",
  };
  const item: Candidate = { ...candidate, kind: "Stream stop", lines: [line] };
  const tx: LedgerBody = {
    hash,
    inputs: [
      { ...output(0, me, "2000000"), tx_hash: source },
      { ...output(1, stream, "2800000"), tx_hash: hash },
      { ...output(2, account, "5000000"), tx_hash: hash },
    ],
    outputs: [output(0, me, "1400000"), output(1, account, "7000000"), { ...output(2, me, "1200000"), inline_datum: "01" }],
  };

  it("credits the tagged payout less the recipient’s own top-up, then charges only their fee", () => {
    const receipts = verify(item, tx);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ index: 2, fee: "200000", assets: [{ amount: "800000", output: "1200000" }] });
    expect(walletCsv("devnet", receipts, "koinly", "https://app.example")).toContain(",,,0.8,ADA,0.2,ADA,");
    expect(walletCsv("devnet", receipts, "detailed", "https://app.example")).toContain("0.8,800000,lovelace,1200000,0.2,");
  });

  it("reconciles two tagged outputs to the same recipient as a group and charges a signing recipient once", () => {
    const lines = [line, { ...line, index: 3 }];
    const joint = {
      ...tx,
      inputs: [...tx.inputs, { ...output(3, stream, "2800000"), tx_hash: hash }],
      outputs: [output(0, me, "1000000"), output(1, account, "9000000"), tx.outputs[2], { ...tx.outputs[2], output_index: 3 }],
    };
    const self = verify({ ...item, lines }, joint);
    expect(self.map(r => [r.index, r.assets[0].amount, r.fee])).toEqual([[2, "800000", "200000"], [3, "800000", undefined]]);
    const external = {
      ...joint, inputs: [{ ...joint.inputs[0], address: other }, ...joint.inputs.slice(1)],
      outputs: [{ ...joint.outputs[0], address: other }, ...joint.outputs.slice(1)],
    };
    expect(verify({ ...item, lines }, external).map(r => r.assets[0].amount)).toEqual(["1200000", "1200000"]);
    expect(() => verify(item, external)).toThrow();
    expect(() => verify({ ...item, lines: [line, line] }, external)).toThrow();
  });

  it("counts ADA supplied by another payer and ignores recipient collateral and reference inputs", () => {
    const receipts = verify(item, {
      ...tx,
      inputs: [
        { ...tx.inputs[0], address: other },
        ...tx.inputs.slice(1),
        { ...output(4, me, "10000000"), collateral: true, tx_hash: hash },
        { ...output(5, me, "10000000"), reference: true, tx_hash: hash },
      ],
      outputs: [{ ...tx.outputs[0], address: other }, ...tx.outputs.slice(1)],
    });
    expect(receipts[0].assets).toMatchObject([{ amount: "1200000", output: "1200000" }]);
    expect(receipts[0].fee).toBeUndefined();
  });

  it("does not count the token recipient’s own output minimum as an ADA receipt", () => {
    const tokenStop = { ...line, unit, amount: "42", earned: "42", stopTopUp: "1200000" };
    const receipts = verify(
      { ...item, lines: [tokenStop] },
      {
        hash,
        inputs: [{ ...output(0, me, "4000000", "12"), tx_hash: source }, { ...output(1, stream, "2000000", "42"), tx_hash: hash }, tx.inputs[2]],
        outputs: [output(0, me, "2600000", "12"), tx.outputs[1], { ...output(2, me, "1200000", "42"), inline_datum: "01" }],
      },
    );
    expect(receipts[0]).toMatchObject({ index: 2, fee: "200000", assets: [{ unit, amount: "42", output: "42" }] });
    expect(receipts[0].assets).toHaveLength(1);
  });

  it("reconciles legacy drafts that included change and refuses an untagged payout", () => {
    const legacy = { ...item, lines: [{ address: me, unit: "lovelace", amount: "2600000" }] };
    expect(verify(legacy, tx)[0]).toMatchObject({ index: 2, fee: "200000", assets: [{ amount: "800000" }] });
    expect(() => verify(legacy, { ...tx, outputs: tx.outputs.map((o) => ({ ...o, inline_datum: null })) })).toThrow();
  });

  it("does not turn a pre-release stop’s change into a legacy receipt", () => {
    const legacy = { ...item, lines: [{ address: me, unit: "lovelace", amount: "1800000" }] };
    expect(verify(legacy, { ...tx, outputs: [output(0, me, "1800000"), output(1, account, "7800000")] })).toEqual([]);
  });

  it("rejects mismatches in the exact output, journal values and wallet movement", () => {
    for (const change of [{ index: 0 }, { amount: "2600000" }, { stopTopUp: "200000" }, { earned: "1200000" }])
      expect(() => verify({ ...item, lines: [{ ...line, ...change }] }, tx)).toThrow();
    expect(() => verify(item, { ...tx, outputs: [output(0, me, "1300000"), ...tx.outputs.slice(1)] })).toThrow();
  });
});
