import "server-only";
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Loaded } from "yakusoku-off-chain";
import { getDb } from "../db";
import { operations, payments } from "../db/schema";
import { decodeAddress } from "../address";
import type { Network } from "../networks";
import {
  streamTag,
  advance,
  ancestry,
  idOf,
  pairAtFunding,
  quantity,
  ref,
  returned,
  schedulePattern,
  total,
  type Point,
  type Transfer,
  type Coin,
} from "../schedule-path";
import { splitStops, stopLines } from "../stream-stop";
import { getChain } from "./chain";
import { offchain } from "./offchain";

export const legacyId = (hex: string) => createHash("sha256").update(hex).digest("hex").slice(0, 16);
export type ScheduleEvent = {
  tx: string;
  at: number;
  how: "moved" | "claimed" | "home" | "stopped";
  to: string | null;
  output?: number;
  toRecipient: Coin[];
  home: Coin[];
  receivedAda?: string;
  fee?: string;
  feeFromRelease?: boolean;
  automatic?: boolean;
  sharedFee?: boolean;
};
export type ScheduleEnd = ScheduleEvent & { events: ScheduleEvent[] };
const unavailable = "We couldn’t verify this schedule’s history. Try again when the chain has caught up.";

// Treat the database as an index of candidate transactions only. Every edge
// must be present on this network and consume the preceding output by reference.
export async function scheduleLedger(network: Network, slug: string, loaded: Loaded) {
  const [{ provider, builder }, lib] = await Promise.all([getChain(network), offchain()]);
  const { stream, vesting, wallet } = loaded.scripts.addresses;
  const txs = new Map<string, Promise<Transfer>>();
  function read(hash: string): Promise<Transfer> {
    if (!txs.has(hash))
      txs.set(
        hash,
        (async () => {
          const tx = (await provider.get(`txs/${hash}/utxos`)) as Transfer;
          if (!tx?.inputs || !tx.outputs || tx.hash !== hash) throw new Error(unavailable);
          return {
            hash,
            inputs: tx.inputs.filter((i) => !i.reference && !i.collateral),
            outputs: tx.outputs.filter((o) => !o.collateral).map((o) => ({ ...o, tx_hash: hash })),
          };
        })(),
      );
    return txs.get(hash)!;
  }
  const streamOf = (p: Point) => lib.streamOf(p.inline_datum!, loaded.scripts.settings.networkId);
  const vestingOf = (p: Point) => lib.vestingOf(p.inline_datum!);
  function decode(p: Point) {
    try {
      const v = vestingOf(p);
      if (v.locker.kind !== "script" || v.locker.hash !== loaded.scripts.scripts.home.hash || v.vesting.length !== 1) return null;
      const a = v.vesting[0];
      return {
        owner: v.beneficiary.hash,
        locker: v.locker.hash,
        unit: a.policyId + a.assetName || "lovelace",
        start: v.startTime,
        end: v.endTime,
        recovery: v.recoveryTime,
      };
    } catch {
      return null;
    }
  }
  async function origin(current: Point) {
    const isStream = current.address === stream;
    const { root, funding, steps } = await ancestry(current, isStream, read);
    if (isStream) {
      if (streamOf(root).assets.length !== 1) throw new Error(unavailable);
    } else if (root.address !== vesting || !decode(root)) throw new Error(unavailable);
    const { primary, parts } = isStream ? { primary: root, parts: [root] } : pairAtFunding(root, funding, decode, wallet);
    return { id: idOf(primary), primary, parts, steps, legacyIds: [...new Set([primary, ...steps].map((o) => legacyId(o.inline_datum!)))] };
  }

  async function journal(ids: string[]) {
    const { db } = await getDb();
    const [actions, stops] = await Promise.all([
      db
        .select({ hash: operations.hash })
        .from(operations)
        .where(
          and(
            eq(operations.network, network),
            eq(operations.project, slug),
            eq(operations.kind, "schedule"),
            eq(operations.state, "confirmed"),
            inArray(sql<string>`${operations.effect}->>'schedule'`, ids),
          ),
        ),
      db
        .select({ hash: payments.txHash, detail: payments.detail })
        .from(payments)
        .where(and(eq(payments.network, network), eq(payments.project, slug), eq(payments.kind, "stop"), eq(payments.state, "confirmed"))),
    ]);
    return [...actions, ...stops.filter((p) => stopLines(p.detail).some((x) => ids.includes(x.schedule)))].map((x) => x.hash);
  }

  async function history(id: string, liveRefs: string[] = []): Promise<ScheduleEvent[]> {
    if (!schedulePattern.test(id)) throw new Error(unavailable);
    const [hash, index] = id.split("-");
    const first = (await read(hash)).outputs.find((o) => o.output_index === Number(index));
    if (!first?.inline_datum) throw new Error(unavailable);
    const start = await origin(first);
    if (start.id !== id) throw new Error(unavailable);
    const isStream = first.address === stream;
    const unit = isStream ? lib.unitOf(streamOf(first).assets[0].asset) : decode(first)!.unit;
    const events: ScheduleEvent[] = [];
    const done = new Set(liveRefs);
    let open = start.parts;
    const byInput = new Map<string, Transfer>();
    let page = 0,
      exhausted = false;
    const checked = new Set<string>();
    const remember = async (hash: string) => {
      if (checked.has(hash)) return;
      const tx = await read(hash);
      for (const i of tx.inputs) if (i.address === first.address) byInput.set(ref(i), tx);
      checked.add(hash);
    };
    // For a live stream, following parents is enough, including external moves.
    for (const current of liveRefs) {
      const [h, ix] = current.split("#");
      const p = (await read(h)).outputs.find((o) => o.output_index === Number(ix));
      if (!p) throw new Error(unavailable);
      const trail = await origin(p);
      if (trail.id !== id) throw new Error(unavailable);
      for (const step of trail.steps.slice(1)) await remember(step.tx_hash);
    }
    let journalRead = false;
    async function spender(p: Point) {
      if (p.consumed_by_tx) await remember(p.consumed_by_tx);
      if (!byInput.has(ref(p)) && !journalRead) {
        journalRead = true;
        for (const h of await journal([id, ...start.legacyIds])) await remember(h);
      }
      // Some providers omit consumed_by_tx. Page back for external actions.
      // Bound the work for a public read and fail closed when evidence runs out.
      while (!byInput.has(ref(p)) && !exhausted && page < 8) {
        const items = (await provider.get(`addresses/${start.primary.address}/transactions?order=desc&count=50&page=${++page}`)) as {
          tx_hash: string;
        }[];
        if (!Array.isArray(items)) throw new Error(unavailable);
        exhausted = items.length < 50 || items.some((x) => x.tx_hash === hash);
        for (const x of items) {
          if (x.tx_hash === hash) break;
          await remember(x.tx_hash);
        }
      }
      return byInput.get(ref(p));
    }
    const seen = new Set<string>();
    for (;;) {
      const p = open.find((o) => !done.has(ref(o)));
      if (!p) break;
      const tx = await spender(p);
      if (!tx || seen.has(tx.hash)) throw new Error(unavailable);
      seen.add(tx.hash);
      const step = advance(open, tx, isStream);
      if (!step || (step.mixed && (!isStream || step.next.length))) throw new Error(unavailable);
      const { spent, next } = step;
      const info = (await provider.get(`txs/${tx.hash}`)) as {
        hash: string;
        block_time?: number;
        ttl?: number | string;
        invalid_hereafter?: number | string;
        fees?: number | string;
        valid_contract?: boolean;
        invalid?: boolean;
        block_height: number;
        slot: number;
      };
      if (
        info?.hash !== tx.hash ||
        info.valid_contract === false ||
        info.invalid ||
        (info.valid_contract !== true && !(network === "devnet" && info.invalid === false))
      )
        throw new Error(unavailable);
      let at = info.block_time;
      if (!at && network === "devnet" && info.block_height) {
        const block = (await provider.get(`blocks/${info.block_height}`)) as { time: number; slot: number; height: number };
        if (block.height === info.block_height && block.slot === info.slot) at = block.time;
      }
      if (!at) throw new Error(unavailable);
      // An unsafe JSON number may already be rounded. Only exact base units
      // can contribute to the fee total on an exported agreement.
      if (typeof info.fees === "number" && !Number.isSafeInteger(info.fees)) throw new Error(unavailable);
      const fee = /^\d+$/.test(String(info.fees)) ? String(info.fees) : undefined;
      const base = { tx: tx.hash, at: at * 1000, fee };
      // Several stops can share the same treasury output. Recover each share
      // from its original datum, the upper slot and the tagged payout. Only
      // accept the split if all shares add up to the actual treasury delta.
      let home: Coin[];
      if (step.mixed) {
        const upper = Number(info.invalid_hereafter ?? info.ttl);
        const accounts = tx.inputs.filter((x) => x.address === wallet);
        if (!Number.isSafeInteger(upper) || upper <= 0 || accounts.length !== 1 || tx.outputs.some((o) => o.address === stream))
          throw Error(unavailable);
        const until = builder.timeAt(upper);
        const origins = tx.inputs
          .filter((i) => i.address === stream)
          .map((point) => {
            const d = streamOf(point);
            if (d.assets.length !== 1) throw Error(unavailable);
            const asset = d.assets[0];
            const unit = lib.unitOf(asset.asset);
            const remaining = quantity(point, unit) - (unit === "lovelace" ? d.reserve : 0n);
            if (remaining < 0n || remaining > asset.total) throw Error(unavailable);
            const due = lib.earned(asset.total, d.start, d.end, d.cliff, until) - (asset.total - remaining);
            return { point, unit, address: d.recipientAddress, reserve: d.reserve, due: due > 0n ? due : 0n };
          });
        const splits = splitStops(origins, tx.outputs, accounts[0]);
        const part = splits.get(ref(p));
        if (!part?.home.length) throw Error(unavailable);
        home = part.home;
      } else home = returned(tx, wallet, spent);
      const amount = total(spent, unit) - total(next, unit);
      const moved = isStream && next.length === 1 && streamOf(next[0]).recipientAddress !== streamOf(p).recipientAddress;
      if (moved) {
        if (amount !== 0n) throw new Error(unavailable);
        events.push({
          ...base,
          how: "moved",
          to: streamOf(next[0]).recipientAddress,
          output: next[0].output_index,
          toRecipient: [],
          home: [],
        });
      } else {
        const back = BigInt(home.find((a) => a.unit === unit)?.quantity ?? 0);
        const out = amount - back;
        if (out < 0n || amount <= 0n || (!isStream && home.length && out !== 0n)) throw new Error(unavailable);
        const dest = tx.outputs
          .filter((o) => {
            if (isStream) return o.address === streamOf(p).recipientAddress && streamTag(o.inline_datum, p.tx_hash, p.output_index);
            const a = decodeAddress(o.address);
            return a?.keyPayment && a.paymentHash === decode(p)?.owner;
          })
          .filter((o) => quantity(o, unit) > 0n);
        if (out > 0n && (!dest.length || ((isStream || unit !== "lovelace") && total(dest, unit) < out))) throw new Error(unavailable);
        const target = out && dest.length === 1 ? dest[0] : null;
        const accountOutput = tx.outputs.find((o) => o.address === wallet);
        events.push({
          ...base,
          how: home.length ? (isStream ? "stopped" : "home") : "claimed",
          to: target?.address ?? null,
          output: target?.output_index ?? (out === 0n ? accountOutput?.output_index : undefined),
          toRecipient: out ? [{ unit, quantity: String(out) }] : [],
          home,
          sharedFee: step.mixed,
          feeFromRelease: spent.length === tx.inputs.length,
          receivedAda: target && (isStream || spent.length === tx.inputs.length) ? String(quantity(target, "lovelace")) : undefined,
        });
      }
      open = step.open;
    }
    if (open.length !== done.size) throw new Error(unavailable);
    // Only annotate verified releases. A plan alone does not prove delivery.
    if (isStream && events.some((e) => e.how === "claimed")) {
      const { db } = await getDb();
      const automated = await db
        .select({ hash: operations.hash })
        .from(operations)
        .where(
          and(
            eq(operations.network, network),
            eq(operations.project, slug),
            eq(operations.kind, "schedule"),
            eq(operations.state, "confirmed"),
            sql`${operations.effect}->>'schedule' = ${id}`,
            sql`${operations.effect}->>'automatic' = 'true'`,
          ),
        );
      const hashes = new Set(automated.map((r) => r.hash));
      for (const event of events) if (event.how === "claimed" && hashes.has(event.tx)) event.automatic = true;
    }
    return events.sort((a, b) => a.at - b.at);
  }
  async function resolveLegacy(id: string) {
    const ids = new Set<string>();
    // This is only a fallback for links from the old application. New links
    // are direct lookups. Bound the script history read on public requests.
    for (const address of [stream, vesting]) {
      for (let page = 1; page <= 8; page++) {
        const rows = (await provider.get(`addresses/${address}/transactions?order=desc&count=50&page=${page}`)) as { tx_hash: string }[];
        if (!Array.isArray(rows)) throw new Error(unavailable);
        for (let i = 0; i < rows.length; i += 6) {
          const txs = await Promise.all(rows.slice(i, i + 6).map((r) => read(r.tx_hash)));
          for (const tx of txs)
            for (const o of tx.outputs) {
              if (o.address !== address || !o.inline_datum || legacyId(o.inline_datum) !== id) continue;
              if (address === vesting && !decode(o)) continue;
              ids.add((await origin(o)).id);
            }
        }
        if (rows.length < 50) break;
      }
    }
    return [...ids];
  }
  return { origin, history, vestingOf, resolveLegacy };
}
