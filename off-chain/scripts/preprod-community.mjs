// Repeatable, opt-in Preprod journeys. Keep the private directory outside the checkout.
// After npm run build, use the dedicated faucet-funded Preprod .env.local.
// node scripts/preprod-community.mjs fund       (explicit, 2,160 test ADA)
// node scripts/preprod-community.mjs populate   (resumes the two project journeys)
// node scripts/preprod-community.mjs receipts   (confirmed public hashes only)
// Pipe public/{canopy,lumen}.json separately into web/scripts/index-preprod.mjs
// in the app environment. Never copy the parent directory into the app.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";
import { output, CachedFetcher, spend } from "@meshsdk/core";
import * as sdk from "../dist/index.js";
import * as server from "../dist/server.js";
import assert from "node:assert/strict";
const [, , command = "status", which] = process.argv;
const base = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(os.homedir(), ".local/share/yakusoku/preprod-community-v1");
process.umask(0o077);
fs.mkdirSync(dir, { mode: 0o700, recursive: true });
const file = (id) => path.join(dir, id + ".json");
const read = (id) => (fs.existsSync(file(id)) ? JSON.parse(fs.readFileSync(file(id), "utf8")) : null);
const json = (v) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);
function write(id, v) {
  fs.writeFileSync(file(id) + ".tmp", json(v), { mode: 0o600 });
  fs.renameSync(file(id) + ".tmp", file(id));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = parse(fs.readFileSync(path.join(base, "../.env.local")));
const chain = await server.openChain({ network: "preprod", key: env.DEMETER_API_KEY });
assert(chain.network === "preprod" && chain.networkId === 0 && env.DEMETER_API_KEY);
const { builder, provider } = chain;
const names = ["Mira", "Theo", "Abena", "Idris", "Noor", "Kofi", "Sena", "Akua", "Sam", "Jo", "Dayo", "Nia"];
const members = [];
for (const name of names) {
  const id = "qa-" + name;
  if (!read(id)) {
    assert(
      command === "fund" && !read("receipt-community-funds"),
      "Use fund for initial setup. Existing wallets must be restored, never replaced.",
    );
    fs.writeFileSync(file(id), json(server.newMnemonic()), { flag: "wx", mode: 0o600 });
  }
  const wallet = await server.mnemonicWallet(chain, read(id));
  const address = await wallet.getChangeAddress();
  assert(address.startsWith("addr_test1"));
  members.push({ name, address, wallet, key: server.paymentKeyOf(address) });
}
assert.equal(new Set(members.map((p) => p.key)).size, names.length);
const lovelace = (n) => BigInt(n) * 1_000_000n;
const balance = async (a) => (await provider.fetchAddressUTxOs(a)).reduce((s, u) => s + (sdk.valueOf(u).get("lovelace") ?? 0n), 0n);
async function confirm(id, make, owner) {
  let log = read("receipt-" + id);
  if (log?.confirmed) return log;
  if (!log) {
    const built = await make();
    assert(built.fee > 0n && built.fee < 3_000_000n);
    let tx;
    if (owner.cosigner) {
      await built.sign({ signers: [owner.wallet, owner.cosigner.wallet], partial: false });
      tx = built.signedTx;
      assert(tx && [owner.key, owner.cosigner.key].every((k) => built.inputs.some((x) => server.paymentKeyOf(x.address) === k)));
      const keys = await server.signedKeyHashes(tx);
      assert(keys.includes(owner.key) && keys.includes(owner.cosigner.key));
    } else tx = await owner.wallet.signTx(built.tx, false, true);
    assert.equal(server.resolveTxHash(tx), built.txHash);
    log = { id, signer: owner.name, hash: built.txHash, fee: String(built.fee), signed: tx };
    write("receipt-" + id, log);
  }
  if (!(await server.isOnChain(chain, log.hash))) {
    if (!log.lastSubmit || Date.now() - log.lastSubmit > 120000) {
      log.lastSubmit = Date.now();
      write("receipt-" + id, log);
      console.log("Submitting", id, log.hash);
      try {
        await server.submitTx(chain, log.signed);
      } catch (e) {
        if (!/already|duplicate|BadInputsUTxO/.test(String(e))) throw e;
      }
    }
    for (let i = 0; i < 100 && !(await server.isOnChain(chain, log.hash)); i++) await sleep(3300);
  }
  if (!(await server.isOnChain(chain, log.hash))) throw Error("Confirmation pending for " + id);
  CachedFetcher.wrap(provider).clearVolatile();
  delete log.signed;
  log.confirmed = new Date().toISOString();
  write("receipt-" + id, log);
  console.log("Confirmed", id, log.hash);
  return log;
}
async function funds() {
  const wallet = await server.mnemonicWallet(chain, env.MNEMONIC.trim().split(/\s+/));
  const address = await wallet.getChangeAddress();
  assert(address.startsWith("addr_test1"));
  const total = await balance(address);
  console.log("Preprod test source lovelace", String(total));
  if (command === "status") {
    for (const p of members) console.log(p.name, String(await balance(p.address)));
    return;
  }
  await confirm(
    "community-funds",
    async () => {
      const parts = [];
      for (const [i, p] of members.entries()) {
        if ((await balance(p.address)) > 0n) throw Error("Review existing allocation for " + p.name);
        for (const n of i < 2 ? [650, 100, 55, 15, 10] : [30, 12, 8])
          parts.push(output({ address: p.address, value: { lovelace: lovelace(n) } }));
      }
      assert(total > lovelace(3500));
      const tx = await builder.build(parts, { payer: wallet });
      assert(tx.fee < 1000000n);
      return tx;
    },
    { name: "Preprod test source", wallet },
  );
}
// Stock the existing Preprod faucet in eight separate outputs. The public address
// is supplied explicitly and must match this installation's configured faucet.
async function stockFaucet(address) {
  assert(signed("canopy-distribution") && address?.startsWith("addr_test1"));
  const drip = parse(fs.readFileSync(path.join(base, "../../.env.local"))).DRIP_MNEMONIC;
  const faucet = await server.mnemonicWallet(chain, drip.trim().split(/\s+/));
  assert.equal(address, await faucet.getChangeAddress());
  const source = await server.mnemonicWallet(chain, env.MNEMONIC.trim().split(/\s+/));
  const sender = await source.getChangeAddress();
  const stable = "e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9" + "0014df10745553444d";
  const leader = members[0];
  const { unit } = read("canopy-token");
  assert(sender.startsWith("addr_test1") && sender !== address && leader.address !== address);
  await confirm(
    "test-faucet-stock",
    async () => {
      assert((await balance(sender)) > lovelace(4000));
      const at = await provider.fetchAddressUTxOs(leader.address);
      const leaf = at.find((x) => sdk.valueOf(x).get(unit) === 160000n && x.output.amount.length === 2);
      assert(leaf, "Review distribution before stocking the faucet");
      const parts = [
        spend.pubKey({ utxo: leaf }),
        output({ address: leader.address, value: { lovelace: sdk.valueOf(leaf).get("lovelace"), [unit]: 159200n } }),
      ];
      for (let i = 0; i < 8; i++)
        parts.push(output({ address, value: { lovelace: lovelace(251), [unit]: 100n, [stable]: 100000000n } }));
      const tx = await builder.build(parts, { payer: source });
      assert(tx.fee < 1000000n && tx.outputs.every((o) => [sender, address, leader.address].includes(o.address)));
      return tx;
    },
    { name: "Preprod test source", wallet: source, key: server.paymentKeyOf(sender), cosigner: leader },
  );
}
async function run() {
  if (command === "stock") return stockFaucet(which);
  if (command === "populate") {
    assert(signed("community-funds"), "Run fund explicitly to allocate Preprod test ADA before populating.");
    for (const id of ["canopy", "lumen"]) {
      const steps =
        id === "canopy" ? ["stake", "community", "vote", "second", "third"] : ["club", "pool", "members", "campaign", "claims"];
      for (const step of ["launch", "trade", "governance", ...steps, "index"]) await execute(step, id);
    }
    return receipts();
  }
  if (command === "receipts") return receipts();
  if (command === "field" || command === "close-field") return fieldAccount(command === "close-field");
  if (["status", "fund"].includes(command)) return funds();
  return execute(command, which);
}
// A separate, short-lived team budget to check grouping, return of funds,
// and archiving without closing either long-lived project.
async function fieldAccount(close) {
  const id = "field",
    leader = members[0];
  assert(signed("community-funds") && signed("canopy-community-activate"));
  let open = read("field-opening");
  if (!open && !close) {
    assert((await balance(leader.address)) > lovelace(180));
    const setup = {
      members: [leader.key],
      threshold: 1,
      overseers: [],
      overseerThreshold: 0,
      noticeMs: 60000,
      payees: [leader.address],
      maxFee: 3000000,
      deposits: [],
      opening: lovelace(18),
      terms: {
        endDate: null,
        returnAddress: leader.address,
        treasuryFunded: false,
        mode: { kind: "team" },
        assets: [{ asset: sdk.ADA, cap: lovelace(16), interval: 30 * 86400000, tiers: [] }],
        payees: [],
        scheduleTo: [],
        revenue: null,
        points: null,
      },
    };
    const { plan, ref } = await sdk.planAccount(
      builder,
      leader.wallet,
      setup,
      { networkId: 0, validatorBuild: "traced" },
      { ttlMs: 3600000 },
    );
    await plan.sign({ signers: leader.wallet });
    const steps = sdk.stepsOf(plan);
    assert(steps.length === 6 && steps.every((s) => !s.missing.length && server.resolveTxHash(s.tx) === s.txHash));
    open = { ref, steps };
    write("field-opening", open);
  }
  assert(open);
  if (!open.confirmed) {
    assert(!close);
    await sdk.sendSteps(open.steps, provider, { timeoutMs: 360000, onStep: (label, hash) => console.log(id, label, hash) });
    open.confirmed = new Date().toISOString();
    write("field-opening", open);
  }
  const ref = open.ref;
  ref.settings.validatorBuild = "traced";
  const a = await sdk.loadAccount(provider, ref);
  assert.deepEqual(a.signers.members, [leader.key]);
  assert.equal(a.terms.record.returnAddress, leader.address);
  assert.notEqual(a.scripts.a, sdk.deriveAccount(active("canopy").seeds, active("canopy").settings).a);
  if (close) {
    assert(read("public/field")?.slug === "canopy-plot");
    await confirm(
      "field-close",
      () => chainNow().then((from) => sdk.buildClose(builder, a, [leader.key], leader.wallet, from)),
      leader,
    );
    return;
  }
  const tx = await provider.get("txs/" + open.steps.at(-1).txHash);
  assert(tx.valid_contract !== false && tx.block_time);
  const name = "Canopy field budget",
    slug = "canopy-plot";
  const source = read("public/canopy");
  assert(source.leadKey === leader.key);
  write("public/field", {
    name,
    slug,
    ref,
    leadKey: leader.key,
    network: "preprod",
    people: { [leader.key]: { label: leader.name, role: "signer" } },
    origin: { at: tx.block_time * 1000, hash: tx.hash },
    template: "team",
    color: "forest",
    logo: source.logo,
    setup: {
      name,
      slug,
      addresses: { [leader.key]: leader.address },
      purpose: "Preprod demonstration · Short-term planting budget.",
      signers: [{ label: leader.name, address: leader.address }],
      payees: [],
      govern: {},
    },
    entries: [],
    actions: [],
  });
  console.log("Verified field account", tx.hash);
}
function receipts() {
  const transactions = [];
  for (const name of fs.readdirSync(dir).filter((f) => f.startsWith("receipt-") && f.endsWith(".json"))) {
    const r = read(name.slice(0, -5));
    if (!r?.confirmed) continue;
    const { id, hash, fee, confirmed, signer } = r;
    transactions.push({ id, hash, fee, confirmed, signer });
  }
  const proposals = [];
  for (const id of ["canopy", "lumen", "field"]) {
    const opening = read(id + "-opening");
    if (opening?.confirmed)
      opening.steps.forEach((s, i) =>
        transactions.push({
          id: id + "-opening-" + i,
          hash: s.txHash,
          signer: project(id === "field" ? "canopy" : id).leader.name,
          confirmed: opening.confirmed,
        }),
      );
    if (id === "field") continue;
    for (const i of plans(id).keys()) {
      const prefix = id + "-proposal-" + i;
      if (!signed(prefix)) continue;
      const action = read(prefix);
      const votes = transactions.flatMap((r) => {
        if (r.id !== prefix + "-vote-" + r.signer) return [];
        const { option, stake } = read(prefix + "-" + r.signer);
        return [{ signer: r.signer, choice: option === 0 ? "Yes" : "No", stake, hash: r.hash }];
      });
      const slug = id === "canopy" ? "canopy-commons" : "lumen-works";
      proposals.push({ title: action.title, link: "https://app.yakusoku.ink/preprod/" + slug + "/govern/" + action.id, votes });
    }
  }
  assert(transactions.every((t) => /^[a-f0-9]{64}$/.test(t.hash)));
  assert.equal(new Set(transactions.map((t) => t.hash)).size, transactions.length);
  const report = {
    network: "preprod",
    description: "Scripted demonstration using dedicated test wallets. Counts are test activity.",
    wallets: [...new Set([...names, ...transactions.filter((r) => r.id.includes("-vote-")).map((r) => r.signer)])],
    transactions: transactions.sort((a, b) => a.confirmed.localeCompare(b.confirmed)),
    proposals,
  };
  fs.mkdirSync(path.join(dir, "public"), { recursive: true });
  write("public/receipts", report);
  console.log(
    "Confirmed transactions",
    transactions.length,
    "votes",
    proposals.map((x) => x.votes.length),
  );
}
function project(id) {
  assert(["canopy", "lumen"].includes(id));
  const first = id === "canopy",
    leader = members[first ? 0 : 1];
  const title = first ? "Canopy Commons" : "Lumen Works";
  const name = first ? "Canopy Leaf" : "Lumen Spark",
    ticker = first ? "LEAF" : "SPRK";
  const purpose = first
    ? "Community funding for shade trees and public gardens."
    : "A studio collective funding independent film screenings.";
  const token = {
    name,
    ticker,
    supply: 1_000_000n,
    decimals: 0,
    description: first ? "Vote on garden grants on Preprod." : "Vote on film commissions on Preprod.",
    logo: "https://app.yakusoku.ink/art/" + ticker.toLowerCase() + ".png",
  };
  const holders = members.slice(2).map((p, i) => ({
    ...p,
    amount: BigInt(
      (first
        ? [15000, 13000, 11000, 9000, 8100, 7500, 6100, 5700, 4150, 3500]
        : [9800, 12100, 14300, 8250, 9700, 6600, 7300, 10500, 4500, 2300])[i],
    ),
  }));
  return { id, title, token, purpose, holders, leader };
}
async function execute(command, id) {
  const p = project(id),
    { leader } = p;
  if (command === "open" || command === "launch") {
    assert(read("receipt-community-funds")?.confirmed);
    let open = read(id + "-opening");
    if (!open) {
      const setup = {
        members: [leader.key],
        threshold: 1,
        overseers: [],
        overseerThreshold: 0,
        noticeMs: 60_000,
        payees: [leader.address, ...p.holders.map((h) => h.address)],
        maxFee: 3_000_000,
        deposits: [],
        opening: lovelace(220),
        terms: {
          endDate: null,
          returnAddress: leader.address,
          treasuryFunded: false,
          mode: { kind: "team" },
          assets: [{ asset: sdk.ADA, cap: lovelace(185), interval: 30 * 86400_000, tiers: [] }],
          payees: [],
          scheduleTo: [],
          revenue: null,
          points: null,
        },
      };
      const { plan, ref } = await sdk.planAccount(builder, leader.wallet, setup, { networkId: 0 }, { ttlMs: 3600000 });
      await plan.sign({ signers: leader.wallet });
      const steps = sdk.stepsOf(plan);
      assert(
        steps.length >= 5 &&
          steps.length <= 7 &&
          steps.every((s) => s.missing.length === 0 && server.resolveTxHash(s.tx) === s.txHash),
      );
      open = { ref, steps };
      write(id + "-opening", open);
    }
    if (!open.confirmed) {
      await sdk.sendSteps(open.steps, provider, { timeoutMs: 360000, onStep: (label, hash) => console.log(id, label, hash) });
      open.confirmed = new Date().toISOString();
      write(id + "-opening", open);
    }
    if (signed(id + "-distribution")) return;
    const account = await sdk.loadAccount(provider, open.ref);
    assert(account.signers.members.includes(leader.key));
    console.log("Open", id, account.scripts.a);
    if (command === "open") return;
    await launch(p, open.ref);
    return;
  }
  return continueJourney(p, command);
}
async function termsChange(p, step, ref, update, extra = {}) {
  const { leader, id } = p;
  const next = sdk.accountWith(ref, update);
  const tx = (s, f) => confirm(id + "-" + step + "-" + s, f, leader);
  const load = () => sdk.loadAccount(provider, ref);
  await tx("propose", async () => {
    const a = await load();
    const terms = {
      ...a.terms.record,
      ...extra,
      rules: next.scripts.spenders.map((x) => x.hash),
      depositors: next.scripts.depositors.map((x) => x.hash),
    };
    return sdk.buildProposal(
      builder,
      a,
      { which: "terms", terms },
      [leader.key],
      leader.wallet,
      await sdk.chainTime(provider),
      120000,
    );
  });
  await tx("apply", async () => {
    const a = await load(),
      after = a.terms.applyAfter;
    assert(after);
    console.log("Public notice", id, new Date(Number(after)).toISOString());
    while ((await sdk.chainTime(provider)) <= Number(after) + 2000) await sleep(10000);
    return sdk.buildApply(builder, a, "terms", [], leader.wallet, await sdk.chainTime(provider));
  });
  if (step === "market" && !signed(id + "-" + step + "-activate")) {
    const a = await load(),
      store = a.scripts.addresses.store;
    const refs = await sdk.storedScripts(provider, store);
    const deposit = next.scripts.scripts.depositList;
    assert(a.terms.record.depositors.includes(deposit.hash));
    const allow = next.scripts.scripts.allowList;
    assert(allow && a.terms.record.rules.includes(allow.hash));
    const missing = [deposit, allow].filter((x) => !refs.has(x.hash));
    if (missing.length)
      await tx("rules-" + missing.map((x) => x.hash.slice(0, 8)).join("-"), () =>
        sdk.buildStoreScripts(builder, store, missing, leader.wallet),
      );
  }
  await tx("activate", async () => {
    const a = await load(),
      store = a.scripts.addresses.store;
    return sdk.buildRuleSwap(builder, a, next.scripts, leader.wallet, await sdk.storedScripts(provider, store));
  });
  return next.ref;
}
async function launch(p, ref) {
  const { id, leader, token, holders } = p;
  const opened = await sdk.loadAccount(provider, ref);
  const seedTx = await confirm(
    id + "-seed",
    async () => {
      const built = await builder.build([sdk.launchSeedOutput(opened.scripts)], { payer: leader.wallet });
      const outputIndex = built.outputs.findIndex((o) => o.address === opened.scripts.addresses.store);
      assert(outputIndex >= 0);
      write(id + "-seed", { txHash: built.txHash, outputIndex });
      return built;
    },
    leader,
  );
  const seed = read(id + "-seed");
  assert.equal(seedTx.hash, seed.txHash);
  const scripts = sdk.deriveToken(opened.scripts, seed);
  const unit = sdk.tokenUnits(scripts, token.name).fungible;
  const live = await termsChange(p, "allow", ref, { deposits: [sdk.tokenDeposit(scripts)] });
  const state = { ref: live, unit, seed };
  write(id + "-token", state);
  const load = () => sdk.loadAccount(provider, live);
  await confirm(
    id + "-mint",
    async () => sdk.buildLaunch(builder, provider, await load(), { seed }, token, [leader.key], leader.wallet),
    leader,
  );
  await confirm(
    id + "-distribution",
    async () => {
      const a = await load();
      const payouts = holders.map((h) => ({ address: h.address, assets: { [unit]: h.amount } }));
      payouts.push({ address: leader.address, assets: { [unit]: 160000n } });
      return (
        await sdk.buildPayment({
          builder,
          loaded: a,
          signers: [leader.key],
          payer: leader.wallet,
          from: await sdk.chainTime(provider),
          ttlMs: 420000,
          payouts,
        })
      ).tx;
    },
    leader,
  );
  console.log("Distributed", id, unit);
}
function signed(id) {
  return read("receipt-" + id)?.confirmed ? read("receipt-" + id) : null;
}
function active(id) {
  return read(id + "-community") || read(id + "-market") || read(id + "-token")?.ref || read(id + "-opening")?.ref;
}
function chainNow() {
  return sdk.chainTime(provider);
}
async function coinOf(person) {
  const utxos = await person.wallet.getUtxos();
  const coin = utxos
    .filter((u) => u.output.amount.length === 1 && u.output.amount[0].unit === "lovelace" && !u.output.scriptRef)
    .sort((a, b) => Number(BigInt(b.output.amount[0].quantity) - BigInt(a.output.amount[0].quantity)))[0];
  assert(coin, "Operator needs an ADA-only output");
  return coin;
}
function daoOf(a, id) {
  const ref = read(id + "-dao");
  assert(ref && signed(id + "-governance"));
  for (const k of Object.keys(ref.terms.thresholds)) ref.terms.thresholds[k] = BigInt(ref.terms.thresholds[k]);
  return sdk.deriveDao(a.scripts, ref);
}
async function governance(p) {
  const { id, leader } = p;
  assert(signed(id + "-distribution"));
  const a = await sdk.loadAccount(provider, active(id));
  const token = read(id + "-token");
  await confirm(
    id + "-governance",
    async () => {
      const terms = {
        thresholds: { create: 1000n, cosign: 100n, accept: 1000n, vote: 10n, execute: 3000n },
        timings: { draftLength: 20 * 60000, votingLength: 5 * 86400000, tallyLength: 24 * 3600000 },
      };
      const { tx, dao } = await sdk.buildDaoOpen(builder, a, await coinOf(leader), token.unit, terms, leader.wallet);
      write(id + "-dao", dao.ref);
      return tx;
    },
    leader,
  );
  const dao = daoOf(a, id);
  for (const [i, step] of sdk.daoStoreSteps(dao, a.scripts.addresses.store).entries()) {
    await confirm(id + "-store-" + i, () => step.build(builder, leader.wallet), leader);
  }
  const published = await sdk.withStoredScripts(provider, a, dao);
  assert.equal(published.stored.size, sdk.daoStoredScripts(dao).length);
  console.log("Voting contracts ready", id);
}
async function batch(ops, n = 3) {
  const errors = [];
  for (let i = 0; i < ops.length; i += n) {
    const rr = await Promise.allSettled(ops.slice(i, i + n).map((run) => run()));
    for (const r of rr) if (r.status === "rejected") errors.push(r.reason);
  }
  if (errors.length) throw errors[0];
}
async function positions(p) {
  const { id, holders } = p;
  const a = await sdk.loadAccount(provider, active(id));
  const dao = await sdk.withStoredScripts(provider, a, daoOf(a, id));
  assert(dao.stored.size >= 5);
  await batch(
    holders
      .slice(0, 8)
      .map(
        (h, i) => () =>
          confirm(
            id + "-stake-" + h.name,
            () => sdk.buildStake(builder, dao, h.wallet, h.key, [5050n, 3800n, 2100n, 3650n, 1450n, 2600n, 2150n, 3350n][i]),
            h,
          ),
      ),
    4,
  );
}
async function transferPower(p) {
  const { id } = p;
  if (read(id + "-community")) return;
  const ref = active(id);
  ref.settings.validatorBuild = "traced";
  const a = await sdk.loadAccount(provider, ref);
  const dao = await sdk.withStoredScripts(provider, a, daoOf(a, id));
  assert.equal(dao.stored.size, sdk.daoStoredScripts(dao).length);
  const community = await termsChange(
    p,
    "community",
    ref,
    { payees: null },
    { mode: { kind: "community", daoExecute: dao.execute.hash } },
  );
  write(id + "-community", community);
}
function plans(id) {
  return id === "canopy"
    ? [
        [
          "Fund 24 shade trees for the east footpath",
          "Pay the nursery for 24 seedlings. The volunteer team will plant along the exposed section of the school route and record survival at the end of the season.",
          24,
          8,
          [1, 0, 0, 1, 0, 0, 0],
        ],
        [
          "Repair the community water tank",
          "Replace the split inlet, clean the tank and put the remaining funds toward two hoses. Compare this with the cost of weekly water deliveries.",
          16,
          9,
          [0, 1, 1, 0, 1, 1, 0],
        ],
        [
          "Rent a generator for the seed swap",
          "The equipment team proposes a full-day generator rental for the seed exchange. The alternative is to move the swap to the library, where there is power but less room for stalls.",
          42,
          8,
          [1, 1, 0],
        ],
      ]
    : [
        [
          "Caption the first three short films",
          "Commission timed captions for the first three films in the season. Each director will approve a transcript before the screening.",
          35,
          9,
          [0, 0, 1, 0, 0, 1, 0],
        ],
        [
          "Hire a projector for the courtyard screening",
          "Book a projector and outdoor screen for one evening. Ticketing stays free for members. The hire includes delivery and setup.",
          28,
          8,
          [1, 0, 0, 1, 1, 0, 1],
        ],
      ];
}
async function ballot(p, index) {
  const { id, holders, leader } = p;
  assert(read(id + "-community"));
  const [title, body, ada, recipient, choices] = plans(id)[index];
  const who = holders[index === 2 ? 7 : index],
    slug = id + "-proposal-" + index;
  const voters = index === 2 ? [holders[0], holders[1], holders[6]] : holders.slice(0, 8).filter((h) => h.key !== who.key);
  if (voters.every((h) => signed(slug + "-vote-" + h.name))) return;
  const a = await sdk.loadAccount(provider, active(id));
  const dao = await sdk.withStoredScripts(provider, a, daoOf(a, id));
  const reload = async () => {
    const from = await chainNow();
    dao.until = from + Math.min(900000, chain.horizonMs || 900000);
    const { stakes, settings, proposals } = await sdk.loadDao(provider, a, dao);
    const position = (owner) => {
      const s = stakes.find((x) => x.datum.owner.hash === owner.key);
      assert(s, "No stake for " + owner.name);
      return s.utxo;
    };
    return { from, settings, position, proposal: proposals.find((x) => x.id === read(slug)?.id) };
  };
  await confirm(
    slug,
    async () => {
      const { from, settings, position } = await reload();
      const pay = holders[recipient];
      const payload = { pays: [{ address: pay.address, value: { lovelace: lovelace(ada) } }], refund: who.address };
      const proposal = await sdk.buildPropose(
        builder,
        a,
        dao,
        settings,
        position(who),
        { wallet: who.wallet, keyHash: who.key },
        payload,
        from,
        180000,
      );
      write(slug, { id: proposal.id, title, body, link: null, by: who.key, names: { [pay.address]: pay.name } });
      return proposal.tx;
    },
    who,
  );
  await confirm(
    slug + "-accept",
    async () => {
      const { proposal, from } = await reload();
      assert(proposal);
      return (await sdk.buildAccept(builder, dao, proposal, from, leader.wallet)).tx;
    },
    leader,
  );
  const { settings, position, proposal, from } = await reload();
  assert(proposal && proposal.datum.status.kind === "Voting");
  await batch(
    voters.map(
      (h, i) => () =>
        confirm(
          slug + "-vote-" + h.name,
          async () => {
            const option = choices[i];
            const tx = await sdk.buildVote(
              builder,
              dao,
              settings,
              proposal,
              position(h),
              { wallet: h.wallet, keyHash: h.key },
              option,
              from,
            );
            write(slug + "-" + h.name, { owner: h.key, option, stake: sdk.valueOf(position(h)).get(dao.ref.stakeUnit).toString() });
            return tx;
          },
          h,
        ),
    ),
    4,
  );
}
async function continueJourney(p, cmd) {
  if (cmd === "governance") return governance(p);
  if (cmd === "stake") return positions(p);
  if (cmd === "community") return transferPower(p);
  if (cmd === "vote" || cmd === "second") return ballot(p, cmd === "vote" ? 0 : 1);
  if (cmd === "third" && p.id === "canopy") return ballot(p, 2);
  if (cmd === "index") return publicIndex(p);
  if (cmd === "club") return club(p);
  if (cmd === "pool") return pool(p);
  if (cmd === "trade") return trade(p);
  if (cmd === "members") return joinClub(p);
  if (cmd === "campaign") return rewardCampaign(p);
  if (cmd === "claims") return claimRewards(p);
  throw Error("Unknown journey");
}
async function publicIndex(p) {
  const { id, leader, holders, title, token, purpose } = p;
  const opening = read(id + "-opening");
  assert(opening.confirmed);
  const ref = active(id);
  ref.settings.validatorBuild = "traced";
  const a = await sdk.loadAccount(provider, ref);
  assert(a.signers.members.includes(leader.key) && a.wallet);
  const metadata = async (hash) => {
    const t = await provider.get("txs/" + hash);
    assert(t.hash === hash && t.valid_contract !== false && t.block_time > 0);
    return { at: t.block_time * 1000, hash: t.hash, fee: Number(t.fees) };
  };
  const origin = await metadata(opening.steps.at(-1).txHash);
  const slug = id === "canopy" ? "canopy-commons" : "lumen-works";
  const addresses = Object.fromEntries([leader, ...holders].map((h) => [h.key, h.address]));
  const people = { [leader.key]: { label: leader.name, role: "signer" } };
  for (const h of holders) {
    people[h.address] = { label: h.name, role: "payee" };
    people[h.key] = { label: h.name, role: "payee" };
  }
  const flow = {
    network: "preprod",
    slug,
    origin,
    ref,
    name: title,
    logo: "data:image/png;base64," + fs.readFileSync(path.join(base, "../../web/public/art/" + id + ".png")).toString("base64"),
    template: a.terms.record.mode.kind,
    color: id === "canopy" ? "forest" : "iris",
    leadKey: leader.key,
    people,
    setup: {
      name: title,
      slug,
      addresses,
      purpose: "Preprod demonstration · " + purpose,
      tokenProject: true,
      signers: [{ address: leader.address, label: leader.name }],
      payees: holders.map((h) => ({ address: h.address, label: h.name, total: "" })),
      govern: {},
    },
    entries: [],
    actions: [],
    mode: a.terms.record.mode.kind,
  };
  const g = flow.setup.govern;
  if (signed(id + "-mint")) {
    const { seed, unit } = read(id + "-token");
    const issuance = await metadata(signed(id + "-mint").hash);
    const out = await provider.fetchUTxOs(issuance.hash);
    assert(out.some((u) => u.output.address === a.scripts.addresses.wallet && sdk.valueOf(u).get(unit) === token.supply));
    if (signed(id + "-distribution")) {
      const dist = signed(id + "-distribution").hash;
      const outs = await provider.fetchUTxOs(dist);
      assert(holders.every((h) => outs.some((u) => u.output.address === h.address && sdk.valueOf(u).get(unit) === h.amount)));
      issuance.distribution = dist;
    }
    const trades = [];
    if (signed(id + "-secondary")) {
      const trade = read(id + "-purchase");
      assert(trade.unit === unit && trade.hash === signed(id + "-secondary").hash);
      const tx = await metadata(trade.hash);
      const outs = await provider.fetchUTxOs(trade.hash);
      const buyer = holders.find((h) => h.name === trade.buyer),
        seller = holders.find((h) => h.name === trade.seller);
      assert(outs.some((u) => u.output.address === buyer.address && String(sdk.valueOf(u).get(unit)) === trade.quantity));
      assert(outs.some((u) => u.output.address === seller.address && sdk.valueOf(u).get("lovelace") >= BigInt(trade.price)));
      trades.push({ ...trade, at: tx.at, kind: "peer" });
    }
    g.token = {
      terms: token,
      unit,
      seed,
      issuance,
      trades,
      holders: holders.map((h) => ({ label: h.name, address: h.address, amount: h.amount })),
    };
  }
  if (signed(id + "-governance")) {
    const dao = daoOf(a, id);
    const state = await sdk.loadDao(provider, a, dao);
    assert(state.settings);
    g.dao = dao.ref;
    g.proposals = {};
    for (const n of plans(id).keys()) {
      const prefix = id + "-proposal-" + n;
      if (!signed(prefix)) continue;
      const { id: action, ...note } = read(prefix);
      const entry = state.proposals.find((x) => x.id === action);
      if (!entry) continue;
      note.at = (await metadata(signed(prefix).hash)).at;
      note.votes = [];
      if (signed(prefix + "-accept")) note.times = { accepted: (await metadata(signed(prefix + "-accept").hash)).at };
      for (const h of holders) {
        const label = prefix + "-vote-" + h.name;
        const vote = signed(label);
        const record = state.votes.find(
          (v) => v.datum.proposal === action && v.datum.stakeOwner.hash === h.key && (!vote || v.utxo.input.txHash === vote.hash),
        );
        if (!record) continue;
        const hash = record.utxo.input.txHash;
        // The walkthrough also casts votes using the hosted wallet review.
        // Reconcile those from the contract, without submitting a second ballot.
        if (!vote && !read("receipt-" + label)) {
          const m = await metadata(hash);
          write(prefix + "-" + h.name, { owner: h.key, option: record.datum.votedOption, stake: String(record.datum.stake) });
          write("receipt-" + label, {
            id: label,
            hash,
            fee: String(m.fee),
            signer: h.name,
            confirmed: new Date(m.at).toISOString(),
          });
        }
        const info = read(prefix + "-" + h.name);
        assert(record.datum.stakeOwner.hash === info.owner);
        assert.equal(record.datum.proposal, action);
        assert.equal(record.datum.votedOption, info.option);
        assert.equal(String(record.datum.stake), info.stake);
        note.votes.push({ ...info, ref: hash + "#" + record.utxo.input.outputIndex });
      }
      g.proposals[action] = note;
    }
  }
  const spendRecord = async (suffix, kind, reason, describe) => {
    const receipt = signed(id + "-" + suffix);
    if (!receipt) return;
    const info = await metadata(receipt.hash);
    const [tx, body, io, outputs] = await Promise.all([
      provider.get("txs/" + receipt.hash),
      provider.get("txs/" + receipt.hash + "/cbor"),
      provider.get("txs/" + receipt.hash + "/utxos"),
      provider.fetchUTxOs(receipt.hash),
    ]);
    assert.equal(server.resolveTxHash(body.cbor), receipt.hash);
    const wallet = io.inputs.find((x) => x.address === a.scripts.addresses.wallet && !x.reference && !x.collateral);
    assert(wallet);
    const spends = { wallet: wallet.tx_hash + "#" + wallet.output_index };
    const { detail, payouts } = describe(outputs, io.inputs);
    assert(payouts.length);
    flow.entries.push({
      ...info,
      id: "preprod-" + receipt.hash.slice(0, 24),
      kind,
      payouts,
      detail,
      reason,
      spends,
      tx: body.cbor,
      from: builder.timeAt(Number(tx.invalid_before)),
      until: builder.timeAt(Number(tx.invalid_hereafter)),
    });
  };
  await spendRecord("distribution", "payment", "Distribute " + token.ticker + " to the founding wallets", (outs) => {
    const unit = g.token.unit;
    const payouts = [leader, ...holders].map((h) => {
      const out = outs.find((x) => x.output.address === h.address && sdk.valueOf(x).has(unit));
      assert(out);
      return { address: h.address, label: h.name, unit, amount: String(sdk.valueOf(out).get(unit)) };
    });
    return { detail: {}, payouts };
  });
  if (signed(id + "-club")) {
    const terms = read(id + "-club");
    const tx = await metadata(signed(id + "-club").hash);
    const details = await provider.get("txs/" + tx.hash + "/cbor");
    assert.equal(server.resolveTxHash(details.cbor), tx.hash);
    const uid = "preprod-" + tx.hash.slice(0, 24);
    flow.entries.push({
      ...tx,
      id: uid,
      kind: "membership",
      from: terms.from,
      until: terms.until,
      reason: "Open " + terms.name,
      detail: { membership: terms, stage: "open" },
      tx: details.cbor,
    });
    await spendRecord("fund-club", "membership", "Fund " + terms.name, (outs) => {
      const { address } = read(id + "-club-address");
      const fund = outs.find((x) => x.output.address === address);
      assert(fund && sdk.valueOf(fund).get("lovelace") === lovelace(44));
      return {
        detail: { seasonId: uid, stage: "fund", seasonName: terms.name },
        payouts: [{ address, unit: "lovelace", label: terms.name + " reward fund", amount: String(lovelace(44)) }],
      };
    });
    for (const h of holders) {
      const label = id + "-join-" + h.name,
        receipt = signed(label);
      if (!receipt) continue;
      const t = await metadata(receipt.hash);
      flow.actions.push({ ...t, kind: "member", effect: { area: "membership", id: uid, address: h.address, ...read(label) } });
    }
  }
  await spendRecord(
    "pool",
    "pool",
    "Open a Minswap V2 pool for ADA and " + token.ticker + " and lock the LP tokens",
    (outs, inputs) => {
      const m = read(id + "-liquidity");
      const dex = JSON.parse(fs.readFileSync(path.join(base, "../../web/lib/server/preprod-minswap.json"), "utf8"));
      const reserves = sdk.poolReserves({ ...m, ...dex }, outs);
      assert(reserves && reserves.ada === BigInt(m.ada) && reserves.tokens === BigInt(m.tokens));
      const lock = outs.find(
        (x) => x.output.address === a.scripts.addresses.vesting && sdk.valueOf(x).get(m.lpUnit) === BigInt(m.lp),
      );
      assert(lock);
      const factory = dex.factoryAddress;
      const carried = inputs.find((x) => x.address === factory && !x.reference).amount.find((x) => x.unit === "lovelace").quantity;
      const pool = {
        ...m,
        carried,
        address: m.poolAddress,
        factory,
        lock: lock.output.address,
        home: a.scripts.scripts.home.hash,
        ticker: token.ticker,
        decimals: token.decimals,
      };
      const payouts = [{ address: m.poolAddress, unit: m.unit, label: "Pool", amount: m.tokens }];
      let used = false;
      for (const x of outs) {
        const address = x.output.address;
        if (![m.poolAddress, factory, lock.output.address].includes(address)) continue;
        let ada = sdk.valueOf(x).get("lovelace");
        if (address === factory && !used && ada >= BigInt(carried)) {
          ada -= BigInt(carried);
          used = true;
        }
        if (ada > 0n)
          payouts.push({
            address,
            unit: "lovelace",
            label: address === factory ? "Factory" : address === m.poolAddress ? "Pool" : "LP lock",
            amount: String(ada),
          });
      }
      assert(used);
      return { detail: { pool }, payouts };
    },
  );
  if (signed(id + "-campaign")) {
    const tx = await metadata(signed(id + "-campaign").hash);
    const { campaign, from, until } = read(id + "-campaign");
    const live = (await sdk.loadSeasons(provider, a)).find((x) => x.name === campaign.name);
    assert(live && live.datum.entitled === campaign.root && live.datum.ends === campaign.ends);
    const details = await provider.get("txs/" + tx.hash + "/cbor");
    assert.equal(server.resolveTxHash(details.cbor), tx.hash);
    const output = (await provider.fetchUTxOs(tx.hash)).find((x) => x.output.address === a.scripts.addresses.claims);
    assert(output && sdk.seasonOf(output.output.plutusData).entitled === campaign.root);
    const payouts = [
      {
        address: output.output.address,
        label: campaign.title,
        unit: "lovelace",
        amount: String(sdk.valueOf(output).get("lovelace")),
      },
    ];
    flow.entries.push({
      ...tx,
      id: "preprod-" + tx.hash.slice(0, 24),
      kind: "campaign",
      from,
      until,
      payouts,
      reason: "Fund " + campaign.title,
      detail: { campaign },
      tx: details.cbor,
    });
    for (const h of holders) {
      const label = id + "-claim-" + h.name,
        rcpt = signed(label);
      if (!rcpt) continue;
      const effect = read(label);
      assert(effect.address === h.address && effect.lines[0].name === campaign.name);
      flow.actions.push({ ...(await metadata(rcpt.hash)), kind: "campaign-claim", effect });
    }
  }
  const dirOut = path.join(dir, "public");
  fs.mkdirSync(dirOut, { recursive: true });
  flow.entries.sort((a, b) => a.at - b.at);
  write("public/" + id, flow);
  console.log(
    "Public index",
    slug,
    flow.mode,
    g.token?.terms?.ticker,
    "votes",
    Object.values(g.proposals ?? {}).map((x) => x.votes.length),
    "joins",
    flow.actions.length,
  );
}
async function rewardCampaign(p) {
  const { id, leader, holders } = p;
  assert(id === "lumen" && signed(id + "-fund-club"));
  const a = await sdk.loadAccount(provider, active(id));
  const store = () => sdk.storedScripts(provider, a.scripts.addresses.store);
  if (!(await store()).has(a.scripts.scripts.claims.hash)) {
    await confirm(
      id + "-rewards-script",
      async () => sdk.seasonStoreSteps(a, await store())[0].build(builder, leader.wallet),
      leader,
    );
  }
  await confirm(
    id + "-campaign",
    async () => {
      const stored = await store();
      assert(stored.has(a.scripts.scripts.claims.hash));
      const entitled = holders.map((h, i) => ({ address: h.address, amount: BigInt(12 + i) * 100000n }));
      const budget = entitled.reduce((n, h) => n + h.amount, 0n);
      const from = await chainNow(),
        window = 60000,
        until = builder.timeAt(builder.slotAt(from + 240000)),
        ends = from + 10 * 86400000;
      const terms = { asset: sdk.ADA, entitled, window, ends, release: { kind: "atOnce" }, budget, reserve: 2500000n };
      const signers = [leader.key];
      const { name, root, payouts, parts } = await sdk.seasonOpening(a, stored, terms, until, signers);
      const { tx } = await sdk.buildPayment({
        builder,
        loaded: a,
        payouts,
        parts: [parts],
        signers,
        payer: leader.wallet,
        from,
        until,
      });
      const campaign = {
        name,
        root,
        title: "Screening volunteers",
        unit: "lovelace",
        entries: entitled,
        opens: until + window,
        ends,
      };
      write(id + "-campaign", { from, until, campaign });
      return tx;
    },
    leader,
  );
}
async function claimRewards(p) {
  const { id, holders } = p;
  assert(signed(id + "-campaign"));
  const a = await sdk.loadAccount(provider, active(id));
  const { campaign: c } = read(id + "-campaign");
  console.log("Reward claims open", new Date(c.opens).toISOString());
  const stored = await sdk.storedScripts(provider, a.scripts.addresses.store);
  console.log("Verified reward references", stored.size);
  const entries = c.entries.map((e) => ({ ...e, amount: BigInt(e.amount) }));
  const paid = [];
  for (const h of holders.slice(-2)) {
    const key = id + "-claim-" + h.name;
    await confirm(
      key,
      async () => {
        while ((await chainNow()) <= c.opens + 2000) await sleep(10000);
        const book = await sdk.seasonBook(entries, paid);
        const season = (await sdk.loadSeasons(provider, a)).find((x) => x.name === c.name);
        assert(
          season &&
            sdk.rootOf(book.entitledTree) === season.datum.entitled &&
            sdk.rootOf(book.claimedTree) === season.datum.claimed,
        );
        const { tx, receipts } = await sdk.buildSeasonClaims(
          builder,
          a,
          stored,
          [{ book, season }],
          h.address,
          h.wallet,
          await chainNow(),
        );
        const effect = { area: "rewards", address: h.address, lines: receipts };
        write(key, effect);
        return tx;
      },
      h,
    );
    paid.push({ address: h.address, amount: BigInt(read(key).lines[0].paid) });
  }
}
async function club(p) {
  const { id, leader } = p;
  assert(signed(id + "-distribution"));
  const a = await sdk.loadAccount(provider, active(id));
  const core = await sdk.officialCore(provider, "preprod");
  const terms = { principal: 3000000, amounts: [1500000, 1500000, 1500000], interval: 86400000, reserve: 5000000n };
  await confirm(
    id + "-club",
    async () => {
      const from = await chainNow(),
        until = from + 600000;
      const { tx, bond } = await sdk.buildBondOpen(
        builder,
        a,
        core,
        await coinOf(leader),
        terms,
        [leader.key],
        leader.wallet,
        { from, until },
        { get: (path) => provider.get(path), devnet: false },
      );
      const name = id === "canopy" ? "Garden stewards" : "Screening club";
      write(id + "-club", {
        name,
        seed: bond.ref.seed,
        policy: bond.bond.cipPolicy,
        voucherPolicy: bond.bond.cntPolicy,
        ...terms,
        from,
        until,
      });
      return tx;
    },
    leader,
  );
  const b = sdk.deriveBond(a.scripts, core, { seed: read(id + "-club").seed, terms });
  for (const [i, step] of sdk.bondStoreSteps(b, a.scripts.addresses.store).entries()) {
    await confirm(id + "-materials-" + i, () => step.build(builder, leader.wallet), leader);
  }
  const record = await sdk.bondRecord(provider, b);
  const bond = await sdk.withBondScripts(provider, a, b);
  await confirm(
    id + "-register",
    async () => {
      const windowStart = await chainNow();
      const covering = await sdk.membershipCovering(provider, core, bond.bond.cipPolicy);
      return sdk.buildBondRegister(builder, a, core, bond, record, covering, [leader.key], leader.wallet, {
        from: windowStart,
        until: windowStart + 600000,
      });
    },
    leader,
  );
  write(id + "-club-address", { address: bond.vaultAddress });
  console.log("Registered", id);
}
async function pool(p) {
  const { id, leader } = p;
  const { default: crypto } = await import("node:crypto");
  const { bech32 } = await import("@scure/base");
  const asAddress = (hex) => bech32.encode("addr_test", bech32.toWords(Buffer.from(hex, "hex")), 1023);
  const sha = (hex) => crypto.createHash("sha3-256").update(Buffer.from(hex, "hex")).digest("hex");
  const { unit, ref } = read(id + "-token"),
    lp = sha(sha("") + sha(unit));
  const dex = JSON.parse(fs.readFileSync(path.join(base, "../../web/lib/server/preprod-minswap.json"), "utf8"));
  const poolAddress = asAddress("10" + dex.hashes.pool + dex.poolStakeKey);
  assert.equal(dex.factoryAddress, asAddress("10" + dex.hashes.factory + dex.poolStakeKey));
  const lpUnit = dex.hashes.authen + lp;
  const pair = { ...dex, poolAddress, unit, lpUnit };
  const club = read(id + "-club-address");
  const payees = [...ref.settings.payees, pair.factoryAddress, poolAddress, ...(club ? [club.address] : [])];
  const market =
    read(id + "-market") ??
    (await termsChange(p, "market", ref, { payees, deposits: [...ref.settings.deposits, [dex.hashes.authen, [lp]]] }));
  write(id + "-market", market);
  const load = () => sdk.loadAccount(provider, market);
  if (club) {
    await confirm(
      id + "-fund-club",
      async () => {
        const a = await load();
        const { seed, amounts, principal, interval, reserve } = read(id + "-club");
        const core = await sdk.officialCore(provider, "preprod");
        const b = sdk.deriveBond(a.scripts, core, { seed, terms: { amounts, principal, interval, reserve: BigInt(reserve) } });
        const bond = await sdk.withBondScripts(provider, a, b);
        const vault = sdk.vaultParts(a, core, bond, await sdk.bondRecord(provider, bond), lovelace(44));
        const { tx } = await sdk.buildPayment({
          builder,
          loaded: a,
          payouts: [vault.payout],
          parts: vault.parts,
          signers: [leader.key],
          payer: leader.wallet,
          from: await chainNow(),
          ttlMs: 450000,
        });
        return tx;
      },
      leader,
    );
  }
  await confirm(
    id + "-pool",
    async () => {
      const a = await load(),
        from = await chainNow(),
        unlock = from + 45 * 86400_000;
      const factories = await sdk.utxosAt(provider, dex.factoryAddress);
      const ada = lovelace(id === "canopy" ? 62 : 76),
        tokens = id === "canopy" ? 62000n : 38000n;
      const { payouts, parts, lp } = sdk.poolPlan(a, pair, factories, ada, tokens, unlock, (await builder.chain()).params);
      const { tx } = await sdk.buildPayment({
        builder,
        loaded: a,
        payouts,
        parts,
        signers: [leader.key],
        payer: leader.wallet,
        from,
        ttlMs: 450000,
      });
      write(id + "-liquidity", { poolAddress, unit, lpUnit, lp, unlock, ada, tokens });
      return tx;
    },
    leader,
  );
}
async function joinClub(p) {
  const { id, holders } = p;
  assert(signed(id + "-fund-club"));
  const a = await sdk.loadAccount(provider, active(id));
  const { seed, amounts, principal, interval, reserve } = read(id + "-club");
  const core = await sdk.officialCore(provider, "preprod");
  const b = sdk.deriveBond(a.scripts, core, { seed, terms: { amounts, principal, interval, reserve: BigInt(reserve) } });
  const bond = await sdk.withBondScripts(provider, a, b);
  for (const h of holders.slice(2, 6)) {
    const label = id + "-join-" + h.name;
    await confirm(
      label,
      async () => {
        const state = await sdk.readMembership(provider, core, bond, h.address);
        assert(state.node && state.vaults.length);
        const action = { kind: "join", vault: state.vaults[0].ref };
        const { tx, amount } = await sdk.buildMembership(
          builder,
          provider,
          core,
          bond,
          h.address,
          h.wallet,
          action,
          await chainNow(),
        );
        write(label, { action, amount });
        return tx;
      },
      h,
    );
  }
}
// A secondary exchange between two already-funded test wallets. No project sale.
// One body, two signatures. No market quote or DEX volume is inferred from this transfer.
async function trade(p) {
  const { id, holders } = p;
  assert(signed(id + "-distribution"));
  const seller = holders[8],
    buyer = holders[9];
  const { unit } = read(id + "-token");
  const quantity = id === "canopy" ? 1200n : 820n;
  const price = lovelace(id === "canopy" ? 4 : 5);
  const receipt = await confirm(
    id + "-secondary",
    async () => {
      const inputs = await provider.fetchAddressUTxOs(seller.address);
      const u = inputs.find((x) => (sdk.valueOf(x).get(unit) ?? 0n) > quantity && x.output.amount.length === 2);
      assert(u, "Unable to select the seller's token output");
      const v = sdk.valueOf(u);
      const tx = await builder.build(
        [
          spend.pubKey({ utxo: u }),
          output({ address: seller.address, value: { lovelace: v.get("lovelace") + price, [unit]: v.get(unit) - quantity } }),
          output({ address: buyer.address, value: { lovelace: lovelace(2), [unit]: quantity } }),
        ],
        { payer: buyer.wallet },
      );
      assert(tx.fee < 1_000_000n);
      return tx;
    },
    { ...buyer, cosigner: seller },
  );
  const outs = await provider.fetchUTxOs(receipt.hash);
  assert(outs.some((u) => u.output.address === buyer.address && sdk.valueOf(u).get(unit) === quantity));
  assert(outs.some((u) => u.output.address === seller.address && sdk.valueOf(u).get("lovelace") >= price));
  write(id + "-purchase", { buyer: buyer.name, seller: seller.name, quantity, price, unit, hash: receipt.hash });
  console.log("Secondary exchange verified", id, receipt.hash);
}

const locked = path.join(dir, "run-" + [command, which ?? ""].join("-").replace(/[^a-z-]/g, ""));
try {
  const pid = Number(fs.existsSync(locked) && fs.readFileSync(locked, "utf8"));
  if (pid) {
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {}
    if (alive) throw Error("Already running");
  }
  if (pid) fs.unlinkSync(locked);
  fs.writeFileSync(locked, String(process.pid), { flag: "wx", mode: 0o600 });
  try {
    await run();
  } finally {
    fs.unlinkSync(locked);
  }
} catch (e) {
  const status = e?.status_code ?? e?.status ?? e?.response?.status ?? String(e).match(/\b(4[0-9]{2}|5[0-9]{2})\b/g)?.[0];
  if (status) console.error("Provider status", Number(status));
  console.error(
    String(e?.message || "Operation failed")
      .replace(/https?:\S+|[0-9a-f]{80,}/gi, "[redacted]")
      .slice(0, 420),
  );
  console.error(
    e?.stack
      ?.split("\n")
      .filter((s) => s.includes("preprod-community.mjs"))
      .slice(0, 2)
      .join("\n"),
  );
  process.exitCode = 1;
}
