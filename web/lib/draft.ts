// The create wizard's draft (ACC-01, ACC-03, ACC-04): what a person chooses, in their words and
// whole units. The same checks run in the browser as they type and on the server before building,
// so a step's problem shows beside the field that causes it and the server refuses the same thing.

import { addressProblem, decodeAddress } from "./address";
import { clean, parseAmount } from "./format";
import { NETWORK, RESERVED, type Network } from "./networks";

export type Period = "day" | "week" | "month";
export const PERIOD_MS: Record<Period, number> = { day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 };
export const PERIOD_WORD: Record<Period, string> = { day: "day", week: "week", month: "30 days" };

export type DraftPerson = { address: string; label: string };
export type DraftPayee = DraftPerson & { total: string };
export type DraftLimit = {
  unit: string;
  period: Period;
  /** Whole units; empty means no cap. */
  cap: string;
  /** Over this much in a period (whole units), the overseers must approve too; empty means never. */
  overseersOver: string;
};

export type Draft = {
  template: "team" | "blank";
  name: string;
  slug: string;
  /** One sentence for the public page: what this account is for. */
  purpose: string;
  /** ISO date (yyyy-mm-dd) or "". */
  endDate: string;
  signers: DraftPerson[];
  threshold: number;
  overseers: DraftPerson[];
  overseerThreshold: number;
  noticeDays: number;
  payees: DraftPayee[];
  limits: DraftLimit[];
  /** Where everything left goes when the account closes. */
  returnAddress: string;
  /** Ada the lead puts in at the end of the opening (whole ada). */
  openingAda: string;
  /** Take the network's dollar stablecoin as deposits too (ACC-22). */
  stable: boolean;
};

export const STEPS = ["start", "name", "people", "payees", "limits", "rest", "review"] as const;
export type Step = (typeof STEPS)[number];

export function emptyDraft(network: Network, lead: { address: string; label: string } | null): Draft {
  return {
    template: "team",
    name: "",
    slug: "",
    purpose: "",
    endDate: "",
    signers: lead ? [{ address: lead.address, label: lead.label }] : [],
    threshold: 2,
    overseers: [],
    overseerThreshold: 1,
    noticeDays: 2,
    payees: [],
    limits: [{ unit: "lovelace", period: "month", cap: "1000", overseersOver: "" }],
    returnAddress: lead?.address ?? "",
    openingAda: "20",
    stable: NETWORK[network].stable !== null,
  };
}

export const slugify = (name: string) =>
  clean(name)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

export type Problems = Partial<Record<string, string>>;

const keyOf = (address: string) => decodeAddress(address)?.paymentHash ?? address;

/** Every problem in the draft, by field ("signers.1.address", "threshold", …), for one wizard step or all. */
export function draftProblems(d: Draft, network: Network, step?: Step): Problems {
  const p: Problems = {};
  const want = (s: Step) => !step || step === s;
  if (want("name")) {
    if (!clean(d.name)) p.name = "Give the account a name.";
    if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(d.slug)) p.slug = "3 to 32 letters, digits or dashes.";
    else if (RESERVED.has(d.slug)) p.slug = `"${d.slug}" is a word the app uses. Pick another.`;
    if (d.endDate) {
      const t = Date.parse(`${d.endDate}T00:00:00Z`);
      if (Number.isNaN(t)) p.endDate = "That isn't a date.";
      else if (t < Date.now() + 86_400_000) p.endDate = "The end date has to be at least a day away.";
    }
  }
  if (want("people")) {
    if (d.signers.length === 0) p.signers = "Add at least one signer.";
    const seen = new Set<string>();
    d.signers.forEach((s, i) => {
      const e = addressProblem(s.address, network, { key: true });
      if (e) p[`signers.${i}.address`] = e;
      else if (seen.has(keyOf(s.address))) p[`signers.${i}.address`] = "This wallet is already a signer.";
      seen.add(keyOf(s.address));
      if (!clean(s.label)) p[`signers.${i}.label`] = "A name people will recognise.";
    });
    if (d.threshold < 1 || d.threshold > Math.max(1, d.signers.length)) p.threshold = `Between 1 and ${Math.max(1, d.signers.length)}.`;
    d.overseers.forEach((s, i) => {
      const e = addressProblem(s.address, network, { key: true });
      if (e) p[`overseers.${i}.address`] = e;
      else if (seen.has(keyOf(s.address))) p[`overseers.${i}.address`] = "An overseer can't also be a signer: they check the signers.";
      if (!clean(s.label)) p[`overseers.${i}.label`] = "A name people will recognise.";
    });
    if (d.overseers.length > 0 && (d.overseerThreshold < 1 || d.overseerThreshold > d.overseers.length))
      p.overseerThreshold = `Between 1 and ${d.overseers.length}.`;
  }
  if (want("payees")) {
    const seen = new Set<string>();
    d.payees.forEach((s, i) => {
      const e = addressProblem(s.address, network);
      if (e) p[`payees.${i}.address`] = e;
      else if (seen.has(s.address.trim())) p[`payees.${i}.address`] = "Already on the list.";
      seen.add(s.address.trim());
      if (!clean(s.label)) p[`payees.${i}.label`] = "A name people will recognise.";
      if (s.total.trim() && parseAmount(s.total, 6) === null) p[`payees.${i}.total`] = "An amount in ada, or leave it empty.";
    });
    if (d.template === "team" && d.payees.length === 0) p.payees = "Add who this account pays. You can add more later, after the notice.";
  }
  if (want("limits")) {
    if (!Number.isFinite(d.noticeDays) || d.noticeDays < 0 || d.noticeDays > 60) p.noticeDays = "From 0 to 60 days.";
    d.limits.forEach((l, i) => {
      if (l.cap.trim() && parseAmount(l.cap, 6) === null) p[`limits.${i}.cap`] = "An amount, or leave it empty for no cap.";
      if (l.overseersOver.trim() && parseAmount(l.overseersOver, 6) === null) p[`limits.${i}.overseersOver`] = "An amount, or leave it empty.";
      if (l.overseersOver.trim() && d.overseers.length === 0) p[`limits.${i}.overseersOver`] = "Add an overseer first (step 3).";
    });
  }
  if (want("rest")) {
    const e = addressProblem(d.returnAddress, network);
    if (e) p.returnAddress = e;
    const a = parseAmount(d.openingAda, 6);
    if (a === null || a < 2_000_000n) p.openingAda = "At least ₳ 2: the account's wallet needs a little ada to exist.";
  }
  return p;
}

export const hasProblems = (p: Problems) => Object.keys(p).length > 0;
