import { expect, it } from "vitest";
import deployment from "../../../deployments/mainnet.json";
import { readLedgerActivity } from "./ledger-activity";
import { deploymentContext, publicActivity } from "./public-activity";

const index = publicActivity("mainnet", [], null);
const [webClaim, webLock, webPay, webDeposit, claim, lock, payment, deposit] = index;

it("lists the six published setup transactions and eight receipts only on mainnet", () => {
  expect(index).toHaveLength(14);
  expect(index.every((r) => r.slug === "yakusoku" && !r.signId && r.kind !== "reward")).toBe(true);
  const setup = index.filter((r) => r.kind === "setup").reverse();
  expect(setup.map((t) => t.hash)).toEqual(deployment.accounts.yakusoku.opened);
  expect(setup[0].outputs).toEqual(Object.values(deployment.accounts.yakusoku.seeds).map((s) => s.outputIndex));
  for (const { referenceScript: ref } of Object.values(deployment.scripts)) {
    if (ref) expect(setup.find((r) => r.hash === ref.txHash)?.outputs).toContain(ref.index);
  }
  expect(index.slice(0, 8).map((r) => r.outputs)).toEqual(Array(8).fill([0]));
  expect([webClaim, webLock, webPay, webDeposit].map((r) => r.movement?.amount.replace(/\s/g, "")))
    .toEqual(["₳1.735236", "₳2", "₳1.5", "₳5"]);
  expect([claim, lock, payment, deposit].map((r) => r.movement?.amount.replace(/\s/g, "")))
    .toEqual(["₳1.735647", "₳2", "₳1.25", "₳3"]);
  expect(index.map((r) => r.at)).toEqual(index.map((r) => r.at).sort((a, b) => b - a));
  expect(publicActivity("preprod", [], null)).toEqual([]);
  expect(publicActivity("devnet", [], null)).toEqual([]);
});

it("merges by hash, preserving app approvals and the confirmed ledger time", () => {
  const app = [webClaim, webLock, webPay, webDeposit].map((row, i) => ({
    ...row, outputs: [], title: "Schedule", at: 1, signId: i === 1 || i === 2 ? "approval-" + i : undefined,
    movement: { from: "Yakusoku", to: "owner", amount: "₳2", usd: "$2.00" },
  }));
  const records = publicActivity("mainnet", [...app, webPay, webLock], 1);
  expect(records).toHaveLength(14);
  expect(records[0]).toMatchObject({
    title: webClaim.title, at: 1797170299000,
    movement: { from: "Vesting contract", to: "Project wallet", amount: webClaim.movement?.amount },
  });
  expect(records[0].movement?.usd?.replace(/\s/g, "")).toBe("≈$1.74");
  expect(records[1]).toMatchObject({ signId: "approval-1", title: webLock.title, outputs: [0] });
  expect(records[2]).toMatchObject({ signId: "approval-2", title: webPay.title, outputs: [0] });
  expect(records[3]).toMatchObject({ title: webDeposit.title, at: 1797169686000 });
  expect(records[3].movement?.usd?.replace(/\s/g, "")).toBe("≈$5.00");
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


it("connects the web app claim to the second lock only, in both directions", async () => {
  const { tx, io, provider } = fixture();
  Object.assign(tx, { hash: webClaim.hash, block_height: 14323806, block_time: 1797170299, fees: "264764" });
  io.hash = webClaim.hash;
  io.outputs[0].amount[0].quantity = "1735236";
  const receipt = await readLedgerActivity(provider, "mainnet", webClaim.hash);
  if (!receipt?.valid) throw Error("Expected a successful claim");
  expect(deploymentContext("mainnet", receipt)).toBeNull();
  io.inputs[0].tx_hash = webLock.hash;
  expect(deploymentContext("mainnet", receipt)?.related).toBe(webLock.hash);

  Object.assign(tx, { hash: webLock.hash, block_height: 14323785, block_time: 1797169855, fees: "839767" });
  io.hash = webLock.hash;
  io.inputs[0] = { tx_hash: webPay.hash, ...point("5765955", 1) };
  io.outputs = [point("2000000"), point("2926188", 1)];
  const source = await readLedgerActivity(provider, "mainnet", webLock.hash);
  if (!source?.valid) throw Error("Expected a successful lock");
  expect(deploymentContext("mainnet", source)?.related).toBe(webClaim.hash);
});
