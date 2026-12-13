// Reading a project's account from the chain, once per block. Every open view asks for the same
// account at most once a block: the first reader after a new block loads it (the four records, the
// store, the wallet and what is set aside), the rest share that load. A submit of ours drops the
// entry at once, so the screen that sent it sees the result as soon as the chain has it.

import "server-only";
import { offchainServer, offchain } from "./offchain";
import { and, eq } from "drizzle-orm";
import type { AccountRef, Loaded } from "yakusoku-off-chain";
import { getDb } from "../db";
import { nameTokens, type Token } from "../format";
import { projects } from "../db/schema";
import type { Network } from "../networks";
import { getChain } from "./chain";

/** "wallet" in hex: the name of the token that marks the account's wallet output. */
const WALLET_MARKER = "77616c6c6574";
import { subscribe } from "../live/bus";

export type ProjectRow = typeof projects.$inferSelect;

export type Person = { label: string; role: string };

/** Everything a screen shows about an account, JSON-safe (amounts as strings). */
export type AccountView = {
  network: Network;
  slug: string;
  name: string;
  template: string;
  color: string | null;
  state: "open" | "closed";
  createdAt: string;
  /** The wallet's value by unit, its marker left out. */
  balances: { unit: string; quantity: string }[];
  /** Tokens this account made (its governance token): ticker and decimals for every amount of it. */
  tokens: Token[];
  /** "txHash#index" of the wallet output, or null once closed. */
  walletRef: string | null;
  members: { key: string; label: string; address: string | null }[];
  threshold: number;
  overseers: { key: string; label: string; address: string | null }[];
  overseerThreshold: number;
  paused: boolean;
  closed: boolean;
  noticeMs: number;
  maxFee: string;
  endDate: number | null;
  returnAddress: string;
  treasuryFunded: boolean;
  mode: string;
  /** Each asset's rules: period length, cap, what is spent this period and when it resets. */
  limits: { unit: string; interval: number; cap: string | null; spent: string; resetsAt: number; tiers: { over: string; needs: string }[] }[];
  contracts?:{address:string;label:string}[];
  payees: { address: string; label: string; key: string; totals: { unit: string; total: string; paid: string }[] }[];
  deposits: { policy: string; names: string[] }[];
  pending: { signers: { members: string[]; threshold: number } | null; terms: boolean; applyAfter: number | null };
  setAside: { kind: "streams" | "vesting" | "milestones" | "airdrops" | "seasons"; quantity: { unit: string; quantity: string }[]; count: number; unavailable?: boolean }[];
  addresses: Record<string, string>;
  /** The wallet output's own marker token: it says which output is the account, and is not money. */
  marker: string;
  scripts: { name: string; hash: string }[];
  /** The ref that re-derives every script (for in-browser verification). */
  ref: AccountRef;
};

type Entry = { pending:boolean; height: number; at: number; promise: Promise<{ loaded: Loaded; view: AccountView }>; refreshing?: boolean };
const g = globalThis as unknown as { __ykAccounts?: Map<string, Entry>; __ykHeights?: Map<string, number>; __ykHeightSub?: boolean };

function heights(): Map<string, number> {
  g.__ykHeights ??= new Map();
  if (!g.__ykHeightSub) {
    g.__ykHeightSub = true;
    void subscribe((e) => {
      if (e.type === "tip") heights().set(e.network, e.height);
    }).catch(() => {
      g.__ykHeightSub = false;
    });
  }
  return g.__ykHeights;
}

export const projectKey = (network: Network, slug: string) => `${network}/${slug}`;

export async function projectRow(network: Network, slug: string): Promise<ProjectRow | null> {
  const { db } = await getDb();
  const [row] = await db.select().from(projects).where(and(eq(projects.network, network), eq(projects.slug, slug)));
  return row ?? null;
}

/** Drop a project's cached load, after a transaction of ours touched it. */
export function invalidate(network: Network, slug: string) {
  g.__ykAccounts?.delete(projectKey(network, slug));
}

/**
 * The account as the chain has it now (within a block). `fresh` forces a read, for the instant
 * after a submit and before building a transaction.
 */
export async function loadProject(row: ProjectRow, opts: { fresh?: boolean } = {}): Promise<{ loaded: Loaded; view: AccountView }> {
  g.__ykAccounts ??= new Map();
  const network = row.network as Network;
  const key = projectKey(network, row.slug);
  const height = heights().get(network) ?? 0;
  const hit = g.__ykAccounts.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && !opts.fresh && age < 120_000) {
    // A block every ~20 s on preprod; on the devnet every second, so keep a floor of a few seconds.
    if (hit.pending || hit.height >= height || age < 4_000) return hit.promise;
    // A newer block: pages get the last read at once (a 2–4 s chain read otherwise holds every
    // page on its skeleton) while one read behind it brings the next request up to date. Anything
    // that builds a transaction asks for `fresh`, and our own transactions drop the entry.
    if (!hit.refreshing) {
      hit.refreshing = true;
      const next = read(row);
      void next.then(
        () => {
          if (g.__ykAccounts?.get(key) === hit) g.__ykAccounts.set(key, { pending: false, height, at: Date.now(), promise: next });
        },
        () => {
          hit.refreshing = false;
        },
      );
    }
    return hit.promise;
  }
  const promise = read(row).catch((e) => {
    if (g.__ykAccounts?.get(key)?.promise === promise) g.__ykAccounts.delete(key);
    throw e;
  });
  const entry: Entry = { pending: true, height, at: Date.now(), promise };
  g.__ykAccounts.set(key, entry);
  void promise.then(()=>{entry.pending=false;},()=>{entry.pending=false;});
  return promise;
}

const revive = (ref: unknown) => ref as AccountRef;

async function read(row: ProjectRow, again = true): Promise<{ loaded: Loaded; view: AccountView }> {
  const network = row.network as Network;
  const chain = await getChain(network);
  const { loadAccount, valueOf, unitOf } = await offchain();
  const ref = revive(row.ref);
  const loaded = await loadAccount(chain.provider, ref);
  // A change whose rules the wallet now runs moves the project to its new ref (and labels).
  if (again) {
    const { adoptChanges } = await import("./changes");
    if (await adoptChanges(row, loaded).catch(() => false)) {
      const fresh = await projectRow(network, row.slug);
      if (fresh) return read(fresh, false);
    }
  }
  const people = (row.people ?? {}) as Record<string, Person>;
  const setup = (row.setup ?? {}) as { addresses?: Record<string, string>; govern?: { token?: { unit?: string; terms: { name: string; ticker: string; decimals: number } } } };
  const gt = setup.govern?.token;
  const tokens: Token[] = gt?.unit ? [{ unit: gt.unit, ticker: gt.terms.ticker, decimals: gt.terms.decimals, name: gt.terms.name }] : [];
  if(gt?.unit){
    const {dexConfig,lpName}=await import("./minswap");
    const config=await dexConfig(network);
    const name=lpName(gt.unit);
    if(config&&ref.settings.deposits.some(([policy,names])=>policy===config.hashes.authen&&names.includes(name))){
      tokens.push({unit:config.hashes.authen+name,ticker:"LP",name:"ADA / "+gt.terms.ticker+" Minswap V2",decimals:0});
    }
  }
  nameTokens(tokens);
  const addressOfKey = setup.addresses ?? {};

  const labelOf = (who: string, fallback: string) => people[who]?.label ?? fallback;
  // The wallet's own marker token says which output is the account; it is not money.
  const marker = loaded.scripts.parts.wallet + WALLET_MARKER;
  const balances = loaded.wallet
    ? [...valueOf(loaded.wallet.utxo)].filter(([unit]) => unit !== marker).map(([unit, q]) => ({ unit, quantity: q.toString() }))
    : [];
  const terms = loaded.terms.record;
  const now = Date.now();
  const periodEnd = (interval: number) => (Math.floor(now / interval) + 1) * interval;
  const limits = terms.assets.map((at) => {
    const unit = unitOf(at.asset);
    const end = periodEnd(at.interval);
    const p = loaded.wallet?.rules.periods.find((x) => unitOf(x.asset) === unit && x.period === end);
    return {
      unit,
      interval: at.interval,
      cap: at.cap === null ? null : at.cap.toString(),
      spent: (p?.spent ?? 0n).toString(),
      resetsAt: end,
      tiers: at.tiers.map((t) => ({ over: t.over.toString(), needs: t.needs === "overseers" ? "overseers" : String(t.needs.members) })),
    };
  });

  const payeeAddresses = (ref.settings.payees ?? []).filter(address=>people[address]?.role!=="contract");
  const { deserializeAddress } = await offchainServer();
  const payees = payeeAddresses.map((address) => {
    const d = deserializeAddress(address);
    const keyHash = d.pubKeyHash || d.scriptHash;
    const totals = terms.payees
      .filter((pt) => pt.payee.hash === keyHash)
      .map((pt) => {
        const unit = unitOf(pt.asset);
        const paid = loaded.wallet?.rules.paid.find((x) => x.payee.hash === keyHash && unitOf(x.asset) === unit)?.paid ?? 0n;
        return { unit, total: pt.total.toString(), paid: paid.toString() };
      });
    return { address, key: keyHash, label: labelOf(address, labelOf(keyHash, "Payee")), totals };
  });

  // What is set aside: everything at the account's schedule, grant, airdrop and season addresses.
  const kinds = [
    ["streams", loaded.scripts.addresses.stream],
    ["vesting", loaded.scripts.addresses.vesting],
    ["milestones", loaded.scripts.addresses.milestone],
    ["airdrops", loaded.scripts.addresses.airdrop],
    ["seasons", loaded.scripts.addresses.claims],
  ] as const;
  const { utxosAt } = await offchain();
  const setAside = await Promise.all(
    kinds.map(async ([kind, address]) => {
      const us = await utxosAt(chain.provider, address).catch(() => null);
      if (!us) return {kind, count:0, quantity:[], unavailable:true};
      const sum = new Map<string, bigint>();
      for (const u of us) for (const a of u.output.amount) if (!/^[0-9a-f]{56}$/.test(a.unit) || a.quantity !== "1") sum.set(a.unit, (sum.get(a.unit) ?? 0n) + BigInt(a.quantity));
      return { kind, count: us.length, quantity: [...sum].map(([unit, q]) => ({ unit, quantity: q.toString() })) };
    }),
  );

  const s = loaded.scripts.scripts;
  const scripts = Object.entries(s)
    .filter(([, v]) => v !== null)
    .map(([name, v]) => ({ name, hash: (v as { hash: string }).hash }));

  const practice=network==="preprod"?await (await import("./practice")).practiceKeys(loaded.signers.members):new Set<string>()
  const view: AccountView = {
    network,
    slug: row.slug,
    name: row.name,
    template: row.template,
    color: row.color,
    state: loaded.wallet ? "open" : "closed",
    createdAt: (row.openedAt ?? row.createdAt).toISOString(),
    balances,
    tokens,
    walletRef: loaded.wallet ? `${loaded.wallet.utxo.input.txHash}#${loaded.wallet.utxo.input.outputIndex}` : null,
    members: loaded.signers.members.map((k) => ({ key: k, label: practice.has(k)?"Practice signer · server key":labelOf(k, "Signer"), address: addressOfKey[k] ?? null })),
    threshold: loaded.signers.threshold,
    overseers: loaded.control.record.overseers.map((k) => ({ key: k, label: labelOf(k, "Overseer"), address: addressOfKey[k] ?? null })),
    overseerThreshold: loaded.control.record.overseerThreshold,
    paused: loaded.control.record.paused,
    closed: loaded.control.record.closed,
    noticeMs: ref.settings.noticeMs,
    maxFee: String(ref.settings.maxFee),
    endDate: terms.endDate,
    returnAddress: terms.returnAddress,
    treasuryFunded: terms.treasuryFunded,
    mode: terms.mode.kind,
    limits,
    payees,
    contracts:(ref.settings.payees??[]).filter(a=>people[a]?.role==="contract").map(address=>({address,label:people[address]!.label})),
    deposits: ref.settings.deposits.map(([policy, names]) => ({ policy, names })),
    pending: {
      signers: loaded.signers.pending,
      terms: loaded.terms.pending !== null,
      applyAfter: loaded.signers.applyAfter ?? loaded.terms.applyAfter,
    },
    setAside,
    addresses: { ...loaded.scripts.addresses },
    marker,
    scripts,
    ref,
  };
  return { loaded, view };
}

/** Every project on a network (few; Home and the switcher filter them by key). */
export async function allProjects(network: Network): Promise<ProjectRow[]> {
  const { db } = await getDb();
  return db.select().from(projects).where(eq(projects.network, network));
}

/** The role a key holds on an account: signer, overseer, payee, or none. */
export function roleOf(view: AccountView, key: string | null): "signer" | "overseer" | "payee" | "holder" | null {
  if (!key) return null;
  if (view.members.some((m) => m.key === key)) return "signer";
  if (view.overseers.some((m) => m.key === key)) return "overseer";
  // On the holders' vote there is no payee list: the people it named are its holders.
  if (view.payees.some((p) => p.key === key)) return view.mode === "community" ? "holder" : "payee";
  return null;
}
