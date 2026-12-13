import { ArrowRight, Check, ChevronRight } from "lucide-react";
import Link from "next/link";
import { NETWORK, type Network } from "@/lib/networks";
import { draftFor, STEP_TITLE, STEPS, type Draft, type Step } from "@/lib/draft";
import { Art } from "../art";

/** What a project can do besides hold money; a kind turns some on from the start. */
export const FEATURES = ["Payroll", "Token", "Governance", "Rewards"] as const;
type Feature = (typeof FEATURES)[number];

type Kind = {
  id: "team" | "treasury" | "company" | "community" | "token" | "blank";
  label: string;
  art: string;
  blurb: string;
  note: string;
  /** Who approves money leaving, as the preset sets it up. */
  decides: string;
  on: readonly Feature[];
  /** What the person does right after the project opens, and where (a path under the project). */
  next: string;
  nextPath: "" | "payroll" | "launch" | "govern";
  cta: string;
  /** Steps this kind doesn't need decided up front: pre-filled, skipped, still shown in Review. */
  defaults: readonly Step[];
};

/**
 * The six kinds. Each preset (newDraft below) opens you as the only signer, 1 of 1, with no overseer;
 * the kinds differ in template, payee rules, limits, notice, the treasury return and what comes next.
 */
export const KINDS: readonly Kind[] = [
  {
    id: "team",
    label: "Team payroll",
    art: "payroll",
    blurb: "Pay a regular group of contributors.",
    note: "Name who signs and who gets paid. The spending limit and funding start from defaults you can change.",
    decides: "You and the signers you name approve each payment, only to people on the list.",
    on: ["Payroll"],
    next: "Add your team and their pay",
    nextPath: "payroll",
    cta: "Add your team",
    defaults: ["limits", "rest"],
  },
  {
    id: "treasury",
    label: "Treasury-funded team",
    art: "safe",
    blurb: "Run a grant funded by Cardano.",
    note: "Record who can receive the grant. Unused ada goes back to Cardano when the treasury closes. Opening alone does not award funding.",
    decides: "You and the signers you name approve payments to the grant's recipients. Its stake abstains in Cardano votes.",
    on: ["Payroll"],
    next: "Record the grant and who can be paid; unused ada returns to Cardano's treasury",
    nextPath: "",
    cta: "Go to the project",
    defaults: ["limits"],
  },
  {
    id: "company",
    label: "Company",
    art: "wallet",
    blurb: "Set up payments, cards and oversight.",
    note: "Choose the owners and the spending limit. Above an amount you set, more owners must sign. Issue spending cards after opening.",
    decides: "Owners approve payments; large ones can need more owners.",
    on: ["Payroll"],
    next: "Set spending limits and cards for staff",
    nextPath: "",
    cta: "Go to the project",
    defaults: ["payees", "rest"],
  },
  {
    id: "community",
    label: "Community DAO",
    art: "vote",
    blurb: "Start with stewards, then hand over to a vote.",
    note: "The founding stewards control the treasury until you set up governance and hand control to the token's holders.",
    decides: "You and the stewards you name, until the holders' vote takes over.",
    on: ["Governance", "Token"],
    next: "Set up the vote and hand control to holders",
    nextPath: "govern",
    cta: "Set up the vote",
    defaults: ["payees", "limits", "rest"],
  },
  {
    id: "token",
    label: "Token project",
    art: "launch",
    blurb: "Start on your own and launch a token.",
    note: "Open the project with you as the only signer, then go straight to the token launch. No DAO or second founder needed.",
    decides: "You alone sign. Co-signers can join later, after a public notice.",
    on: ["Token"],
    next: "Launch your token: supply, who gets it, unlocks",
    nextPath: "launch",
    cta: "Launch your token",
    defaults: ["people", "payees", "limits", "rest"],
  },
  {
    id: "blank",
    label: "Own rules",
    art: "proof",
    blurb: "Choose who signs and how funds can leave.",
    note: "Start with your wallet. Set your own recipients, approval threshold and spending limits.",
    decides: "You choose who signs and how many must approve.",
    on: [],
    next: "Choose everything yourself",
    nextPath: "",
    cta: "Go to the project",
    defaults: [],
  },
];

export type StartChoice = Kind["id"];
export const kindOf = (id: StartChoice): Kind => KINDS.find((k) => k.id === id) ?? KINDS[0]!;

export function selected(d: Draft): StartChoice {
  return d.treasuryFunded && d.template === "team" ? "treasury" : d.tokenProject ? "token" : d.template;
}
export function newDraft(choice: StartChoice, network: Network, lead: { address: string; label: string }) {
  const base = draftFor(choice === "treasury" ? "team" : choice === "token" ? "blank" : choice, network, lead);
  return {
    ...base,
    treasuryFunded: choice === "treasury",
    tokenProject: choice === "token",
    // Issuing the token changes the rules (the treasury starts accepting it), so a token project
    // keeps the Community kind's 10-minute notice: the launch fits in one sitting. Longer stays a
    // choice in Limits (it's fixed once the project opens), and the token page shows holders the
    // notice the project runs on.
    ...(choice === "token" ? { noticeDays: 10 / 1440 } : {}),
    signers: [lead],
    threshold: 1,
    overseers: [],
    color: "cobalt",
    limits: base.limits.map((l) => ({ ...l, overseersOver: "" })),
  };
}

/** Whether a step still holds what the kind's preset put there (a signer's name aside). */
export function sameAsPreset(d: Draft, preset: Draft, step: Step): boolean {
  const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const who = (l: { address: string }[]) => l.map((x) => x.address);
  if (step === "people")
    return eq(who(d.signers), who(preset.signers)) && d.threshold === preset.threshold && eq(who(d.overseers), who(preset.overseers));
  if (step === "payees") return eq(d.payees, preset.payees);
  if (step === "limits") return eq(d.limits, preset.limits) && d.noticeDays === preset.noticeDays;
  if (step === "rest")
    return (
      !!d.treasuryFunded === !!preset.treasuryFunded &&
      d.returnAddress === preset.returnAddress &&
      d.openingAda === preset.openingAda &&
      d.stable === preset.stable
    );
  return false;
}

const list = (words: string[]) => words.join(", ").replace(/, ([^,]*)$/, " and $1");

export function Start({
  network,
  value,
  choose,
  onContinue,
  existing = false,
}: {
  network: Network;
  value: StartChoice;
  choose: (c: StartChoice) => void;
  onContinue?: () => void;
  existing?: boolean;
}) {
  const kind = kindOf(value);
  const asked = STEPS.filter((s) => s !== "start" && s !== "review" && !kind.defaults.includes(s));
  return (
    <>
      <div className="start-title">
        <div className="desk-row">
          <h1>Start a project</h1>
          <Link className="back-link" href={"/" + network + "/explore"}>
            Find an existing project <ArrowRight size={16} />
          </Link>
        </div>
        <p className="start-lede">
          A project is your team on Yakusoku. Its treasury is the shared account your rules protect: payroll, the token, votes and rewards
          all pay from it.
        </p>
      </div>
      <div className="desk-pair choose-account">
        <section className="panel" aria-label="Kind of project">
          {KINDS.map((k) => (
            <button key={k.id} aria-pressed={k.id === value} onClick={() => choose(k.id)}>
              <Art name={k.art} />
              <span>
                {k.label}
                <small>{k.blurb}</small>
              </span>
              {k.id === value ? <Check size={18} /> : <ChevronRight size={16} />}
            </button>
          ))}
        </section>
        <section className="panel start-preview">
          <div className="open-hero">
            <div>
              <span className="network-tag">{NETWORK[network].label}</span>
              <h2>{kind.label}</h2>
            </div>
            <Art name={kind.art} />
          </div>
          <div aria-live="polite">
            <p>{kind.note}</p>
            {kind.id === "treasury" && network !== "devnet" && (
              <Link className="back-link mt-2" href={"/" + network + "/explore/governance"}>
                Browse Cardano proposals <ArrowRight size={14} />
              </Link>
            )}
            <div className="kind-after">
              <small>Right after it opens</small>
              <strong>{kind.next}</strong>
            </div>
            <dl>
              <div>
                <dt>Who decides</dt>
                <dd>{kind.decides}</dd>
              </div>
              <div>
                <dt>Turned on</dt>
                <dd>
                  <ul className="kind-on" aria-label="Turned on from the start">
                    {FEATURES.map((f) => {
                      const on = kind.on.includes(f);
                      return (
                        <li key={f} data-on={on || undefined}>
                          {on && <Check size={13} aria-hidden />}
                          {f}
                          {!on && <span className="sr-only"> (add later)</span>}
                        </li>
                      );
                    })}
                  </ul>
                  <small>{kind.on.length ? "The rest can be added after it opens." : "Add any of them after it opens."}</small>
                </dd>
              </div>
              <div>
                <dt>You set now</dt>
                <dd>{list(asked.map((s) => STEP_TITLE[s]))}</dd>
              </div>
              {kind.defaults.length > 0 && (
                <div>
                  <dt>Using the default</dt>
                  <dd>
                    {list(kind.defaults.map((s) => STEP_TITLE[s]))}
                    <small>Change any of them before you sign.</small>
                  </dd>
                </div>
              )}
              <div>
                <dt>First signer</dt>
                <dd>Your wallet</dd>
              </div>
              <div>
                <dt>Opening</dt>
                <dd>{kind.id === "treasury" ? 7 : 6} transactions</dd>
              </div>
            </dl>
            {existing && (
              <small>Changing the kind keeps your people, dates and custom limits. Review the funding source before signing.</small>
            )}
            {onContinue ? (
              <button className="pill primary" onClick={onContinue}>
                Set the treasury rules <ArrowRight size={16} />
              </button>
            ) : (
              <Link className="pill primary" href={"/" + network + "/new?start=" + kind.id}>
                Set the treasury rules <ArrowRight size={16} />
              </Link>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
