// An account's rules in words (ACC-03, PROOF-01): the same sentences on the overview, the proof
// page and the review before a payment, each tied to the script that enforces it. Written from the
// account as the chain holds it (AccountView), never from the draft it was opened with.

import type { AccountView } from "./server/accounts";
import { day, duration, money, moneyShort } from "./format";

export type Rule = {
  id: string;
  text: string;
  /** Where it stands now, in a few words ("₳ 1,200 used, resets in 12 days (1 Jan)"). */
  now?: string;
  /** The script that refuses anything outside it (spec/account.md, transaction table). */
  script: "accountRules" | "allowList" | "feeCap" | "depositList" | "applyNoClose" | "teamAuth";
  kind: "payees" | "cap" | "tier" | "total" | "signers" | "overseers" | "notice" | "end" | "deposits" | "fee";
};

const PERIOD = (ms: number) => (ms === 86_400_000 ? "day" : ms === 7 * 86_400_000 ? "week" : ms === 30 * 86_400_000 ? "30 days" : duration(ms));
const WITHIN = (ms: number) => (ms === 86_400_000 ? "in a day" : ms === 7 * 86_400_000 ? "in a week" : `within ${PERIOD(ms)}`);

const list = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function rulesOf(v: AccountView, now = Date.now()): Rule[] {
  const out: Rule[] = [];
  out.push(
    v.mode === "community"
      ? { id: "payees", kind: "payees", script: "allowList", text: "Pays only what the holders' vote passes, exactly as it was proposed." }
      : v.payees.length
      ? { id: "payees", kind: "payees", script: "allowList", text: `Pays only ${v.payees.length === 1 ? "one payee" : `these ${v.payees.length} payees`}: ${list(v.payees.map((p) => p.label))}.` }
      : { id: "payees", kind: "payees", script: "allowList", text: "Pays nobody yet: payees are added by a change, after the notice." },
  );
  if(v.contracts?.length&&v.mode!=="community"){
    out[0]!.text="Approved recipients include "+list([...v.payees.map(p=>p.label),...v.contracts.map(c=>c.label)])+".";
  }
  for (const l of v.limits) {
    if (l.cap !== null) {
      const left = BigInt(l.cap) - BigInt(l.spent);
      out.push({
        id: `cap-${l.unit}`,
        kind: "cap",
        script: "accountRules",
        text: `At most ${money(l.unit, l.cap).text} every ${PERIOD(l.interval)}.`,
        now: `${moneyShort(l.unit, l.spent).text} used${l.unit === "lovelace" ? " (fees included)" : ""}, ${moneyShort(l.unit, left > 0n ? left : 0n).text} left · resets ${l.resetsAt > now ? `in ${duration(l.resetsAt - now)} (${day(l.resetsAt).replace(/ /g, "\u00a0")})` : "now"}`,
      });
    }
    if(l.tiers.length) {
      const tiers=[...l.tiers].sort((a,b)=>Number(BigInt(a.over)-BigInt(b.over)));
      const first=tiers[0]!;
      const conditions=tiers.map(t=>t.needs==="overseers"
        ? "the overseers co-sign above "+money(l.unit,t.over).text
        : t.needs+" of "+v.members.length+" sign above "+money(l.unit,t.over).text);
      const start=first.needs==="overseers"?"":"up to "+money(l.unit,first.over).text+", "+v.threshold+" of "+v.members.length+" sign, then ";
      out.push({id:"tier-"+l.unit+"-"+first.over,kind:"tier",script:"accountRules",text:"Every "+PERIOD(l.interval)+", "+start+conditions.join(" and ")+"."});
    }
  }
  for (const p of v.payees)
    for (const t of p.totals)
      out.push({
        id: `total-${p.key}-${t.unit}`,
        kind: "total",
        script: "accountRules",
        text: `${p.label} is paid at most ${money(t.unit, t.total).text} in all.`,
        // The chain counts every send toward the total, a schedule's reserve too; what comes back doesn't count down.
        now: `${moneyShort(t.unit, t.paid).text} of ${moneyShort(t.unit, t.total).text} counted so far`,
      });
  out.push({
    id: "signers",
    kind: "signers",
    script: "accountRules",
    text:
      v.mode === "community"
        ? `${v.threshold} of ${v.members.length} stewards sign to carry out each passed vote: ${list(v.members.map((m) => m.label))}.`
        : `${v.threshold} of ${v.members.length} sign every payment: ${list(v.members.map((m) => m.label))}.`,
  });
  if (v.overseers.length)
    out.push({
      id: "overseers",
      kind: "overseers",
      script: "applyNoClose",
      text: `${list(v.overseers.map((m) => m.label))} ${v.overseers.length === 1 ? "oversees" : "oversee"}: can pause the account and must approve any change.`,
    });
  out.push({
    id: "notice",
    kind: "notice",
    script: "applyNoClose",
    text: `A change to ${v.mode === "community" ? "the stewards or the rules" : "signers, payees or limits"} waits ${v.noticeMs < 86_400_000 ? `${Math.round(v.noticeMs / 60_000)} minutes` : duration(v.noticeMs)}, in public.`,
    now: v.pending.applyAfter ? `A change can apply ${v.pending.applyAfter > now ? `in ${duration(v.pending.applyAfter - now)}` : "now"}` : undefined,
  });
  const end = v.endDate ? `Ends on ${day(v.endDate, { year: true })}. After that anyone can close the account.` : "No end date.";
  const closing = v.treasuryFunded
    ? "This account abstains in Cardano governance. At closure, unused ada returns to Cardano’s treasury. Tokens and their minimum ada go to the return address."
    : "At closure, everything left goes to the return address.";
  out.push({ id: "end", kind: "end", script: "accountRules", text: `${end} ${closing}` });
  out.push({
    id: "deposits",
    kind: "deposits",
    script: "depositList",
    text: v.deposits.length ? "Takes ada and the listed tokens. Anything else is refused." : "Takes ada only. Any other token is refused.",
  });
  out.push({ id: "fee", kind: "fee", script: "feeCap", text: `A payment's network fee is at most ${money("lovelace", v.maxFee).text}.` });
  return out;
}

/** The overview's one-line promise under the name: who it pays and how much. */
export function headline(v: AccountView): { sentence: string; consequence: string } {
  const cap = v.limits.find((l) => l.unit === "lovelace" && l.cap !== null) ?? v.limits.find((l) => l.cap !== null);
  const who = v.mode === "community" ? "Pays only what the holders' vote passes" : v.payees.length ? `Pays only ${v.payees.length === 1 ? "one payee" : `${v.payees.length} payees`}` : "Pays nobody yet";
  const much = cap ? `, at most ${money(cap.unit, cap.cap!).text} every ${PERIOD(cap.interval)}` : "";
  return {
    sentence: `${who}${much}.`,
    consequence: `${v.threshold} of ${v.members.length} ${v.mode === "community" ? "stewards carry out each passed vote" : "sign each payment"}${v.overseers.length ? `; ${list(v.overseers.map((o) => o.label))} ${v.overseers.length === 1 ? "watches" : "watch"}` : ""}.`,
  };
}

/** What a payment of the account's most keeps back in ada, as its deposit: the sheet's Max and a refusal's fix keep the same. */
export const KEEP_LOVELACE = 5_000_000n;

const TITLES: Record<string, string> = {
  "not enough": "Not enough in the account",
  "over the period's cap": "Over this period's limit",
  "not a payee": "Not one of the payees",
  "needs a higher approval tier": "The overseers must sign this too",
  "over a payee's total": "Over what they can be paid in all",
  "the account is paused": "The account is paused",
  "after the end date": "The account has ended",
  "not enough signers": "Not enough signers",
  "one period per payment": "It spans two periods",
  "nothing to pay": "Nothing to pay",
  "not an address": "Not a Cardano address",
  closed: "The account is closed",
};

/** A refusal's rule label as a heading a person reads ("Over this period's limit"). */
export const refusalTitle = (label: string) => TITLES[label] ?? label.charAt(0).toUpperCase() + label.slice(1);
