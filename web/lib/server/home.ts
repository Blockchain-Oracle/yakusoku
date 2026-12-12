// What Home and the project switcher list (ACC-19, NOTE-01): every account a key belongs to, its
// role, and what needs that key now (payments waiting for its signature).

import "server-only";
import { and, eq, inArray, isNull, isNotNull } from "drizzle-orm";
import { getDb } from "../db";
import { cards, payments, projects,projectAccess } from "../db/schema";
import type { Network } from "../networks";
import { loadProject, projectRow } from "./accounts";
import { openChange } from "./changes";
import { placeOfKind } from "../account-tabs";

export type MyProject = { brandOf?:string; brandName?:string; label?:string; archived?:boolean; dao:boolean; token:boolean; logo:string|null; slug: string; name: string; color: string | null; role: "signer" | "overseer" | "holder" | "payee" | "member" | null; state: string; template: string; purpose: string };

export async function switcherProjects(network: Network, keyHash: string | null, includeArchived = false): Promise<MyProject[]> {
  const { db } = await getDb();
  const rows = await db.select().from(projects).where(and(eq(projects.network, network), inArray(projects.state, ["open", "opening"])));
  const memberships=new Set(keyHash?(await db.select({project:projectAccess.project}).from(projectAccess).where(and(
    eq(projectAccess.network,network),eq(projectAccess.keyHash,keyHash),isNull(projectAccess.endedAt),isNotNull(projectAccess.joinedAt)
  ))).map(x=>x.project):[]);
  // A card's holder belongs to the account too: they spend from it, within the card's rules.
  const held = keyHash
    ? new Set(
        (await db.select({ project: cards.project }).from(cards).where(and(eq(cards.network, network), eq(cards.holderKey, keyHash), eq(cards.state, "issued")))).map((c) => c.project),
      )
    : new Set<string>();
  const bySlug = new Map(rows.map(r=>[r.slug,r]));
  return rows
    .map((r) => {
      const people = (r.people ?? {}) as Record<string, { role: string }>;
      const setup = (r.setup ?? {}) as { payees?: { address: string }[]; purpose?: string; addresses?: Record<string, string> };
      let role: MyProject["role"] = null;
      if (keyHash && people[keyHash]?.role === "signer") role = "signer";
      else if (keyHash && people[keyHash]?.role === "overseer") role = "overseer";
      else if (memberships.has(r.slug)) role="member";
      else if (held.has(r.slug)) role = "holder";
      else if (keyHash && ((r.keys as string[]) ?? []).includes(keyHash)) role = "payee";
      const g = (r.setup as {govern?:{dao?:unknown;token?:unknown}}|null)?.govern;
      const root=(r.brandOf?bySlug.get(r.brandOf):null)??r;
      return { slug: r.slug, name: r.name, logo:root.logo, brandOf:root.slug,brandName:root.brand?.name??root.name, label:r.accountLabel??undefined,archived:r.archived, dao:!!g?.dao, token:!!g?.token, color: r.color, role, state: r.state, template: r.template, purpose: setup.purpose ?? "" };
    })
    .filter((p) => (includeArchived || !p.archived) && (p.state === "open" || p.role));
}

export type NeedsYou = {
  id: string;
  project: string;
  projectName: string;
  projectColor: string | null;
  number: number;
  /** payment, vesting, change, card-wallet…: the sentence says what signing does. */
  kind: string;
  /** The item's own detail (a card's items carry the card's number for their title). */
  detail?: unknown;
  /** The account's place the item belongs to (a card's payee change lives on Cards). */
  place: "campaigns" | "pay" | "vesting" | "cards" | "govern" | "proof";
  reason: string;
  payouts: { label: string; unit: string; amount: string }[];
  signed: number;
  needed: number;
  validUntil: number;
  state: string;
  /** Who has signed already, for their identicons and names. */
  signedBy: { label: string; seed: string }[];
  /** Per capped unit: the cap and what is left of it once this payment lands. */
  caps: { unit: string; cap: string; leftAfter: string }[];
  /** A step that isn't a signature (an overseer's apply): where it is done and its button. */
  step?: { href: string; button: string };
};

export async function needsYou(network: Network, keyHash: string): Promise<NeedsYou[]> {
  await (await import("./cards")).backfillCardNumbers();
  const { db } = await getDb();
  const open = await db.select().from(payments).where(and(eq(payments.network, network), inArray(payments.state, ["collecting", "ready"])));
  const mine = open.filter((p) => (p.signers as string[]).includes(keyHash) && !(p.signed as string[]).includes(keyHash));
  const applies: NeedsYou[] = await appliesFor(network, keyHash).catch(() => []);
  applies.push(...await (await import("./work-inbox")).pendingWork(network,keyHash));
  applies.push(...await (await import("./pay-agreements")).payTasks(network,keyHash));
  if (!mine.length) return applies;
  const rows = new Map((await db.select({ slug: projects.slug, name: projects.name, color: projects.color }).from(projects).where(eq(projects.network, network))).map((r) => [r.slug, r]));
  const views = new Map<string, Awaited<ReturnType<typeof loadProject>>["view"] | null>();
  await Promise.all(
    [...new Set(mine.map((p) => p.project))].map(async (slug) => {
      const row = await projectRow(network, slug).catch(() => null);
      views.set(slug, row ? await loadProject(row).then((r) => r.view).catch(() => null) : null);
    }),
  );
  return [...applies, ...mine.map((p) => {
    const view = views.get(p.project) ?? null;
    const people = new Map((view?.members ?? []).concat(view?.overseers ?? []).map((m) => [m.key, m]));
    const outs = p.payouts as NeedsYou["payouts"];
    const caps = (view?.limits ?? [])
      .filter((l) => l.cap !== null && outs.some((o) => o.unit === l.unit))
      .map((l) => {
        // The payment's own network fee counts against the ada limit, as the chain's rule counts it.
        const amount = outs.filter((o) => o.unit === l.unit).reduce((a, o) => a + BigInt(o.amount), 0n) + (l.unit === "lovelace" ? BigInt(p.fee) : 0n);
        const left = BigInt(l.cap!) - BigInt(l.spent) - amount;
        return { unit: l.unit, cap: l.cap!, leftAfter: (left > 0n ? left : 0n).toString() };
      });
    return {
    id: p.id,
    project: p.project,
    projectName: rows.get(p.project)?.name ?? p.project,
    projectColor: rows.get(p.project)?.color ?? null,
    number: p.number,
    kind: p.kind,
    detail: p.detail,
    place: placeOfKind(p.kind, p.detail),
    reason: p.reason,
    payouts: p.payouts as NeedsYou["payouts"],
    signed: (p.signed as string[]).length,
    needed: (p.signers as string[]).length,
    validUntil: p.validUntil,
    state: p.state,
    signedBy: (p.signed as string[]).map((k) => ({ label: people.get(k)?.label ?? `${k.slice(0, 8)}…`, seed: people.get(k)?.address ?? k })),
    caps,
    };
  })];
}

/** Changes whose notice is over and that this key can apply: an overseer's, or any signer's with none. */
async function appliesFor(network: Network, keyHash: string): Promise<NeedsYou[]> {
  const projectsHere = (await switcherProjects(network, keyHash)).filter((p) => p.state === "open" && (p.role === "signer" || p.role === "overseer"));
  const out = await Promise.all(
    projectsHere.map(async (m): Promise<NeedsYou | null> => {
      const row = await projectRow(network, m.slug).catch(() => null);
      if (!row) return null;
      const { loaded } = await loadProject(row);
      const c = await openChange(network, m.slug, loaded);
      if (!c || c.s !== "apply") return null;
      if (c.needsOverseers ? m.role !== "overseer" : m.role !== "signer") return null;
      const d = c.item.detail as { what?: string; purpose?: { kind: string; card?: string; season?:string } };
      const place = placeOfKind("change", d);
      const href = d.purpose?.kind==="recipients"?`/${network}/${m.slug}/people#payees`:d.purpose?.kind==="membership" && d.purpose.season ? `/${network}/${m.slug}/membership?season=${d.purpose.season}` : d.purpose?.kind === "card" && d.purpose.card ? `/${network}/${m.slug}/cards/${d.purpose.card}` : place === "govern" ? `/${network}/${m.slug}/govern` : `/${network}/${m.slug}/proof`;
      return {
        id: `apply-${c.item.id}`,
        project: m.slug,
        projectName: m.name,
        projectColor: m.color,
        number: c.item.number,
        kind: "apply",
        place: place === "pay" ? "proof" : place,
        reason: `Apply change ${c.item.number}: ${d.what ?? "new terms"}. Its notice is over.`,
        payouts: [],
        signed: 0,
        needed: 0,
        validUntil: Number.MAX_SAFE_INTEGER,
        state: "apply",
        signedBy: [],
        caps: [],
        step: { href, button: c.needsOverseers ? "Apply it as an overseer" : "Apply it" },
      };
    }),
  );
  return out.filter((x): x is NeedsYou => x !== null);
}

/** What a Home card shows of an account: its money, this period's spend against the cap, what waits. */
export type AccountCard = MyProject & {
  lovelace: string | null;
  spent: string | null;
  cap: string | null;
  resetsAt: number | null;
  threshold: number | null;
  members: number | null;
  paused: boolean;
  /** Payments waiting for this person's signature here. */
  toSign: number;
  /** Payments open here that wait on someone else (this person signed, or isn't asked). */
  waiting: number;
  /** Cards issued here and not revoked: a Company's first place. */
  cardCount: number;
  /** A change of the account's rules past its signatures: in its notice, ready to apply (by this person or not), or to swap. */
  change: { step: "notice" | "apply" | "swap"; number: number; yours: boolean } | null;
};

export async function accountCards(network: Network, mine: MyProject[], keyHash: string): Promise<AccountCard[]> {
  const { db } = await getDb();
  const open = await db
    .select({ project: payments.project, signers: payments.signers, signed: payments.signed })
    .from(payments)
    .where(and(eq(payments.network, network), inArray(payments.state, ["collecting", "ready"])));
  const issued = await db.select({ project: cards.project }).from(cards).where(and(eq(cards.network, network), eq(cards.state, "issued")));
  return Promise.all(
    mine.map(async (p): Promise<AccountCard> => {
      const cardCount = issued.filter((x) => x.project === p.slug).length;
      const here = open.filter((x) => x.project === p.slug);
      const toSign = here.filter((x) => (x.signers as string[]).includes(keyHash) && !(x.signed as string[]).includes(keyHash)).length;
      const waiting = here.length - toSign;
      const empty = { ...p, lovelace: null, spent: null, cap: null, resetsAt: null, threshold: null, members: null, paused: false, toSign, waiting, cardCount, change: null };
      if (p.state !== "open") return empty;
      try {
        const row = await projectRow(network, p.slug);
        if (!row) return empty;
        const { view, loaded } = await loadProject(row);
        const limit = view.limits.find((l) => l.unit === "lovelace");
        const ch = await openChange(network, p.slug, loaded).catch(() => null);
        const change: AccountCard["change"] =
          ch?.s === "waiting"
            ? { step: "notice", number: ch.item.number, yours: false }
            : ch?.s === "apply"
              ? { step: "apply", number: ch.item.number, yours: ch.needsOverseers ? p.role === "overseer" : p.role === "signer" }
              : ch?.s === "swap"
                ? { step: "swap", number: ch.item.number, yours: p.role === "signer" }
                : null;
        return {
          ...p,
          lovelace: view.balances.find((b) => b.unit === "lovelace")?.quantity ?? "0",
          spent: limit?.spent ?? null,
          cap: limit?.cap ?? null,
          resetsAt: limit?.resetsAt ?? null,
          threshold: view.threshold,
          members: view.members.length,
          paused: view.paused,
          toSign,
          waiting,
          cardCount,
          change,
        };
      } catch {
        // The chain didn't answer: the card still names the account and links to it.
        return empty;
      }
    }),
  );
}

/** The open account a visitor is shown: the one with the most payments landed, else the first open one. */
export async function liveExample(network: Network): Promise<string | null> {
  const { db } = await getDb();
  const open = await db.select({ slug: projects.slug }).from(projects).where(and(eq(projects.network, network), eq(projects.state, "open")));
  if (!open.length) return null;
  const paid = await db.select({ project: payments.project }).from(payments).where(and(eq(payments.network, network), eq(payments.state, "confirmed")));
  const count = new Map<string, number>();
  for (const p of paid) count.set(p.project, (count.get(p.project) ?? 0) + 1);
  return [...open].sort((a, b) => (count.get(b.slug) ?? 0) - (count.get(a.slug) ?? 0))[0]!.slug;
}
