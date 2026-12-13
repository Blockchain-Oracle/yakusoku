// What an item is called, by kind: the Pay queue, the sign route, the bell and Needs you all say it
// the same way. A payment stays "Payment 4"; the others name what they do.

import { exactMoment, moneyShort } from "./format";

export type ItemKind = "pause" | "resume" | "grant" | "release" | "recovery" | "membership" | "campaign" | "payment" | "vesting" | "stop" | "change" | "apply" | "card-wallet" | "card-fund" | "launch" | "pool" | "execute";

const NOUN: Record<ItemKind, string> = {
  pause: "Pause payments", resume: "Resume payments",
  grant: "Milestone grant", release: "Tranche release", recovery: "Grant return",
  payment: "Payment",
  campaign: "Campaign",
  membership: "Membership",
  vesting: "Vesting",
  stop: "Stop",
  change: "Rule proposal",
  apply: "Apply",
  "card-wallet": "Card wallet",
  "card-fund": "Funding",
  launch: "Mint",
  pool: "Pool",
  execute: "Voted payment",
};

const ruleTitles = new Map<string, string>([
  ["operating-mode", "Account type"], ["spending-limit", "Spending limit"],
  ["signers", "Signer update"], ["minswap", "Pool approval"], ["recipients", "Recipient approval"],
  ["membership", "Membership funding"], ["card", "Card approval"],
  ["govern-token", "Token approval"], ["govern-switch", "Voting authority"],
]);
export function itemTitle(kind: string, number: number, detail?: unknown) {
  if (kind === "change" || kind === "apply") {
    const key = (detail as {purpose?: {kind?: string}} | undefined)?.purpose?.kind;
    const title = ruleTitles.get(key ?? "");
    if (title) return (kind === "apply" ? "Apply " + title.toLowerCase() : title) + " · " + number;
  }
  // A card's items go by the card's own number: "Card 3's wallet", "Funding 7 · card 3".
  const card = (detail as { cardNumber?: number } | null | undefined)?.cardNumber;
  if (kind === "card-wallet" && card !== undefined) return `Card ${card}'s wallet`;
  if (kind === "card-fund" && card !== undefined) return `Funding ${number} · card ${card}`;
  return `${NOUN[kind as ItemKind] ?? "Item"} ${number}`;
}

/** Money set aside in the account's own scripts, by kind: Overview's money card and Proof say it the same way. */
export const SET_ASIDE: Record<string, string> = {
  streams: "Vesting the account can stop",
  vesting: "Vesting and locks",
  milestones: "Milestone grants",
  airdrops: "Airdrops",
  seasons: "Campaign seasons",
};

/** A lock is a vesting one second long that ends on its date: everything at once, for certain. */
export function isLock(detail: Record<string, unknown> | null | undefined) {
  return !!detail && Number(detail.end) - Number(detail.start) <= 1_000;
}

/** How an item's outputs read: "Pay ₳ 25 to Abena", "Vest ₳ 300 to Kojo", "Lock ₳ 300 for Kojo". */
export function payoutVerb(kind: string | undefined, detail?: Record<string, unknown> | null): { verb: string; to: string } {
  if(kind==="pool")return {verb:"Fund",to:"for"};
  if(kind==="grant")return {verb:"Set aside",to:"for"};
  if (kind === "vesting") return isLock(detail) ? { verb: "Lock", to: "for" } : { verb: "Vest", to: "to" };
  return kind === "card-fund" ? { verb: "Move", to: "to" } : { verb: "Pay", to: "to" };
}

/** A vesting item in words, "Vest ₳ 300 to Kojo" or "Lock ₳ 50 for Kojo", from its detail; null for any other item. */
export function vestingWords(kind: string | undefined, detail: unknown): string | null {
  const d = (detail ?? {}) as { label?: string; amount?: string; unit?: string };
  if (kind !== "vesting" || !d.label || !d.amount) return null;
  const v = payoutVerb(kind, d as Record<string, unknown>);
  return `${v.verb} ${moneyShort(d.unit ?? "lovelace", d.amount).text} ${v.to} ${d.label}`;
}

/** Whether an item moves money out of the account (its read-back leads with who gets what). */
export function movesMoney(kind: string) {
  return kind === "grant" || kind === "campaign" || kind === "payment" || kind === "vesting" || kind === "card-fund" || kind === "execute" || kind === "stop";
}

/** The one line above the read-back: what signing this does, in words. */
export function itemLine(kind: string, reason: string, detail: Record<string, unknown>) {
  switch (kind) {
    case "pause": return "Pause outgoing payments. Deposits and active schedules continue.";
    case "resume": return "Resume outgoing payments under the existing limits.";
    case "grant": return "Fund the grant. Named reviewers or the arbiter can release each tranche before the deadline.";
    case "release": return detail.ruling ? "The arbiter releases this tranche against the submitted evidence." : "The selected reviewers release this tranche against the submitted evidence.";
    case "recovery": return "Return the remaining tranches and reserve to the account.";
    case "change":
      return `${reason}. The account’s notice period must pass before this takes effect.`;
    case "apply":
      return `Puts a change in force now that its notice has passed: ${String(detail.what ?? reason)}.`;
    case "card-wallet":
      return `${reason}. The card is its own small wallet; its holder spends alone, within its limit, and any one signer can revoke it.`;
    case "card-fund":
      return `${reason}: ada moves from the account into the card's wallet, where its limit applies.`;
    case "campaign":
      return `${reason}. The published list opens for claims after its review window.`;
    case "launch":
      return `${reason}. It can happen once, into the account, and never again: no one can mint more.`;
    case "vesting":
      return `${reason}. Once sent, the schedule is on chain and its recipient claims as it unlocks. ${detail.stoppable ? "The account can stop it." : "Nobody can stop it, not even the signers."}`;
    case "stop":
      return typeof detail.until === "number"
        ? `${reason}. Earnings are covered through ${exactMoment(detail.until)}, even if everyone signs earlier. The account gets the rest.`
        : `${reason}. The recipient gets what has vested; the rest comes home.`;
    case "execute":
      return `${reason}. The holders voted for exactly this; the chain refuses anything else.`;
    default:
      return reason;
  }
}

/** The headline once an item is on chain, from what it did: a payment was paid, a change only waits its notice. */
export function landedHeadline(kind: string, account: string) {
  switch (kind) {
    case "pause": return "Payments paused"; case "resume": return "Payments resumed";
    case "grant": return "Milestone grant funded"; case "release": return "Tranche released"; case "recovery": return "Grant balance returned";
    case "vesting":
      return `${account} locked this schedule.`;
    case "stop":
      return "The schedule is stopped.";
    case "change":
      return "The change is on chain. It waits its notice.";
    case "apply":
      return "The change is in force.";
    case "card-wallet":
      return "The card's wallet is on chain.";
    case "card-fund":
      return `${account} funded the card.`;
    case "campaign":
      return `Campaign funded by ${account}`;
    case "membership":
      return "Membership transaction confirmed";
    case "launch":
      return "The token is minted, once.";
    default:
      return `${account} paid this.`;
  }
}

/** The one word for when it landed, "Paid 1 hour ago", by what it did: a change paid nobody. */
export function landedVerb(kind: string | undefined) {
  switch (kind) {
    case "pause": return "Paused"; case "resume": return "Resumed";
    case "grant": return "Funded"; case "release": return "Released"; case "recovery": return "Returned";
    case "vesting":
      return "Locked";
    case "stop":
      return "Stopped";
    case "membership":
      return "Confirmed";
    case "change":
    case "card-wallet":
      return "Landed";
    case "apply":
      return "Applied";
    case "card-fund":
      return "Funded";
    case "campaign":
      return "Funded";
    case "pool": return "Funded";
    case "launch":
      return "Minted";
    case "execute":
      return "Carried out";
    default:
      return "Paid";
  }
}

/** A card in a sentence, "card 2 (Kojo, field sales)", and as a label, "Card 2 · Kojo, field sales": a holder's name never takes a possessive. */
export function cardWords(c: { number: number; label: string; purpose?: string | null }) {
  const who = c.purpose ? `${c.label}, ${c.purpose}` : c.label;
  return { inline: `card ${c.number} (${who})`, label: `Card ${c.number} · ${who}` };
}
