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
import { buildCardPayment, buildCardRevoke, type CardRef, cardTopUp, loadCard, planCard } from "./account/cards.js";
import { buildClose, buildStoreSweep } from "./account/close.js";
import { buildApply, buildProposal } from "./account/records.js";
import { sendInOrder } from "./account/send.js";
import { type Loaded, loadAccount } from "./account/state.js";
import { buildStreamClaim, buildStreamStop, loadStreams, streamPayout } from "./account/stream.js";
import { buildVestingClaim, buildVestingRecover, loadVestings, vestingPayout } from "./account/vesting.js";
import { accountWith, buildRuleSwap } from "./account/swap.js";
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

async function lovelaceOf(address: string): Promise<bigint> {
  const utxos = await provider.fetchAddressUTxOs(address);
  return utxos.reduce((sum, u) => sum + BigInt(u.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? "0"), 0n);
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
    console.log("  ledger:", String((e as { cause?: unknown }).cause ?? "").slice(0, 600));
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
  let erin: typeof alice;
  let ref: AccountRef;
  let cardRef: CardRef;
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
    dave = await person("dave", 20_000_000n);
    erin = await person("erin", 20_000_000n);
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
      // Past 40 ada in a period, all three must sign.
      assets: [{ asset: ADA, interval: 30 * DAY, cap: 50_000_000n, tiers: [{ over: 40_000_000n, needs: { members: 3 } }] }],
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
    const before = await lovelaceOf(alice.address);
    await sendInOrder(opened.plan, alice.wallet, provider);
    // What opening costs beyond the money put in: fees, and deposits that stay
    // with the account (reference scripts, records, stake registrations).
    const spent = before - (await lovelaceOf(alice.address)) - 100_000_000n;
    const fees = opened.plan.steps.reduce((sum, step) => sum + step.fee, 0n);
    console.log(`  open cost: ${spent} lovelace (fees ${fees}, held as deposits ${spent - fees})`);
    await reload();
    expect(loaded.wallet?.rules).toEqual({ periods: [], paid: [] });
    expect(loaded.signers.threshold).toBe(2);
  });

  it("takes a deposit from anyone", { timeout: 3 * MINUTES }, async () => {
    await send("deposit 50 by carol", await buildDeposit(builder, loaded, { lovelace: 50_000_000n }, carol.wallet), [carol.wallet]);
    await reload();
    expect(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity).toBe("150000000");
  });

  const pay = async (lovelace: bigint, signers: (typeof alice)[], payouts?: Parameters<typeof buildPayment>[0]["payouts"]) =>
  buildPayment({
    builder,
    loaded,
    payouts: payouts ?? [{ address: dave.address, assets: { lovelace } }],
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

  it("streams pay by the second: anyone pushes a claim, the team stops it", { timeout: 6 * MINUTES }, async () => {
    const now = await chainTime(provider);
    const record = {
      recipient: { kind: "key" as const, hash: dave.key },
      recipientAddress: dave.address,
      assets: [{ asset: ADA, total: 6_000_000n }],
      start: now,
      end: now + 30 * MINUTES,
      cliff: now,
      reserve: 2_000_000n,
    };
    const opened = await pay(0n, [alice, bob], [streamPayout(loaded, record)]);
    await send("stream 6 to dave", opened.tx, [alice.wallet, bob.wallet]);
    await reload();
    await pause(15_000);
    let [stream] = await loadStreams(provider, loaded);
    expect(stream!.record.end).toBe(record.end);
    await send("stream claim (dave)", await buildStreamClaim(builder, loaded, stream!, dave.wallet, await chainTime(provider)), [dave.wallet]);
    [stream] = await loadStreams(provider, loaded);
    const before = BigInt(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity);
    await send(
      "stream stop (2 of 3)",
      await buildStreamStop(builder, loaded, [stream!], [alice.key, bob.key], alice.wallet, await chainTime(provider)),
      [alice.wallet, bob.wallet],
    );
    await reload();
    expect(await loadStreams(provider, loaded)).toHaveLength(0);
    // What dave had not earned, and the reserve, came home.
    const after = BigInt(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity);
    expect(after - before).toBeGreaterThan(6_000_000n);
  });

  it("locks a vesting the beneficiary claims from", { timeout: 4 * MINUTES }, async () => {
    const now = await chainTime(provider);
    const opened = await pay(0n, [alice, bob], [
      vestingPayout(loaded, {
        beneficiary: { kind: "key", hash: dave.key },
        amounts: [{ asset: ADA, total: 5_000_000n }],
        start: now,
        end: now + 40_000,
        recovery: now + 70_000,
      }),
    ]);
    await send("vesting 5 to dave", opened.tx, [alice.wallet, bob.wallet]);
    await reload();
    await pause(15_000);
    const [v] = await loadVestings(provider, loaded);
    await send("vesting claim (dave)", await buildVestingClaim(builder, v!, dave.wallet, await chainTime(provider)), [dave.wallet]);
    const [left] = await loadVestings(provider, loaded);
    expect(BigInt(left!.utxo.output.amount[0]!.quantity)).toBeLessThan(5_000_000n);
  });

  it("refuses a payment past a tier without its signers", { timeout: MINUTES }, async () => {
    await refused("pay 20 (2 of 3)", () => pay(20_000_000n, [alice, bob]), "needs a higher approval tier");
  });

  it("issues a card for erin with two signers", { timeout: 4 * MINUTES }, async () => {
    const issued = await planCard(
      builder,
      loaded,
      { holder: erin.key, interval: DAY, cap: 3_000_000n, maxFee: 1_000_000, until: null },
      [alice.key, bob.key],
      alice.wallet,
      { ttlMs: 240_000 },
    );
    for (const step of issued.plan.steps) note(`card:${step.name}`, step);
    await sendInOrder(issued.plan, [alice.wallet, bob.wallet], provider);
    cardRef = issued.card.ref;
    const card = await loadCard(provider, loaded, cardRef);
    expect(card?.spent).toBe(0n);
  });

  it("changes its signers and its payees after one notice, then swaps its rules", { timeout: 8 * MINUTES }, async () => {
    const card = (await loadCard(provider, loaded, cardRef))!;
    const next = accountWith(ref, { payees: [...ref.settings.payees, card.scripts.address] });
    await send(
      "propose payees + card",
      await buildProposal(
        builder,
        loaded,
        {
          which: "terms",
          terms: { ...loaded.terms.record, rules: next.scripts.spenders.map((x) => x.hash), depositors: next.scripts.depositors.map((x) => x.hash) },
        },
        [alice.key, bob.key],
        alice.wallet,
        await chainTime(provider),
        60_000,
      ),
      [alice.wallet, bob.wallet],
    );
    await reload();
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
    await send("apply terms", await buildApply(builder, loaded, "terms", [], carol.wallet, await chainTime(provider)), [carol.wallet]);
    await reload();
    expect(loaded.signers.threshold).toBe(3);
    await refused("pay before the swap", () => pay(1_000_000n, [alice, bob, carol]), "rules out of date: swap them first");
    await send("swap rules (anyone)", await buildRuleSwap(builder, loaded, next.scripts, carol.wallet), [carol.wallet]);
    ref = next.ref;
    await reload();
    expect(loaded.wallet!.datum.spenders.map((e) => e.scriptHash).sort()).toEqual([...loaded.terms.record.rules].sort());
  });

  it("funds the card, which pays alone within its cap", { timeout: 5 * MINUTES }, async () => {
    const all = [alice, bob, carol];
    let card = (await loadCard(provider, loaded, cardRef))!;
    const topUp = cardTopUp(card, 5_000_000n);
    await send(
      "card top-up 5 (3 of 3)",
      (
        await buildPayment({
          builder,
          loaded,
          payouts: [topUp.payout],
          parts: topUp.parts,
          signers: all.map((p) => p.key),
          payer: alice.wallet,
          from: await chainTime(provider),
          ttlMs: 240_000,
        })
      ).tx,
      all.map((p) => p.wallet),
    );
    await reload();
    card = (await loadCard(provider, loaded, cardRef))!;
    const cardPay = (n: bigint) => buildCardPayment(builder, loaded, card, [{ address: dave.address, lovelace: n }], erin.wallet, Date.now());
    await send("card pays 1 (erin)", await buildCardPayment(builder, loaded, card, [{ address: dave.address, lovelace: 1_000_000n }], erin.wallet, await chainTime(provider)), [erin.wallet]);
    card = (await loadCard(provider, loaded, cardRef))!;
    expect(card.spent).toBeGreaterThan(1_000_000n);
    await refused("card pays 2 (cap)", () => cardPay(2_000_000n), "over the card's cap");
    await send("freeze card (bob)", await buildControlChange(builder, loaded, { kind: "freeze", card: card.scripts.wallet.hash }, [bob.key], bob.wallet), [bob.wallet]);
    await reload();
    await refused("card pays while frozen", () => cardPay(100_000n), "the card is frozen");
    await send(
      "unfreeze (3 of 3)",
      await buildControlChange(builder, loaded, { kind: "unfreeze", card: card.scripts.wallet.hash }, all.map((p) => p.key), alice.wallet),
      all.map((p) => p.wallet),
    );
    await reload();
    expect(loaded.control.record.frozen).toEqual([]);
  });

  it("revokes the card on one signer, everything home", { timeout: 3 * MINUTES }, async () => {
    const card = (await loadCard(provider, loaded, cardRef))!;
    await send("revoke card (carol)", await buildCardRevoke(builder, loaded, card, carol.key, carol.wallet), [carol.wallet]);
    await reload();
    expect(await loadCard(provider, loaded, cardRef)).toBeNull();
  });

  it("takes back what a vesting left after its recovery date", { timeout: 3 * MINUTES }, async () => {
    const vestings = await loadVestings(provider, loaded);
    // Earlier steps usually outlast the recovery date; wait out the rest.
    const opens = Math.max(...vestings.map((v) => v.record.recoveryTime));
    while ((await chainTime(provider)) <= opens) await pause(2000);
    await send("vesting recover (anyone)", await buildVestingRecover(builder, loaded, vestings, carol.wallet, await chainTime(provider)), [carol.wallet]);
    await reload();
    expect(await loadVestings(provider, loaded)).toHaveLength(0);
  });

  it("pays past the tier with all three", { timeout: 3 * MINUTES }, async () => {
    const all = [alice, bob, carol];
    await send("pay 15 (3 of 3, tier)", (await pay(15_000_000n, all)).tx, all.map((p) => p.wallet));
    await reload();
  });

  it("closes, everything home, the record kept", { timeout: 3 * MINUTES }, async () => {
    const all = [alice, bob, carol];
    const held = BigInt(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity);
    const closing = await buildClose(builder, loaded, all.map((p) => p.key), alice.wallet, await chainTime(provider));
    const home = closing.outputs.find((o) => o.address === alice.address && !o.change);
    expect(home?.value.lovelace).toBe(held);
    await send("close (3 of 3)", closing, all.map((p) => p.wallet));
    await reload();
    expect(loaded.wallet).toBeNull();
    expect(loaded.control.record.closed).toBe(true);
  });

  it("sends the store's reference scripts home after the close", { timeout: 3 * MINUTES }, async () => {
    const all = [alice, bob, carol];
    const stored = await provider.fetchAddressUTxOs(loaded.scripts.addresses.store);
    const held = stored.reduce((sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")!.quantity), 0n);
    const sweep = await buildStoreSweep(builder, provider, loaded, all.map((p) => p.key), carol.wallet);
    expect(sweep.outputs.find((o) => o.address === alice.address && !o.change)?.value.lovelace).toBe(held);
    await send(`store sweep (${stored.length} scripts)`, sweep, [carol.wallet, alice.wallet, bob.wallet]);
    expect(await provider.fetchAddressUTxOs(loaded.scripts.addresses.store)).toHaveLength(0);
    console.log(`  store returned ${held} lovelace`);
    console.log("measured", json(measured));
  });
});
