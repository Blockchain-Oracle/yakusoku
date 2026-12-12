// Opening an account from the wizard (ACC-01, ACC-03, ACC-04). The draft is saved as the person
// types; "Open the account" builds the whole opening as one Mesh plan (six transactions, seven for
// a treasury-funded account), stores each step's finished transaction, and the lead's wallet signs
// them one at a time, each after the one before is on chain: a wallet resolves a transaction's inputs
// to show it, and an unsent step's outputs don't exist yet. Closing the tab and coming back resumes
// at the first step not on chain. Plans with deferred redeemers can't be written as Mesh plan JSON,
// so the steps are kept as their finished CBOR (Codex pre-mortem, risk 3).

import "server-only";
import { offchainServer, offchain } from "./offchain";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { AccountSetup } from "yakusoku-off-chain";
import { getDb } from "../db";
import { openings, projects } from "../db/schema";
import { decodeAddress } from "../address";
import { draftProblems, hasProblems, PERIOD_MS, type Draft } from "../draft";
import { clean, parseAmount } from "../format";
import { NETWORK, type Network } from "../networks";
import { chainCostEach } from "../tx-read";
import { getChain } from "./chain";
import { devnetPayer, isDevnetWallet } from "./devnet-wallets";
import type { Viewer } from "./auth";
import { publishApp } from "./app-events";
import { ACCOUNT_COLOURS } from "../look/palette";


export type PayerInput = { kind: "browser"; address: string; utxos: string[]; collateral?: string[] } | { kind: "devnet"; name: string };

export type OpeningStep = {
  name: string;
  txHash: string;
  tx: string;
  fee: string;
  /** Key hashes that must sign it. */
  needs: string[];
  /** When we sent it, and when the chain had it. */
  sentAt: number | null;
  landedAt: number | null;
};

export type OpeningRow = typeof openings.$inferSelect;

export const STEP_WORDS: Record<string, { title: string; line: string }> = {
  seeds: { title: "Seeds", line: "Four small outputs back to your wallet; they fix the account's scripts to this account alone." },
  refs: { title: "Scripts", line: "Puts the account's own scripts on chain once, so later transactions stay small." },
  control: { title: "Control record", line: "Mints the account's control token and registers its rules." },
  records: { title: "Signers and terms", line: "Writes who signs and the terms, both under the notice period." },
  store: { title: "Rule scripts", line: "Stores the spending and deposit rules every payment runs." },
  wallet: { title: "Wallet", line: "Opens the account's wallet with your first deposit, every rule switched on." },
  abstain: { title: "Vote", line: "Sets the account's stake to abstain, as a treasury-funded account must." },
};

export async function payerFor(network: Network, input: PayerInput) {
  if (input.kind === "devnet") {
    if (network !== "devnet" || !isDevnetWallet(input.name)) throw new Error("Test wallets exist only on the local devnet.");
    return devnetPayer(input.name);
  }
  const a = decodeAddress(input.address);
  if (!a || a.networkId !== NETWORK[network].networkId) throw new Error("The wallet's address belongs to another network.");
  if (!Array.isArray(input.utxos) || input.utxos.length === 0) throw new Error("The wallet holds nothing to pay with.");
  const { browserPayer } = await offchainServer();
  return browserPayer(input.address, input.utxos, Array.isArray(input.collateral) ? input.collateral : []);
}

/** The draft in the account's own terms: key hashes, lovelace, milliseconds. */
export async function setupOf(d: Draft, network: Network): Promise<AccountSetup> {
  const { ADA } = await offchain();
  const key = (address: string) => decodeAddress(address)!.paymentHash;
  const stable = NETWORK[network].stable;
  const assetOf = (unit: string) => (unit === "lovelace" ? ADA : { policy: unit.slice(0, 56), name: unit.slice(56) });
  const signerKeys = d.signers.map((s) => key(s.address));
  return {
    members: signerKeys,
    threshold: d.threshold,
    overseers: d.overseers.map((s) => key(s.address)),
    overseerThreshold: d.overseers.length ? d.overseerThreshold : 0,
    noticeMs: Math.round(d.noticeDays * 86_400_000),
    payees: d.payees.map((p) => p.address.trim()),
    // ₳3 lets the largest transactions through and still stops a co-signed one padding its fee.
    maxFee: 3_000_000,
    deposits: d.stable && stable ? [[stable.unit.slice(0, 56), [stable.unit.slice(56)]]] : [],
    opening: parseAmount(d.openingAda, 6)!,
    terms: {
      endDate: d.endDate ? Date.parse(`${d.endDate}T00:00:00Z`) : null,
      returnAddress: d.returnAddress.trim(),
      treasuryFunded: d.treasuryFunded === true,
      // Community opens run by its stewards; Govern switches it to the holders' vote once the vote exists.
      mode: d.template === "company" ? { kind: "company" } : { kind: "team" },
      assets: d.limits.map((l) => ({
        asset: assetOf(l.unit),
        interval: PERIOD_MS[l.period],
        cap: l.cap.trim() ? parseAmount(l.cap, 6)! : null,
        tiers: [
          ...(l.membersOver?.trim()?[{over:parseAmount(l.membersOver,6)!,needs:{members:l.requiredMembers??d.threshold+1}}]:[]),
          ...(l.overseersOver.trim() ? [{ over: parseAmount(l.overseersOver, 6)!, needs: "overseers" as const }] : []),
        ],
      })),
      payees: d.payees
        .filter((p) => p.total.trim())
        .map((p) => {
          const a = decodeAddress(p.address)!;
          return { payee: { kind: a.keyPayment ? ("key" as const) : ("script" as const), hash: a.paymentHash }, asset: ADA, total: parseAmount(p.total, 6)! };
        }),
      scheduleTo: [],
      revenue: null,
      points: null,
    },
  };
}

export async function saveDraft(viewer: Viewer, network: Network, id: string | null, draft: Draft): Promise<string> {
  const { db } = await getDb();
  const clean = sanitize(draft);
  if (id) {
    const [row] = await db.select().from(openings).where(eq(openings.id, id));
    if (!row || viewer.network!==network || row.network!==network || row.userId !== viewer.userId) throw new Error("That draft isn't yours.");
    if (row.state !== "draft") return id;
    await db.update(openings).set({ draft: clean, updatedAt: new Date() }).where(and(eq(openings.id,id),eq(openings.state,"draft")));
    return id;
  }
  const newId = randomUUID().slice(0, 8);
  await db.insert(openings).values({ id: newId, network, userId: viewer.userId, leadAddress: viewer.address, draft: clean });
  return newId;
}

function sanitize(d: Draft): Draft {
  const person = <T extends { label: string; address: string }>(p: T): T => ({ ...p, label: clean(p.label, 60), address: p.address.trim() });
  return {
    ...d,
    proposal: typeof d.proposal==="string" && /^gov_action1[a-z0-9]{55,65}$/.test(d.proposal) ? d.proposal : undefined,
    name: clean(d.name, 60),
    purpose: clean(d.purpose, 160),
    color: ACCOUNT_COLOURS.some((c) => c.id === d.color) ? d.color : undefined,
    signers: d.signers.map(person),
    overseers: d.overseers.map(person),
    payees: d.payees.map(person),
  };
}

export async function getOpening(id: string): Promise<OpeningRow | null> {
  const { db } = await getDb();
  const [row] = await db.select().from(openings).where(eq(openings.id, id));
  return row ?? null;
}

export async function myDrafts(viewer: Viewer, network: Network): Promise<OpeningRow[]> {
  const { db } = await getDb();
  const rows = await db.select().from(openings).where(and(eq(openings.userId, viewer.userId), eq(openings.network, network)));
  return rows.filter((r) => r.state === "draft" || r.state === "deploying" || r.state === "lapsed");
}

/** Builds every step of the opening; nothing is signed or sent. */
export async function buildOpening(viewer: Viewer, id: string, payerInput: PayerInput): Promise<OpeningRow> {
  const { db } = await getDb();
  const row = await getOpening(id);
  if (!row || row.userId !== viewer.userId) throw new Error("That draft isn't yours.");
  const network = row.network as Network;
  // Some steps landed before the window closed, or before the network refused the next one (a coin it
  // spent was gone): build the rest on the same seeds, not a second account.
  const prior = (row.steps as OpeningStep[] | null) ?? [];
  if (row.state === "lapsed" && prior.some((s) => s.landedAt)) return buildRest(row, payerInput);
  if (row.state === "deploying" && prior.some((s) => s.landedAt) && !prior.some((s) => s.sentAt && !s.landedAt)) return buildRest(row, payerInput);
  if (row.state === "deploying" && row.steps && !(row.steps as OpeningStep[]).some((s) => s.sentAt)) {
    // Built but nothing sent yet: build again from the wallet as it is now.
  } else if (row.state !== "draft" && row.state !== "lapsed") {
    throw new Error("This account is already being opened.");
  }
  const draft = row.draft as Draft;
  const problems = draftProblems(draft, network);
  if (hasProblems(problems)) throw new Error(Object.values(problems)[0]);

  if (!(await linkFree(network, draft.slug, row.slug))) throw new Error(`"${draft.slug}" is taken on ${NETWORK[network].label}. Pick another link.`);

  const chain = await getChain(network);
  const payer = await payerFor(network, payerInput);
  const lead = await payer.getChangeAddress();
  const { planAccount, stepsOf } = await offchain();
  const setup = await setupOf(draft, network);
  const ttlMs = network === "devnet" ? chain.horizonMs : 24 * 3_600_000;
  const { plan, ref } = await planAccount(chain.builder, payer, setup, { networkId: chain.networkId }, { ttlMs });
  const fees = new Map(plan.steps.map((s) => [s.name, s.fee]));
  const steps: OpeningStep[] = stepsOf(plan).map((s) => ({
    name: s.name,
    txHash: s.txHash,
    tx: s.tx,
    fee: String(fees.get(s.name) ?? 0n),
    needs: s.missing,
    sentAt: null,
    landedAt: null,
  }));

  const people: Record<string, { label: string; role: string }> = {};
  const addresses: Record<string, string> = {};
  for (const s of draft.signers) {
    const k = decodeAddress(s.address)!.paymentHash;
    people[k] = { label: s.label, role: "signer" };
    addresses[k] = s.address;
  }
  for (const s of draft.overseers) {
    const k = decodeAddress(s.address)!.paymentHash;
    people[k] = { label: s.label, role: "overseer" };
    addresses[k] = s.address;
  }
  for (const p of draft.payees) people[p.address] = { label: p.label, role: people[p.address]?.role ?? "payee" };
  const keys = [...new Set([...setup.members, ...setup.overseers, ...draft.payees.map((p) => decodeAddress(p.address)!.paymentHash)])];
  const refJson = JSON.parse(JSON.stringify(ref));
  const leadKey = decodeAddress(lead)?.paymentHash ?? viewer.keyHash;

  await db
    .insert(projects)
    .values({
      network,
      slug: draft.slug,
      name: draft.name,
      color: draft.color ?? null,
      template: draft.template,
      ref: refJson,
      people,
      setup: { ...draft, addresses },
      keys,
      leadKey,
      state: "opening",
    })
    .onConflictDoUpdate({
      target: [projects.network, projects.slug],
      set: { name: draft.name, color: draft.color ?? null, template: draft.template, ref: refJson, people, setup: { ...draft, addresses }, keys, leadKey, state: "opening" },
    });

  const [updated] = await db
    .update(openings)
    .set({ state: "deploying", slug: draft.slug, steps, ref: refJson, leadAddress: lead, validUntil: Date.now() + ttlMs, error: null, updatedAt: new Date() })
    .where(eq(openings.id, id))
    .returning();
  return updated!;
}

/**
 * The steps of a lapsed opening that aren't on chain, built again by the same wallet on the same
 * seeds (ACC-01): the steps that landed stay, and the account they began is the one that opens.
 * A step sent just before the window closed may still land, so this waits out a short margin and
 * looks once more before building.
 */
async function buildRest(row: OpeningRow, payerInput: PayerInput): Promise<OpeningRow> {
  const network = row.network as Network;
  const chain = await getChain(network);
  const { isOnChain } = await offchainServer();
  const prior = row.steps as OpeningStep[];
  if (row.state === "lapsed" && row.validUntil !== null && Date.now() < row.validUntil + 60_000) throw new Error("A step sent just before the window closed may still land. Try again in a minute.");
  for (const s of prior) if (s.sentAt && !s.landedAt && (await isOnChain(chain, s.txHash))) s.landedAt = Date.now();
  const landed = prior.filter((s) => s.landedAt);

  const payer = await payerFor(network, payerInput);
  const lead = await payer.getChangeAddress();
  const leadKey = row.leadAddress ? decodeAddress(row.leadAddress)?.paymentHash : null;
  if (!row.leadAddress || decodeAddress(lead)?.paymentHash !== leadKey) throw new Error("Connect the wallet that started this opening: its steps so far are signed by it.");

  const { planAccountRest, stepsOf } = await offchain();
  const draft = row.draft as Draft;
  const setup = await setupOf(draft, network);
  const ttlMs = network === "devnet" ? chain.horizonMs : 24 * 3_600_000;
  const { plan } = await planAccountRest(
    chain.builder,
    chain.provider,
    payer,
    setup,
    row.ref as Parameters<typeof planAccountRest>[4],
    landed.map((s) => s.name as Parameters<typeof planAccountRest>[5][number]),
    { ttlMs, seedsAt: row.leadAddress },
  );
  const fees = new Map(plan.steps.map((s) => [s.name, s.fee]));
  const fresh: OpeningStep[] = stepsOf(plan).map((s) => ({ name: s.name, txHash: s.txHash, tx: s.tx, fee: String(fees.get(s.name) ?? 0n), needs: s.missing, sentAt: null, landedAt: null }));
  const steps = [...landed, ...fresh];
  const { db } = await getDb();
  const [updated] = await db
    .update(openings)
    .set({ state: "deploying", steps, validUntil: Date.now() + ttlMs, error: null, updatedAt: new Date(), version: row.version + 1 })
    .where(eq(openings.id, row.id))
    .returning();
  return updated!;
}

/** Looks at the chain for each sent step and finishes the opening when the last one lands. */
export async function refreshOpening(id: string): Promise<OpeningRow | null> {
  const row = await getOpening(id);
  if (!row || row.state !== "deploying" || !row.steps) return row;
  const network = row.network as Network;
  const chain = await getChain(network);
  const { isOnChain } = await offchainServer();
  const steps = row.steps as OpeningStep[];
  let changed = false;
  for (const s of steps) {
    if (s.landedAt || !s.sentAt) continue;
    if (await isOnChain(chain, s.txHash)) {
      s.landedAt = Date.now();
      changed = true;
    }
    break; // steps land in order
  }
  const { db } = await getDb();
  const done = steps.every((s) => s.landedAt);
  const lapsed = !done && !steps.some(s => s.sentAt && !s.landedAt) && row.validUntil !== null && Date.now() > row.validUntil && steps.some((s) => !s.sentAt);
  if (!changed && !done && !lapsed) return row;
  const [updated] = await db
    .update(openings)
    .set({ steps, error: changed ? null : row.error, state: done ? "done" : lapsed ? "lapsed" : "deploying", updatedAt: new Date(), version: row.version + 1 })
    .where(and(eq(openings.id, id), eq(openings.version, row.version)))
    .returning();
  if (!updated) return getOpening(id);
  if (done && row.slug) {
    await db.update(projects).set({ state: "open", openedAt: new Date() }).where(and(eq(projects.network, network), eq(projects.slug, row.slug)));
    await publishApp({ kind: "project", network, project: row.slug });
  }
  return updated ?? row;
}

/**
 * Takes the lead wallet's witnesses for the next step, checks they cover every key the step needs,
 * and sends it. Only the next step not on chain can be signed, and only after the one before landed.
 */
export async function signOpeningStep(id: string, name: string, witnesses: string): Promise<OpeningRow> {
  const row = await refreshOpening(id);
  if (!row || row.state !== "deploying" || !row.steps) throw new Error("This opening isn't waiting for a signature.");
  const steps = row.steps as OpeningStep[];
  const i = steps.findIndex((s) => !s.landedAt);
  const step = steps[i];
  if (!step || step.name !== name) throw new Error(`The next step to sign is ${steps[i]?.name ?? "none"}.`);
  if (step.sentAt) throw new Error("This step was sent; it is waiting for the chain.");
  if (i > 0 && !steps[i - 1]!.landedAt) throw new Error("The step before hasn't landed yet.");
  if (row.validUntil !== null && Date.now() > row.validUntil) throw new Error("These transactions expired. Build them again.");

  const network = row.network as Network;
  const chain = await getChain(network);
  const { mergeWitness, submitTx } = await offchainServer();
  const merged = await mergeWitness(step.tx, witnesses);
  const missing = step.needs.filter((k) => !merged.signed.includes(k));
  if (missing.length) throw new Error("The wallet didn't sign with every key this step needs. Is it the wallet that started the opening?");
  // Persist the signed bytes before handing them to the network. Another tab can only
  // follow this exact hash, even if this request loses its response.
  step.tx = merged.tx;
  step.sentAt = Date.now();
  const { db } = await getDb();
  const [updated] = await db
    .update(openings)
    .set({ steps, updatedAt: new Date(), version: row.version + 1 })
    .where(and(eq(openings.id, id), eq(openings.version, row.version)))
    .returning();
  if (!updated) throw new Error("Another tab moved this opening on. Reload to carry on.");
  try {
    await submitTx(chain, merged.tx);
  } catch {
    const [pending] = await db.update(openings)
      .set({error: "Submission could not be verified. Checking the original transaction. Keep this link to resume."})
      .where(and(eq(openings.id,id),eq(openings.version,updated.version))).returning();
    return pending ?? updated;
  }
  return updated;
}

export async function abandonOpening(viewer: Viewer, id: string): Promise<void> {
  const row = await getOpening(id);
  if (!row || row.userId !== viewer.userId) throw new Error("That draft isn't yours.");
  const { db } = await getDb();
  const sent = ((row.steps as OpeningStep[] | null) ?? []).some((s) => s.sentAt);
  if (sent) throw new Error("This account has signed steps. Resume the original opening.");
  const [abandoned] = await db.update(openings).set({state:"abandoned", updatedAt:new Date(),version:row.version+1})
    .where(and(eq(openings.id,id),eq(openings.version,row.version))).returning();
  if (!abandoned) throw new Error("Another tab changed this opening. Reload to continue.");
  if (row.slug && !sent) await db.update(projects).set({ state: "abandoned" }).where(and(eq(projects.network, row.network), eq(projects.slug, row.slug), eq(projects.state, "opening")));
}

/**
 * An opening whose seeds were spent by another transaction can't be finished: its scripts are fixed to
 * those coins. Its draft goes back to being a draft, to be built whole again on new seeds; what landed
 * stays on chain, unused. The link stays this draft's (its project row is rewritten on the next build).
 */
export async function restartOpening(viewer: Viewer, id: string): Promise<OpeningRow> {
  const row = await getOpening(id);
  if (!row || row.userId !== viewer.userId) throw new Error("That draft isn't yours.");
  if (row.state !== "deploying" && row.state !== "lapsed") throw new Error("This opening isn't stuck.");
  if (((row.steps as OpeningStep[] | null) ?? []).some((s) => s.sentAt && !s.landedAt)) throw new Error("A step is still on its way. Wait for it to land.");
  const { db } = await getDb();
  const [updated] = await db
    .update(openings)
    .set({ state: "draft", steps: null, ref: null, validUntil: null, error: null, updatedAt: new Date(), version: row.version + 1 })
    .where(and(eq(openings.id, id), eq(openings.version, row.version)))
    .returning();
  if (!updated) throw new Error("Another tab moved this opening on. Reload to carry on.");
  return updated;
}

/** Whether a link is free on a network: unused, abandoned, or held by this same draft's own opening. */
export async function linkFree(network: Network, slug: string, ownSlug: string | null = null): Promise<boolean> {
  const { db } = await getDb();
  const [taken] = await db.select().from(projects).where(and(eq(projects.network, network), eq(projects.slug, slug)));
  return !taken || taken.state === "abandoned" || (taken.state === "opening" && ownSlug === slug);
}

/**
 * What the opening takes from the lead's wallet, read from the transactions themselves and split by
 * what happens to it:
 *   spent  every fee;
 *   back   what returns if the account closes: the reference scripts' ada (refs, store) and the rules'
 *          stake deposits (wallet), swept home after the close;
 *   kept   what stays for good: the authorisers' stake deposits (control; an authoriser refuses
 *          deregistration, spec/account.md) and the ada the control and records outputs hold;
 *   opening the deposit that lands in the account, which is the account's money from then on.
 */
export function openingCost(steps: OpeningStep[], draft: Draft, lead: string | null) {
  const opening = parseAmount(draft.openingAda, 6) ?? 0n;
  if (!lead) return null;
  const each = chainCostEach(steps, lead);
  let fees = 0n;
  let back = 0n;
  let kept = 0n;
  let total = 0n;
  steps.forEach((s, i) => {
    const c = each[i]!;
    fees += c.fees;
    total += c.fees + c.deposits + c.locked;
    if (s.name === "control" || s.name === "records") kept += c.deposits + c.locked;
    else if (s.name === "wallet") back += c.deposits + (c.locked > opening ? c.locked - opening : 0n);
    else back += c.deposits + c.locked;
  });
  return { fees: fees.toString(), back: back.toString(), kept: kept.toString(), opening: opening.toString(), total: total.toString() };
}

// Reuse only contacts from open accounts this wallet helps administer.
export async function openingContacts(viewer:Viewer,network:Network){
  if(viewer.network!==network)return [];
  const {db}=await getDb();
  const rows=await db.select({people:projects.people,setup:projects.setup}).from(projects)
    .where(and(eq(projects.network,network),eq(projects.state,"open")));
  const contacts=new Map<string,string>();
  for(const row of rows){
    const people=(row.people??{}) as Record<string,{label:string;role:string}>;
    const role=people[viewer.keyHash]?.role;
    if(role!=="signer"&&role!=="overseer")continue;
    const book=(row.setup as {addresses?:Record<string,string>})?.addresses??{};
    for(const [key,p] of Object.entries(people)){
      const address=book[key]??key;
      if(p.label&&decodeAddress(address)?.keyPayment)contacts.set(address,p.label);
    }
  }
  return Array.from(contacts,([address,label])=>({address,label})).sort((a,b)=>a.label.localeCompare(b.label));
}
