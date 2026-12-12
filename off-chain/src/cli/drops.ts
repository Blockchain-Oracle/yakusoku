// Money out to many: airdrops (a list in shards, anyone pushes a claim),
// reward seasons (a list posted, a dispute window, then claims), the revenue
// door (a share of what customers pay goes to the holders' pot), and points
// for purchases.
//
// The lists live beside the account (`accounts/<name>.airdrop-….json`,
// `accounts/<name>.season-<label>.json`): the chain keeps only their roots, so
// a claim proves its entry against the list kept here.

import { readdirSync } from "node:fs";

import type { AirdropEntry } from "../account/airdrop.js";
import { airdropOpening, buildAirdropClaim, buildAirdropReturn, buildAirdropStore, loadShards, MAX_SHARDS, shardList } from "../account/airdrop.js";
import { assetOfUnit, MAX_MEM, MAX_STEPS, MAX_TX_BYTES, type Release } from "../account/data.js";
import type { ListEntry } from "../account/keys.js";
import { buildPayment, Refused } from "../account/pay.js";
import { buildBurnPoints, buildPurchase, pointsUnit } from "../account/points.js";
import {
  buildRevenueSweep,
  buildSeasonClaims,
  buildSeasonClose,
  buildSeasonPost,
  buildSeasonTopUp,
  loadRevenue,
  loadSeasons,
  type Season,
  seasonBook,
  seasonOpening,
  seasonStoreSteps,
} from "../account/season.js";
import type { Loaded } from "../account/state.js";
import { ada, amount, date, finish, load, lovelace, now, parse, parseDuration, readFile, readList, type Session, signers, stored, when, writeFile } from "./kit.js";

type AirdropFile = { asset: string; endTime: number; shards: { name: string; entries: AirdropEntry[] }[] };
type SeasonFile = { name: string; asset: string; entitled: ListEntry[]; claimed: ListEntry[] };

const fail = (m: string): never => {
  throw new Error(m);
};

function release(flags: Record<string, string>, t: number): Release {
  if (!flags.vest) return { kind: "atOnce" };
  const [from, to] = flags.vest.split("..");
  return { kind: "vested", start: when(from!, t), end: when(to ?? fail('--vest is "<from>..<to>", like "now..+90d"'), t) };
}

const show = (unit: string, q: bigint) => (unit === "lovelace" ? `₳${ada(q)}` : `${q} ${unit.slice(0, 8)}…`);

/** Stores the scripts a drop needs at the account's store, once (each its own transaction). */
async function storeOnce(s: Session, steps: { name: string; build: () => ReturnType<typeof buildAirdropStore> }[]) {
  for (const step of steps) {
    const tx = await step.build();
    if (tx) await finish(s, tx, step.name);
  }
}

async function seasonNamed(s: Session, loaded: Loaded, name: string, label: string): Promise<{ file: SeasonFile; season: Season }> {
  const file = readFile<SeasonFile>(name, `season-${label}`) ?? fail(`No season "${label}" kept for ${name}`);
  const season = (await loadSeasons(s.provider, loaded)).find((x) => x.name === file.name) ?? fail(`The season "${label}" is closed or not landed`);
  return { file, season };
}

export async function dropCommand(s: Session, command: string, args: string[]): Promise<boolean> {
  const { pos, flags, sign } = parse(args);
  const [name] = pos;
  switch (command) {
    // ------------------------------------------------------------ airdrops
    case "airdrop-open": {
      const loaded = await load(s, name!);
      let kept = await stored(s, loaded);
      await storeOnce(s, [{ name: "airdrop store", build: () => buildAirdropStore(s.builder, loaded, kept, s.wallet) }]);
      kept = await stored(s, loaded);
      const unit = flags.asset ?? "lovelace";
      const entries = readList(pos[1] ?? fail("airdrop-open <account> <list.csv> --ends <time> [--shards K] [--asset <unit>] [--vest from..to]"), unit);
      const t = await now(s);
      const endTime = when(flags.ends ?? fail("An airdrop needs --ends: when unclaimed entries go home"), t);
      // A shard takes one claim transaction a block, so more shards mean more
      // claims at once: one per 1,000 entries, at most the 40 one opening was
      // measured to hold, fewer if the opening would pass the chain's limits
      // or the account's cap on fees (more entries a shard only lengthens each
      // proof). `--shards K` asks for exactly K.
      const asked = flags.shards === undefined ? null : Number(flags.shards);
      let shards = asked ?? Math.min(MAX_SHARDS, Math.max(1, Math.ceil(entries.length / 1000)));
      const terms = {
        entries,
        asset: assetOfUnit(unit),
        adaEach: unit === "lovelace" ? 0n : lovelace(flags["ada-each"] ?? "1.5"),
        release: release(flags, t),
        endTime,
        reserve: lovelace(flags.reserve ?? "2"),
      };
      let opening: Awaited<ReturnType<typeof airdropOpening>>;
      let plan: Awaited<ReturnType<typeof buildPayment>>;
      for (;;) {
        opening = await airdropOpening(loaded, kept, { ...terms, shards }, t);
        const tooBig = (why: string) => {
          if (asked !== null || shards === 1) throw new Error(`An opening of ${shards} shard(s) ${why}: ask for fewer with --shards`);
          shards = Math.max(1, Math.floor(shards * 0.8));
        };
        try {
          plan = await buildPayment({ builder: s.builder, loaded, payouts: opening.payouts, parts: [opening.parts], signers: signers(s, sign), payer: s.wallet, from: t, ttlMs: s.ttlMs });
        } catch (e) {
          if (e instanceof Refused && e.label === "over the fee cap") {
            tooBig("passes the account's cap on fees");
            continue;
          }
          if (/size|ExUnits|budget|exceed/i.test(e instanceof Error ? e.message : String(e))) {
            tooBig("passes the chain's limits");
            continue;
          }
          throw e;
        }
        if (plan.tx.tx.length / 2 > MAX_TX_BYTES || plan.tx.exUnits.mem > MAX_MEM || plan.tx.exUnits.steps > MAX_STEPS) {
          tooBig("passes mainnet's limits");
          continue;
        }
        break;
      }
      const total = entries.reduce((sum, e) => sum + e.amount, 0n);
      console.log(`${entries.length} entries, ${show(unit, total)} in all, ${shards} shard(s); list fingerprint ${opening.listHash}`);
      writeFile(name!, `airdrop-${opening!.listHash.slice(0, 8)}`, { asset: unit, endTime, shards: opening!.shards.map((x) => ({ name: x.name, entries: x.entries })) } satisfies AirdropFile);
      await finish(s, plan!.tx, "airdrop open");
      return true;
    }
    case "airdrop-claim": {
      const loaded = await load(s, name!);
      const kept = await stored(s, loaded);
      const want = new Set(pos.slice(1));
      if (want.size === 0) throw new Error("airdrop-claim <account> <address…>: anyone pushes claims; each pays its own entry");
      const onChain = await loadShards(s.provider, loaded);
      for (const [file, drop] of airdropFiles(name!)) {
        for (const shard of drop.shards) {
          const mine = shard.entries.filter((e) => want.has(e.address)).map((e) => e.address);
          const live = onChain.find((x) => x.name === shard.name);
          if (mine.length === 0 || !live) continue;
          const list = await shardList(shard.entries);
          await finish(s, (await buildAirdropClaim(s.builder, loaded, kept, live, list, mine, s.wallet, await now(s))).tx, `airdrop claim ×${mine.length}`);
          shard.entries = shard.entries.filter((e) => !mine.includes(e.address));
          writeFile(name!, file, drop);
          mine.forEach((a) => want.delete(a));
        }
      }
      if (want.size > 0) console.log(`Not on any open list here: ${[...want].join(", ")}`);
      return true;
    }
    case "airdrops": {
      const loaded = await load(s, name!);
      const onChain = await loadShards(s.provider, loaded);
      for (const [file, drop] of airdropFiles(name!)) {
        const left = drop.shards.reduce((n, x) => n + x.entries.length, 0);
        const live = drop.shards.filter((x) => onChain.some((o) => o.name === x.name)).length;
        console.log(`${file}  ${live}/${drop.shards.length} shards open  ${left} entries unclaimed  ends ${date(drop.endTime)}`);
      }
      return true;
    }
    case "airdrop-return": {
      const loaded = await load(s, name!);
      const t = await now(s);
      const shards = (await loadShards(s.provider, loaded)).filter((x) => x.datum.endTime < t);
      if (shards.length === 0) throw new Error("No shard has passed its end");
      await finish(s, await buildAirdropReturn(s.builder, loaded, await stored(s, loaded), shards, s.wallet, t), `return ${shards.length} shard(s)`);
      return true;
    }

    // ------------------------------------------------------------- seasons
    case "season-open": {
      const label = pos[1] ?? fail("season-open <account> <label> <list.csv|none> --ends <time> --budget <amount> [--window 1d] [--asset <unit>]");
      if (readFile(name!, `season-${label}`)) throw new Error(`${name} already has a season "${label}"`);
      const loaded = await load(s, name!);
      for (const step of seasonStoreSteps(loaded, await stored(s, loaded))) await finish(s, await step.build(s.builder, s.wallet), step.name);
      const kept = await stored(s, loaded);
      const unit = flags.asset ?? "lovelace";
      const entitled = pos[2] && pos[2] !== "none" ? readList(pos[2], unit) : [];
      const t = await now(s);
      const until = s.builder.timeAt(s.builder.slotAt(t + Math.min(10 * 60_000, s.ttlMs)));
      const [, budget] = amount(flags.budget ?? "0");
      const opening = await seasonOpening(
        loaded,
        kept,
        {
          asset: assetOfUnit(unit),
          entitled,
          window: parseDuration(flags.window ?? "1d"),
          ends: when(flags.ends ?? fail("A season needs --ends"), t),
          release: release(flags, t),
          budget,
          reserve: lovelace(flags.reserve ?? "2"),
        },
        until,
        signers(s, sign),
      );
      const plan = await buildPayment({ builder: s.builder, loaded, payouts: opening.payouts, parts: [opening.parts], signers: signers(s, sign), payer: s.wallet, from: t, until });
      writeFile(name!, `season-${label}`, { name: opening.name, asset: unit, entitled, claimed: [] } satisfies SeasonFile);
      if (await finish(s, plan.tx, `open season ${label}`)) console.log(`Season "${label}" (${opening.name}); claims open ${date(until + parseDuration(flags.window ?? "1d"))}`);
      return true;
    }
    case "season-post": {
      const label = pos[1]!;
      const loaded = await load(s, name!);
      const { file, season } = await seasonNamed(s, loaded, name!, label);
      const entitled = readList(pos[2] ?? fail("season-post <account> <label> <list.csv>"), file.asset);
      const posted = await buildSeasonPost(s.builder, loaded, await stored(s, loaded), season, entitled, signers(s, sign), s.wallet, await now(s));
      if (await finish(s, posted.tx, `post season ${label}`)) {
        writeFile(name!, `season-${label}`, { ...file, entitled });
        console.log(`Posted; claims open ${date(posted.postedAt + season.datum.window)}`);
      }
      return true;
    }
    case "season-claim": {
      const labels = (pos[1] ?? fail("season-claim <account> <label[,label...]> <address>")).split(",");
      const claimant = pos[2] ?? fail("Provide a claimant address.");
      const loaded = await load(s, name!);
      const campaigns = await Promise.all(labels.map(async label => {
        const { file, season } = await seasonNamed(s, loaded, name!, label);
        return { label, file, season, book: await seasonBook(file.entitled, file.claimed) };
      }));
      const built = await buildSeasonClaims(s.builder, loaded, await stored(s, loaded), campaigns, claimant, s.wallet, await now(s));
      const key = `claims-${built.tx.txHash}`;
      const lines = built.receipts.map(receipt => ({
        ...receipt, label: campaigns.find(c => c.season.name === receipt.name)!.label,
      }));
      const record = { network: s.env.provider.kind === "yaci" ? "devnet" : s.env.network, claimant, hash: built.tx.txHash, lines };
      writeFile(name!, key, { ...record, confirmed: false });
      console.log("Check this transaction before retrying:", built.tx.txHash);
      for (const line of lines) console.log(`${line.label} · ${show(line.unit, line.paid)} · output #${line.outputIndex}`);
      if (await finish(s, built.tx, `claim from ${lines.length} campaign(s)`)) {
        writeFile(name!, key, { ...record, confirmed: true });
        for (const { label, season, file } of campaigns) {
          const claimed = [...built.nextBooks.get(season.name)!.claimed].map(([address, amount]) => ({ address, amount }));
          writeFile(name!, `season-${label}`, { ...file, claimed });
        }
      }
      return true;
    }
    case "season-topup": {
      const label = pos[1]!;
      const loaded = await load(s, name!);
      const { season } = await seasonNamed(s, loaded, name!, label);
      const [unit, q] = amount(pos[2] ?? fail("season-topup <account> <label> <amount>"));
      await finish(s, await buildSeasonTopUp(s.builder, loaded, await stored(s, loaded), season, { [unit]: q }, s.wallet), `top up ${label}`);
      return true;
    }
    case "season-close": {
      const label = pos[1]!;
      const loaded = await load(s, name!);
      const { season } = await seasonNamed(s, loaded, name!, label);
      await finish(s, await buildSeasonClose(s.builder, loaded, await stored(s, loaded), season, s.wallet, await now(s)), `close ${label}`);
      return true;
    }
    case "seasons": {
      const loaded = await load(s, name!);
      const onChain = await loadSeasons(s.provider, loaded);
      for (const x of onChain) {
        const d = x.datum;
        const held = x.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity;
        const pot = loaded.terms.record.revenue?.season === x.name ? "  (the revenue pot)" : "";
        console.log(`${x.name.slice(0, 16)}…  holds ₳${ada(held)}  posted ${date(d.postedAt)} + ${d.window / 60_000} min window  ends ${date(d.ends)}${pot}`);
      }
      return true;
    }

    // ------------------------------------------------------- revenue, points
    case "revenue-sweep": {
      const loaded = await load(s, name!);
      const share = loaded.terms.record.revenue ?? fail("This account takes no revenue share: set one with propose-terms (revenue)");
      const pot = (await loadSeasons(s.provider, loaded)).find((x) => x.name === share.season) ?? fail("The revenue pot's season is closed");
      const waiting = await loadRevenue(s.provider, loaded);
      if (waiting.length === 0) throw new Error(`Nothing waiting at the revenue door (${loaded.scripts.addresses.revenue})`);
      const sweep = await buildRevenueSweep(s.builder, loaded, await stored(s, loaded), waiting, pot, s.wallet);
      if (await finish(s, sweep.tx, `sweep ${waiting.length} payment(s)`)) console.log(`₳${ada(sweep.toPot)} to the holders' pot, the rest home`);
      return true;
    }
    case "points-buy": {
      const loaded = await load(s, name!);
      const [unit, q] = amount(pos[1] ?? fail("points-buy <account> <ada>"));
      const bought = await buildPurchase(s.builder, loaded, { [unit]: q }, flags.to ?? s.address, s.wallet);
      if (await finish(s, bought.tx, "purchase")) console.log(`${bought.points} points (${pointsUnit(loaded)})`);
      return true;
    }
    case "points-burn": {
      const loaded = await load(s, name!);
      await finish(s, await buildBurnPoints(s.builder, loaded, BigInt(pos[1] ?? fail("points-burn <account> <points>")), s.wallet), "burn points");
      return true;
    }
    default:
      return false;
  }
}

/** Every airdrop list kept for this account: `[file suffix, contents]`. */
function airdropFiles(name: string): [string, AirdropFile][] {
  return readdirSync("accounts")
    .filter((f) => f.startsWith(`${name}.airdrop-`) && f.endsWith(".json"))
    .map((f) => f.slice(name.length + 1, -5))
    .map((suffix) => [suffix, readFile<AirdropFile>(name, suffix)!]);
}

