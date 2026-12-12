import { describe, expect, it } from "vitest";
import { hexToBech32 } from "./address";
import { checkPaymentHeader, paymentOutputs, type PaymentHeader } from "./payment-record";
import type { LedgerBody } from "./server/wallet-receipts";
import type { ReadTx } from "./tx-read";

const txHash = "01".repeat(32);
const from = "02".repeat(32);
const script = "03".repeat(28);
const marker = script + "77616c6c6574";
const token = "04".repeat(28) + "0506";
const account = hexToBech32("70" + script);
const address = hexToBech32("60" + "06".repeat(28));
const signers = ["07".repeat(28), "08".repeat(28)];
const large = 9_007_199_254_740_993n;
const coin = (quantity: bigint, unit = "lovelace") => ({ unit, quantity: String(quantity) });

function fixture() {
  const payment = {
    txHash,
    fee: "300000",
    signers,
    signed: [...signers].reverse(),
    drafterKey: signers[0],
    payouts: [
      { address, label: "A", unit: "lovelace", amount: "2000000" },
      { address, label: "B", unit: token, amount: String(large) },
    ],
  };
  const tx: ReadTx = {
    inputs: [{ txHash: from, index: 1 }],
    collateral: [],
    referenceInputs: [],
    requiredSigners: [...signers],
    networkId: 0,
    validFrom: 10,
    validUntil: 100,
    fee: 300_000n,
    certificateDeposits: 0n,
    certificateRefunds: 0n,
    certificates: 0,
    mint: [],
    outputs: [
      {
        index: 0,
        address,
        datum: false,
        script: false,
        inlineDatum: null,
        value: { lovelace: 1_500_000n, assets: [{ unit: token, quantity: large }] },
      },
      { index: 1, address, datum: false, script: false, inlineDatum: null, value: { lovelace: 2_000_000n, assets: [] } },
      {
        index: 2,
        address: account,
        datum: true,
        script: false,
        inlineDatum: "abc",
        value: { lovelace: 3_000_000n, assets: [{ unit: marker, quantity: 1n }] },
      },
    ],
  };
  const ledger: LedgerBody = {
    hash: txHash,
    inputs: [{ address: account, tx_hash: from, output_index: 1, amount: [coin(6_800_000n), coin(1n, marker), coin(large, token)] }],
    outputs: [
      { output_index: 2, address: account, amount: [coin(3_000_000n), coin(1n, marker)], inline_datum: "abc" },
      { output_index: 0, address, amount: [coin(1_500_000n), coin(large, token)] },
      { output_index: 1, address, amount: [coin(2_000_000n)] },
    ],
  };
  const header: PaymentHeader = { hash: txHash, block_height: 222, fees: 300000, slot: 90, invalid: false };
  const verify = () => paymentOutputs("devnet", payment, account, marker, from + "#1", tx, ledger, new Map());
  return { tx, payment, header, ledger, verify };
}

describe("Full payment receipts", () => {
  it("reconciles every output, preserving integer precision and ADA accompanying a token", () => {
    const { tx, payment, header, verify } = fixture();
    checkPaymentHeader("devnet", payment, tx, signers, header);
    expect(verify()).toEqual([
      { index: 0, label: "B", address, unit: token, amount: String(large), ticker: null, decimals: 0, ada: "1500000" },
      { index: 1, label: "A", address, unit: "lovelace", amount: "2000000", ticker: "ADA", decimals: 6, ada: "2000000" },
    ]);
  });

  it("requires all approvals and verified signatures from the same body", () => {
    const { tx, payment, header } = fixture();
    for (const signed of [[], [signers[0]], [signers[0], signers[0]], [...signers, script]])
      expect(() => checkPaymentHeader("devnet", payment, tx, signed, header)).toThrow();
    payment.signed = [signers[0]];
    expect(() => checkPaymentHeader("devnet", payment, tx, signers, header)).toThrow();
  });

  it("fails closed on a different chain, invalid contract, slot, fee, hash or unconfirmed result", () => {
    const { tx, payment, header } = fixture();
    for (const patch of [
      { invalid: true },
      { valid_contract: false },
      { slot: 100 },
      { fees: "300001" },
      { hash: from },
      { block_height: 0 },
    ])
      expect(() => checkPaymentHeader("devnet", payment, tx, signers, { ...header, ...patch })).toThrow();
    expect(() => checkPaymentHeader("preprod", payment, tx, signers, header)).toThrow();
    expect(() => checkPaymentHeader("mainnet", payment, tx, signers, { ...header, valid_contract: true })).toThrow();
  });

  it("rejects inconsistent account inputs, output references, payment lines, change and attached ADA", () => {
    const mutations: ((f: ReturnType<typeof fixture>) => void)[] = [
      (f) => {
        f.ledger.inputs[0].address = address;
      },
      (f) => {
        f.ledger.inputs[0].output_index = 2;
      },
      (f) => {
        f.ledger.inputs[0].amount[0].quantity = "6800001";
      },
      (f) => {
        f.ledger.inputs[0].amount[1].quantity = "2";
      },
      (f) => {
        f.ledger.outputs[1].output_index = 1;
      },
      (f) => {
        f.ledger.outputs[0].inline_datum = "wrong";
      },
      (f) => {
        f.ledger.outputs[1].amount[0].quantity = "1500001";
      },
      (f) => {
        f.ledger.outputs[1].amount.push(coin(1n, token));
      },
      (f) => {
        f.ledger.outputs.pop();
      },
      (f) => {
        f.payment.payouts.pop();
      },
      (f) => {
        f.payment.payouts[1].amount = String(large - 1n);
      },
      (f) => {
        f.tx.outputs[1].address = account;
      },
    ];
    for (const mutate of mutations) {
      const f = fixture();
      mutate(f);
      expect(f.verify).toThrow();
    }
  });
});
