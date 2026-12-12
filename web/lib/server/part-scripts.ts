import "server-only";
import type { Loaded } from "yakusoku-off-chain";
import { shortAddress } from "../address";
import { day, listWords, money } from "../format";
import type { Network } from "../networks";
import type { ProjectRow } from "./accounts";
import { cardRefOf, cardRows } from "./cards";
import { daoRefOf, governOf } from "./govern";
import { offchain } from "./offchain";
import { schedulesOf } from "./vesting";

// The scripts of an account's parts (PROOF-01, S03): its cards, its vote and its token, each with
// what it does, for the Proof page's list and its in-browser check; and its schedules, each with the
// one shared script it runs on. Scripts every schedule or every card shares (the stream, the
// library's vesting, home, the card admin) stay in the account's own list, marked in use.

export type PartScript = { name: string; words: string; hash: string; code: string };
/** A part's own words above its scripts (a card: who holds it, what it may pay, how much, until when) and its address. */
export type PartGroup = { key: string; title: string; href: string; note: string | null; facts?: string[]; address?: string; scripts: PartScript[] };
export type ScheduleLine = { id: string; title: string; href: string; runsOn: { name: string; hash: string } };
export type Parts = { schedules: ScheduleLine[]; groups: PartGroup[]; sharedInUse: string[] };

const DAY = 86_400_000;
const periodWords = (ms: number) => (ms === DAY ? "a day" : ms === 7 * DAY ? "a week" : ms % DAY === 0 ? `every ${ms / DAY} days` : `every ${Math.round(ms / 60_000)} minutes`);
const s = (name: string, words: string, x: { hash: string; code: string }): PartScript => ({ name, words, hash: x.hash, code: x.code });

/** Every part's scripts, read from the account's records; nothing here touches the chain but the schedules. */
export async function partsOf(network: Network, row: ProjectRow, loaded: Loaded, people: { address: string; label: string }[] = []): Promise<Parts> {
  const named = (a: string) => people.find((p) => p.address === a)?.label ?? shortAddress(a);
  const base = `/${network}/${row.slug}`;
  const off = await offchain();
  const [sched, cards] = await Promise.all([schedulesOf(row).catch(() => null), cardRows(network, row.slug).catch(() => [])]);
  const shared = new Set<string>();

  const schedules: ScheduleLine[] = (sched?.found ?? []).map(({ view: v }) => {
    const runsOn = v.kind === "stream" ? loaded.scripts.scripts.stream : loaded.scripts.scripts.vesting;
    shared.add(v.kind === "stream" ? "stream" : "vesting");
    if (v.stoppable || v.recovery !== null) shared.add("home");
    return {
      id: v.id,
      title: `${v.kind === "stream" ? "Vesting the account can stop" : v.cliff !== null && v.cliff === v.end ? "Lock" : "Vesting"} · ${money(v.unit, v.total).text} to ${v.recipient.label}`,
      href: `${base}/vesting/${v.id}`,
      runsOn: { name: v.kind === "stream" ? "stream" : "vesting", hash: runsOn.hash },
    };
  });

  const groups: PartGroup[] = [];
  for (const c of cards.filter((c) => c.state !== "abandoned")) {
    const k = off.deriveCard(loaded.scripts, cardRefOf(c.ref));
    shared.add("allowanceAdmin");
    const t = k.ref.terms;
    groups.push({
      key: `card-${c.id}`,
      title: `Card ${c.number} · ${c.label}`,
      href: `${base}/cards/${c.id}`,
      note: c.state === "revoked" ? "Revoked: its rules are unregistered and its wallet is closed." : null,
      facts: [
        `Held by ${c.label}, ${shortAddress(c.holderAddress)}, who pays alone.`,
        `${t.payees ? `Pays only ${listWords(t.payees.map((a) => (c.ref as { names?: Record<string, string> }).names?.[a]?.trim() || named(a)), "and")}` : "Pays anyone"}, at most ${money("lovelace", t.cap.toString()).text} ${periodWords(t.interval)}${t.until === null ? ", with no end date" : `, until ${day(t.until, { year: true })}`}.`,
        "Any one of the account's signers can revoke it; everything in it comes home.",
      ],
      address: k.address,
      scripts: [
        s("card wallet", "the card's own wallet", k.wallet),
        s("card signers", "its holder, who signs alone", k.signers),
        s("card rules", `its end date${t.until === null ? " (none)" : ""} and freeze, answering to the account`, k.rules),
        s("card limit", `${money("lovelace", t.cap.toString()).text} ${periodWords(t.interval)}`, k.limit),
        ...(k.payees ? [s("card payees", t.payees!.length === 1 ? "pays only one address" : `pays only these ${t.payees!.length} addresses`, k.payees)] : []),
        s("card fee cap", "the fee limit", k.feeCap),
        s("card deposits", "takes in ada only", k.deposits),
      ],
    });
  }

  const g = governOf(row);
  if (g.token?.seed) {
    const token = off.deriveToken(loaded.scripts, g.token.seed);
    groups.push({
      key: "token",
      title: `The token · ${g.token.terms.name}`,
      href: `${base}/govern`,
      note: null,
      scripts: [s("token policy", "allows one mint, into the account", token.policy)],
    });
  }
  if (g.dao) {
    const d = off.deriveDao(loaded.scripts, daoRefOf(g.dao));
    groups.push({
      key: "vote",
      title: "The vote",
      href: `${base}/govern`,
      note: null,
      scripts: [
        s("dao settings", "the vote's terms: thresholds and timings", d.settings),
        s("dao stake", "locks a holder's tokens to vote", d.stake),
        s("dao proposal", "a proposal and its phases", d.proposal),
        s("dao vote", "one stake's vote", d.vote),
        s("dao reject", "closes a proposal that didn't pass", d.reject),
        s("proposal payload", "the exact payment a proposal asks for", d.payload),
        s("dao execute", "pays a passed proposal, and only that", d.execute),
      ],
    });
  }
  return { schedules, groups, sharedInUse: [...shared] };
}

/** A part's script by hash, for the in-browser check. */
export async function partScriptByHash(network: Network, row: ProjectRow, loaded: Loaded, hash: string) {
  const parts = await partsOf(network, row, loaded);
  for (const g of parts.groups) for (const x of g.scripts) if (x.hash === hash) return x;
  return null;
}
