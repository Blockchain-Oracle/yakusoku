// Govern (GOV-01, GOV-02, GOV-04–06; ACC-02's Community): an account handing its spending to
// its token holders' vote. Setup takes four steps, each read from the chain:
//   1. the token: a seed at the account's store (one signature), a change that lets the wallet take
//      the token (and lists the holders as payees when the account keeps a list), its notice, apply
//      and swap, then the mint of the whole supply into the wallet (the signers);
//   2. the holders' tokens: a payment from the account;
//   3. the vote: thresholds and lengths, opened in one transaction, its scripts published at the
//      account's store;
//   4. the switch: a change to Community mode with no payee list, its notice, apply and swap.
// Then holders stake, propose a payment (its outputs fixed in a payload), co-sign and accept the
// draft, vote, end voting, count, and the signers (stewards) execute what passed: one transaction
// ends the proposal and makes exactly the voted payment. A proposal that won't run is closed and
// its deposit goes home.

import "server-only";
import { and, eq } from "drizzle-orm";
import type { Dao, DaoRef, Loaded, Payload, ProposalState, TokenTerms } from "yakusoku-off-chain";

type UTxO = { input: { txHash: string; outputIndex: number }; output: { amount: { unit: string; quantity: string }[] } };
import { decodeAddress, shortAddress } from "../address";
import { money, possessive } from "../format";
import { bech32, hex } from "@scure/base";
import { getDb } from "../db";
import { projects, voters } from "../db/schema";
import { NETWORK, type Network } from "../networks";
import { type AccountView, invalidate, loadProject, projectRow, type ProjectRow } from "./accounts";
import { publishApp } from "./app-events";
import { buildFrom, chainNow, getChain } from "./chain";
import { type ChainAction } from "./chain-actions";
import { asItem, type ChangeView, changeView, draftChange, openChange } from "./changes";
import { offchain } from "./offchain";
import { payerFor, type PayerInput } from "./opening";
import { draftPaymentItem, getPayment, listPayments, type PaymentRow, type Refusal, storeItem } from "./payments";

// ------------------------------------------------------------------ stored setup

type Json<T> = { [K in keyof T]: T[K] extends bigint ? string : T[K] extends object ? Json<T[K]> : T[K] };
type StoredDao = { seed: DaoRef["seed"]; stakeUnit: string; terms: Json<DaoRef["terms"]> };
import {validateBudgets,type Budget} from "../launch-budget";
export type Exchange={hash:string;at:number;buyer:string;seller:string;price:string;quantity:string;unit:string;kind:"peer"};
type StoredToken = { trades?:Exchange[]; issuance?:{hash:string;at:number;distribution?:string}; budgets?:Budget[]; seed: { txHash: string; outputIndex: number } | null; terms: Json<TokenTerms>; holders: { address: string; label: string; amount: string }[]; unit?: string };
/** A counted vote: the tally spends the vote itself, so the record of who voted how is kept here. */
type VoteNote = { owner: string; option: number; stake: string; ref?: string };
import {discussionLink} from "../governance-power";
type ProposalNote = {
  body?:string;
  title: string;
  link: string | null;
  by: string;
  at: number;
  /** The names its proposer gave each payee, by address: the chain keeps only addresses. */
  names?: Record<string, string>;
  /** When each step was sent: the timeline shows these, not the windows' ends. */
  times?: { backed?: number; accepted?: number; votingEnded?: number; counted?: number };
  votes?: VoteNote[];
  /** Once it ends, the page keeps showing it whole: the proposal as it stood, the transaction, who signed. */
  ended?: { how: "executed" | "closed"; txHash: string; at: number; view?: ProposalView; by?: string[]; item?: string };
};
export type GovernSetup = { token?: StoredToken; handout?: string; dao?: StoredDao; proposals?: Record<string, ProposalNote> };

export const governOf = (row: ProjectRow) => ((row.setup ?? {}) as { govern?: GovernSetup }).govern ?? {};

async function patchGovern(network: Network, slug: string, f: (g: GovernSetup) => GovernSetup) {
  const { db } = await getDb();
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(projects).where(and(eq(projects.network, network), eq(projects.slug, slug))).limit(1).for("update");
    if (!row) return;
    const setup = (row.setup ?? {}) as Record<string, unknown>;
    await tx
      .update(projects)
      .set({ setup: { ...setup, govern: f(((setup.govern as GovernSetup) ?? {}) as GovernSetup) } })
      .where(and(eq(projects.network, network), eq(projects.slug, slug)));
  });
  invalidate(network, slug);
  await publishApp({ kind: "project", network, project: slug });
}

/** One proposal's note, changed in place (its times, its counted votes, how it ended). */
const patchNote = (network: Network, slug: string, id: string, f: (n: ProposalNote) => ProposalNote) =>
  patchGovern(network, slug, (g0) => ({
    ...g0,
    proposals: { ...(g0.proposals ?? {}), [id]: f(g0.proposals?.[id] ?? { title: "A proposal", link: null, by: "", at: Date.now() }) },
  }));

export const daoRefOf = (d: StoredDao): DaoRef => ({
  seed: d.seed,
  stakeUnit: d.stakeUnit,
  terms: {
    thresholds: Object.fromEntries(Object.entries(d.terms.thresholds).map(([k, v]) => [k, BigInt(v as string)])) as unknown as DaoRef["terms"]["thresholds"],
    timings: d.terms.timings as DaoRef["terms"]["timings"],
  },
});
const tokenTermsOf = (t: StoredToken["terms"]): TokenTerms => ({ ...(t as unknown as TokenTerms), supply: BigInt(t.supply) });

/** An enterprise address for a key, where a voter left no address of their own (a tally refund). */
function keyAddress(keyHash: string, network: Network) {
  const id = NETWORK[network].networkId;
  const bytes = new Uint8Array([0x60 | id, ...hex.decode(keyHash)]);
  return bech32.encode(id === 1 ? "addr" : "addr_test", bech32.toWords(bytes), 1023);
}

async function voterAddress(network: Network, keyHash: string): Promise<string> {
  const { db } = await getDb();
  const [v] = await db.select().from(voters).where(and(eq(voters.network, network), eq(voters.keyHash, keyHash))).limit(1);
  return v?.address ?? keyAddress(keyHash, network);
}

async function rememberVoter(network: Network, keyHash: string, address: string) {
  const { db } = await getDb();
  await db
    .insert(voters)
    .values({ network, keyHash, address })
    .onConflictDoUpdate({ target: [voters.network, voters.keyHash], set: { address, updatedAt: new Date() } });
}

// ------------------------------------------------------------------ loading

/** The DAO derived and read from chain, upper bounds kept inside the network's forecast horizon. */
async function daoFor(network: Network, loaded: Loaded, g: GovernSetup) {
  if (!g.dao) return null;
  const { deriveDao, withStoredScripts, loadDao, daoStoredScripts } = await offchain();
  const chain = await getChain(network);
  const now = await chainNow(network);
  const base = await withStoredScripts(chain.provider as never, loaded, deriveDao(loaded.scripts, daoRefOf(g.dao)));
  const dao = { ...base, until: now + chain.horizonMs - 30_000 } as Dao & { until: number };
  const state = await loadDao(chain.provider as never, loaded, dao);
  return { dao, state, stored: dao.stored.size, toStore: daoStoredScripts(dao).length, now };
}

function tokenFor(loaded: Loaded, g: GovernSetup) {
  if (!g.token?.seed) return null;
  // Through the server-only loader, never a bare import: Turbopack would bundle the package and its native LevelDB module.
  return offchain().then(({ deriveToken, tokenUnits, tokenDeposit }) => {
    const token = deriveToken(loaded.scripts, g.token!.seed!);
    const units = tokenUnits(token, g.token!.terms.name);
    return { token, units, deposit: tokenDeposit(token) };
  });
}

// ------------------------------------------------------------------ the view

type StepState = "todo" | "doing" | "done";

export type ProposalView = {
  record?: { reference: string; datumCbor?: string };
  body?:string;
  id: string;
  title: string;
  link: string | null;
  by: string;
  pays: { address: string; label: string; unit: string; amount: string }[];
  refund: string;
  phase: "draft" | "missed" | "voting" | "closing" | "counting" | "decided";
  bounds: { start: number; draftEnd: number; votingEnd: number; tallyEnd: number };
  thresholds: { create: string; cosign: string; accept: string; vote: string; execute: string };
  cosigned: string;
  counted: { yes: string; no: string };
  uncounted: { ref: string; owner: string; option: number; stake: string }[];
  outcome: { winner: number | null; carries: boolean };
  execute: { id: string; state: string; signed: number; signers: number } | null;
  /** The newest execute item that died before it landed (expired, out of date, discarded), when no live one stands. */
  lastTry: { id: string; state: string; by: string | null } | null;
  /** The proposer's deposit (lovelace), back to `refund` when it ends either way, and whose that is. */
  deposit: string;
  refundLabel: string;
  /** Every vote: still waiting to be counted, or counted (kept from the count). */
  voters: { owner: string; label: string; option: number; stake: string; ref?: string; counted: boolean }[];
  times: { proposed: number; backed: number | null; accepted: number | null; votingEnded: number | null; counted: number | null };
  /** Set once it has ended: how, the transaction, when, and the stewards who signed an execution. */
  ended: { how: "executed" | "closed"; txHash: string; at: number; by: string[] } | null;
};

export type StakeView = { ref: string; owner: string; ownerLabel: string; amount: string; locks: { proposal: string; until: number }[]; delegate: string | null };

export type GovernView = {
  mode: string;
  token: { name: string; ticker: string; decimals: number; supply: string; description?:string; url?:string; logo?:string; unit: string | null; budgets?:Budget[]; holders: { address: string; label: string; amount: string }[]; seeded: boolean; inWallet: string } | null;
  steps: { token: StepState; holders: StepState; vote: StepState; switch: StepState };
  /** Where the token step stands, in detail. */
  tokenStep: "form" | "seed" | "allow" | "mint" | "done";
  allowChange: ChangeView | null;
  switchChange: ChangeView | null;
  mintItem: { id: string; state: string } | null;
  handoutItem: { id: string; state: string } | null;
  dao: { thresholds: ProposalView["thresholds"]; timings: { draft: number; voting: number; tally: number }; stored: number; toStore: number } | null;
  proposals: ProposalView[];
  ended: { id: string; title: string; how: string; txHash: string; at: number; pays: ProposalView["pays"]; view: ProposalView | null }[];
  stakes: StakeView[];
  /** The token outside the account's wallet: what holders could stake and vote with. */
  circulating: string;
  now: number;
};

type DaoStateOf = NonNullable<Awaited<ReturnType<typeof daoFor>>>["state"];
type Off = Awaited<ReturnType<typeof offchain>>;
type Namers = ReturnType<typeof namers>;

/** Names for addresses and keys: a signer, a payee, or a holder the account named; else a short address. */
function namers(network: Network, view: AccountView, g: GovernSetup) {
  const holderOfKey = (k: string) => g.token?.holders.find((h) => decodeAddress(h.address)?.paymentHash === k)?.label;
  const named = (k: string) => view.members.find((m) => m.key === k)?.label ?? view.payees.find((p) => p.key === k)?.label ?? holderOfKey(k);
  // Someone the account doesn't list keeps the name a proposal gave them.
  const proposed = (a: string) => Object.values(g.proposals ?? {}).find((x) => x.names?.[a])?.names?.[a];
  return {
    label: (a: string) =>
      view.payees.find((p) => p.address === a)?.label ?? g.token?.holders.find((h) => h.address === a)?.label ?? named(decodeAddress(a)?.paymentHash ?? "") ?? proposed(a) ?? shortAddress(a),
    /** A proposer, by their key. */
    nameOfKey: (k: string) => named(k) ?? "a holder",
    /** A voter, by their key: named, or the short address their key makes. */
    keyLabel: (k: string) => named(k) ?? shortAddress(keyAddress(k, network)),
  };
}

function proposalViewOf(off: Off, p: DaoStateOf["proposals"][number], now: number, votes: DaoStateOf["votes"], note: ProposalNote | undefined, items: PaymentRow[], n: Namers): ProposalView {
  const b = off.phaseBounds(p.datum);
  const o = off.outcomeOf(p.datum);
  const DEAD = ["stale", "expired", "failed", "cancelled", "discarded", "refused"];
  const tries = items.filter((x) => x.kind === "execute" && (x.detail as { proposal?: string }).proposal === p.id).sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  const exec = tries.find((x) => !DEAD.includes(x.state));
  // A refused draft never went to the stewards; the others did, and are worth saying.
  const dead = exec ? undefined : tries.find((x) => DEAD.includes(x.state) && x.state !== "refused");
  const th = p.datum.thresholds;
  const uncounted = votes
    .filter((v) => v.datum.proposal === p.id)
    .map((v) => ({ ref: `${v.utxo.input.txHash}#${v.utxo.input.outputIndex}`, owner: v.datum.stakeOwner.hash, option: v.datum.votedOption, stake: v.datum.stake.toString() }));
  const refundKey = decodeAddress(p.payload.refund)?.paymentHash ?? "";
  const t = note?.times ?? {};
  return {
    id: p.id,
    record: { reference: p.utxo.input.txHash + "#" + p.utxo.input.outputIndex, datumCbor: p.utxo.output.plutusData },
    title: note?.title ?? "A proposal",
    body: note?.body,
    link: note?.link ?? null,
    by: note ? n.nameOfKey(note.by) : "a holder",
    pays: p.payload.pays.flatMap((pay) =>
      Object.entries(pay.value)
        .filter(([unit, q]) => q > 0n && (unit !== "lovelace" || Object.keys(pay.value).length === 1))
        .map(([unit, q]) => ({ address: pay.address, label: n.label(pay.address), unit, amount: q.toString() })),
    ),
    refund: p.payload.refund,
    phase: off.phaseOf(p.datum, now),
    bounds: { start: p.datum.startTime, ...b },
    thresholds: { create: th.create.toString(), cosign: th.cosign.toString(), accept: th.accept.toString(), vote: th.vote.toString(), execute: th.execute.toString() },
    cosigned: p.datum.status.kind === "Draft" ? p.datum.status.cosigningStake.toString() : th.accept.toString(),
    counted: { yes: (o.votes[0] ?? 0n).toString(), no: (o.votes[1] ?? 0n).toString() },
    uncounted,
    outcome: { winner: o.winner, carries: o.carries },
    execute: exec ? { id: exec.id, state: exec.state, signed: (exec.signed as string[]).length, signers: (exec.signers as string[]).length } : null,
    lastTry: dead ? { id: dead.id, state: dead.state, by: dead.closedBy ? n.keyLabel(dead.closedBy) : null } : null,
    deposit: p.payloadUtxo?.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
    refundLabel: refundKey ? n.keyLabel(refundKey) : shortAddress(p.payload.refund),
    voters: [
      // A count just sent is in the note while its votes are still on chain for a block: list each once.
      ...(note?.votes ?? []).filter((v) => !v.ref || !uncounted.some((u) => u.ref === v.ref)).map((v) => ({ owner: v.owner, label: n.keyLabel(v.owner), option: v.option, stake: v.stake, ref: v.ref, counted: true })),
      ...uncounted.map((v) => ({ owner: v.owner, label: n.keyLabel(v.owner), option: v.option, stake: v.stake, ref: v.ref, counted: false })),
    ],
    times: { proposed: note?.at ?? p.datum.startTime, backed: t.backed ?? null, accepted: t.accepted ?? null, votingEnded: t.votingEnded ?? null, counted: t.counted ?? null },
    ended: null,
  };
}

/** An ended proposal as it stood when it ended, with how it ended and who carried it out. */
function endedView(v: ProposalView, note: ProposalNote, e: NonNullable<ProposalNote["ended"]>, n: Namers): ProposalView {
  return {
    ...v,
    phase: v.phase === "missed" ? "missed" : "decided",
    uncounted: [],
    voters: v.voters.map((x) => ({ ...x, label: n.keyLabel(x.owner) })),
    times: { ...v.times, ...(note.times ? { backed: note.times.backed ?? v.times.backed, accepted: note.times.accepted ?? v.times.accepted, votingEnded: note.times.votingEnded ?? v.times.votingEnded, counted: note.times.counted ?? v.times.counted } : {}) },
    execute: e.how === "executed" ? { id: e.item ?? v.execute?.id ?? "", state: "confirmed", signed: e.by?.length ?? 0, signers: e.by?.length ?? 0 } : v.execute,
    lastTry: null,
    ended: { how: e.how, txHash: e.txHash, at: e.at, by: (e.by ?? []).map((k) => n.keyLabel(k)) },
  };
}

export async function governView(network: Network, row: ProjectRow, loaded: Loaded, view: AccountView, items: PaymentRow[], options: {tokenOnly?: boolean} = {}): Promise<GovernView> {
  const g = governOf(row);
  const tk = await tokenFor(loaded, g);
  const units = tk?.units ?? null;
  // The account's view names the token by its unit (every amount reads "SHEA 1,000"): kept once known.
  if (units && g.token && g.token.unit !== units.fungible) void patchGovern(network, row.slug, (g0) => (g0.token ? { ...g0, token: { ...g0.token, unit: units.fungible } } : g0)).catch(() => {});
  const inWallet = units ? (loaded.wallet?.utxo.output.amount.find((a) => a.unit === units.fungible)?.quantity ?? "0") : "0";
  const deposits = view.ref.settings.deposits as [string, string[]][];
  const allowed = tk ? deposits.some(([p]) => p === tk.token.policy.hash) : false;
  const mintItem = items.filter((p) => p.kind === "launch").at(0) ?? null;
  const minted = BigInt(inWallet) > 0n || mintItem?.state === "confirmed" || !!(units && g.token?.unit === units.fungible && g.token.issuance?.hash);
  const handoutItem = g.handout ? await getPayment(network, g.handout) : null;

  const open = await openChange(network, row.slug, loaded);
  const purpose = open ? (open.item.detail as { purpose?: { kind: string } }).purpose?.kind : null;
  const allowChange = open && purpose === "govern-token" && open.s !== "in-force" && open.s !== "lost" ? changeView(open, view) : null;
  const switchChange = open && purpose === "govern-switch" && open.s !== "lost" ? changeView(open, view) : null;

  const tokenStep: GovernView["tokenStep"] = !g.token ? "form" : !g.token.seed ? "seed" : !allowed ? "allow" : !minted ? "mint" : "done";
  const handedOut = handoutItem?.state === "confirmed" || (minted && (g.token?.holders.length===0||!!g.token?.issuance?.distribution));
  // The token page needs issuance and distribution only. Reading every stake
  // and proposal here also made balances depend on a second block clock read.
  const d = options.tokenOnly ? null : await daoFor(network, loaded, g);
  const voteReady = d !== null && d.state.settings !== null && d.stored >= d.toStore;
  // An applied switch already reads "community" in the terms record, but the wallet runs the holders'
  // rules only once they are swapped in: until then the switch is still doing, and its last step is the swap.
  const community = view.mode === "community" && !(open && purpose === "govern-switch" && open.s === "swap");

  const n = namers(network, view, g);
  const notes = g.proposals ?? {};
  const proposals: ProposalView[] = [];
  if (d) {
    const off = await offchain();
    for (const p of d.state.proposals) proposals.push(proposalViewOf(off, p, d.now, d.state.votes, notes[p.id], items, n));
    proposals.sort((a, b) => b.bounds.start - a.bounds.start);
  }
  const ended = Object.entries(notes)
    .filter(([, x]) => x.ended)
    .map(([id, x]) => {
      const e = x.ended!;
      const v = e.view ? endedView(e.view, x, e, n) : null;
      return { id, title: x.title, how: e.how, txHash: e.txHash, at: e.at, pays: v?.pays ?? [], view: v };
    })
    .sort((a, b) => b.at - a.at);
  const stakes: StakeView[] = d
    ? d.state.stakes.map((s) => ({
        ref: `${s.utxo.input.txHash}#${s.utxo.input.outputIndex}`,
        owner: s.datum.owner.hash,
        ownerLabel: view.members.find((m) => m.key === s.datum.owner.hash)?.label ?? g.token?.holders.find((h) => decodeAddress(h.address)?.paymentHash === s.datum.owner.hash)?.label ?? shortAddress(keyAddress(s.datum.owner.hash, network)),
        amount: s.amount.toString(),
        locks: s.datum.locks.filter((l) => l.unlockTime > (d?.now ?? 0)).map((l) => ({ proposal: l.proposalId, until: l.unlockTime })),
        delegate: s.datum.delegatee?.hash ?? null,
      }))
    : [];
  const t = d?.dao.ref.terms;
  return {
    // "switching" while an applied switch waits for its swap: the page keeps the setup open on that last step.
    mode: community ? "community" : view.mode === "community" ? "switching" : view.mode,
    token: g.token
      ? { description:g.token.terms.description,url:g.token.terms.url,logo:g.token.terms.logo,name: g.token.terms.name, ticker: g.token.terms.ticker, decimals: g.token.terms.decimals, supply: g.token.terms.supply, unit: units?.fungible ?? null, budgets:g.token.budgets, holders: g.token.holders, seeded: !!g.token.seed, inWallet }
      : null,
    steps: {
      token: tokenStep === "done" ? "done" : tokenStep === "form" ? "todo" : "doing",
      holders: handedOut ? "done" : handoutItem ? "doing" : "todo",
      vote: voteReady ? "done" : d ? "doing" : "todo",
      switch: community ? "done" : switchChange ? "doing" : "todo",
    },
    tokenStep,
    allowChange,
    switchChange,
    mintItem: mintItem ? { id: mintItem.id, state: mintItem.state } : null,
    handoutItem: handoutItem ? { id: handoutItem.id, state: handoutItem.state } : null,
    dao:
      d && t
        ? {
            thresholds: { create: t.thresholds.create.toString(), cosign: t.thresholds.cosign.toString(), accept: t.thresholds.accept.toString(), vote: t.thresholds.vote.toString(), execute: t.thresholds.execute.toString() },
            timings: { draft: t.timings.draftLength, voting: t.timings.votingLength, tally: t.timings.tallyLength },
            stored: d.stored,
            toStore: d.toStore,
          }
        : null,
    proposals,
    ended,
    stakes,
    circulating: g.token ? (BigInt(g.token.terms.supply) - BigInt(inWallet)).toString() : "0",
    now: d?.now ?? (await chainNow(network).catch(() => Date.now())),
  };
}

// ------------------------------------------------------------------ setup: forms and items

export type TokenInput = { budgets?:Budget[]; name: string; ticker: string; decimals: number; supply: string; description?: string; url?:string; logo?:string; holders: { address: string; label: string; amount: string }[] };

/** Saves the token's terms and its first holders; the seed follows as a one-wallet action. */
export async function saveToken(network: Network, slug: string, me: { keyHash: string }, input: TokenInput) {
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") throw new Error("No open account here.");
  const { loaded } = await loadProject(row);
  if (!loaded.signers.members.includes(me.keyHash)) throw new Error("Only an account signer can save a launch plan.");
  const g = governOf(row);
  if (g.token?.seed) throw new Error("The token's seed is on chain: its name and supply are fixed.");
  const name = input.name.trim();
  if (!name || new TextEncoder().encode(name).length > 28) throw new Error("Name the token in at most 28 bytes.");
  const ticker = input.ticker.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,9}$/.test(ticker)) throw new Error("The ticker is 2 to 9 letters or digits.");
  const decimals=input.decimals;
  if (!Number.isInteger(decimals)) throw new Error("Choose a whole number of decimal places.");
  if (!(decimals >= 0 && decimals <= 8)) throw new Error("Decimals run from 0 to 8.");
  const supply = BigInt(input.supply);
  if (supply <= 0n || supply > 9223372036854775807n) throw new Error("Supply must be positive and fit in 63 bits after applying precision.");
  const description=input.description?.trim();
  if(description && new TextEncoder().encode(description).length>64)throw new Error("Shorten the description to 64 bytes.");
  const url=input.url?.trim(),logo=input.logo?.trim();
  for(const value of [url,logo])if(value){
    if(new TextEncoder().encode(value).length>64||!/^https:\/\/|^ipfs:\/\//.test(value))throw new Error("Use an HTTPS or IPFS link of up to 64 bytes.");
    const parsed=new URL(value);
    if(!parsed.hostname||parsed.username||parsed.password)throw new Error("Enter a public link without sign-in details.");
  }
  const holders = input.holders.map((h) => ({ address: h.address.trim(), label: h.label.trim().slice(0, 40), amount: BigInt(h.amount) }));
  if(new Set(holders.map(h=>h.address.toLowerCase())).size!==holders.length)throw new Error("Combine repeated addresses into a single allocation.");
  for (const h of holders) {
    const a = decodeAddress(h.address);
    if (!a || a.networkId !== NETWORK[network].networkId) throw new Error(`${shortAddress(h.address)} isn't an address on ${NETWORK[network].label}.`);
    if (!a.keyPayment) throw new Error(`${possessive(h.label || shortAddress(h.address))} address is a script; holders stake from a wallet.`);
    if (h.amount <= 0n) throw new Error(`Give ${h.label || shortAddress(h.address)} more than nothing.`);
  }
  const total = holders.reduce((s, h) => s + h.amount, 0n);
  const problem=validateBudgets(input.budgets??[],total,supply,Date.now());
  if(problem)throw Error(problem);
  const budgets=(input.budgets??[]).map(({category,amount,cliff,share,end})=>category==="team"||category==="investor"?{category,amount,cliff,share,end}:{category,amount});
  await patchGovern(network, slug, (g0) => {
    if(g0.token?.seed)throw new Error("The token identity is already on chain. Reopen the launch to continue.");
    return {...g0,token:{budgets,seed:null,terms:{name,ticker,decimals,supply:supply.toString(),description,url,logo},
      holders:holders.map(h=>({...h,amount:h.amount.toString()}))}};
  });
}

/** Step 1b: the change that lets the wallet take the token, and lists its holders as payees. */
export async function proposeTokenChange(network: Network, slug: string, drafter: { keyHash: string; address: string }, signers: string[], payerInput: PayerInput) {
  const row = await projectRow(network, slug);
  if (!row) throw new Error("No such account.");
  const g = governOf(row);
  const { loaded, view } = await loadProject(row, { fresh: true });
  const tk = await tokenFor(loaded, g);
  if (!tk || !g.token) throw new Error("Put the token's seed on chain first.");
  const deposits = view.ref.settings.deposits as [string, string[]][];
  const listed = view.ref.settings.payees;
  const holders = g.token.holders.map((h) => h.address);
  return draftChange(
    network,
    slug,
    drafter,
    {
      what: `Accept ${g.token.terms.ticker} deposits${listed && holders.length ? " and list its holders as payees" : ""}`,
      settings: { deposits: [...deposits, tk.deposit], payees: listed ? [...new Set([...listed, ...holders])] : null },
      people: Object.fromEntries(g.token.holders.map((h) => [h.address, { label: h.label || shortAddress(h.address), role: "payee" }])) as never,
      purpose: { kind: "govern-token" },
    },
    signers,
    payerInput,
  );
}

/** Step 1c: the mint, the whole supply into the wallet, signed by the signers' threshold. */
export async function draftMint(network: Network, slug: string, drafter: { keyHash: string; address: string }, signers: string[], payerInput: PayerInput): Promise<PaymentRow> {
  const row = await projectRow(network, slug);
  if (!row) throw new Error("No such account.");
  const g = governOf(row);
  if (!g.token?.seed) throw new Error("Put the token's seed on chain first.");
  const { loaded, view } = await loadProject(row, { fresh: true });
  if (!loaded.signers.members.includes(drafter.keyHash)) throw new Error("Only the account's signers mint the token.");
  const picked = [...new Set([drafter.keyHash, ...signers])].filter((k) => loaded.signers.members.includes(k)).slice(0, loaded.signers.threshold);
  if (picked.length < loaded.signers.threshold) throw new Error(`Pick ${loaded.signers.threshold} signers, yourself among them.`);
  const chain = await getChain(network);
  const now = await buildFrom(network);
  const { buildLaunch,deriveToken,tokenUnits } = await offchain();
  const terms = tokenTermsOf(g.token.terms);
  const built = await buildLaunch(chain.builder, chain.provider as never, loaded, { seed: g.token.seed }, terms, picked, await payerFor(network, payerInput));
  const {readTx}=await import("../tx-read");
  const body=readTx(built.tx);
  const token=deriveToken(loaded.scripts,g.token.seed);
  const units=tokenUnits(token,terms.name);
  const metadata=body.outputs.find(o=>o.address===token.metadataAddress&&o.inlineDatum&&o.value.assets.some(a=>a.unit===units.reference&&a.quantity===1n));
  const wallet=body.outputs.find(o=>o.address===view.addresses.wallet&&o.value.assets.some(a=>a.unit===units.fungible&&a.quantity===terms.supply));
  const before=BigInt(view.balances.find(b=>b.unit==="lovelace")?.quantity??"0");
  if(!metadata||!wallet||wallet.value.lovelace-before!==2000000n||body.mint.length!==2||
    !body.mint.some(a=>a.unit===units.reference&&a.quantity===1n)||!body.mint.some(a=>a.unit===units.fungible&&a.quantity===terms.supply))
    throw new Error("The mint did not match the reserved policy, fixed supply or project destination. Reopen the token plan.");
  return storeItem(
    network,
    slug,
    drafter,
    {
      kind: "launch",
      detail: { ticker: terms.ticker, supply: terms.supply.toString(),
        issuance:{name:terms.name,decimals:terms.decimals,unit:units.fungible,reference:units.reference,
          metadata:token.metadataAddress,reserve:metadata.value.lovelace.toString(),returned:(wallet.value.lovelace-before).toString()} },
      payouts: [],
      reason: `Mint ${money("", terms.supply, { ticker: terms.ticker, decimals: terms.decimals }).text} into the account: the whole supply, once`,
      reads: ["wallet", "control", "signers", "terms"],
      extra: [{ ref: `${g.token.seed.txHash}#${g.token.seed.outputIndex}`, address: loaded.scripts.addresses.store }],
      ask: `minting ${terms.ticker}`,
    },
    asItem(built, now),
    loaded,
    view,
  );
}

/** Step 2: the holders' tokens, a payment from the account. */
export async function draftHandout(network: Network, slug: string, drafter: { keyHash: string; address: string }, signers: string[], payerInput: PayerInput) {
  const row = await projectRow(network, slug);
  if (!row) throw new Error("No such account.");
  const g = governOf(row);
  if (!g.token) throw new Error("Set up the token first.");
  const holders = g.token.holders;
  if(!holders.length)throw new Error("The full supply stays in the project account.");
  const prior=g.handout?await getPayment(network,g.handout):null;
  if(prior&&["confirmed","collecting","ready","sending"].includes(prior.state))throw new Error("Open the existing distribution to see its status.");
  const ticker = g.token.terms.ticker;
  const r = await draftPaymentItem(network, slug, drafter, { signers }, payerInput, async (loaded) => {
    const tk = await tokenFor(loaded, g);
    if (!tk) throw new Error("The token isn't minted yet.");
    const unit = tk.units.fungible;
    return {
      payouts: holders.map((h) => ({ address: h.address, assets: { [unit]: BigInt(h.amount) } })),
      check: holders.map((h) => ({ address: h.address, unit, amount: h.amount, label: h.label || shortAddress(h.address) })),
      spec: { kind: "payment", detail: { govern: "handout" }, reason: `Give the ${ticker} holders their tokens`, ask: `the ${ticker} handout` },
    };
  });
  if (r.ok) await patchGovern(network, slug, (g0) => ({ ...g0, handout: r.payment.id }));
  return r;
}

/** Step 4: the switch to Community mode, with no payee list (the vote names every output exactly). */
export async function proposeSwitch(network: Network, slug: string, drafter: { keyHash: string; address: string }, signers: string[], payerInput: PayerInput) {
  const row = await projectRow(network, slug);
  if (!row) throw new Error("No such account.");
  const { loaded, view } = await loadProject(row, { fresh: true });
  const d = await daoFor(network, loaded, governOf(row));
  if (!d || d.stored < d.toStore) throw new Error("Open the vote and publish its scripts first.");
  return draftChange(
    network,
    slug,
    drafter,
    {
      what: "Hand the account's spending to the holders' vote (Community)",
      settings: { payees: null, deposits: view.ref.settings.deposits as never },
      terms: { mode: { kind: "community", daoExecute: d.dao.execute.hash } },
      purpose: { kind: "govern-switch" },
    },
    signers,
    payerInput,
  );
}

export type DaoInput = { create: string; cosign: string; accept: string; vote: string; execute: string; draftMin: number; votingMin: number; tallyMin: number };

// ------------------------------------------------------------------ proposals

export type ProposeInput = { title: string; link: string; pays: { address: string; unit: string; amount: string }[] };

/** Executing what passed: an item the signers (stewards) sign; the vote's withdrawal makes it lawful. */
export async function draftExecute(
  network: Network,
  slug: string,
  drafter: { keyHash: string; address: string },
  id: string,
  signers: string[],
  payerInput: PayerInput,
): Promise<{ ok: true; payment: PaymentRow } | { ok: false; refusal: Refusal }> {
  const row = await projectRow(network, slug);
  if (!row) throw new Error("No such account.");
  const g = governOf(row);
  const title = g.proposals?.[id]?.title ?? "a proposal";
  return draftPaymentItem(network, slug, drafter, { signers, voted: true }, payerInput, async (loaded, acct, from) => {
    const d = await daoFor(network, loaded, g);
    const p = d?.state.proposals.find((x) => x.id === id);
    if (!d || !p || !p.payloadUtxo) throw new Error("This proposal isn't on chain any more.");
    const off = await offchain();
    const { phaseOf, outcomeOf, executionParts } = off;
    const chain = await getChain(network);
    const lower = chain.builder.timeAt(chain.builder.slotAt(from, "up"));
    if (phaseOf(p.datum, lower) !== "decided") throw new Error("The count isn't final yet: the tally window must pass first.");
    const o = outcomeOf(p.datum);
    if (!(o.carries && o.winner === 0)) throw new Error("This proposal didn't pass; close it instead.");
    const ex = executionParts(d.dao, p, p.payloadUtxo, lower);
    const n = namers(network, acct, g);
    const snapshot = proposalViewOf(off, p, lower, d.state.votes, g.proposals?.[id], [], n);
    return {
      payouts: ex.payouts,
      parts: ex.parts,
      check: ex.payouts.flatMap((po) => Object.entries(po.assets).filter(([u, q]) => q > 0n && (u !== "lovelace" || Object.keys(po.assets).length === 1)).map(([unit, q]) => ({ address: po.address, unit, amount: q.toString(), label: n.label(po.address) }))),
      spec: {
        kind: "execute",
        // The proposal as it stands now: once this lands the proposal is gone from the chain, and its page shows this.
        detail: {
          proposal: id,
          title,
          snapshot,
          // The proposer's deposit comes back in the same transaction: theirs, named, never change.
          refund: p.payload.refund,
          refundLabel: snapshot.refundLabel,
          // The rule that makes this payment lawful: the vote it carries out.
          vote: { yes: snapshot.counted.yes, quorum: snapshot.thresholds.execute, unit: d.dao.ref.stakeUnit },
        },
        reason: `Do what the holders voted: ${title}`,
        extra: [
          { ref: `${p.utxo.input.txHash}#${p.utxo.input.outputIndex}`, address: p.utxo.output.address },
          { ref: `${p.payloadUtxo.input.txHash}#${p.payloadUtxo.input.outputIndex}`, address: p.payloadUtxo.output.address },
        ],
        ask: `the voted payment "${title}"`,
      },
    };
  });
}

/** When an execute item lands, its proposal is recorded as executed. */
export async function onExecuted(p: PaymentRow) {
  const d = p.detail as { proposal?: string; snapshot?: ProposalView };
  if (!d.proposal) return;
  const at = p.confirmedAt ? new Date(p.confirmedAt).getTime() : Date.now();
  await patchNote(p.network as Network, p.project, d.proposal, (x) => ({ ...x, ended: { how: "executed", txHash: p.txHash, at, view: d.snapshot, by: p.signed as string[], item: p.id } }));
}

// ------------------------------------------------------------------ one-wallet actions

type Me = { keyHash: string; address: string } | null;
export type GovernanceEffect = {area:"govern"} & (
  | {type:"seed";index:number}
  | {type:"open";dao:StoredDao}
  | {type:"voter";who:NonNullable<Me>}
  | {type:"proposal";who:NonNullable<Me>;id:string;title:string;body?:string;link:string|null;names:Record<string,string>}
  | {type:"time";id:string;field:"backed"|"accepted"|"votingEnded"}
  | {type:"count";id:string;votes:VoteNote[]}
  | {type:"close";id:string;view:ProposalView}
);
type Tx = { stakeReserve?:string;tx: string; txHash: string; fee: bigint; effect?: GovernanceEffect };
import {readTx as readVoteTx} from "../tx-read";
function withEffect(raw:unknown,effect:GovernanceEffect,stake?:UTxO): Tx {
  const {tx,txHash,fee}=raw as Tx;
  if(stake){
    const before=BigInt(stake.output.amount.find(a=>a.unit==="lovelace")?.quantity??"0");
    const after=readVoteTx(tx).outputs.find(o=>o.address===(stake.output as {address?:string}).address)?.value.lovelace;
    if(after&&after>before)return {tx,txHash,fee,effect,stakeReserve:String(after-before)};
  }
  return {tx,txHash,fee,effect};
}

export async function applyGovernanceEffect(network:Network,slug:string,txHash:string,at:number,e:GovernanceEffect) {
  switch(e.type) {
    case "seed": return patchGovern(network,slug,g=>({...g,token:{...g.token!,seed:g.token?.seed??{txHash,outputIndex:e.index}}}));
    case "open": return patchGovern(network,slug,g=>({...g,dao:g.dao??e.dao}));
    case "voter": return rememberVoter(network,e.who.keyHash,e.who.address);
    case "proposal":
      await rememberVoter(network,e.who.keyHash,e.who.address);
      return patchNote(network,slug,e.id,n=>({...n,title:e.title,body:e.body,link:e.link,by:e.who.keyHash,at,names:e.names}));
    case "time": return patchNote(network,slug,e.id,n=>({...n,times:{...n.times,[e.field]:n.times?.[e.field]??at}}));
    case "count": return patchNote(network,slug,e.id,n=>({...n,
      votes:[...(n.votes??[]),...e.votes.filter(v=>!n.votes?.some(x=>x.ref===v.ref))],
      times:{...n.times,counted:Math.max(n.times?.counted??0,at)}}));
    case "close": return patchNote(network,slug,e.id,n=>({...n,ended:n.ended??{how:"closed",txHash,at,view:e.view}}));
  }
}


/** The connected wallet's key: the one the position's owner must be. */
async function payerKey(payer: { getChangeAddress(): Promise<string> }) {
  const a = decodeAddress(await payer.getChangeAddress());
  if (!a) throw new Error("The wallet's address can't be read.");
  return { keyHash: a.paymentHash, address: a.bech32 };
}

export async function buildGovernAction(
  network: Network,
  slug: string,
  a: Exclude<ChainAction, { kind: "schedule" | "change-apply" | "change-swap" | "card-step" | "card-pay" | "card-revoke" }>,
  payerInput: PayerInput,
  me: Me,
): Promise<Tx> {
  if (!me) throw new Error("Connect your wallet first.");
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") throw new Error("No open account here.");
  const g = governOf(row);
  const { loaded, view: acct } = await loadProject(row, { fresh: true });
  const chain = await getChain(network);
  const payer = await payerFor(network, payerInput);
  const who = await payerKey(payer);
  const off = await offchain();
  const from = await buildFrom(network);
  const signer = () => {
    if (!loaded.signers.members.includes(me.keyHash)) throw new Error("Only an account signer can save a launch plan.");
  };

  switch (a.kind) {
    case "launch-seed": {
      signer();
      if (!g.token) throw new Error("Name the token first.");
      if (g.token.seed) throw new Error("The token's seed is on chain already.");
      const built = await chain.builder.build([off.launchSeedOutput(loaded.scripts)], { payer });
      const index = built.outputs.findIndex((o) => o.address === loaded.scripts.addresses.store);
      if(index<0) throw new Error("Missing token seed output.");
      return withEffect(built,{area:"govern",type:"seed",index});
    }
    case "dao-open": {
      signer();
      const tk = await tokenFor(loaded, g);
      if (!tk) throw new Error("Launch the token first: the vote stakes it.");
      if (g.dao) throw new Error("The vote is open already.");
      const issue = (await listPayments(network,slug)).find(p=>p.kind==="launch"&&p.state==="confirmed");
      const balance=BigInt(loaded.wallet?.utxo.output.amount.find(a=>a.unit===tk.units.fungible)?.quantity??"0");
      if(!issue||balance>=BigInt(g.token!.terms.supply))throw new Error("Issue and distribute voting tokens before opening a vote.");
      const input = a.terms;
      const th = { create: BigInt(input.create), cosign: BigInt(input.cosign), accept: BigInt(input.accept), vote: BigInt(input.vote), execute: BigInt(input.execute) };
      if (Object.values(th).some((x) => x <= 0n)) throw new Error("Every threshold must be more than zero.");
      if (th.cosign > th.accept) throw new Error("Co-signing can't ask for more than accepting a draft.");
      const supply = BigInt(g.token!.terms.supply);
      if (Object.values(th).some(x=>x>supply-balance))throw new Error("A voting threshold exceeds the supply outside the project account.");
      const mins = [input.draftMin, input.votingMin, input.tallyMin];
      if (mins.some((m) => !(m >= 1 && m <= 60 * 24 * 30))) throw new Error("Each window lasts from a minute to thirty days.");
      const seed = ((await (payer as unknown as { getUtxos(): Promise<UTxO[]> }).getUtxos()) ?? []).find(
        (u) => u.output.amount.length === 1 && BigInt(u.output.amount[0]!.quantity) >= 3_000_000n,
      );
      if (!seed) throw new Error("Your wallet needs an output of only ada (₳3 or more) to seed the vote.");
      const terms = { thresholds: th, timings: { draftLength: input.draftMin * 60_000, votingLength: input.votingMin * 60_000, tallyLength: input.tallyMin * 60_000 } };
      const opened = await off.buildDaoOpen(chain.builder, loaded, seed as never, tk.units.fungible, terms, payer);
      return withEffect(opened.tx,{area:"govern",type:"open",dao:{
        seed: { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex },
        stakeUnit: tk.units.fungible,
        terms: { thresholds: Object.fromEntries(Object.entries(th).map(([k, v]) => [k, v.toString()])) as never, timings: terms.timings },
      }});
    }
    case "dao-store": {
      signer();
      const d = await daoFor(network, loaded, g);
      if (!d) throw new Error("Open the vote first.");
      const steps = off.daoStoreSteps(d.dao, loaded.scripts.addresses.store);
      // Each step publishes a batch, named "dao store: a, b"; the first batch not all at the store goes next.
      const all = off.daoStoredScripts(d.dao);
      const step = steps.find((s) => {
        const names = s.name.slice(s.name.indexOf(": ") + 2).split(", ");
        return !all.filter((x) => names.includes(x.name)).every((x) => d.dao.stored.has(x.hash));
      });
      if (!step) throw new Error("The vote's scripts are all published.");
      return (await step.build(chain.builder, payer)) as unknown as Tx;
    }
  }

  // The holders' actions.
  const d = await daoFor(network, loaded, g);
  if (!d || !d.state.settings) throw new Error("The vote isn't open yet.");
  const settings = d.state.settings;
  const findP = (id: string) => {
    const p = d.state.proposals.find((x) => x.id === id);
    if (!p) throw new Error("This proposal isn't on chain any more.");
    return p;
  };
  const mine = d.state.stakes.filter((s) => (s.datum.delegatee ?? s.datum.owner).hash === who.keyHash);

  switch (a.kind) {
    case "stake": {
      const amount = BigInt(a.amount);
      const built = await off.buildStake(chain.builder, d.dao, payer as never, who.keyHash, amount);
      return withEffect(built,{area:"govern",type:"voter",who});
    }
    case "unstake": {
      const s = d.state.stakes.find((x) => `${x.utxo.input.txHash}#${x.utxo.input.outputIndex}` === a.ref);
      if (!s) throw new Error("This stake isn't on chain any more.");
      if (s.datum.owner.hash !== who.keyHash) throw new Error("Only its owner takes a stake back.");
      return (await off.buildUnstake(chain.builder, d.dao, s, { wallet: payer as never, keyHash: who.keyHash }, from)) as unknown as Tx;
    }
    case "propose": {
      if (loaded.terms.record.mode.kind !== "community") throw new Error("Proposals open once the account runs on the holders' vote.");
      // Applied but not yet swapped in: the wallet still runs the signers' rules, so nothing passed could be carried out.
      const sw = await openChange(network, slug, loaded);
      if (sw && (sw.item.detail as { purpose?: { kind: string } }).purpose?.kind === "govern-switch" && sw.s === "swap")
        throw new Error("Proposals open once the holders' rules are swapped in: anyone can swap them on the Govern tab.");
      const title = a.title.trim().slice(0, 120);
      if (!title) throw new Error("Give the proposal a title.");
      const link=discussionLink(a.link);
      const body=a.body?.trim();
      if(body&&body.length>4000)throw Error("Shorten the proposal to 4,000 characters.");
      if(a.link.trim()&&!link)throw Error("Use a public HTTPS discussion link without login details.");
      if (a.pays.length === 0) throw new Error("Say what the proposal pays.");
      const byAddress = new Map<string, Record<string, bigint>>();
      for (const p of a.pays) {
        const ad = decodeAddress(p.address.trim());
        if (!ad || ad.networkId !== NETWORK[network].networkId) throw new Error(`${shortAddress(p.address)} isn't an address on ${NETWORK[network].label}.`);
        const q = BigInt(p.amount);
        if (q <= 0n) throw new Error("Each payment pays more than nothing.");
        const v = byAddress.get(ad.bech32) ?? {};
        v[p.unit] = (v[p.unit] ?? 0n) + q;
        byAddress.set(ad.bech32, v);
      }
      const pays = await off.exactPays(chain.builder, [...byAddress].map(([address, value]) => ({ address, value })));
      // The preview against the account (GOV-04): the wallet holds what the payload asks for.
      const held = new Map((loaded.wallet?.utxo.output.amount ?? []).map((x) => [x.unit, BigInt(x.quantity)]));
      const asked = new Map<string, bigint>();
      for (const p of pays) for (const [u, q] of Object.entries(p.value)) asked.set(u, (asked.get(u) ?? 0n) + q);
      for (const [u, q] of asked) if ((held.get(u) ?? 0n) < q) throw new Error(`The account holds too little ${u === "lovelace" ? "ada" : "of that token"} for this proposal.`);
      const th = d.dao.ref.terms.thresholds;
      const pos = mine.find((s) => s.datum.owner.hash === who.keyHash && s.amount >= th.create);
      if (!pos) throw new Error(`Proposing needs a stake of ${th.create} or more of your own.`);
      const payload: Payload = { pays, refund: who.address };
      const r = await off.buildPropose(chain.builder, loaded, d.dao, settings, pos.utxo, { wallet: payer as never, keyHash: who.keyHash }, payload, from, 2 * 60_000);
      const names = Object.fromEntries(a.pays.filter(x=>x.label?.trim()&&!x.label.includes("…"))
        .map(x=>[decodeAddress(x.address.trim())?.bech32??x.address.trim(),x.label.trim().slice(0,40)]));
      return withEffect(r.tx,{area:"govern",type:"proposal",who,id:r.id,title,body,link,names},pos.utxo);
    }
    case "cosign": {
      const p = findP(a.id);
      const pos = mine.find((s) => !s.datum.locks.some((l) => l.proposalId === p.id) && s.amount >= p.datum.thresholds.cosign);
      if (!pos) throw new Error(`Co-signing needs a stake of ${p.datum.thresholds.cosign} or more that isn't already behind this proposal.`);
      const built = (await off.buildCosign(chain.builder, d.dao, settings, p, pos.utxo, { wallet: payer as never, keyHash: who.keyHash }, from)) as unknown as Tx;
      return withEffect(built,{area:"govern",type:"time",field:"backed",id:p.id},pos.utxo);
    }
    case "accept": {
      const p = findP(a.id);
      if (p.datum.status.kind !== "Draft" || p.datum.status.cosigningStake < p.datum.thresholds.accept)
        throw new Error(`A draft is accepted once ${p.datum.thresholds.accept} stands behind it.`);
      const built = (await off.buildAccept(chain.builder, d.dao, p, from, payer)).tx as unknown as Tx;
      return withEffect(built,{area:"govern",type:"time",field:"accepted",id:p.id});
    }
    case "vote": {
      const p = findP(a.id);
      const pos = mine.find((s) => !s.datum.locks.some((l) => l.proposalId === p.id) && s.amount >= p.datum.thresholds.vote);
      if (!pos)
        throw new Error(
          mine.length === 0
            ? "Stake some of the token first: votes are weighed by stake."
            : `Voting needs a stake of ${p.datum.thresholds.vote} or more that hasn't proposed, co-signed or voted on this proposal. Stake again from your wallet to vote with more.`,
        );
      const built = await off.buildVote(chain.builder, d.dao, settings, p, pos.utxo, { wallet: payer as never, keyHash: who.keyHash }, a.option, from);
      return withEffect(built,{area:"govern",type:"voter",who},pos.utxo);
    }
    case "end-voting": {
      const built = (await off.buildEndVoting(chain.builder, d.dao, findP(a.id), from, payer)).tx as unknown as Tx;
      return withEffect(built,{area:"govern",type:"time",field:"votingEnded",id:a.id});
    }
    case "tally": {
      const p = findP(a.id);
      // Four votes fit one transaction; "count my vote" counts only the connected wallet's.
      const votes = d.state.votes.filter((v) => v.datum.proposal === p.id && (!a.own || v.datum.stakeOwner.hash === who.keyHash)).slice(0, 4);
      if (votes.length === 0) throw new Error(a.own ? "Your votes on this proposal are counted." : "Every vote is counted.");
      const counted = await Promise.all(
        votes.map(async (v) => ({ voteUtxo: v.utxo, ownerAddress: await voterAddress(network, v.datum.stakeOwner.hash), option: v.datum.votedOption, stake: v.datum.stake })),
      );
      const built = (await off.buildTally(chain.builder, d.dao, settings, p, counted, from, payer)).tx as unknown as Tx;
      // The count spends each vote: keep who voted how, so the page lists every voter after the count.
      const kept = votes.map((v) => ({ owner: v.datum.stakeOwner.hash, option: v.datum.votedOption, stake: v.datum.stake.toString(), ref: `${v.utxo.input.txHash}#${v.utxo.input.outputIndex}` }));
      return withEffect(built,{area:"govern",type:"count",id:p.id,votes:kept});
    }
    case "close": {
      const p = findP(a.id);
      const built = await off.buildCloseProposal(chain.builder, d.dao, p, from, payer);
      const view = proposalViewOf(off, p, from, d.state.votes, g.proposals?.[p.id], [], namers(network, acct, g));
      return withEffect(built,{area:"govern",type:"close",id:p.id,view});
    }
  }
  throw new Error("Unknown action.");
}

export type { ProposalState };

/** How much of a unit a wallet address holds, read from the chain (the stake box says it, with Max). */
export async function heldOf(network: Network, address: string, unit: string): Promise<string> {
  const chain = await getChain(network);
  const utxos = (await chain.provider.fetchAddressUTxOs(address)) as { output: { amount: { unit: string; quantity: string }[] } }[];
  return utxos.reduce((x, u) => x + BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0"), 0n).toString();
}
