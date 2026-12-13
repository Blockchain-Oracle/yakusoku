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
  membersOver?:string;
  requiredMembers?:number;
  overseersOver: string;
};

export type Draft = {
  /** A related Cardano action, never a claim on its withdrawal. */
  proposal?: string;
  /** Team payroll; Company (owners approve, cards for people); Community (a token's holders vote, set up from Govern); Blank. */
  template: "team" | "company" | "community" | "blank";
  tokenProject?: boolean;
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
  /** Fixed on creation. Treasury accounts abstain and return unused ada to Cardano. */
  treasuryFunded?: boolean;
  /** Token return address, also used for ada on ordinary accounts. */
  returnAddress: string;
  /** Ada the lead puts in at the end of the opening (whole ada). */
  openingAda: string;
  /** Take the network's dollar stablecoin as deposits too (ACC-22). */
  stable: boolean;
  /** The account's colour, an ACCOUNT_COLOURS id; none means Cardano blue. */
  color?: string;
};

export const STEPS = ["start", "name", "people", "payees", "limits", "rest", "review"] as const;
export type Step = (typeof STEPS)[number];

/** Each wizard step's title: the progress bar, the step heading and the Review's groups. */
export const STEP_TITLE: Record<Step, string> = {
  start: "Start",
  name: "Project details",
  people: "Approvals",
  payees: "Recipients",
  limits: "Limits",
  rest: "Funding",
  review: "Review",
};

const blankPerson = (): DraftPerson => ({ address: "", label: "" });

/**
 * The Team payroll template in the shape it promises: you and two more signers, 2 of 3 signing, an
 * overseer outside the team, and a cap every 30 days (with one for the stable token where there is one).
 */
export function emptyDraft(network: Network, lead: { address: string; label: string } | null): Draft {
  const stable = NETWORK[network].stable;
  return {
    template: "team",
    name: "",
    slug: "",
    purpose: "",
    endDate: "",
    signers: [...(lead ? [{ address: lead.address, label: lead.label }] : []), blankPerson(), blankPerson()],
    threshold: 2,
    overseers: [blankPerson()],
    overseerThreshold: 1,
    noticeDays: 2,
    payees: [],
    limits: [
      { unit: "lovelace", period: "month", cap: "5000", overseersOver: "3000" },
      ...(stable ? [{ unit: stable.unit, period: "month" as Period, cap: "2000", overseersOver: "" }] : []),
    ],
    treasuryFunded: false,
    returnAddress: lead?.address ?? "",
    openingAda: "20",
    stable: stable !== null,
  };
}

/**
 * Company: owners who approve (2 of 3), an outside overseer for large payments, a limit every 30 days,
 * and no fixed payee list yet: cards and people are added after opening, each change in public.
 */
export function companyDraft(network: Network, lead: { address: string; label: string } | null): Draft {
  return { ...emptyDraft(network, lead), template: "company", payees: [], limits: [{ unit: "lovelace", period: "month", cap: "20000", overseersOver: "5000" }] };
}

/**
 * Community: opened by its stewards (2 of 3) like a team account; Govern then launches the token, hands
 * it to its holders, opens the vote and switches the account to it, each step a change with notice.
 * The 10-minute notice keeps the setup walkable in one sitting; pick longer for a real project.
 */
export function communityDraft(network: Network, lead: { address: string; label: string } | null): Draft {
  return { ...emptyDraft(network, lead), template: "community", overseers: [], payees: [], limits: [], noticeDays: 10 / 1440 };
}

export function draftFor(template: Draft["template"], network: Network, lead: { address: string; label: string } | null): Draft {
  return template === "team" ? emptyDraft(network, lead) : template === "company" ? companyDraft(network, lead) : template === "community" ? communityDraft(network, lead) : blankDraft(network, lead);
}

/** Blank: you alone, signing alone, and nothing else until you add it. */
export function blankDraft(network: Network, lead: { address: string; label: string } | null): Draft {
  return { ...emptyDraft(network, lead), template: "blank", signers: lead ? [{ address: lead.address, label: lead.label }] : [blankPerson()], threshold: 1, overseers: [], payees: [], limits: [] };
}

/**
 * What an opening costs before it's built, from S01's measurement (the devnet runs mainnet's fees and
 * deposits): about ₳151 besides the opening deposit, about ₳127 of it back if the account closes. The
 * cost step shows the exact figures, read from the built transactions.
 */
export const OPENING_ESTIMATE = { lovelace: 151_000_000n, back: 127_000_000n };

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
    if (!clean(d.name)) p.name = "Give the project a name.";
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
    if (d.threshold < 1) p.threshold = "At least one signature.";
    else if (d.threshold > d.signers.length)
      p.threshold = `${d.threshold} signatures need ${d.threshold} signers and there ${d.signers.length === 1 ? "is 1" : `are ${d.signers.length}`}: add ${d.threshold - d.signers.length} more, or ask for fewer.`;
    const overseerKeys = new Set<string>();
    d.overseers.forEach((s, i) => {
      const e = addressProblem(s.address, network, { key: true });
      if (e) p[`overseers.${i}.address`] = s.address.trim() ? e : "Paste the overseer's wallet address, or remove this row: an overseer is optional.";
      else if (seen.has(keyOf(s.address))) p[`overseers.${i}.address`] = "An overseer can't also be a signer: they check the signers.";
      else if (d.payees.some(p=>keyOf(p.address)===keyOf(s.address))) p[`overseers.${i}.address`] = "An overseer must be independent of the recipients they supervise.";
      else if (overseerKeys.has(keyOf(s.address))) p[`overseers.${i}.address`] = "Already an overseer.";
      overseerKeys.add(keyOf(s.address));
      if (!clean(s.label)) p[`overseers.${i}.label`] = "A name people will recognise.";
    });
    if (d.overseers.length > 0 && (d.overseerThreshold < 1 || d.overseerThreshold > d.overseers.length))
      p.overseerThreshold = d.overseerThreshold < 1 ? "At least one overseer's signature." : `There ${d.overseers.length === 1 ? "is 1 overseer" : `are ${d.overseers.length} overseers`}: ask for ${d.overseers.length} or fewer.`;
  }
  if (want("payees")) {
    const seen = new Set<string>();
    d.payees.forEach((s, i) => {
      const e = addressProblem(s.address, network);
      if (e) p[`payees.${i}.address`] = e;
      else if (d.overseers.some(o=>keyOf(o.address)===keyOf(s.address))) p[`payees.${i}.address`] = "An overseer can’t be a recipient. Use another wallet.";
      else if (seen.has(keyOf(s.address))) p[`payees.${i}.address`] = "Already on the list.";
      seen.add(keyOf(s.address));
      if (!clean(s.label)) p[`payees.${i}.label`] = "A name people will recognise.";
      if (s.total.trim() && parseAmount(s.total, 6) === null) p[`payees.${i}.total`] = "An amount in ada, or leave it empty.";
    });
    if (d.template === "team" && d.payees.length === 0) p.payees = "Add who this account pays. You can add more later, after the notice.";
  }
  if (want("limits")) {
    if (!Number.isFinite(d.noticeDays) || d.noticeDays < 0 || d.noticeDays > 60) p.noticeDays = "From 0 to 60 days.";
    d.limits.forEach((l, i) => {
      const cap=parseAmount(l.cap,6), higher=parseAmount(l.membersOver??"",6);
      const oversight=parseAmount(l.overseersOver,6);
      if(l.membersOver?.trim()){
        const required=l.requiredMembers??d.threshold+1;
        if(d.template!=="company"||!Number.isSafeInteger(required)||required<=d.threshold||required>d.signers.length)
          p[`limits.${i}.membersOver`]="Choose a higher threshold within your current signer list.";
        else if(higher===null||higher<=0n||(cap!==null&&higher>=cap)) p[`limits.${i}.membersOver`]="Choose an amount above zero and below the cap.";
        else if(oversight!==null&&oversight<higher)p[`limits.${i}.overseersOver`]="Set this at or above the additional signer threshold.";
      }
      if(oversight!==null&&cap!==null&&oversight>=cap)p[`limits.${i}.overseersOver`]="The co-signature threshold must be below the cap.";
      if (l.cap.trim() && parseAmount(l.cap, 6) === null) p[`limits.${i}.cap`] = "An amount, or leave it empty for no cap.";
      if (l.overseersOver.trim() && parseAmount(l.overseersOver, 6) === null) p[`limits.${i}.overseersOver`] = "An amount, or leave it empty.";
      if (l.overseersOver.trim() && d.overseers.length === 0) p[`limits.${i}.overseersOver`] = "Add an overseer first (step 3).";
    });
  }
  if (want("rest")) {
    if (d.treasuryFunded !== undefined && typeof d.treasuryFunded !== "boolean") p.treasuryFunded = "Choose the source of funds again.";
    const e = addressProblem(d.returnAddress, network);
    if (e) p.returnAddress = e;
    const a = parseAmount(d.openingAda, 6);
    if (a === null || a < 2_000_000n) p.openingAda = "At least ₳ 2: the account's wallet needs a little ada to exist.";
  }
  return p;
}

export const hasProblems = (p: Problems) => Object.keys(p).length > 0;
