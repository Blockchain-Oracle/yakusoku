import { ArrowRight, Check, ChevronRight } from "lucide-react";
import Link from "next/link";
import { NETWORK, type Network } from "@/lib/networks";
import { draftFor, type Draft } from "@/lib/draft";
import { Art } from "../art";

const choices = [
  [
    "team",
    "Team payroll",
    "payroll",
    "Pay a regular group of contributors.",
    "Named recipients",
    "Add the people you pay and a spending limit for each period. You can invite more signers before opening.",
  ],
  [
    "treasury",
    "Treasury-funded team",
    "safe",
    "Run a grant funded by Cardano.",
    "Treasury return",
    "Record who can receive the grant. Unused ada goes back to Cardano when the account closes. Opening alone does not award funding.",
  ],
  [
    "company",
    "Company",
    "wallet",
    "Set up payments, cards and oversight.",
    "Owner approvals",
    "Choose owners and limits. Add independent oversight for large payments. Issue spending cards after opening.",
  ],
  [
    "community",
    "Community DAO",
    "vote",
    "Start with stewards, then hand over to a vote.",
    "Stewards first",
    "The founding signers control the account until you set up governance and transfer authority to holders.",
  ],
  [
    "token",
    "Token project",
    "launch",
    "Start independently with your own wallet.",
    "Founder-led",
    "Open a project account as the only signer. Continue to token creation afterwards. No DAO or second founder required.",
  ],
  [
    "blank",
    "Own rules",
    "proof",
    "Choose who signs and how funds can leave.",
    "Custom approvals",
    "Start with your wallet. Set your own recipients, approval threshold and spending limits.",
  ],
] as const;
export type StartChoice = (typeof choices)[number][0];
export function selected(d: Draft): StartChoice {
  return d.treasuryFunded && d.template === "team" ? "treasury" : d.tokenProject ? "token" : d.template;
}
export function newDraft(choice: StartChoice, network: Network, lead: { address: string; label: string }) {
  const base = draftFor(choice === "treasury" ? "team" : choice === "token" ? "blank" : choice, network, lead);
  return {
    ...base,
    treasuryFunded: choice === "treasury",
    tokenProject: choice === "token",
    signers: [lead],
    threshold: 1,
    overseers: [],
    color: "ember",
    limits: base.limits.map((l) => ({ ...l, overseersOver: "" })),
  };
}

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
  const [key, title, art, , rule, note] = choices.find(([id]) => id === value) ?? choices[0];
  return (
    <>
      <div className="desk-row start-title">
        <h1>Start an account</h1>
        <Link className="back-link" href={"/" + network + "/explore"}>
          Find an existing project <ArrowRight size={16} />
        </Link>
      </div>
      <div className="desk-pair choose-account">
        <section className="panel" aria-label="Account type">
          {choices.map(([id, label, image, blurb]) => (
            <button key={id} aria-pressed={id === value} onClick={() => choose(id)}>
              <Art name={image} />
              <span>
                {label}
                <small>{blurb}</small>
              </span>
              {id === value ? <Check size={18} /> : <ChevronRight size={16} />}
            </button>
          ))}
        </section>
        <section className="panel start-preview">
          <div className="open-hero">
            <div>
              <span className="network-tag">{NETWORK[network].label}</span>
              <h2>{title}</h2>
            </div>
            <Art name={art} />
          </div>
          <div aria-live="polite">
            <p>{note}</p>
            {key==="treasury" && network!=="devnet" && <Link className="back-link mt-2" href={"/"+network+"/explore/governance"}>Browse Cardano proposals <ArrowRight size={14}/></Link>}
            <dl>
              <div>
                <dt>Decision model</dt>
                <dd>{rule}</dd>
              </div>
              <div>
                <dt>First signer</dt>
                <dd>Your wallet</dd>
              </div>
              <div>
                <dt>Opening</dt>
                <dd>{key === "treasury" ? 7 : 6} transactions</dd>
              </div>
            </dl>
            {existing && (
              <small>Changing the type keeps your people, dates and custom limits. Review the funding source before signing.</small>
            )}
            {onContinue ? (
              <button className="pill primary" onClick={onContinue}>
                Set account rules <ArrowRight size={16} />
              </button>
            ) : (
              <Link className="pill primary" href={"/" + network + "/new?start=" + key}>
                Set account rules <ArrowRight size={16} />
              </Link>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
