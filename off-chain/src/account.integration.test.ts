// One account's life on the local devnet, through the same builders the CLI
// and the web app call; every step logs its size, fee and budget. Runs when a
// devnet is up (INDEXER_URL, set by the devnet's `just test` or `just dev`)
// and skips otherwise. Excluded from the library build (`*.test.ts`).
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { config } from "dotenv";
import { afterAll, describe, expect, it } from "vitest";
import { type BuiltTx, deserializeAddress, mConStr0, MeshWallet, output, TxBuilder, YaciProvider } from "@meshsdk/core";
import { Address as CardanoAddress, HexBlob } from "@meshsdk/core-cst";
import { type CoreDeployment, nodeAddress, type RegistryNode } from "@contracts-library/meshjs";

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
import { buildLaunch, deriveToken, launchSeedOutput, type LaunchRef, type TokenTerms, tokenDeposit, tokenUnits } from "./account/launch.js";
import {
  buildAccept,
  buildDaoOpen,
  buildEndVoting,
  buildPropose,
  buildStake,
  buildTally,
  buildVote,
  type Dao,
  daoSettingsUtxo,
  daoStoreSteps,
  executionParts,
  type Payload,
  type ProposalState,
  withStoredScripts,
} from "./account/dao.js";
import {
  type AirdropEntry,
  airdropOpening,
  buildAirdropClaim,
  buildAirdropReturn,
  buildAirdropStore,
  loadShards,
  type ShardList,
  shardList,
} from "./account/airdrop.js";
import { addressKey, amountValue } from "./account/keys.js";
import { explain } from "./account/refusals.js";
import { buildBurnPoints, buildPurchase, pointsUnit } from "./account/points.js";
import {
  buildRevenueSweep,
  buildSeasonClaim,
  buildSeasonClaims,
  buildSeasonClose,
  buildSeasonPost,
  loadRevenue,
  loadSeasons,
  type SeasonBook,
  seasonBook,
  seasonOpening,
  seasonStoreSteps,
  type SeasonTerms,
} from "./account/season.js";
import { storedScripts, type StoredScripts } from "./account/refs.js";
import { buildMilestoneRelease, buildMilestoneReturn, loadGrants, type MilestoneTerms, milestonePayout } from "./account/milestone.js";
import {
  type AccountBond,
  bondRecord,
  bondStoreSteps,
  type BondTerms,
  buildBondOpen,
  buildBondRegister,
  joinParts,
  vaultParts,
  withBondScripts,
} from "./account/bond.js";
import { bundledBlueprint } from "./blueprint.js";
import { buildMembership, readMembership, type MembershipAction } from "./account/membership.js";
import { deployCore } from "../devnet-cip113/deploy.js";
import { chainTime } from "./chain-time.js";
import { resolveNetwork, waitForTx } from "./node.js";

for (const path of ["../.env", ".env"]) if (existsSync(path)) config({ path, override: false });
const url = (process.env.INDEXER_URL ?? "").trim();
const admin = (process.env.YACI_ADMIN_URL ?? "").trim();
const provider = new YaciProvider(url || "http://localhost:8080/api/v1/", admin || undefined);
let builder: TxBuilder;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));

async function person(name: string, lovelace = 0n, reserveCollateral = false) {
  const words = MeshWallet.brew() as string[];
  const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  // Keep the same total but give repeat signers a separate collateral coin.
  // Otherwise their only pure ADA after the first spend may be all their change.
  const funding = reserveCollateral ? [lovelace - 5_000_000n, 5_000_000n] : [lovelace];
  for (const [index, amount] of funding.entries()) {
    if (amount <= 0n) continue;
    for (let attempt = 0; ; attempt++) {
      try {
        await provider.addressTopup(address, (amount / 1_000_000n).toString());
        break;
      } catch (e) {
        if (attempt >= 5) throw e;
        await pause(3000);
      }
    }
    for (let i = 0; i < 30 && (await provider.fetchAddressUTxOs(address)).length <= index; i++) await pause(1000);
  }
  return { name, wallet, address, key: deserializeAddress(address).pubKeyHash };
}

async function lovelaceOf(address: string): Promise<bigint> {
  const utxos = await provider.fetchAddressUTxOs(address);
  return utxos.reduce((sum, u) => sum + BigInt(u.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? "0"), 0n);
}

const measured: Record<string, { bytes: number; fee: string; mem: string; cpu: string }> = {};
// A ceiling's name carries the number its search found (the most shards, the
// largest batch): a new search replaces every earlier entry of its kind.
const replaced: RegExp[] = [];
function note(what: string, tx: { tx: string; fee: bigint; exUnits: { mem: bigint; steps: bigint } }) {
  measured[what] = { bytes: tx.tx.length / 2, fee: tx.fee.toString(), mem: tx.exUnits.mem.toString(), cpu: tx.exUnits.steps.toString() };
  console.log(`  ${what.padEnd(22)} ${String(tx.tx.length / 2).padStart(6)} B  fee ${tx.fee}  mem ${tx.exUnits.mem}  cpu ${tx.exUnits.steps}`);
}

// What every step measured, merged into deployments/measurements.json (the
// deploy command writes it into the network's record). Devnet, preprod and
// mainnet share every limit but memory: 16.5M on mainnet, 17.5M on preprod.
afterAll(() => {
  if (Object.keys(measured).length === 0) return;
  const file = "../deployments/measurements.json";
  const prior = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { transactions?: Record<string, unknown> }) : {};
  const doc = {
    measuredOn: "devnet",
    limits: { bytes: 16_384, mem: { mainnet: "16500000", preprod: "17500000" }, cpu: "10000000000" },
    transactions: {
      ...Object.fromEntries(Object.entries(prior.transactions ?? {}).filter(([name]) => !replaced.some((r) => r.test(name)))),
      ...measured,
    },
  };
  writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
});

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
    // The builder's own check, or the script's label read back from its evaluation.
    const r = explain(e);
    if (r) {
      console.log(`  ${what.padEnd(22)} refused by the ${e instanceof Refused ? "builder" : "script"}: ${r.label} (${r.message})`);
      expect(r.label).toBe(label);
      return;
    }
    throw e;
  }
  throw new Error(`${what} was not refused`);
}

type Person = Awaited<ReturnType<typeof person>>;

/**
 * A terms change, start to end: the team proposes terms whose rules are the
 * account's under `settings`, the notice passes, anyone applies them and
 * swaps the wallet's rules. Returns the account's new ref.
 */
async function changeTermsOf(
  ref: AccountRef,
  team: Person[],
  anyone: Person,
  what: string,
  settings: Partial<AccountRef["settings"]>,
  extra: Partial<Loaded["terms"]["record"]> = {},
): Promise<AccountRef> {
  let loaded = await loadAccount(provider, ref);
  const before = loaded.terms.record;
  const next = accountWith(ref, settings);
  const terms = { ...loaded.terms.record, ...extra, rules: next.scripts.spenders.map((x) => x.hash), depositors: next.scripts.depositors.map((x) => x.hash) };
  const sameRules = terms.rules.join() === before.rules.join() && terms.depositors.join() === before.depositors.join();
  await send(
    `propose ${what}`,
    await buildProposal(builder, loaded, { which: "terms", terms }, team.map((p) => p.key), team[0]!.wallet, await chainTime(provider), 60_000),
    team.map((p) => p.wallet),
  );
  loaded = await loadAccount(provider, ref);
  while ((await chainTime(provider)) <= (loaded.terms.applyAfter ?? 0)) await pause(2000);
  await send(`apply ${what}`, await buildApply(builder, loaded, "terms", [], anyone.wallet, await chainTime(provider)), [anyone.wallet]);
  if (sameRules) return next.ref;
  loaded = await loadAccount(provider, ref);
  await send(`swap for ${what}`, await buildRuleSwap(builder, loaded, next.scripts, anyone.wallet), [anyone.wallet]);
  return next.ref;
}

const DAY = 86_400_000;
const MINUTES = 60_000;

// Skipped here on purpose: `just test` runs these cases again in its devnet stage, on a throwaway network.
// A devnet named in .env but stopped is one clear failure with the fix, not 47 connection errors.
const answers = url
  ? await fetch(url.replace(/\/$/, "") + "/blocks/latest", { signal: AbortSignal.timeout(4000) }).then((r) => r.ok, () => false)
  : false;
if (!url) console.info("skipped: the devnet end-to-end cases need a running devnet (INDEXER_URL). `just test-integration` starts one and runs them.");
else if (bundledBlueprint === null) console.info("skipped: no compiled blueprint. Run `just build-on-chain` first.");
const devnetUp = Boolean(url) && answers && bundledBlueprint !== null;
it.runIf(url && !answers)("the devnet named in INDEXER_URL answers", () => {
  throw new Error(
    `INDEXER_URL is ${url}, but no devnet answers there. Start it (just -f devnet/Justfile dev) or clear it from .env (just -f devnet/Justfile clean).`,
  );
});
describe.skipIf(!devnetUp)("an account's life on the devnet", () => {
  let alice: Awaited<ReturnType<typeof person>>;
  let bob: typeof alice;
  let carol: typeof alice;
  let dave: typeof alice;
  let erin: typeof alice;
  let ref: AccountRef;
  let cardRef: CardRef;
  let loaded: Loaded;
  const reload = async () => (loaded = await loadAccount(provider, ref));

  it("opens a 2-of-3 account in six transactions", { timeout: 10 * MINUTES }, async () => {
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
      points: null,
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
    const before = await lovelaceOf(alice.address);
    await sendInOrder(issued.plan, [alice.wallet, bob.wallet], provider);
    // A card grant's cost beyond fees: what stays as deposits (its records,
    // its wallet, its wallet script at the store, its rules' registrations).
    const spent = before - (await lovelaceOf(alice.address));
    const fees = issued.plan.steps.reduce((sum, step) => sum + step.fee, 0n);
    console.log(`  card grant cost: ${spent} lovelace (fees ${fees}, held as deposits ${spent - fees})`);
    cardRef = issued.card.ref;
    const card = await loadCard(provider, loaded, cardRef);
    expect(card?.spent).toBe(0n);
  });

  it("changes its signers and its payees after one notice, then swaps its rules", { timeout: 8 * MINUTES }, async () => {
    const card = (await loadCard(provider, loaded, cardRef))!;
    const next = accountWith(ref, { payees: [...(ref.settings.payees ?? []), card.scripts.address] });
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
    // Everything the wallet held, plus each rule's ₳2 stake deposit refunded by the close.
    const rules = BigInt(loaded.scripts.spenders.length + loaded.scripts.depositors.length);
    expect(home?.value.lovelace).toBe(held + 2_000_000n * rules);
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

describe.skipIf(!devnetUp)("a grant paid on delivery: milestones, reviewers, an arbiter", () => {
  let maria: Person;
  let sam: Person;
  let otto: Person;
  let pia: Person;
  let quinn: Person;
  let ref: AccountRef;
  let loaded: Loaded;
  const reload = async () => (loaded = await loadAccount(provider, ref));
  const EVIDENCE = "5eed".padEnd(64, "0");

  it("opens a one-signer account", { timeout: 10 * MINUTES }, async () => {
    if (!builder) {
      const network = await resolveNetwork({ network: "preprod", networkId: 0, provider: { kind: "yaci", url, adminUrl: admin }, mnemonic: [] }, provider);
      builder = new TxBuilder({ network, provider });
    }
    maria = await person("maria", 300_000_000n);
    sam = await person("sam", 20_000_000n, true);
    otto = await person("otto");
    pia = await person("pia");
    quinn = await person("quinn");
    const opened = await planAccount(
      builder,
      maria.wallet,
      {
        members: [maria.key],
        threshold: 1,
        overseers: [],
        overseerThreshold: 0,
        noticeMs: 30_000,
        payees: [sam.address],
        maxFee: 2_000_000,
        deposits: [],
        terms: {
          endDate: null,
          returnAddress: maria.address,
          treasuryFunded: false,
          mode: { kind: "team" },
          assets: [{ asset: ADA, interval: 30 * DAY, cap: 100_000_000n, tiers: [] }],
          payees: [{ payee: { kind: "key", hash: sam.key }, asset: ADA, total: 30_000_000n }],
          scheduleTo: [],
          revenue: null,
          points: null,
        },
        opening: 100_000_000n,
      },
      { networkId: 0 },
      { ttlMs: 240_000 },
    );
    ref = opened.ref;
    await sendInOrder(opened.plan, maria.wallet, provider);
    await reload();
  });

  it("funds two grants in one payment, each counted for its payee", { timeout: 3 * MINUTES }, async () => {
    const now = await chainTime(provider);
    const payee = { kind: "key" as const, hash: sam.key };
    // A design grant: ₳3 on delivery, then ₳4 vested over a minute; two of
    // two reviewers, or Quinn as arbiter.
    const design: MilestoneTerms = {
      payee,
      payeeAddress: sam.address,
      reviewers: [otto.key, pia.key],
      reviewersNeeded: 2,
      arbiter: quinn.key,
      tranches: [
        { amounts: [{ asset: ADA, total: 3_000_000n }], release: { kind: "atOnce" } },
        { amounts: [{ asset: ADA, total: 4_000_000n }], release: { kind: "vested", start: now, end: now + MINUTES } },
      ],
      deadline: now + DAY,
      reserve: 2_000_000n,
    };
    // A grant nobody releases before its two-minute deadline.
    const lapsed: MilestoneTerms = {
      ...design,
      reviewers: [otto.key],
      reviewersNeeded: 1,
      arbiter: null,
      tranches: [{ amounts: [{ asset: ADA, total: 5_000_000n }], release: { kind: "atOnce" } }],
      deadline: now + 2 * MINUTES,
    };
    const funded = await buildPayment({
      builder,
      loaded,
      payouts: [milestonePayout(loaded, design), milestonePayout(loaded, lapsed)],
      signers: [maria.key],
      payer: maria.wallet,
      from: now,
      ttlMs: 240_000,
    });
    await send("fund two grants", funded.tx, [maria.wallet]);
    await reload();
    expect(await loadGrants(provider, loaded)).toHaveLength(2);
    // ₳9 + ₳7 + both reserves count against Sam's ₳30 total.
    expect(loaded.wallet!.rules.paid[0]?.paid).toBe(16_000_000n);
  });

  const designGrant = async () => (await loadGrants(provider, loaded)).find((g) => g.terms.arbiter !== null)!;

  it("releases the first tranche on both reviewers, refusing one", { timeout: 3 * MINUTES }, async () => {
    const grant = await designGrant();
    await refused(
      "release (one reviewer)",
      async () => buildMilestoneRelease(builder, loaded, grant, EVIDENCE, [otto.key], sam.wallet, await chainTime(provider)),
      "needs the reviewers or the arbiter",
    );
    const before = await lovelaceOf(sam.address);
    await send(
      "release at once (2 reviewers)",
      await buildMilestoneRelease(builder, loaded, grant, EVIDENCE, [otto.key, pia.key], sam.wallet, await chainTime(provider)),
      [sam.wallet, otto.wallet, pia.wallet],
    );
    expect((await lovelaceOf(sam.address)) - before).toBeGreaterThan(2_000_000n);
    expect((await designGrant()).terms.tranches).toHaveLength(1);
  });

  it("releases the last tranche into a vesting on the arbiter alone; the reserve comes home", { timeout: 3 * MINUTES }, async () => {
    await reload();
    const held = BigInt(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity);
    await send(
      "release vested (arbiter, last)",
      await buildMilestoneRelease(builder, loaded, await designGrant(), EVIDENCE, [quinn.key], sam.wallet, await chainTime(provider)),
      [sam.wallet, quinn.wallet],
    );
    await reload();
    expect(await loadGrants(provider, loaded)).toHaveLength(1);
    const [vesting] = await loadVestings(provider, loaded);
    expect(vesting!.record.beneficiary).toEqual({ kind: "key", hash: sam.key });
    expect(BigInt(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity) - held).toBe(2_000_000n);
  });

  it("sends a lapsed grant home after its deadline, refusing it before", { timeout: 5 * MINUTES }, async () => {
    const [lapsed] = await loadGrants(provider, loaded);
    await refused(
      "return before deadline",
      async () => buildMilestoneReturn(builder, loaded, [lapsed!], sam.wallet, await chainTime(provider)),
      "before the deadline",
    );
    while ((await chainTime(provider)) <= lapsed!.terms.deadline + 1_000) await pause(3000);
    const held = BigInt(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity);
    await send("return a lapsed grant", await buildMilestoneReturn(builder, loaded, [lapsed!], sam.wallet, await chainTime(provider)), [sam.wallet]);
    await reload();
    expect(await loadGrants(provider, loaded)).toHaveLength(0);
    expect(BigInt(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity) - held).toBe(7_000_000n);
  });
});

describe.skipIf(!devnetUp)("a reward season and a revenue share on the devnet", () => {
  let sol: Person;
  let bo: Person;
  let cy: Person;
  let dee: Person;
  let ref: AccountRef;
  let loaded: Loaded;
  let stored: StoredScripts;
  const reload = async () => {
    loaded = await loadAccount(provider, ref);
    stored = await storedScripts(provider, loaded.scripts.addresses.store);
  };
  const seasonNamed = async (name: string) => (await loadSeasons(provider, loaded)).find((s) => s.name === name)!;
  const waitPast = async (t: number) => {
    while ((await chainTime(provider)) <= t) await pause(2000);
  };
  const held = (u: { output: { amount: { unit: string; quantity: string }[] } }) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")!.quantity);
  /** The team opens a season in one payment; its first list stands a window from the payment's end. */
  const open = async (what: string, terms: SeasonTerms) => {
    const now = await chainTime(provider);
    const until = builder.timeAt(builder.slotAt(now + 40_000));
    const opening = await seasonOpening(loaded, stored, terms, until, [sol.key]);
    const paid = await buildPayment({ builder, loaded, payouts: opening.payouts, parts: [opening.parts], signers: [sol.key], payer: sol.wallet, from: now, until });
    await send(what, paid.tx, [sol.wallet]);
    await reload();
    return opening.name;
  };
  const claim = async (what: string, name: string, book: SeasonBook, who: Person) => {
    const before = await lovelaceOf(who.address);
    const built = await buildSeasonClaim(builder, loaded, stored, await seasonNamed(name), book, who.address, dee.wallet, await chainTime(provider));
    await send(what, built.tx, [dee.wallet]);
    Object.assign(book, built.nextBook);
    expect((await lovelaceOf(who.address)) - before).toBe(built.paid);
    return built.paid;
  };

  let campaign: string;
  let campaignEnds: number;
  let book: SeasonBook;

  it("opens a one-signer account and stores the season scripts once", { timeout: 10 * MINUTES }, async () => {
    if (!builder) {
      const network = await resolveNetwork({ network: "preprod", networkId: 0, provider: { kind: "yaci", url, adminUrl: admin }, mnemonic: [] }, provider);
      builder = new TxBuilder({ network, provider });
    }
    // ₳128 of the account's own scripts, ₳150 opening, ₳70 of season scripts.
    sol = await person("sol", 600_000_000n);
    bo = await person("bo");
    cy = await person("cy");
    dee = await person("dee", 100_000_000n);
    const opened = await planAccount(
      builder,
      sol.wallet,
      {
        members: [sol.key],
        threshold: 1,
        overseers: [],
        overseerThreshold: 0,
        noticeMs: 30_000,
        payees: [],
        maxFee: 2_000_000,
        deposits: [],
        terms: {
          endDate: null,
          returnAddress: sol.address,
          treasuryFunded: false,
          mode: { kind: "team" },
          assets: [{ asset: ADA, interval: 30 * DAY, cap: 1_000_000_000n, tiers: [] }],
          payees: [],
          scheduleTo: [],
          revenue: null,
          points: null,
        },
        opening: 150_000_000n,
      },
      { networkId: 0 },
      { ttlMs: 240_000 },
    );
    ref = opened.ref;
    await sendInOrder(opened.plan, sol.wallet, provider);
    await reload();
    for (const step of seasonStoreSteps(loaded, stored)) await send(step.name, await step.build(builder, sol.wallet), [sol.wallet]);
    await reload();
    expect(stored.has(loaded.scripts.scripts.claims.hash) && stored.has(loaded.scripts.scripts.revenueIn.hash)).toBe(true);
  });

  it("opens a reward season with its budget; claims wait out the window", { timeout: 3 * MINUTES }, async () => {
    const entitled = [
      { address: bo.address, amount: 5_000_000n },
      { address: cy.address, amount: 3_000_000n },
    ];
    // Room for two dispute windows and a post between them.
    campaignEnds = (await chainTime(provider)) + 10 * MINUTES;
    campaign = await open("season: open a campaign", {
      asset: ADA,
      entitled,
      window: 20_000,
      ends: campaignEnds,
      release: { kind: "atOnce" },
      budget: 20_000_000n,
      reserve: 2_000_000n,
    });
    book = await seasonBook(entitled);
    await refused(
      "claim inside the window",
      async () => buildSeasonClaim(builder, loaded, stored, await seasonNamed(campaign), book, bo.address, dee.wallet, await chainTime(provider)),
      "the dispute window is open",
    );
    await refused(
      "close a running season",
      async () => buildSeasonClose(builder, loaded, stored, await seasonNamed(campaign), dee.wallet, await chainTime(provider)),
      "the season is still running",
    );
  });

  it("pays claims after the window, refuses a second, then pays what a new post adds", { timeout: 6 * MINUTES }, async () => {
    const s = await seasonNamed(campaign);
    await waitPast(s.datum.postedAt + s.datum.window);
    expect(await claim("season claim (first, empty claimed tree)", campaign, book, bo)).toBe(5_000_000n);
    await refused(
      "claim again",
      async () => buildSeasonClaim(builder, loaded, stored, await seasonNamed(campaign), book, bo.address, dee.wallet, await chainTime(provider)),
      "nothing more to claim",
    );
    await refused(
      "claim (not on the list)",
      async () => buildSeasonClaim(builder, loaded, stored, await seasonNamed(campaign), book, dee.address, dee.wallet, await chainTime(provider)),
      "not in the entitlement tree",
    );
    // The list is cumulative: Bo is now owed ₳7 in all.
    const next = [
      { address: bo.address, amount: 7_000_000n },
      { address: cy.address, amount: 3_000_000n },
    ];
    await refused(
      "post with no signature",
      async () => buildSeasonPost(builder, loaded, stored, await seasonNamed(campaign), next, [], sol.wallet, await chainTime(provider)),
      "only the team posts a root",
    );
    const posted = await buildSeasonPost(builder, loaded, stored, await seasonNamed(campaign), next, [sol.key], sol.wallet, await chainTime(provider));
    await send("season post", posted.tx, [sol.wallet]);
    book = await seasonBook(next, [{ address: bo.address, amount: 5_000_000n }]);
    await waitPast(posted.postedAt + 20_000);
    expect(await claim("season claim (update)", campaign, book, bo)).toBe(2_000_000n);
    expect(await claim("season claim (insert)", campaign, book, cy)).toBe(3_000_000n);
  });

  it("collects two campaigns with one signature and separate receipts", { timeout: 5 * MINUTES }, async () => {
    const start = await chainTime(provider);
    const entitled = [{ address: bo.address, amount: 3_000_000n }];
    const terms: SeasonTerms = {
      asset: ADA, entitled, window: 20_000, ends: start + 30 * DAY, release: { kind: "atOnce" }, budget: 4_000_000n, reserve: 2_000_000n,
    };
    const one = await open("season: first shared claim", terms);
    const two = await open("season: second shared claim", terms);
    const selections = await Promise.all([two, one].map(async name => ({ season: await seasonNamed(name), book: await seasonBook(entitled) })));
    await waitPast(Math.max(...selections.map(s => s.season.datum.postedAt + s.season.datum.window)));
    const before = await lovelaceOf(bo.address);
    const built = await buildSeasonClaims(builder, loaded, stored, selections, bo.address, dee.wallet, await chainTime(provider));
    expect(selections.every(s => s.book.claimed.size === 0)).toBe(true);
    await send("season claim (two campaigns)", built.tx, [dee.wallet]);
    expect((await lovelaceOf(bo.address)) - before).toBe(6_000_000n);
    const outputs = (await provider.fetchAddressUTxOs(bo.address)).filter(u => u.input.txHash === built.tx.txHash);
    expect(outputs).toHaveLength(2);
    for (const receipt of built.receipts) {
      const next = await seasonNamed(receipt.name);
      expect(next.datum.claimed).toBe(receipt.claimedRoot);
      expect(held(next.utxo)).toBe(3_000_000n);
      expect(held(outputs.find(o => o.input.outputIndex === receipt.outputIndex)!)).toBe(receipt.paid);
    }
  });

  it("fills the holders' pot at the revenue door", { timeout: 6 * MINUTES }, async () => {
    const pot = await open("season: open the revenue pot", {
      asset: ADA,
      entitled: [],
      window: 20_000,
      ends: (await chainTime(provider)) + 30 * DAY,
      release: { kind: "atOnce" },
      budget: 0n,
      reserve: 2_000_000n,
    });
    ref = await changeTermsOf(ref, [sol], dee, "revenue share", {}, { revenue: { share: 2_000, season: pot } });
    await reload();
    // Two customers pay: one with no datum at all, one with a note.
    await send(
      "revenue in",
      await builder.build(
        [
          output({ address: loaded.scripts.addresses.revenue, value: { lovelace: 10_000_000n } }),
          output({ address: loaded.scripts.addresses.revenue, value: { lovelace: 5_000_000n }, datum: { type: "inline", data: mConStr0([]) } }),
        ],
        { payer: dee.wallet },
      ),
      [dee.wallet],
    );
    const potBefore = held((await seasonNamed(pot)).utxo);
    const homeBefore = held(loaded.wallet!.utxo);
    const sweep = await buildRevenueSweep(builder, loaded, stored, await loadRevenue(provider, loaded), await seasonNamed(pot), dee.wallet);
    expect(sweep.toPot).toBe(3_000_000n);
    await send("revenue sweep (2 in)", sweep.tx, [dee.wallet]);
    await reload();
    expect(held((await seasonNamed(pot)).utxo) - potBefore).toBe(3_000_000n);
    expect(held(loaded.wallet!.utxo) - homeBefore).toBe(12_000_000n);
  });

  it("sends the campaign home after its end", { timeout: 8 * MINUTES }, async () => {
    await waitPast(campaignEnds);
    await reload();
    const s = await seasonNamed(campaign);
    const homeBefore = held(loaded.wallet!.utxo);
    await send("season close", await buildSeasonClose(builder, loaded, stored, s, dee.wallet, await chainTime(provider)), [dee.wallet]);
    await reload();
    // ₳20 budget − ₳10 claimed + the ₳2 reserve.
    expect(held(loaded.wallet!.utxo) - homeBefore).toBe(held(s.utxo));
    expect(held(s.utxo)).toBe(12_000_000n);
    expect(await seasonNamed(campaign)).toBeUndefined();
  });
});

describe.skipIf(!devnetUp)("points per purchase on the devnet", () => {
  let wren: Person;
  let yara: Person;
  let ref: AccountRef;
  let loaded: Loaded;

  it("gives a buyer the points a payment earns, refuses dust, and burns", { timeout: 10 * MINUTES }, async () => {
    if (!builder) {
      const network = await resolveNetwork({ network: "preprod", networkId: 0, provider: { kind: "yaci", url, adminUrl: admin }, mnemonic: [] }, provider);
      builder = new TxBuilder({ network, provider });
    }
    wren = await person("wren", 300_000_000n);
    yara = await person("yara", 60_000_000n, true);
    const opened = await planAccount(
      builder,
      wren.wallet,
      {
        members: [wren.key],
        threshold: 1,
        overseers: [],
        overseerThreshold: 0,
        noticeMs: 30_000,
        payees: [],
        maxFee: 2_000_000,
        deposits: [],
        terms: {
          endDate: null,
          returnAddress: wren.address,
          treasuryFunded: false,
          mode: { kind: "team" },
          assets: [{ asset: ADA, interval: 30 * DAY, cap: 100_000_000n, tiers: [] }],
          payees: [],
          scheduleTo: [],
          revenue: null,
          // Ten points per ada paid.
          points: { paidIn: ADA, numerator: 10n, denominator: 1_000_000n, name: "706f696e7473" },
        },
        opening: 20_000_000n,
      },
      { networkId: 0 },
      { ttlMs: 240_000 },
    );
    ref = opened.ref;
    await sendInOrder(opened.plan, wren.wallet, provider);
    loaded = await loadAccount(provider, ref);
    const unit = pointsUnit(loaded)!;
    const held = async () =>
      (await provider.fetchAddressUTxOs(yara.address)).reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0"), 0n);

    await refused("purchase of dust", () => buildPurchase(builder, loaded, { lovelace: 50_000n }, yara.address, yara.wallet), "points need a matching payment into the account");
    const bought = await buildPurchase(builder, loaded, { lovelace: 25_000_000n }, yara.address, yara.wallet);
    expect(bought.points).toBe(250n);
    await send("purchase 25, 250 points", bought.tx, [yara.wallet]);
    expect(await held()).toBe(250n);
    loaded = await loadAccount(provider, ref);
    expect(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity).toBe("45000000");
    await send("burn 40 points", await buildBurnPoints(builder, loaded, 40n, yara.wallet), [yara.wallet]);
    expect(await held()).toBe(210n);
  });
});

describe.skipIf(!devnetUp)("an airdrop on the devnet: shards, proofs, batch claims, the end", () => {
  let tara: Person;
  let relay: Person;
  let uma: Person;
  let vic: Person;
  let ref: AccountRef;
  let loaded: Loaded;
  let stored: StoredScripts;
  const reload = async () => {
    loaded = await loadAccount(provider, ref);
    stored = await storedScripts(provider, loaded.scripts.addresses.store);
  };
  /** A fresh enterprise address nobody holds the key to: anyone may push a claim to it. */
  const someone = () => CardanoAddress.fromBytes(HexBlob("60" + randomBytes(28).toString("hex"))).toBech32();
  const ADA_DROP = { asset: ADA, adaEach: 0n, release: { kind: "atOnce" as const }, reserve: 2_000_000n };
  const open = async (entries: AirdropEntry[], shards: number, endTime: number, what: string) => {
    const now = await chainTime(provider);
    const opening = await airdropOpening(loaded, stored, { ...ADA_DROP, entries, shards, endTime }, now);
    const paid = await buildPayment({ builder, loaded, payouts: opening.payouts, parts: [opening.parts], signers: [tara.key], payer: tara.wallet, from: now, ttlMs: 60_000 });
    await send(what, paid.tx, [tara.wallet]);
    await reload();
    return opening;
  };
  const shardNamed = async (name: string) => (await loadShards(provider, loaded)).find((s) => s.name === name)!;
  const claim = async (what: string, name: string, list: ShardList, addresses: string[]) => {
    const built = await buildAirdropClaim(builder, loaded, stored, await shardNamed(name), list, addresses, relay.wallet, await chainTime(provider));
    await send(what, built.tx, [relay.wallet]);
    return built;
  };

  let first: Awaited<ReturnType<typeof open>>;
  let lists: ShardList[];
  let endTime: number;

  it("opens a one-signer account and stores the airdrop script once", { timeout: 10 * MINUTES }, async () => {
    if (!builder) {
      const network = await resolveNetwork({ network: "preprod", networkId: 0, provider: { kind: "yaci", url, adminUrl: admin }, mnemonic: [] }, provider);
      builder = new TxBuilder({ network, provider });
    }
    // ₳146 of the account's own scripts, ₳450 opening: three measured lists
    // of ₳80 each and up to sixty shards' reserves.
    tara = await person("tara", 700_000_000n);
    relay = await person("relay", 50_000_000n);
    uma = await person("uma");
    vic = await person("vic");
    const opened = await planAccount(
      builder,
      tara.wallet,
      {
        members: [tara.key],
        threshold: 1,
        overseers: [],
        overseerThreshold: 0,
        noticeMs: 30_000,
        payees: [],
        // Above any fee a transaction can reach: the shard ceiling measured
        // here is the chain's (size, budget), not the fee cap's.
        maxFee: 5_000_000,
        deposits: [],
        terms: {
          endDate: null,
          returnAddress: tara.address,
          treasuryFunded: false,
          mode: { kind: "team" },
          assets: [{ asset: ADA, interval: 30 * DAY, cap: 1_000_000_000n, tiers: [] }],
          payees: [],
          scheduleTo: [],
          revenue: null,
          points: null,
        },
        opening: 450_000_000n,
      },
      { networkId: 0 },
      { ttlMs: 240_000 },
    );
    ref = opened.ref;
    await sendInOrder(opened.plan, tara.wallet, provider);
    await reload();
    await send("airdrop store", (await buildAirdropStore(builder, loaded, stored, tara.wallet))!, [tara.wallet]);
    await reload();
    expect(stored.has(loaded.scripts.scripts.airdrop.hash)).toBe(true);
  });

  it("opens a 12-person airdrop in two shards, the list approved as a whole", { timeout: 3 * MINUTES }, async () => {
    const entries: AirdropEntry[] = [
      { address: uma.address, amount: 3_000_000n },
      { address: vic.address, amount: 2_000_000n },
      ...Array.from({ length: 10 }, () => ({ address: someone(), amount: 2_000_000n })),
    ];
    endTime = (await chainTime(provider)) + 3 * MINUTES;
    first = await open(entries, 2, endTime, "airdrop: open 12 in 2 shards");
    expect(await loadShards(provider, loaded)).toHaveLength(2);
    lists = await Promise.all(first.shards.map((s) => shardList(s.entries)));
  });

  it("pays one claim, then a batch of three, refusing someone not on the list", { timeout: 3 * MINUTES }, async () => {
    const [one] = first.shards;
    await refused(
      "claim (not on the list)",
      async () => buildAirdropClaim(builder, loaded, stored, await shardNamed(one!.name), lists[0]!, [someone()], relay.wallet, await chainTime(provider)),
      "not on the list",
    );
    const before = await lovelaceOf(uma.address);
    await claim("airdrop claim x1 (12)", one!.name, lists[0]!, [uma.address]);
    expect((await lovelaceOf(uma.address)) - before).toBe(3_000_000n);
    await claim("airdrop claim x3 (12)", one!.name, lists[0]!, one!.entries.slice(1, 4).map((e) => e.address));
    expect(lists[0]!.entries.size).toBe(2);
  });

  it("sends both shards home after the end, refusing before", { timeout: 6 * MINUTES }, async () => {
    const shards = await loadShards(provider, loaded);
    await refused("return before the end", async () => buildAirdropReturn(builder, loaded, stored, shards, relay.wallet, await chainTime(provider)), "the airdrop is still open");
    while ((await chainTime(provider)) <= endTime + 1_000) await pause(3000);
    await reload();
    const held = BigInt(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity);
    const out = shards.reduce((sum, s) => sum + BigInt(s.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity), 0n);
    await send("airdrop return (2 shards)", await buildAirdropReturn(builder, loaded, stored, shards, relay.wallet, await chainTime(provider)), [relay.wallet]);
    await reload();
    expect(await loadShards(provider, loaded)).toHaveLength(0);
    expect(BigInt(loaded.wallet!.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity) - held).toBe(out);
  });

  it("measures how many shards one opening holds", { timeout: 6 * MINUTES }, async () => {
    // Dust entries: a shard's reserve is what it holds; the outputs and their
    // NFTs are what cost.
    for (let k = 60; k >= 5; k -= 5) {
      const entries = Array.from({ length: 2 * k }, () => ({ address: someone(), amount: 1n }));
      const now = await chainTime(provider);
      let paid: Awaited<ReturnType<typeof buildPayment>>;
      try {
        const opening = await airdropOpening(loaded, stored, { ...ADA_DROP, entries, shards: k, endTime: now + 60 * MINUTES }, now);
        paid = await buildPayment({ builder, loaded, payouts: opening.payouts, parts: [opening.parts], signers: [tara.key], payer: tara.wallet, from: now, ttlMs: 60_000 });
      } catch (e) {
        console.log(`  open ${k} shards: ${(explain(e)?.message ?? String((e as Error).message)).slice(0, 160)}`);
        continue;
      }
      if (paid.tx.tx.length / 2 > 16_384 || paid.tx.exUnits.mem > 16_500_000n || paid.tx.exUnits.steps > 10_000_000_000n) {
        console.log(`  open ${k} shards: ${paid.tx.tx.length / 2} B, mem ${paid.tx.exUnits.mem}, cpu ${paid.tx.exUnits.steps}: over mainnet's limits`);
        continue;
      }
      replaced.push(/^airdrop: open \d+ shards$/);
      await send(`airdrop: open ${k} shards`, paid.tx, [tara.wallet]);
      console.log(`  largest opening: ${k} shards, fee ₳${Number(paid.tx.fee) / 1e6}`);
      await reload();
      break;
    }
  });

  it("measures a claim against 1k, 10k and 100k entries: alone, three, and the largest batch that fits", { timeout: 20 * MINUTES }, async () => {
    for (const n of [1_000, 10_000, 100_000]) {
      // Forty entries worth paying, the rest dust: the proofs are what cost.
      const real = Array.from({ length: 40 }, () => ({ address: someone(), amount: 2_000_000n }));
      const entries = [...real, ...Array.from({ length: n - real.length }, () => ({ address: someone(), amount: 1n }))];
      const opening = await open(entries, 1, (await chainTime(provider)) + 60 * MINUTES, `airdrop: open ${n}`);
      const name = opening.shards[0]!.name;
      const list = await shardList(opening.shards[0]!.entries);
      await claim(`airdrop claim x1 (${n})`, name, list, [real[0]!.address]);
      await claim(`airdrop claim x3 (${n})`, name, list, real.slice(1, 4).map((e) => e.address));
      // The largest batch under mainnet's limits (16 KB, 16.5M memory, 10B CPU).
      const rest = real.slice(4).map((e) => e.address);
      for (let k = rest.length; k >= 4; k--) {
        const batch = rest.slice(0, k);
        let built: Awaited<ReturnType<typeof buildAirdropClaim>> | null = null;
        try {
          built = await buildAirdropClaim(builder, loaded, stored, await shardNamed(name), list, batch, relay.wallet, await chainTime(provider));
        } catch {
          continue; // over the devnet's budget: the list is as it was
        }
        const fits = built.tx.tx.length / 2 <= 16_384 && built.tx.exUnits.mem <= 16_500_000n && built.tx.exUnits.steps <= 10_000_000_000n;
        if (!fits) {
          for (const address of batch) {
            await list.tree.insert(Buffer.from(addressKey(address), "hex"), Buffer.from(amountValue(2_000_000n), "hex"));
            list.entries.set(address, 2_000_000n);
          }
          continue;
        }
        replaced.push(new RegExp(`^airdrop claim x\\d+ \\(${n}\\)$`));
        await send(`airdrop claim x${k} (${n})`, built.tx, [relay.wallet]);
        console.log(`  largest batch at ${n}: ${k}`);
        break;
      }
    }
  });
});

describe.skipIf(!devnetUp)("a community account on the devnet: its token, its vote", () => {
  let frank: Awaited<ReturnType<typeof person>>;
  let grace: typeof frank;
  let heidi: typeof frank;
  let ref: AccountRef;
  let loaded: Loaded;
  let launch: LaunchRef;
  let fungible: string;
  let dao: Dao;
  const reload = async () => (loaded = await loadAccount(provider, ref));
  const team = () => [frank, grace];
  const TOKEN: TokenTerms = { name: "Kumo", ticker: "KUMO", decimals: 0, supply: 1_000_000n, description: "The walk's token" };

  async function changeTerms(what: string, settings: Partial<AccountRef["settings"]>, extra: Partial<Loaded["terms"]["record"]> = {}) {
    ref = await changeTermsOf(ref, team(), heidi, what, settings, extra);
    await reload();
  }

  it("opens a 2-of-2 team account", { timeout: 10 * MINUTES }, async () => {
    if (!builder) {
      const network = await resolveNetwork({ network: "preprod", networkId: 0, provider: { kind: "yaci", url, adminUrl: admin }, mnemonic: [] }, provider);
      builder = new TxBuilder({ network, provider });
    }
    frank = await person("frank", 1_000_000_000n);
    grace = await person("grace", 50_000_000n);
    heidi = await person("heidi", 50_000_000n);
    const opened = await planAccount(
      builder,
      frank.wallet,
      {
        members: [frank.key, grace.key],
        threshold: 2,
        overseers: [],
        overseerThreshold: 0,
        noticeMs: 30_000,
        payees: [frank.address, heidi.address],
        maxFee: 2_000_000,
        deposits: [],
        terms: {
          endDate: null,
          returnAddress: frank.address,
          treasuryFunded: false,
          mode: { kind: "team" },
          assets: [{ asset: ADA, interval: 30 * DAY, cap: 100_000_000n, tiers: [] }],
          payees: [],
          scheduleTo: [],
          revenue: null,
          points: null,
        },
        opening: 60_000_000n,
      },
      { networkId: 0 },
      { ttlMs: 240_000 },
    );
    ref = opened.ref;
    await sendInOrder(opened.plan, frank.wallet, provider);
    await reload();
  });

  it("launches its token: a seed at the store, the wallet allowed to take it, then one mint", { timeout: 6 * MINUTES }, async () => {
    const seeded = await builder.build([launchSeedOutput(loaded.scripts)], { payer: frank.wallet });
    await send("launch seed", seeded, [frank.wallet]);
    const index = seeded.outputs.findIndex((o) => o.address === loaded.scripts.addresses.store);
    launch = { seed: { txHash: seeded.txHash, outputIndex: index } };
    const token = deriveToken(loaded.scripts, launch.seed);
    fungible = tokenUnits(token, TOKEN.name).fungible;
    await refused("launch before the swap", () => buildLaunch(builder, provider, loaded, launch, TOKEN, team().map((p) => p.key), frank.wallet), "rules out of date: swap them first");
    await changeTerms("deposits + token", { deposits: [...ref.settings.deposits, tokenDeposit(token)] });
    await send("launch 1,000,000 KUMO", await buildLaunch(builder, provider, loaded, launch, TOKEN, team().map((p) => p.key), frank.wallet), team().map((p) => p.wallet));
    await reload();
    expect(loaded.wallet!.utxo.output.amount.find((a) => a.unit === fungible)?.quantity).toBe("1000000");
    await refused("launch again", () => buildLaunch(builder, provider, loaded, launch, TOKEN, team().map((p) => p.key), frank.wallet), "the token mints once: its seed must be spent");
    const handout = await buildPayment({
      builder,
      loaded,
      payouts: [
        { address: frank.address, assets: { [fungible]: 300n } },
        { address: heidi.address, assets: { [fungible]: 300n } },
      ],
      signers: team().map((p) => p.key),
      payer: frank.wallet,
      from: await chainTime(provider),
      ttlMs: 240_000,
    });
    await send("pay 300 KUMO to two holders", handout.tx, team().map((p) => p.wallet));
    await reload();
  });

  it("opens its DAO and hands spending to the holders' vote", { timeout: 6 * MINUTES }, async () => {
    const seed = (await frank.wallet.getUtxos()).find((u) => u.output.amount.length === 1)!;
    const opened = await buildDaoOpen(
      builder,
      loaded,
      seed,
      fungible,
      {
        thresholds: { create: 100n, cosign: 50n, accept: 100n, vote: 10n, execute: 200n },
        timings: { draftLength: 20_000, votingLength: 20_000, tallyLength: 20_000 },
      },
      frank.wallet,
    );
    dao = opened.dao;
    await send("open the DAO", opened.tx, [frank.wallet]);
    // Its large scripts go to the account's store, as the account's own did.
    for (const step of daoStoreSteps(dao, loaded.scripts.addresses.store)) await send(step.name, await step.build(builder, frank.wallet), [frank.wallet]);
    dao = await withStoredScripts(provider, loaded, dao);
    expect(dao.stored.size).toBe(5);
    await changeTerms("Community mode", { payees: null }, { mode: { kind: "community", daoExecute: dao.execute.hash } });
    expect(loaded.terms.record.mode.kind).toBe("community");
    await refused("pay without a vote", () =>
      buildPayment({
        builder,
        loaded,
        payouts: [{ address: heidi.address, assets: { lovelace: 2_000_000n } }],
        signers: team().map((p) => p.key),
        payer: frank.wallet,
        from: Date.now(),
      }),
      "not voted",
    );
  });

  it("pays what the holders voted for, in the transaction that ends the vote", { timeout: 8 * MINUTES }, async () => {
    const holders = [frank, heidi];
    for (const h of holders) await send(`stake 300 (${h.name})`, await buildStake(builder, dao, h.wallet, h.key, 300n), [h.wallet]);
    const settings = await daoSettingsUtxo(provider, dao);
    const stakeOf = async (h: typeof frank) =>
      (await provider.fetchAddressUTxOs(dao.addresses.stake)).find((u) => u.output.plutusData && u.output.plutusData.includes(h.key))!;
    const proposalUtxo = async () => (await provider.fetchAddressUTxOs(dao.addresses.proposal))[0]!;
    const payload: Payload = { pays: [{ address: heidi.address, value: { lovelace: 5_000_000n } }], refund: frank.address };

    const proposed = await buildPropose(builder, loaded, dao, settings, await stakeOf(frank), { wallet: frank.wallet, keyHash: frank.key }, payload, await chainTime(provider));
    await send("propose: pay heidi 5", proposed.tx, [frank.wallet]);
    let p: ProposalState = { utxo: await proposalUtxo(), datum: proposed.datum, id: proposed.id, payload };
    const accepted = await buildAccept(builder, dao, p, await chainTime(provider), frank.wallet);
    await send("accept the draft", accepted.tx, [frank.wallet]);
    p = { ...p, utxo: await proposalUtxo(), datum: accepted.datum };
    await send("vote yes (heidi, 300)", await buildVote(builder, dao, settings, p, await stakeOf(heidi), { wallet: heidi.wallet, keyHash: heidi.key }, 0, await chainTime(provider)), [heidi.wallet]);

    const t = dao.ref.terms.timings;
    const votingEnd = p.datum.startTime + t.draftLength + t.votingLength;
    while ((await chainTime(provider)) <= votingEnd + 2000) await pause(2000);
    const ended = await buildEndVoting(builder, dao, p, await chainTime(provider), frank.wallet);
    await send("end voting", ended.tx, [frank.wallet]);
    p = { ...p, utxo: await proposalUtxo(), datum: ended.datum };
    const [vote] = await provider.fetchAddressUTxOs(dao.addresses.vote);
    const tallied = await buildTally(builder, dao, settings, p, [{ voteUtxo: vote!, ownerAddress: heidi.address, option: 0, stake: 300n }], await chainTime(provider), frank.wallet);
    await send("tally", tallied.tx, [frank.wallet]);
    p = { ...p, utxo: await proposalUtxo(), datum: tallied.datum };
    while ((await chainTime(provider)) <= votingEnd + t.tallyLength + 2000) await pause(2000);

    const [payloadUtxo] = await provider.fetchAddressUTxOs(dao.addresses.payload);
    const from = await chainTime(provider);
    const execution = executionParts(dao, p, payloadUtxo!, builder.timeAt(builder.slotAt(from, "up")));
    const before = await lovelaceOf(heidi.address);
    const executed = await buildPayment({
      builder,
      loaded,
      payouts: execution.payouts,
      parts: execution.parts,
      signers: team().map((p) => p.key),
      payer: frank.wallet,
      from,
      ttlMs: 120_000,
      voted: true,
    });
    await send("execute: end vote + pay", executed.tx, team().map((x) => x.wallet));
    expect(await lovelaceOf(heidi.address)).toBe(before + 5_000_000n);
    expect(await provider.fetchAddressUTxOs(dao.addresses.payload)).toHaveLength(0);
    console.log("measured", json(measured));
  });
});

describe.skipIf(!devnetUp)("a membership season on the devnet: the account as a bond's issuer and as a member", () => {
  let oscar: Person;
  let peggy: Person;
  let victor: Person;
  let ref: AccountRef;
  let loaded: Loaded;
  let deployment: CoreDeployment;
  let bond: AccountBond;
  const reload = async () => (loaded = await loadAccount(provider, ref));
  const team = () => [oscar, peggy];
  // A 10 ada joining price, three 1-minute steps of points, a 5 ada reserve.
  const TERMS: BondTerms = { principal: 10_000_000, interval: 60_000, amounts: [1000, 1000, 1000], reserve: 5_000_000n };

  it("deploys a CIP-113 core (the Foundation's stands in on preprod and mainnet)", { timeout: 8 * MINUTES }, async () => {
    if (!builder) {
      const network = await resolveNetwork({ network: "preprod", networkId: 0, provider: { kind: "yaci", url, adminUrl: admin }, mnemonic: [] }, provider);
      builder = new TxBuilder({ network, provider });
    }
    victor = await person("victor", 200_000_000n);
    // Four one-shot seeds for the core's genesis, besides the coin that pays.
    for (let i = 0; i < 4; i++) await provider.addressTopup(victor.address, "20");
    for (let i = 0; i < 30 && (await provider.fetchAddressUTxOs(victor.address)).length < 5; i++) await pause(1000);
    deployment = await deployCore(
      builder,
      victor.wallet,
      victor.key,
      async (what, tx) => {
        await send(what, tx, [victor.wallet]);
        return tx.txHash;
      },
      (address) => provider.fetchAddressUTxOs(address),
    );
    expect(deployment.refs.originNode.output.amount.some((a) => a.unit.startsWith(deployment.core.registryNodeCs))).toBe(true);
  });

  it("opens a 2-of-2 account, then a season's bond with the account as its issuer", { timeout: 8 * MINUTES }, async () => {
    oscar = await person("oscar", 300_000_000n);
    peggy = await person("peggy", 50_000_000n);
    const opened = await planAccount(
      builder,
      oscar.wallet,
      {
        members: [oscar.key, peggy.key],
        threshold: 2,
        overseers: [],
        overseerThreshold: 0,
        noticeMs: 30_000,
        payees: [oscar.address],
        maxFee: 2_000_000,
        deposits: [],
        terms: {
          endDate: null,
          returnAddress: oscar.address,
          treasuryFunded: false,
          mode: { kind: "team" },
          assets: [{ asset: ADA, interval: 30 * DAY, cap: 100_000_000n, tiers: [] }],
          payees: [],
          scheduleTo: [],
          revenue: null,
          points: null,
        },
        opening: 60_000_000n,
      },
      { networkId: 0 },
      { ttlMs: 240_000 },
    );
    ref = opened.ref;
    await sendInOrder(opened.plan, oscar.wallet, provider);
    await reload();

    const seed = (await oscar.wallet.getUtxos()).find((u) => u.output.amount.length === 1)!;
    await refused("open with one signature", () => buildBondOpen(builder, loaded, deployment, seed, TERMS, [oscar.key], oscar.wallet), "only the team opens a bond");
    const opening = await buildBondOpen(builder, loaded, deployment, seed, TERMS, team().map((p) => p.key), oscar.wallet);
    bond = opening.bond;
    await send("bond: open the record", opening.tx, team().map((p) => p.wallet));
    // The issuer publishes the bond's scripts once; every join reads them.
    for (const step of bondStoreSteps(bond, loaded.scripts.addresses.store)) await send(step.name, await step.build(builder, oscar.wallet), [oscar.wallet]);
    bond = await withBondScripts(provider, loaded, bond);
    expect(bond.stored.size).toBe(5);
    const record = await bondRecord(provider, bond);
    const origin = deployment.refs.originNode;
    const originNode: RegistryNode = {
      key: "",
      next: "ff".repeat(30),
      mintingLogic: { kind: "key", hash: "" },
      transferLogic: { kind: "key", hash: "" },
      thirdPartyLogic: { kind: "key", hash: "" },
      unfrackingLogic: { kind: "key", hash: "" },
      globalStateCs: "",
    };
    await send(
      "bond: register (issuer)",
      await buildBondRegister(builder, loaded, deployment, bond, record, { utxo: origin, node: originNode }, team().map((p) => p.key), oscar.wallet),
      team().map((p) => p.wallet),
    );
    const nodes = await provider.fetchAddressUTxOs(nodeAddress(deployment));
    expect(nodes.some((u) => u.output.amount.some((a) => a.unit === deployment.core.registryNodeCs + bond.bond.cipPolicy))).toBe(true);
  });

  it("opens a vault from the wallet, in one payment (spike: vault inside a payment)", { timeout: 6 * MINUTES }, async () => {
    ref = await changeTermsOf(ref, team(), victor, "payees + vault, member", { payees: [...(ref.settings.payees ?? []), bond.vaultAddress, bond.memberAddress] });
    await reload();
    const record = await bondRecord(provider, bond);
    const vault = vaultParts(loaded, deployment, bond, record, 20_000_000n);
    const paid = await buildPayment({
      builder,
      loaded,
      payouts: [vault.payout],
      parts: vault.parts,
      signers: team().map((p) => p.key),
      payer: oscar.wallet,
      from: await chainTime(provider),
      ttlMs: 240_000,
    });
    await send("spike: vault from wallet", paid.tx, team().map((p) => p.wallet));
    const vaults = await provider.fetchAddressUTxOs(bond.vaultAddress);
    expect(vaults).toHaveLength(1);
    expect(vaults[0]!.output.amount.find((a) => a.unit === bond.bond.vaultNftCs + vault.nftName)?.quantity).toBe("1");
    await reload();
  });

  it("joins the season from the wallet: a bond deposit inside a payment (spike 1)", { timeout: 6 * MINUTES }, async () => {
    const [vault] = await provider.fetchAddressUTxOs(bond.vaultAddress);
    const node = (await provider.fetchAddressUTxOs(nodeAddress(deployment))).find((u) =>
      u.output.amount.some((a) => a.unit === deployment.core.registryNodeCs + bond.bond.cipPolicy),
    )!;
    const now = await chainTime(provider);
    const start = builder.timeAt(builder.slotAt(now + 90_000));
    const join = joinParts(deployment, bond, node, vault!, start);
    const before = BigInt(vault!.output.amount.find((a) => a.unit === "lovelace")!.quantity);
    const paid = await buildPayment({
      builder,
      loaded,
      payouts: join.payouts,
      parts: join.parts,
      signers: team().map((p) => p.key),
      payer: oscar.wallet,
      from: now,
      ttlMs: 240_000,
      until: start,
    });
    await send("spike 1: join from wallet", paid.tx, team().map((p) => p.wallet));
    const [after] = await provider.fetchAddressUTxOs(bond.vaultAddress);
    expect(BigInt(after!.output.amount.find((a) => a.unit === "lovelace")!.quantity)).toBe(before + BigInt(TERMS.principal));
    const held = await provider.fetchAddressUTxOs(bond.memberAddress);
    expect(held.some((u) => u.output.amount.some((a) => a.unit === join.certificateUnit))).toBe(true);
    console.log("measured", json(measured));
  });

  it("lets an individual join, resume each step, retire and receive ADA from the vault", { timeout: 10 * MINUTES }, async () => {
    const member = await person("member", 80_000_000n, true);
    const read = () => readMembership(provider, deployment, bond, member.address);
    const build = async (action: MembershipAction) =>
      buildMembership(builder, provider, deployment, bond, member.address, member.wallet, action, await chainTime(provider));
    const run = async (action: MembershipAction) => {
      const {tx, amount} = await build(action);
      const hash = await send("member: " + action.kind, tx, [member.wallet]);
      console.log("membership receipt", action.kind, hash, String(amount));
      return {fee:tx.fee, amount};
    };
    const vault = (await read()).vaults[0]!;
    await run({kind:"join", vault:vault.ref});
    const first = (await read()).certificates[0]!;
    expect(first.step).toBe(0);
    await refused("early withdrawal",()=>build({kind:"retire",certificate:first.ref}),"wrong step");
    await refused("early step",()=>build({kind:"advance",certificate:first.ref}),"not due");
    for(let i=0;i<TERMS.amounts.length;i++){
      const pass = (await read()).certificates[0]!;
      expect(pass.step).toBe(i);
      while ((await chainTime(provider)) < pass.due + 1_000) await pause(2_000);
      await run({kind:"advance",certificate:pass.ref});
      expect((await read()).certificates[0]!.datum.start).toBe(first.datum.start);
    }
    const matured=await read();
    const earned=TERMS.amounts.reduce((sum,q)=>sum+BigInt(q),0n);
    expect(matured.coupons.reduce((sum,c)=>sum+c.amount,0n)).toBe(earned);
    const rewards:MembershipAction={kind:"redeem",vault:matured.vaults[0]!.ref,coupons:matured.coupons.map(c=>c.ref)};
    await run(rewards);
    const finalPass=(await read()).certificates[0]!;
    expect(finalPass.mature).toBe(true);
    await run({kind:"retire",certificate:finalPass.ref});
    const pending=await read();
    expect(pending.certificates).toHaveLength(0);
    expect(pending.coupons).toHaveLength(1);
    expect(pending.coupons[0]!.amount).toBe(BigInt(TERMS.principal));
    await refused("spent vouchers",()=>build({...rewards,vault:pending.vaults[0]!.ref}),"voucher changed");
    const before=await lovelaceOf(member.address);
    const paid=await run({kind:"redeem",vault:pending.vaults[0]!.ref,coupons:pending.coupons.map(c=>c.ref)});
    const settled=await read();
    expect(settled.coupons).toHaveLength(0);
    expect(settled.vaults[0]!.balance).toBe(vault.balance-earned);
    expect(await lovelaceOf(member.address)).toBe(before+BigInt(TERMS.principal)-paid.fee);
  });
});

describe.skipIf(!devnetUp)("the open measurements: every rule, many streams", () => {
  let ivan: Person;
  let judy: Person;
  let ken: Person;
  let rita: Person;
  let ref: AccountRef;
  let loaded: Loaded;
  const reload = async () => (loaded = await loadAccount(provider, ref));
  const record = async () => {
    const now = await chainTime(provider);
    return {
      recipient: { kind: "key" as const, hash: rita.key },
      recipientAddress: rita.address,
      assets: [{ asset: ADA, total: 1_000_000n }],
      start: now,
      end: now + 60 * MINUTES,
      cliff: now,
      reserve: 2_000_000n,
    };
  };
  const payWith = async (signers: Person[], payouts: Parameters<typeof buildPayment>[0]["payouts"]) =>
    buildPayment({ builder, loaded, payouts, signers: signers.map((s) => s.key), payer: signers[0]!.wallet, from: await chainTime(provider), ttlMs: 240_000 });

  it("opens a 2-of-3 account with every rule set", { timeout: 10 * MINUTES }, async () => {
    if (!builder) {
      const network = await resolveNetwork({ network: "preprod", networkId: 0, provider: { kind: "yaci", url, adminUrl: admin }, mnemonic: [] }, provider);
      builder = new TxBuilder({ network, provider });
    }
    ivan = await person("ivan", 500_000_000n);
    judy = await person("judy", 30_000_000n);
    ken = await person("ken", 30_000_000n);
    rita = await person("rita");
    const now = await chainTime(provider);
    const opened = await planAccount(
      builder,
      ivan.wallet,
      {
        members: [ivan.key, judy.key, ken.key],
        threshold: 2,
        overseers: [],
        overseerThreshold: 0,
        noticeMs: 30_000,
        payees: [rita.address],
        maxFee: 2_000_000,
        deposits: [],
        terms: {
          endDate: now + 30 * DAY,
          returnAddress: ivan.address,
          treasuryFunded: false,
          mode: { kind: "team" },
          assets: [{ asset: ADA, interval: 30 * DAY, cap: 1_000_000_000n, tiers: [{ over: 40_000_000n, needs: { members: 3 } }] }],
          payees: [{ payee: { kind: "key", hash: rita.key }, asset: ADA, total: 500_000_000n }],
          scheduleTo: [],
          revenue: null,
          points: null,
        },
        opening: 250_000_000n,
      },
      { networkId: 0 },
      { ttlMs: 240_000 },
    );
    ref = opened.ref;
    await sendInOrder(opened.plan, ivan.wallet, provider);
    await reload();
  });

  it("pays past the tier: the period cap, the tier, the payee's total, the end date, the allow list and the fee cap all run", { timeout: 3 * MINUTES }, async () => {
    const paid = await payWith([ivan, judy, ken], [{ address: rita.address, assets: { lovelace: 45_000_000n } }]);
    await send("every rule: pay 45", paid.tx, [ivan.wallet, judy.wallet, ken.wallet]);
    await reload();
    expect(loaded.wallet!.rules.paid[0]?.paid).toBe(45_000_000n);
  });

  it("opens 10 streams in one payment, then 9 more", { timeout: 4 * MINUTES }, async () => {
    // The period is already past the ₳40 tier (the payment above), so every
    // payment this period needs all three.
    const all = [ivan, judy, ken];
    const ten = await payWith(all, await Promise.all(Array.from({ length: 10 }, async () => streamPayout(loaded, await record()))));
    await send("10 streams in one payment", ten.tx, all.map((p) => p.wallet));
    await reload();
    const nine = await payWith(all, await Promise.all(Array.from({ length: 9 }, async () => streamPayout(loaded, await record()))));
    await send("9 streams in one payment", nine.tx, all.map((p) => p.wallet));
    await reload();
    expect(await loadStreams(provider, loaded)).toHaveLength(19);
  });

  it("stops as many streams as one transaction holds, 19 if it can", { timeout: 6 * MINUTES }, async () => {
    let streams = await loadStreams(provider, loaded);
    // The largest stop that builds (size and budget are checked by the
    // builder before signing); the rest in the next transaction.
    let n = streams.length;
    let stop: BuiltTx | undefined;
    for (; n > 0 && !stop; n--) {
      try {
        stop = await buildStreamStop(builder, loaded, streams.slice(0, n), [ivan.key, judy.key], ivan.wallet, await chainTime(provider));
      } catch (e) {
        console.log(`  stop ${n}: ${String((e as Error).message).slice(0, 120)}`);
      }
    }
    n += 1;
    console.log(`  the largest stop: ${n} streams`);
    replaced.push(/^stream stop ×\d+( \(the rest\))?$/);
    await send(`stream stop ×${n}`, stop!, [ivan.wallet, judy.wallet]);
    await reload();
    streams = await loadStreams(provider, loaded);
    if (streams.length > 0) {
      await send(
        `stream stop ×${streams.length} (the rest)`,
        await buildStreamStop(builder, loaded, streams, [ivan.key, judy.key], ivan.wallet, await chainTime(provider)),
        [ivan.wallet, judy.wallet],
      );
      await reload();
    }
    expect(await loadStreams(provider, loaded)).toHaveLength(0);
  });
});
