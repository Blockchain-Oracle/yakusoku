import { expect, it } from "vitest";
import deployment from "../../../deployments/mainnet.json";
import { readLedgerActivity } from "./ledger-activity";
import { deploymentContext, publicActivity } from "./public-activity";

const index = publicActivity("mainnet", [], null);
const [claim, lock, payment, deposit] = index;

it("lists the six published setup transactions and four receipts only on mainnet", () => {
  expect(index).toHaveLength(10);
  expect(index.every((r) => r.slug === "yakusoku" && !r.signId && r.kind !== "reward")).toBe(true);
  const setup = index.filter((r) => r.kind === "setup").reverse();
  expect(setup.map((t) => t.hash)).toEqual(deployment.accounts.yakusoku.opened);
  expect(setup[0].outputs).toEqual(Object.values(deployment.accounts.yakusoku.seeds).map((s) => s.outputIndex));
  for (const { referenceScript: ref } of Object.values(deployment.scripts)) {
    if (ref) expect(setup.find((r) => r.hash === ref.txHash)?.outputs).toContain(ref.index);
  }
  expect([claim, lock, payment, deposit].map((r) => r.outputs)).toEqual([[0], [0], [0], [0]]);
  expect([claim, lock, payment, deposit].map((r) => r.movement?.amount.replace(/\s/g, "")))
    .toEqual(["₳1.735647", "₳2", "₳1.25", "₳3"]);
  expect(index.map((r) => r.at)).toEqual(index.map((r) => r.at).sort((a, b) => b - a));
  expect(publicActivity("preprod", [], null)).toEqual([]);
  expect(publicActivity("devnet", [], null)).toEqual([]);
});

it("merges by hash, preserving app approvals and the confirmed ledger time", () => {
  const app = { ...payment, outputs: [], signId: "approved", at: 0, movement: undefined };
  const records = publicActivity("mainnet", [app, payment, payment], null);
  expect(records).toHaveLength(10);
  expect(records[2]).toEqual({ ...payment, signId: "approved" });
});

const point = (quantity: string, output_index = 0) => ({
  address: "destination", output_index, amount: [{ unit: "lovelace", quantity }],
});
function fixture() {
  const tx = { hash: claim.hash, block_height: 14323717, block_time: 1797168579, fees: "264353", valid_contract: true };
  const io = {
    hash: claim.hash,
    inputs: [
      { tx_hash: lock.hash, ...point("2000000") },
      { tx_hash: deposit.hash, ...point("14637534", 1), collateral: true },
      { tx_hash: payment.hash, ...point("8000000"), reference: true },
    ],
    outputs: [point("1735647"), { ...point("14241004", 1), collateral: true }],
  };
  const provider = { get: async (path: string) => path.endsWith("/utxos") ? io : tx };
  return { provider, tx, io };
}

it.each(["mainnet", "preprod", "devnet"] as const)("excludes collateral and reference inputs on %s", async (network) => {
  const { provider, io } = fixture();
  const result = await readLedgerActivity(provider, network, claim.hash);
  expect(result?.inputs).toEqual([io.inputs[0]]);
  expect(result?.outputs).toEqual([io.outputs[0]]);
});

it("only links a net claim that reconciles the exact lock, fee and amount received", async () => {
  const { provider, io } = fixture();
  const receipt = await readLedgerActivity(provider, "mainnet", claim.hash);
  if (!receipt?.valid) throw Error("Expected a successful claim");
  expect(deploymentContext("mainnet", receipt)?.related).toBe(lock.hash);
  expect(deploymentContext("preprod", receipt)).toBeNull();
  io.inputs[0].tx_hash = deposit.hash;
  expect(deploymentContext("mainnet", receipt)).toBeNull();
  io.inputs[0].tx_hash = lock.hash;
  io.outputs[0].amount[0].quantity = "1735648";
  expect(deploymentContext("mainnet", receipt)).toBeNull();
});

it("does not show failed, mismatched or ambiguous outputs", async () => {
  const { provider, tx, io } = fixture();
  tx.valid_contract = false;
  expect(await readLedgerActivity(provider, "mainnet", claim.hash)).toEqual({ valid: false });
  tx.valid_contract = true;
  expect(await readLedgerActivity(provider, "mainnet", lock.hash)).toBeNull();
  io.outputs.push(point("1"));
  expect(await readLedgerActivity(provider, "mainnet", claim.hash)).toBeNull();
});
