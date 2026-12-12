// Cards (CARD-01, CARD-03, CARD-05): a small wallet of its own for one holder, spending alone
// within its cap. Issuing is three steps planned at once: two seeds and the card's signers record
// (the issuer signs each, as one-wallet actions), then the card's wallet, an item the signers'
// threshold signs once the record has landed. When the account lists its payees, the card joins
// them through a change with notice before the account can fund it; funding is an item. The holder
// pays alone; any one signer revokes and everything comes home.

import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, max } from "drizzle-orm";
import type { CardRef, CardTerms, Loaded, LoadedCard } from "yakusoku-off-chain";
import { decodeAddress, shortAddress } from "../address";
import { getDb } from "../db";
import { cards } from "../db/schema";
import { NETWORK, type Network } from "../networks";
import { type AccountView, invalidate, loadProject, projectRow, type ProjectRow } from "./accounts";
import { publishApp } from "./app-events";
import { chainNow, getChain } from "./chain";
import { type ChainAction, afterSubmit } from "./chain-actions";
import { type ChangeView, changeView, draftChange, openChange } from "./changes";
import { notify } from "./notifications";
import { offchain, offchainServer } from "./offchain";
import { payerFor, type PayerInput } from "./opening";
import { draftPaymentItem, type PaymentRow, type Refusal, storeItem } from "./payments";
import { cardWords } from "../item-words";

export type CardRow = typeof cards.$inferSelect;

type StoredTerms = Omit<CardTerms, "cap"> & { cap: string };
type StoredRef = { seeds: CardRef["seeds"]; terms: StoredTerms };
type Step = { name: string; txHash: string; tx: string; fee: string; needs: string[]; sentAt: number | null; landedAt: number | null; until: number };
type HistoryEntry = { txHash: string; at: number; kind: "pay" | "revoke"; payouts: { address: string; lovelace: string }[]; by: string };

const refOf = (r: StoredRef): CardRef => ({ seeds: r.seeds, terms: { ...r.terms, cap: BigInt(r.terms.cap) } });
/** A card row's stored ref, as the off-chain library takes it. */
export const cardRefOf = (r: unknown): CardRef => refOf(r as StoredRef);

/** A card's period, in the words the form offers. */
export const CARD_PERIODS = {
  day: { ms: 86_400_000, label: "a day" },
  week: { ms: 7 * 86_400_000, label: "a week" },
  month: { ms: 30 * 86_400_000, label: "a month" },
} as const;
export type CardPeriod = keyof typeof CARD_PERIODS;

export type CardInput = {
  holder: string;
  label: string;
  /** Lovelace a period. */
  cap: string;
  period: CardPeriod;
  /** POSIX ms after which the card spends no more; null for no end. */
  until: number | null;
  /** "account": the account's own payees; "any": anyone; or exactly these addresses. */
  payees: "account" | "any" | string[];
  /** The signers who sign the card's wallet (the issuer among them). */
  signers: string[];
};

/** The card's payee list for the form's choice: the account's list when it keeps one. */
function payeesFor(input: CardInput["payees"], view: AccountView, network: Network): string[] | null {
  if (input === "any") return null;
  if (input === "account") {
    const listed = view.ref.settings.payees;
    if (listed && listed.length === 0) throw new Error(`${view.name} lists no payees yet: pick who the card may pay.`);
    return listed ? [...listed] : null;
  }
  const list = [...new Set(input.map((a) => a.trim()).filter(Boolean))];
  if (list.length === 0) throw new Error("Name at least one payee, or let the card pay the account's payees.");
  for (const a of list) {
    const d = decodeAddress(a);
    if (!d || d.networkId !== NETWORK[network].networkId) throw new Error(`${shortAddress(a)} isn't an address on ${NETWORK[network].label}.`);
  }
  return list;
}

/** How long the issuer's team gets to sign the card's wallet. */
const issueWindow = (threshold: number, horizonMs: number) => Math.min(horizonMs, threshold <= 1 ? 30 * 60_000 : 3 * 3_600_000);

export async function planCardIssue(
  network: Network,
  slug: string,
  issuer: { keyHash: string; address: string },
  input: CardInput,
  payerInput: PayerInput,
): Promise<CardRow> {
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") throw new Error("No open account here.");
  const { loaded, view } = await loadProject(row, { fresh: true });
  if (!loaded.signers.members.includes(issuer.keyHash)) throw new Error("Only the account's signers issue cards.");
  const holder = decodeAddress(input.holder.trim());
  if (!holder || holder.networkId !== NETWORK[network].networkId) throw new Error(`The holder's address isn't an address on ${NETWORK[network].label}.`);
  if (!holder.paymentHash || !holder.keyPayment) throw new Error("A card's holder signs with a wallet key: use a person's or an agent's wallet address.");
  const label = input.label.trim().slice(0, 60);
  if (!label) throw new Error("Name the card's holder.");
  const cap = BigInt(input.cap);
  if (cap < 1_000_000n) throw new Error("The limit must be at least ₳1 a period.");
  const period = CARD_PERIODS[input.period];
  if (!period) throw new Error("Pick the limit's period.");
  const now = await chainNow(network);
  if (input.until !== null && input.until <= now + period.ms / 30) throw new Error("The end date must be in the future.");
  const picked = [...new Set([issuer.keyHash, ...input.signers])].filter((k) => loaded.signers.members.includes(k)).slice(0, loaded.signers.threshold);
  if (picked.length < loaded.signers.threshold) throw new Error(`Pick ${loaded.signers.threshold} signers to sign the card's wallet, yourself among them.`);

  const terms: CardTerms = { holder: holder.paymentHash, interval: period.ms, cap, maxFee: 1_500_000, until: input.until, payees: payeesFor(input.payees, view, network) };
  const chain = await getChain(network);
  const payer = await payerFor(network, payerInput);
  const ttlMs = issueWindow(loaded.signers.threshold, chain.horizonMs);
  const { planCard, stepsOf } = await offchain();
  const { plan, card } = await planCard(chain.builder, loaded, terms, picked, payer as never, { ttlMs });
  const fees = new Map(plan.steps.map((s) => [s.name, s.fee]));
  const until = now + ttlMs;
  const steps: Step[] = stepsOf(plan).map((s) => ({ name: s.name, txHash: s.txHash, tx: s.tx, fee: String(fees.get(s.name) ?? 0n), needs: s.missing, sentAt: null, landedAt: null, until }));
  const records = steps.find((s) => s.name === "records")!;
  const wallet = steps.find((s) => s.name === "wallet")!;

  const { db } = await getDb();
  const id = randomUUID().replace(/-/g, "").slice(0, 12);
  const ref: StoredRef = { seeds: card.ref.seeds, terms: { ...terms, cap: terms.cap.toString() } };
  const created = await db.transaction(async (tx) => {
    const [m] = await tx.select({ n: max(cards.number) }).from(cards).where(and(eq(cards.network, network), eq(cards.project, slug)));
    const [c] = await tx
      .insert(cards)
      .values({ id, network, project: slug, number: (m?.n ?? 0) + 1, holderAddress: input.holder.trim(), holderKey: holder.paymentHash, label, ref, steps, issuedBy: issuer.keyHash })
      .returning();
    return c!;
  });
  // The wallet step is the team's: an item, signable once the record it reads has landed.
  await storeItem(
    network,
    slug,
    issuer,
    {
      kind: "card-wallet",
      detail: { card: id, label, cap: terms.cap.toString(), interval: terms.interval, address: card.address },
      payouts: [],
      reason: `Issue a card to ${label}: up to ${Number(cap) / 1e6} ada ${period.label}`,
      link: null as never,
      reads: ["control", "signers"],
      after: records.txHash,
      ask: `a card for ${label}`,
    },
    { tx: { tx: wallet.tx, txHash: wallet.txHash, missing: wallet.needs.map((keyHash) => ({ keyHash })) }, fee: BigInt(wallet.fee), from: now, until },
    loaded,
    view,
  );
  await publishApp({ kind: "project", network, project: slug });
  return created;
}

export async function cardRow(network: Network, slug: string, id: string): Promise<CardRow | null> {
  const { db } = await getDb();
  const [c] = await db.select().from(cards).where(and(eq(cards.network, network), eq(cards.project, slug), eq(cards.id, id))).limit(1);
  return c ?? null;
}

export async function cardRows(network: Network, slug: string): Promise<CardRow[]> {
  const { db } = await getDb();
  return db.select().from(cards).where(and(eq(cards.network, network), eq(cards.project, slug))).orderBy(desc(cards.number));
}

/** Marks the issue steps that have landed; a plan past its window with steps still to go lapses. */
async function refreshSteps(c: CardRow): Promise<CardRow> {
  if (c.state !== "planned") return c;
  const steps = c.steps as Step[];
  const chain = await getChain(c.network as Network);
  const { isOnChain } = await offchainServer();
  let moved = false;
  for (const s of steps) {
    if (s.landedAt) continue;
    if (await isOnChain(chain, s.txHash)) {
      s.landedAt = Date.now();
      moved = true;
    } else break;
  }
  const { db } = await getDb();
  const lapsed = steps.some((s) => !s.landedAt) && Date.now() > (steps[0]?.until ?? 0);
  const state = steps.every((s) => s.landedAt) ? "issued" : lapsed ? "abandoned" : c.state;
  if (!moved && state === c.state) return c;
  const [u] = await db.update(cards).set({ steps, state, updatedAt: new Date() }).where(eq(cards.id, c.id)).returning();
  return u ?? c;
}

const cardFor = async (network: Network, loaded: Loaded, c: CardRow) => {
  const { deriveCard, loadCard } = await offchain();
  const ref = refOf(c.ref as StoredRef);
  const chain = await getChain(network);
  return { scripts: deriveCard(loaded.scripts, ref), live: c.state === "issued" ? await loadCard(chain.provider as never, loaded, ref) : null };
};

/** Every step of a card's life, as its page shows it. */
export type CardView = {
  id: string;
  number: number;
  label: string;
  holder: { address: string; key: string };
  address: string;
  state: "planned" | "abandoned" | "granting" | "unfunded" | "active" | "limit" | "frozen" | "expired" | "revoked";
  cap: string;
  interval: number;
  periodLabel: string;
  until: number | null;
  payees: { address: string; label: string }[] | null;
  /** Lovelace in the card, what it spent this period, what is left, when the period resets. */
  held: string;
  spent: string;
  left: string;
  resetsAt: number;
  steps: { name: string; state: "to-sign" | "sent" | "landed" | "waits" | "team" }[];
  walletItem: { id: string; state: string; signed: number; signers: number } | null;
  /** The account lists its payees and the card isn't on it yet: the change that adds it. */
  payeeStep: "not-needed" | "to-propose" | "done" | ChangeView;
  funding: { id: string; state: string; amount: string }[];
  history: HistoryEntry[];
  issuedBy: string;
  revokedAt: number | null;
};

export async function cardView(network: Network, row: ProjectRow, c0: CardRow, loaded: Loaded, view: AccountView, items: PaymentRow[]): Promise<CardView> {
  const c = await refreshSteps(c0);
  const ref = c.ref as StoredRef;
  const { scripts, live } = await cardFor(network, loaded, c);
  const now = await chainNow(network).catch(() => Date.now());
  const interval = ref.terms.interval;
  const periodEnd = (Math.floor(now / interval) + 1) * interval;
  const cap = BigInt(ref.terms.cap);
  const spent = live && live.period === periodEnd ? live.spent : 0n;
  const lovelace = live ? BigInt(live.utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0") : 0n;
  const label = (a: string) => view.payees.find((p) => p.address === a)?.label ?? shortAddress(a);
  const wallet = items.find((p) => p.kind === "card-wallet" && (p.detail as { card?: string }).card === c.id) ?? null;
  const funding = items.filter((p) => p.kind === "card-fund" && (p.detail as { card?: string }).card === c.id);

  const listed = view.ref.settings.payees;
  let payeeStep: CardView["payeeStep"] = "not-needed";
  if (listed && c.state === "issued") {
    if (listed.includes(scripts.address)) payeeStep = "done";
    else {
      const open = await openChange(network, row.slug, loaded);
      const mine = open && (open.item.detail as { purpose?: { kind: string; card?: string } }).purpose?.card === c.id ? changeView(open, view) : null;
      payeeStep = mine && mine.s !== "lost" ? mine : "to-propose";
    }
  }
  const frozen = loaded.control.record.frozen.includes(scripts.wallet.hash);
  const state: CardView["state"] =
    c.state === "revoked"
      ? "revoked"
      : c.state === "abandoned"
        ? "abandoned"
        : c.state === "planned"
          ? "planned"
          : !live
            ? "revoked"
            : frozen
              ? "frozen"
              : ref.terms.until !== null && now >= ref.terms.until
                ? "expired"
                : payeeStep !== "not-needed" && payeeStep !== "done"
                  ? "granting"
                  : lovelace <= 2_000_000n
                    ? "unfunded"
                    : spent >= cap
                      ? "limit"
                      : "active";
  const steps = (c.steps as Step[]).map((s) => ({
    name: s.name,
    state: (s.landedAt ? "landed" : s.sentAt ? "sent" : s.name === "wallet" ? "team" : (c.steps as Step[]).findIndex((x) => !x.landedAt) === (c.steps as Step[]).indexOf(s) ? "to-sign" : "waits") as CardView["steps"][number]["state"],
  }));
  return {
    id: c.id,
    number: c.number,
    label: c.label,
    holder: { address: c.holderAddress, key: c.holderKey },
    address: scripts.address,
    state,
    cap: cap.toString(),
    interval,
    periodLabel: Object.values(CARD_PERIODS).find((p) => p.ms === interval)?.label ?? `every ${Math.round(interval / 60_000)} minutes`,
    until: ref.terms.until,
    payees: ref.terms.payees ? ref.terms.payees.map((a) => ({ address: a, label: label(a) })) : null,
    held: lovelace.toString(),
    spent: spent.toString(),
    left: (cap > spent ? cap - spent : 0n).toString(),
    resetsAt: periodEnd,
    steps,
    walletItem: wallet ? { id: wallet.id, state: wallet.state, signed: (wallet.signed as string[]).length, signers: (wallet.signers as string[]).length } : null,
    payeeStep,
    funding: funding.map((p) => ({ id: p.id, state: p.state, amount: (p.payouts as { amount: string }[])[0]?.amount ?? "0" })),
    history: (c.history as HistoryEntry[]) ?? [],
    issuedBy: view.members.find((m) => m.key === c.issuedBy)?.label ?? "a signer",
    revokedAt: c.revokedAt?.getTime() ?? null,
  };
}

/** The change that lists the card among the account's payees. */
export async function proposeCardPayee(network: Network, slug: string, drafter: { keyHash: string; address: string }, id: string, signers: string[], payerInput: PayerInput): Promise<PaymentRow> {
  const row = await projectRow(network, slug);
  const c = await cardRow(network, slug, id);
  if (!row || !c) throw new Error("No such card.");
  if (c.state !== "issued") throw new Error("The card's wallet isn't on chain yet.");
  const { loaded, view } = await loadProject(row, { fresh: true });
  const { scripts } = await cardFor(network, loaded, c);
  const listed = view.ref.settings.payees;
  if (!listed) throw new Error("This account pays anyone; the card needs no change.");
  if (listed.includes(scripts.address)) throw new Error("The card is already one of the account's payees.");
  return draftChange(
    network,
    slug,
    drafter,
    {
      what: `List ${cardWords(c).inline} as a payee so the account can fund it`,
      settings: { payees: [...listed, scripts.address], deposits: view.ref.settings.deposits as never },
      people: { [scripts.address]: { label: cardWords(c).label, role: "payee" } as never },
      purpose: { kind: "card", card: id },
    },
    signers,
    payerInput,
  );
}

/** Funding: an item the signers approve, adding ada to the card through its wallet's deposit. */
export async function draftCardFund(
  network: Network,
  slug: string,
  drafter: { keyHash: string; address: string },
  id: string,
  lovelace: string,
  signers: string[],
  payerInput: PayerInput,
): Promise<{ ok: true; payment: PaymentRow } | { ok: false; refusal: Refusal }> {
  const c = await cardRow(network, slug, id);
  if (!c || c.state !== "issued") throw new Error("This card can't be funded: it isn't issued, or it was revoked.");
  const amount = BigInt(lovelace);
  if (amount < 1_000_000n) throw new Error("Fund it with at least ₳1.");
  return draftPaymentItem(network, slug, drafter, { signers }, payerInput, async (loaded) => {
    const { live, scripts } = await cardFor(network, loaded, c);
    if (!live) throw new Error("The card's wallet isn't on chain.");
    const { cardTopUp } = await offchain();
    const top = cardTopUp(live, amount);
    return {
      payouts: [top.payout],
      parts: top.parts,
      check: [{ address: scripts.address, payee: scripts.address, unit: "lovelace", amount: amount.toString(), label: cardWords(c).label }],
      spec: { kind: "card-fund", detail: { card: id, label: c.label }, reason: `Fund ${cardWords(c).inline}`, ask: `funding ${cardWords(c).inline}` },
    };
  });
}

/** The holder asks the signers for more: a line in their Needs you and the bell. */
export async function askTopUp(network: Network, slug: string, me: { keyHash: string }, id: string, note: string): Promise<void> {
  const row = await projectRow(network, slug);
  const c = await cardRow(network, slug, id);
  if (!row || !c) throw new Error("No such card.");
  if (c.holderKey !== me.keyHash) throw new Error("Only the card's holder asks for a top-up.");
  const { view } = await loadProject(row);
  for (const m of view.members)
    await notify({
      network,
      recipientKey: m.key,
      kind: "top-up",
      project: slug,
      item: `card-${id}-${Math.floor(Date.now() / 600_000)}`,
      title: `${c.label} asked for a top-up of their card on ${view.name}`,
      body: note.trim().slice(0, 200) || undefined,
      href: `/${network}/${slug}/cards/${id}`,
    });
}

/** The card's one-wallet actions: the issue steps, the holder's payment, a signer's revoke. */
export async function buildCardAction(
  network: Network,
  slug: string,
  a: Extract<ChainAction, { kind: "card-step" | "card-pay" | "card-revoke" }>,
  payerInput: PayerInput,
  me: { keyHash: string; address: string } | null,
): Promise<{ tx: string; txHash: string; fee: bigint }> {
  const row = await projectRow(network, slug);
  const c0 = await cardRow(network, slug, a.card);
  if (!row || !c0) throw new Error("No such card.");
  if (!me) throw new Error("Connect your wallet first.");
  const c = await refreshSteps(c0);

  if (a.kind === "card-step") {
    if (c.state !== "planned") throw new Error("This card's steps are done.");
    const steps = c.steps as Step[];
    const i = steps.findIndex((s) => s.name === a.step);
    const s = steps[i];
    if (!s || s.name === "wallet") throw new Error("No such step.");
    if (s.landedAt) throw new Error("This step is on chain already.");
    if (i > 0 && !steps[i - 1]!.landedAt) throw new Error("The step before hasn't landed yet.");
    if (c.issuedBy !== me.keyHash) throw new Error("The signer who started this card sends its first steps.");
    if (Date.now() > s.until) throw new Error("These steps expired. Start the card again.");
    afterSubmit(s.txHash, async () => {
      const { db } = await getDb();
      const cur = await cardRow(network, slug, c.id);
      if (!cur) return;
      const next = (cur.steps as Step[]).map((x) => (x.txHash === s.txHash ? { ...x, sentAt: Date.now() } : x));
      await db.update(cards).set({ steps: next, updatedAt: new Date() }).where(eq(cards.id, c.id));
    });
    return { tx: s.tx, txHash: s.txHash, fee: BigInt(s.fee) };
  }

  const { loaded } = await loadProject(row, { fresh: true });
  const { live } = await cardFor(network, loaded, c);
  if (!live) throw new Error("The card's wallet isn't on chain: it was revoked, or isn't issued yet.");
  const chain = await getChain(network);
  const from = await chainNow(network);
  const payer = await payerFor(network, payerInput);

  if (a.kind === "card-pay") {
    if (c.holderKey !== me.keyHash) throw new Error("Only the card's holder pays with it.");
    const payouts = a.payouts.map((p) => ({ address: p.address.trim(), lovelace: BigInt(p.lovelace) }));
    if (payouts.length === 0 || payouts.some((p) => p.lovelace < 1_000_000n)) throw new Error("Pay at least ₳1 to each payee.");
    for (const p of payouts) {
      const d = decodeAddress(p.address);
      if (!d || d.networkId !== NETWORK[network].networkId) throw new Error(`${shortAddress(p.address)} isn't an address on ${NETWORK[network].label}.`);
    }
    const { buildCardPayment } = await offchain();
    const built = await buildCardPayment(chain.builder, loaded, live as LoadedCard, payouts, payer as never, from);
    afterSubmit(built.txHash, async (txHash) => record(c.id, { txHash, at: Date.now(), kind: "pay", payouts: payouts.map((p) => ({ address: p.address, lovelace: p.lovelace.toString() })), by: me.keyHash }));
    return built as never;
  }

  // Revoke: any one signer, at once.
  if (!loaded.signers.members.includes(me.keyHash)) throw new Error("Any one of the account's signers revokes a card.");
  const { buildCardRevoke } = await offchain();
  const built = await buildCardRevoke(chain.builder, loaded, live as LoadedCard, me.keyHash, payer);
  afterSubmit(built.txHash, async (txHash) => {
    await record(c.id, { txHash, at: Date.now(), kind: "revoke", payouts: [], by: me.keyHash });
    const { db } = await getDb();
    await db.update(cards).set({ state: "revoked", revokedBy: me.keyHash, revokedAt: new Date(), updatedAt: new Date() }).where(eq(cards.id, c.id));
    invalidate(network, slug);
  });
  return built as never;
}

async function record(id: string, e: HistoryEntry) {
  const { db } = await getDb();
  const [c] = await db.select().from(cards).where(eq(cards.id, id)).limit(1);
  if (!c) return;
  await db.update(cards).set({ history: [...((c.history as HistoryEntry[]) ?? []), e], updatedAt: new Date() }).where(eq(cards.id, id));
}
