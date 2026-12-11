// One account's life on the local devnet, through the same builders the CLI
// and the web app call; every step logs its size, fee and budget. Runs when a
// devnet is up (INDEXER_URL, set by the devnet's `just test` or `just dev`)
// and skips otherwise. Excluded from the library build (`*.test.ts`).
import { existsSync } from "node:fs";

import { config } from "dotenv";
import { describe, expect, it } from "vitest";
import { type BuiltTx, deserializeAddress, MeshWallet, TxBuilder, YaciProvider } from "@meshsdk/core";

import { buildControlChange } from "./account/control.js";
import { type AccountRef, planAccount } from "./account/create.js";
import { ADA } from "./account/data.js";
import { buildDeposit } from "./account/deposit.js";
import { buildPayment, Refused } from "./account/pay.js";
import { buildApply, buildProposal } from "./account/records.js";
import { sendInOrder } from "./account/send.js";
import { type Loaded, loadAccount } from "./account/state.js";
import { bundledBlueprint } from "./blueprint.js";
import { chainTime } from "./chain-time.js";
import { resolveNetwork, waitForTx } from "./node.js";

for (const path of ["../.env", ".env"]) if (existsSync(path)) config({ path, override: false });
const url = (process.env.INDEXER_URL ?? "").trim();
const admin = (process.env.YACI_ADMIN_URL ?? "").trim();
const provider = new YaciProvider(url || "http://localhost:8080/api/v1/", admin || undefined);
let builder: TxBuilder;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));

async function person(name: string, lovelace = 0n) {
  const words = MeshWallet.brew() as string[];
  const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  if (lovelace > 0n) {
    for (let attempt = 0; ; attempt++) {
      try {
        await provider.addressTopup(address, (lovelace / 1_000_000n).toString());
        break;
      } catch (e) {
        if (attempt >= 5) throw e;
        await pause(3000);
      }
    }
    for (let i = 0; i < 30 && (await provider.fetchAddressUTxOs(address)).length === 0; i++) await pause(1000);
  }
  return { name, wallet, address, key: deserializeAddress(address).pubKeyHash };
}

const measured: Record<string, { bytes: number; fee: string; mem: string; cpu: string }> = {};
function note(what: string, tx: { tx: string; fee: bigint; exUnits: { mem: bigint; steps: bigint } }) {
  measured[what] = { bytes: tx.tx.length / 2, fee: tx.fee.toString(), mem: tx.exUnits.mem.toString(), cpu: tx.exUnits.steps.toString() };
  console.log(`  ${what.padEnd(22)} ${String(tx.tx.length / 2).padStart(6)} B  fee ${tx.fee}  mem ${tx.exUnits.mem}  cpu ${tx.exUnits.steps}`);
}

async function send(what: string, tx: BuiltTx, signers: MeshWallet[]) {
  note(what, tx);
  await tx.sign({ signers, partial: false });
  let hash: string;
  try {
    // Through the builder: its submit clears the shared read cache, so the next
    // build doesn't see what this one spent.
    await tx.submit();
    hash = tx.txHash;
  } catch (e) {
    console.log("  inputs", tx.inputs.map((i) => `${i.txHash.slice(0, 8)}#${i.outputIndex} ${i.address.slice(0, 20)}`));
    console.log("  refs", tx.referenceInputs.map((i) => `${i.txHash.slice(0, 8)}#${i.outputIndex}`));
    console.log("  collateral", JSON.stringify(tx.collateral, (_, x) => (typeof x === "bigint" ? x.toString() : x)).slice(0, 300));
    throw e;
  }
  await waitForTx(provider, hash);
  // The indexer's address view can trail its transaction view: wait until no
  // address this transaction spent from still lists what it spent.
  const spent = new Set(tx.inputs.map((i) => `${i.txHash}#${i.outputIndex}`));
  for (const address of new Set(tx.inputs.map((i) => i.address))) {
    for (let i = 0; i < 40; i++) {
      const left = await provider.fetchAddressUTxOs(address);
      if (!left.some((u) => spent.has(`${u.input.txHash}#${u.input.outputIndex}`))) break;
      await pause(1000);
    }
  }
  return hash;
}

async function refused(what: string, attempt: () => Promise<unknown>, label: string) {
  try {
    await attempt();
  } catch (e) {
    if (e instanceof Refused) {
      console.log(`  ${what.padEnd(22)} refused: ${e.label} (${e.message})`);
      expect(e.label).toBe(label);
      return;
    }
    throw e;
  }
  throw new Error(`${what} was not refused`);
}

const DAY = 86_400_000;
const MINUTES = 60_000;

describe.skipIf(!url || bundledBlueprint === null)("an account's life on the devnet", () => {
  let alice: Awaited<ReturnType<typeof person>>;
  let bob: typeof alice;
  let carol: typeof alice;
  let dave: typeof alice;
  let ref: AccountRef;
  let loaded: Loaded;
  const reload = async () => (loaded = await loadAccount(provider, ref));

  it("opens a 2-of-3 account in five transactions", { timeout: 10 * MINUTES }, async () => {
    const network = await resolveNetwork(
      { network: "preprod", networkId: 0, provider: { kind: "yaci", url, adminUrl: admin }, mnemonic: [] },
      provider,
    );
    builder = new TxBuilder({ network, provider });
    // One at a time: the devnet faucet spends one output per top-up.
    alice = await person("alice", 2_000_000_000n);
    bob = await person("bob", 100_000_000n);
    carol = await person("carol", 300_000_000n);
    dave = await person("dave");
    const opened = await planAccount(
  builder,
  alice.wallet,
  {
    members: [alice.key, bob.key, carol.key],
    threshold: 2,
    overseers: [],
    overseerThreshold: 0,
    noticeMs: 60_000,
    payees: [dave.address, alice.address],
    maxFee: 2_000_000,
    deposits: [],
    terms: {
      endDate: null,
      returnAddress: alice.address,
      treasuryFunded: false,
      mode: { kind: "team" },
      assets: [{ asset: ADA, interval: 30 * DAY, cap: 50_000_000n, tiers: [] }],
      payees: [],
      scheduleTo: [],
      revenue: null,
    },
    opening: 100_000_000n,
  },
  { networkId: 0 },
  { ttlMs: 240_000 },
);
    ref = opened.ref;
    for (const step of opened.plan.steps) note(`open:${step.name}`, step);
    await sendInOrder(opened.plan, alice.wallet, provider);
    await reload();
    expect(loaded.wallet?.rules).toEqual({ periods: [], paid: [] });
    expect(loaded.signers.threshold).toBe(2);
  });

  it("takes a deposit from anyone", { timeout: 3 * MINUTES }, async () => {
    await send("deposit 50 by carol", await buildDeposit(builder, loaded, { lovelace: 50_000_000n }, carol.wallet), [carol.wallet]);
    await reload();
    expect(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity).toBe("150000000");
  });

  const pay = async (lovelace: bigint, signers: (typeof alice)[]) =>
  buildPayment({
    builder,
    loaded,
    payouts: [{ address: dave.address, assets: { lovelace } }],
    signers: signers.map((s) => s.key),
    payer: signers[0]!.wallet,
    from: await chainTime(provider),
    ttlMs: 240_000,
  });
  it("pays with two of three, the fee from the account", { timeout: 3 * MINUTES }, async () => {
    const paid = await pay(10_000_000n, [alice, bob]);
    expect(paid.tx.selectedInputs).toHaveLength(0);
    expect(paid.tx.outputs).toHaveLength(2);
    await send("pay 10 (2 of 3)", paid.tx, [alice.wallet, bob.wallet]);
    await reload();
    expect(loaded.wallet!.rules.periods[0]!.spent).toBe(10_000_000n + paid.fee);
  });

  it("refuses a payment over the period's cap, naming the rule", { timeout: MINUTES }, async () => {
    await refused("pay 45 (over the cap)", () => pay(45_000_000n, [alice, bob]), "over the period's cap");
  });

  it("pauses on one signer and resumes on the threshold", { timeout: 5 * MINUTES }, async () => {
    await send("pause by bob", await buildControlChange(builder, loaded, { kind: "pause" }, [bob.key], bob.wallet), [bob.wallet]);
    await reload();
    await refused("pay while paused", () => pay(1_000_000n, [alice, bob]), "the account is paused");
    await send(
      "resume (2 of 3)",
      await buildControlChange(builder, loaded, { kind: "resume" }, [alice.key, carol.key], alice.wallet),
      [alice.wallet, carol.wallet],
    );
    await reload();
    expect(loaded.control.record.paused).toBe(false);
  });

  it("changes its signers after the notice", { timeout: 8 * MINUTES }, async () => {
    await send(
  "propose 3 of 3",
  await buildProposal(
    builder,
    loaded,
    { which: "signers", members: [alice.key, bob.key, carol.key], threshold: 3 },
    [alice.key, bob.key],
    alice.wallet,
    await chainTime(provider),
    60_000,
  ),
  [alice.wallet, bob.wallet],
);
    await reload();
    expect(loaded.signers.pending?.threshold).toBe(3);
    const wait = Math.max(0, (loaded.signers.applyAfter ?? 0) - (await chainTime(provider))) + 3_000;
    await pause(wait);
    await send("apply (anyone)", await buildApply(builder, loaded, "signers", [], carol.wallet, await chainTime(provider)), [carol.wallet]);
    await reload();
    expect(loaded.signers.threshold).toBe(3);
    console.log("measured", json(measured));
  });
});
