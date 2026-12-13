// Cards (CARD-01, CARD-03, CARD-05): a small wallet of its own for one holder, spending alone
// within its cap. Issuing is three steps planned at once: two seeds and the card's signers record
// (the issuer signs each, as one-wallet actions), then the card's wallet, an item the signers'
// threshold signs once the record has landed. When the account lists its payees, the card joins
// them through a change with notice before the account can fund it; funding is an item. The holder
// pays alone; any one signer revokes and everything comes home.

import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, max } from "drizzle-orm";
import type { CardRef, CardTerms, Loaded, LoadedCard } from "yakusoku-off-chain";
import { addressProblem, decodeAddress, shortAddress } from "../address";
import { getDb } from "../db";
import { cards, operations, payments, projects } from "../db/schema";
import { NETWORK, type Network } from "../networks";
import { type AccountView, invalidate, loadProject, projectRow, type ProjectRow } from "./accounts";
import { publishApp } from "./app-events";
import { buildFrom, chainNow, getChain } from "./chain";
import { type ChainAction, lastFeeOf } from "./chain-actions";
import { type ChangeView, changeView, draftChange, openChange } from "./changes";
import { notify } from "./notifications";
import { offchain, offchainServer } from "./offchain";
import { payerFor, type PayerInput } from "./opening";
import { draftPaymentItem, type PaymentRow, type Refusal, storeItem } from "./payments";
import { cardWords } from "../item-words";

export type CardRow = typeof cards.$inferSelect;

type StoredTerms = Omit<CardTerms, "cap"> & { cap: string };
type StoredRef = {
  seeds: CardRef["seeds"];
  terms: StoredTerms;
  /** Names the issuer gave the card's own payees. */
  names?: Record<string, string>;
  /** What the card is for ("travel"), apart from who holds it. */
  purpose?: string;
};
type Step = { name: string; txHash: string; tx: string; fee: string; needs: string[]; sentAt: number | null; landedAt: number | null; until: number };
type HistoryEntry = {
  txHash: string;
  at: number;
  kind: "pay" | "revoke";
  payouts: { address: string; lovelace: string }[];
  by: string;
  /** A payment's network fee: it counts toward the limit. */
  fee?: string;
  /** What a revoke brought home. */
  home?: string;
};

/** What a card's wallet keeps under it: below this it is "unfunded" and can't spend. */
const CARD_FLOOR = 2_000_000n;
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
  /** The holder's name ("Kojo"). */
  label: string;
  /** What the card is for ("travel"), if the issuer names it. */
  purpose?: string;
  /** Lovelace a period. */
  cap: string;
  period: CardPeriod;
  /** POSIX ms after which the card spends no more; null for no end. */
  until: number | null;
  /** "account": the account's own payees; "any": anyone; or exactly these addresses. */
  payees: "account" | "any" | string[];
  /** The signers who sign the card's wallet (the issuer among them). */
  signers: string[];
  /** Names for payees the issuer pasted (address → name). */
  names?: Record<string, string>;
};

/** The card's payee list for the form's choice: the account's list when it keeps one. */
function payeesFor(input: CardInput["payees"], view: AccountView, network: Network): string[] | null {
  if (input === "any") return null;
  if (input === "account") {
    const listed = view.ref.settings.payees;
    if (listed && listed.length === 0) throw new Error(`${view.name} lists no payees yet: pick who the card may pay.`);
    if(!listed||!view.payees.length)throw Error("Pick the recipients this card may pay.");
    return view.payees.map(p=>p.address);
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
  const holderProblem = addressProblem(input.holder, network, { who: "A card's holder" });
  if (holderProblem || !holder) throw new Error(holderProblem ?? "Paste the holder's wallet address.");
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
  const names = Object.fromEntries(
    Object.entries(input.names ?? {})
      .filter(([a, n]) => terms.payees?.includes(a) && typeof n === "string" && n.trim())
      .map(([a, n]) => [a, n.trim().slice(0, 40)]),
  );
  const purpose = input.purpose?.trim().slice(0, 40) || undefined;
  const ref: StoredRef = { seeds: card.ref.seeds, terms: { ...terms, cap: terms.cap.toString() }, names, ...(purpose ? { purpose } : {}) };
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
      detail: { card: id, cardNumber: created.number, label, cap: terms.cap.toString(), interval: terms.interval, address: card.address },
      payouts: [],
      reason: `Issue a card to ${label}: up to ₳ ${Number(cap) / 1e6} ${period.label}`,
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

/** A card's terms as the issue form's starting values: "Issue it again" after a card that never finished. */
export type CardDraft = { holder: string; label: string; cap: string; period: CardPeriod; payees: string[] | null; names: Record<string, string>; until: number | null; source: { number: number; state: string }; purpose: string };
export async function cardDraftFrom(network: Network, slug: string, id: string): Promise<CardDraft | null> {
  const c = await cardRow(network, slug, id);
  if (!c) return null;
  const ref = c.ref as unknown as StoredRef;
  const period = (Object.keys(CARD_PERIODS) as CardPeriod[]).find((k) => CARD_PERIODS[k].ms === ref.terms.interval) ?? "month";
  return { holder: c.holderAddress, label: c.label, cap: ref.terms.cap, period, payees: ref.terms.payees ?? null, names: ref.names ?? {}, until: ref.terms.until ?? null, source: { number: c.number, state: c.state }, purpose: ref.purpose ?? "" };
}

export async function cardRows(network: Network, slug: string): Promise<CardRow[]> {
  const { db } = await getDb();
  return db.select().from(cards).where(and(eq(cards.network, network), eq(cards.project, slug))).orderBy(desc(cards.number));
}

/** Card wallets that take no more money: revoked, or never issued. A new card never offers to pay them,
 *  though a revoked card stays on the account's payee list until a change of the rules takes it off. */
export async function endedCardAddresses(network: Network, slug: string, loaded: Loaded): Promise<string[]> {
  const ended = (await cardRows(network, slug)).filter((c) => c.state === "revoked" || c.state === "abandoned");
  if (ended.length === 0) return [];
  const { deriveCard } = await offchain();
  return ended.map((c) => deriveCard(loaded.scripts, refOf(c.ref as StoredRef)).address);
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
  /** The holder's name. */
  label: string;
  /** What the card is for, when its issuer named it. */
  purpose: string | null;
  holder: { address: string; key: string };
  address: string;
  state: "planned" | "abandoned" | "granting" | "unfunded" | "active" | "limit" | "frozen" | "expired" | "revoked";
  /** Where it is on its road, for its chip: the granting state split by the payee change's own step. */
  stage: "issuing" | "to-propose" | "signatures" | "notice" | "apply" | "swap" | "unfunded" | "active" | "limit" | "frozen" | "expired" | "revoked" | "abandoned";
  /** What the holder can really pay now: the lower of the limit left and what the card holds above its deposit. */
  spendable: string;
  /** This period's payments, oldest first, each with its fee (fees count toward the limit). */
  periodPays: { at: number; lovelace: string; fee: string | null }[];
  /** Who revoked it and what came home, when revoked here. */
  revokedByLabel: string | null;
  home: string | null;
  revokeTx: string | null;
  /** Its whole road, seeds to spending, each step done (with its time and transaction), now or next. */
  road: { key: string; text: string; state: "done" | "now" | "next"; at: number | null; tx: string | null; note: string | null }[];
  /** A recent payment's fee, or the build's first guess: the holder's box says it before Pay. */
  feeGuess: string;
  /** The last revoke's network fee here, for the confirm's "about ₳ x". */
  revokeFee: string | null;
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
  steps: { name: string; state: "to-sign" | "sent" | "landed" | "waits" | "team"; fee: string }[];
  walletItem: { id: string; state: string; signed: number; signers: number; signerKeys: string[]; signedKeys: string[]; fee: string } | null;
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
  // Cards revoked before their payee name said so get it the first time they are read.
  if (c.state === "revoked") await markRevokedPayee(network, row.slug, scripts.address).catch(() => {});
  const now = await chainNow(network).catch(() => Date.now());
  const interval = ref.terms.interval;
  const periodEnd = (Math.floor(now / interval) + 1) * interval;
  const cap = BigInt(ref.terms.cap);
  const spent = live && live.period === periodEnd ? live.spent : 0n;
  const lovelace = live ? BigInt(live.utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0") : 0n;
  const label = (a: string) => ref.names?.[a] ?? view.payees.find((p) => p.address === a)?.label ?? shortAddress(a);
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
  // The smallest payment the card can still make: an output's minimum (about ₳ 1) and its fee, both
  // counted in the limit. Left with less than that, the period's limit is used, whatever crumbs remain.
  const payFee = BigInt([...((c.history as HistoryEntry[]) ?? [])].reverse().find((h) => h.kind === "pay" && h.fee)?.fee ?? "900000");
  const least = 1_000_000n + payFee;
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
                  : lovelace <= CARD_FLOOR
                    ? "unfunded"
                    : spent >= cap || cap - spent < least
                      ? "limit"
                      : "active";
  const steps = (c.steps as Step[]).map((s) => ({
    name: s.name,
    fee: s.fee,
    state: (s.landedAt ? "landed" : s.sentAt ? "sent" : s.name === "wallet" ? "team" : (c.steps as Step[]).findIndex((x) => !x.landedAt) === (c.steps as Step[]).indexOf(s) ? "to-sign" : "waits") as CardView["steps"][number]["state"],
  }));
  const history = (c.history as HistoryEntry[]) ?? [];
  const revoke = history.find((h) => h.kind === "revoke") ?? null;
  const left = cap > spent ? cap - spent : 0n;
  const above = lovelace > CARD_FLOOR ? lovelace - CARD_FLOOR : 0n;
  const stage: CardView["stage"] =
    state === "planned"
      ? "issuing"
      : state === "granting"
        ? payeeStep === "to-propose"
          ? "to-propose"
          : typeof payeeStep === "object"
            ? payeeStep.s === "collecting"
              ? "signatures"
              : payeeStep.s === "waiting"
                ? "notice"
                : payeeStep.s === "apply"
                  ? "apply"
                  : "swap"
            : "unfunded"
        : state;
  const stepOf = (name: string) => (c.steps as Step[]).find((x) => x.name === name);
  const confirmed = (p: PaymentRow | null | undefined) => (p && p.state === "confirmed" ? { at: p.confirmedAt?.getTime() ?? p.sentAt?.getTime() ?? null, tx: p.txHash } : null);
  const changeItem = items.find((p) => p.kind === "change" && (p.detail as { purpose?: { card?: string } }).purpose?.card === c.id && p.state === "confirmed");
  const funded = funding.find((p) => p.state === "confirmed");
  const issued = c.state !== "planned" && c.state !== "abandoned";
  // The card is listed once the account's wallet runs the new rules: that is the rules update after the
  // change, the last one sent before the next change confirmed. Changes run one at a time.
  const listedBy = await (async () => {
    const t0 = confirmed(changeItem)?.at;
    if (t0 == null || (payeeStep !== "done" && !listed?.includes(scripts.address))) return null;
    const next = items.flatMap((p) => (p.kind === "change" && p.state === "confirmed" && p !== changeItem ? [confirmed(p)?.at ?? 0] : [])).filter((t) => t > t0);
    const t1 = next.length ? Math.min(...next) : Infinity;
    // By when it was sent: an operation is marked confirmed when the app reconciles it, which can be a restart later.
    const ops = await (await getDb()).db
      .select({ hash: operations.hash, at: operations.submittedAt, state: operations.state })
      .from(operations)
      .where(and(eq(operations.network, network), eq(operations.project, row.slug), eq(operations.kind, "change-swap"), inArray(operations.state, ["pending", "confirmed"])));
    const swap = ops
      .flatMap((o) => (o.at && o.at.getTime() > t0 && o.at.getTime() < t1 ? [{ at: o.at.getTime(), tx: o.hash, sure: o.state === "confirmed" }] : []))
      .sort((a, b) => Number(b.sure) - Number(a.sure) || b.at - a.at)[0];
    return swap ? { at: swap.at, tx: swap.tx } : null;
  })();
  const raw: { key: string; text: string; done: boolean; at: number | null; tx: string | null; note: string | null }[] = [
    ...(["seeds", "records"] as const).map((n) => {
      const x = stepOf(n);
      return { key: n, text: n === "seeds" ? "Its seeds" : "Its record", done: !!x?.landedAt || issued, at: x?.landedAt ?? null, tx: x?.landedAt ? x.txHash : null, note: null };
    }),
    (() => {
      const x = stepOf("wallet");
      const w = confirmed(wallet);
      return {
        key: "wallet",
        text: "Its wallet, signed by the signers",
        done: issued,
        at: x?.landedAt ?? w?.at ?? null,
        tx: x?.landedAt ? x.txHash : (w?.tx ?? null),
        note: !issued && wallet && wallet.state === "collecting" ? `${(wallet.signed as string[]).length} of ${(wallet.signers as string[]).length} signed` : null,
      };
    })(),
    ...(listed
      ? [
          {
            key: "payee",
            text: "Listed as one of the account's payees",
            done: payeeStep === "done" || (c.state === "revoked" && !!confirmed(changeItem)),
            at: listedBy?.at ?? confirmed(changeItem)?.at ?? null,
            tx: listedBy?.tx ?? confirmed(changeItem)?.tx ?? null,
            note:
              c.state === "revoked" && confirmed(changeItem)
                ? listed.includes(scripts.address)
                  ? "Still on the payee list; a change of the rules takes it off"
                  : "Since taken off the payee list"
                : typeof payeeStep === "object"
                ? payeeStep.s === "collecting"
                  ? `The change: ${payeeStep.signed} of ${payeeStep.signers} signed`
                  : payeeStep.s === "waiting"
                    ? "The change waits its notice, in public"
                    : payeeStep.s === "apply"
                      ? "The notice is over: ready to apply"
                      : "Applied: the rules swap next"
                : payeeStep === "to-propose"
                  ? "A signer proposes the change"
                  : null,
          },
        ]
      : []),
    { key: "fund", text: "Funded from the account", done: lovelace > CARD_FLOOR || (funded !== undefined && issued), at: confirmed(funded)?.at ?? null, tx: confirmed(funded)?.tx ?? null, note: null },
  ];
  const revokeEntry = history.find((h) => h.kind === "revoke") ?? null;
  const firstOpen = raw.findIndex((x) => !x.done);
  const ended = c.state === "revoked" || c.state === "abandoned";
  const road: CardView["road"] = [
    ...raw.map((x, i) => ({ key: x.key, text: x.text, state: (x.done ? "done" : !ended && i === firstOpen ? "now" : "next") as "done" | "now" | "next", at: x.at, tx: x.tx, note: x.note })),
    revokeEntry
      ? { key: "revoked", text: "Revoked; everything came home", state: "done" as const, at: revokeEntry.at, tx: revokeEntry.txHash, note: null }
      : {
          key: "spends",
          text: state === "expired" ? "Spent within its limit, until its end date" : "Spends, within its limit",
          // While it can spend, spending is where it is now: the current step, not a finished one.
          state: (firstOpen === -1 && !ended ? (state === "expired" ? "done" : "now") : "next") as "done" | "now" | "next",
          at: null,
          tx: null,
          note: null,
        },
  ];
  const lastFee = [...history].reverse().find((h) => h.kind === "pay" && h.fee)?.fee;
  return {
    id: c.id,
    number: c.number,
    label: c.label,
    purpose: ref.purpose ?? null,
    holder: { address: c.holderAddress, key: c.holderKey },
    road,
    // Until the card has paid once, a card payment's measured fee (about ₳ 0.85), rounded up so what
    // "fits" never overstates.
    feeGuess: lastFee ?? "900000",
    revokeFee: lastFeeOf(network, "card-revoke", ""),
    address: scripts.address,
    state,
    stage,
    spendable: (left < above ? left : above).toString(),
    periodPays: history
      .filter((h) => h.kind === "pay" && h.at > periodEnd - interval)
      .map((h) => ({ at: h.at, lovelace: h.payouts.reduce((x, p) => x + BigInt(p.lovelace), 0n).toString(), fee: h.fee ?? null })),
    revokedByLabel: revoke ? (view.members.find((m) => m.key === revoke.by)?.label ?? "a signer") : null,
    home: revoke?.home ?? null,
    revokeTx: revoke?.txHash ?? null,
    cap: cap.toString(),
    interval,
    periodLabel: Object.values(CARD_PERIODS).find((p) => p.ms === interval)?.label ?? `every ${Math.round(interval / 60_000)} minutes`,
    until: ref.terms.until,
    payees: ref.terms.payees ? ref.terms.payees.map((a) => ({ address: a, label: label(a) })) : null,
    held: lovelace.toString(),
    spent: spent.toString(),
    left: left.toString(),
    resetsAt: periodEnd,
    steps,
    walletItem: wallet
      ? {
          id: wallet.id,
          state: wallet.state,
          signed: (wallet.signed as string[]).length,
          signers: (wallet.signers as string[]).length,
          signerKeys: wallet.signers as string[],
          signedKeys: wallet.signed as string[],
          fee: String(wallet.fee),
        }
      : null,
    payeeStep,
    funding: funding.map((p) => ({ id: p.id, state: p.state, amount: (p.payouts as { amount: string }[])[0]?.amount ?? "0" })),
    history,
    issuedBy: view.members.find((m) => m.key === c.issuedBy)?.label ?? "a signer",
    revokedAt: c.revokedAt?.getTime() ?? null,
  };
}

/** A card's terms as its items' read-back shows them, from its record: what the signers agree to. */
const gb = globalThis as unknown as { __ykCardNumbers?: Promise<void> };
/**
 * Card items made before they carried their card's number get it, once a run: every title then says
 * "Card 3's wallet" by the card's own number, never by the item's place in the account's sequence.
 */
export function backfillCardNumbers(): Promise<void> {
  return (gb.__ykCardNumbers ??= (async () => {
    const { db } = await getDb();
    const rows = await db.select().from(payments).where(inArray(payments.kind, ["card-wallet", "card-fund"]));
    const todo = rows.filter((r) => {
      const d = (r.detail ?? {}) as { card?: string; cardNumber?: number };
      return !!d.card && d.cardNumber === undefined;
    });
    if (todo.length === 0) return;
    const all = await db.select({ id: cards.id, network: cards.network, number: cards.number }).from(cards);
    for (const r of todo) {
      const d = r.detail as { card: string };
      const c = all.find((x) => x.id === d.card && x.network === r.network);
      // The card's number for its title, and its sentence in the one money form ("₳ 100", never "100 ada").
      if (c) await db.update(payments).set({ detail: { ...d, cardNumber: c.number }, reason: r.reason.replace(/up to ([\d.]+) ada /, "up to ₳ $1 ") }).where(eq(payments.id, r.id));
    }
  })().catch((e) => {
    gb.__ykCardNumbers = undefined;
    console.warn("[cards] numbering items:", e instanceof Error ? e.message : e);
  }));
}

/** What a card that was never issued left behind: its landed steps' fees, and what its record locked. */
export type AbandonedCost = {
  /** The landed steps' fees, from the issuer's wallet. */
  fees: string;
  /** The card's wallet script, kept at the account's store: it comes home in the store's sweep after a close. */
  store: string;
  /** The holder's record: a card's record closes only with its wallet, and this one's was never made. */
  record: string;
};

export async function abandonedCost(network: Network, slug: string, id: string): Promise<AbandonedCost | null> {
  const [row, c] = await Promise.all([projectRow(network, slug), cardRow(network, slug, id)]);
  if (!row || !c) return null;
  const landed = (c.steps as Step[]).filter((s) => s.landedAt);
  const fees = landed.reduce((n, s) => n + BigInt(s.fee || "0"), 0n);
  let store = 0n;
  let record = 0n;
  const rec = landed.find((s) => s.name === "records");
  if (rec) {
    const { loaded } = await loadProject(row);
    const { deriveCard } = await offchain();
    const card = deriveCard(loaded.scripts, refOf(c.ref as StoredRef));
    const chain = await getChain(network);
    const u = (await chain.provider.get(`txs/${rec.txHash}/utxos`).catch(() => null)) as { outputs?: { address: string; amount: { unit: string; quantity: string }[] }[] } | null;
    for (const o of u?.outputs ?? []) {
      const l = BigInt(o.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
      if (o.address === loaded.scripts.addresses.store) store += l;
      else if (o.address === card.signersAddress) record += l;
    }
  }
  return { fees: fees.toString(), store: store.toString(), record: record.toString() };
}

export type CardRead = {
  number: number;
  /** The card's own page. */
  href: string;
  label: string;
  holderAddress: string;
  cap: string;
  periodLabel: string;
  until: number | null;
  payees: { address: string; label: string }[] | null;
  address: string;
  /** Its steps' window closed before they all landed: it is issued again from its terms, as a new card. */
  neverIssued: boolean;
  /** The issue form, started from this card's terms. */
  issueAgainHref: string;
};

export async function cardReadOf(network: Network, slug: string, id: string, view: AccountView): Promise<CardRead | null> {
  const [row, c] = await Promise.all([projectRow(network, slug), cardRow(network, slug, id)]);
  if (!row || !c) return null;
  const { loaded } = await loadProject(row);
  const { deriveCard } = await offchain();
  const ref = c.ref as StoredRef;
  const label = (a: string) => ref.names?.[a] ?? view.payees.find((p) => p.address === a)?.label ?? shortAddress(a);
  return {
    number: c.number,
    href: `/${network}/${slug}/cards/${id}`,
    label: c.label,
    holderAddress: c.holderAddress,
    cap: ref.terms.cap,
    periodLabel: Object.values(CARD_PERIODS).find((p) => p.ms === ref.terms.interval)?.label ?? `every ${Math.round(ref.terms.interval / 60_000)} minutes`,
    until: ref.terms.until,
    payees: ref.terms.payees ? ref.terms.payees.map((a) => ({ address: a, label: label(a) })) : null,
    address: deriveCard(loaded.scripts, refOf(ref)).address,
    neverIssued: c.state === "abandoned" || ((c.steps as Step[]).some((s) => !s.landedAt) && Date.now() > ((c.steps as Step[])[0]?.until ?? 0)),
    issueAgainHref: `/${network}/${slug}/cards/new?from=${id}`,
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
      spec: { kind: "card-fund", detail: { card: id, cardNumber: c.number, label: c.label }, reason: `Fund ${cardWords(c).inline}`, ask: `funding ${cardWords(c).inline}` },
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

export type CardEffect = { area:"card"; id:string } & (
  { type:"step" } |
  { type:"history"; entry:Omit<HistoryEntry,"txHash"|"at">; address?:string }
);

export async function applyCardEffect(network:Network,slug:string,txHash:string,at:number,e:CardEffect) {
  const {db}=await getDb();
  const cur=await cardRow(network,slug,e.id);
  if(!cur)throw new Error("Missing card");
  if(e.type==="step") {
    const steps=(cur.steps as Step[]).map(x=>x.txHash===txHash?{...x,sentAt:at,landedAt:x.landedAt??Date.now()}:x);
    await db.update(cards).set({steps,updatedAt:new Date()}).where(eq(cards.id,e.id));
    return;
  }
  await record(e.id,{...e.entry,txHash,at});
  if(e.entry.kind==="revoke"&&e.address) {
    await db.update(cards).set({state:"revoked", revokedBy:e.entry.by,revokedAt:new Date(at),updatedAt:new Date()}).where(eq(cards.id,e.id));
    await markRevokedPayee(network,slug,e.address);
  }
}

/** The card's one-wallet actions: the issue steps, the holder's payment, a signer's revoke. */
export async function buildCardAction(
  network: Network,
  slug: string,
  a: Extract<ChainAction, { kind: "card-step" | "card-pay" | "card-revoke" }>,
  payerInput: PayerInput,
  me: { keyHash: string; address: string } | null,
  hosted?: Awaited<ReturnType<typeof payerFor>>,
): Promise<{ tx: string; txHash: string; fee: bigint; effect:CardEffect }> {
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
    return { tx:s.tx,txHash:s.txHash,fee:BigInt(s.fee),effect:{area:"card",id:c.id,type:"step"} };
  }

  const { loaded } = await loadProject(row, { fresh: true });
  const { live, scripts } = await cardFor(network, loaded, c);
  if (!live) throw new Error("The card's wallet isn't on chain: it was revoked, or isn't issued yet.");
  const chain = await getChain(network);
  const from = await buildFrom(network);
  const payer = hosted ?? await payerFor(network, payerInput);
  if (hosted && (a.kind!=="card-pay" || await hosted.getChangeAddress()!==me.address)) throw Error("Use the agent wallet assigned to this card.");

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
    const fee = (built as { fee?: bigint }).fee;
    return {tx:built.tx,txHash:built.txHash,fee:built.fee,effect:{area:"card",id:c.id,type:"history",entry:{
      kind:"pay",payouts:payouts.map(p=>({address:p.address,lovelace:String(p.lovelace)})),by:me.keyHash,fee:fee?.toString(),
    }}};
  }

  // Revoke: any one signer, at once.
  if (!loaded.signers.members.includes(me.keyHash)) throw new Error("Any one of the account's signers revokes a card.");
  const { buildCardRevoke } = await offchain();
  const built = await buildCardRevoke(chain.builder, loaded, live as LoadedCard, me.keyHash, payer);
  const home = (live as LoadedCard).utxo.output.amount.find(a=>a.unit==="lovelace")?.quantity;
  return {tx:built.tx,txHash:built.txHash,fee:built.fee,effect:{area:"card",id:c.id,type:"history",address:scripts.address,
    entry:{kind:"revoke",payouts:[],by:me.keyHash,home}}};
}

/**
 * A revoked card stays on the account's payee list until a change of the rules takes it off: its name
 * there says so ("Card 3 · Kojo, travel · revoked"), on Proof, in Pay and in every rule sentence.
 */
async function markRevokedPayee(network: Network, slug: string, address: string): Promise<void> {
  const { db } = await getDb();
  const [p] = await db.select({ people: projects.people }).from(projects).where(and(eq(projects.network, network), eq(projects.slug, slug))).limit(1);
  const people = (p?.people ?? {}) as Record<string, { label: string; role?: string }>;
  const it = people[address];
  if (!it || it.label.endsWith(" · revoked")) return;
  await db
    .update(projects)
    .set({ people: { ...people, [address]: { ...it, label: `${it.label} · revoked` } } })
    .where(and(eq(projects.network, network), eq(projects.slug, slug)));
  invalidate(network, slug);
}

async function record(id: string, e: HistoryEntry) {
  const { db } = await getDb();
  await db.transaction(async tx=>{
    const [c]=await tx.select().from(cards).where(eq(cards.id,id)).for("update");
    if(!c)throw new Error("Missing card");
    const entries=(c.history as HistoryEntry[] | null)??[];
    if(entries.some(item=>item.txHash===e.txHash))return;
    await tx.update(cards).set({history:[...entries,e],updatedAt:new Date()}).where(eq(cards.id,id));
  });
}
