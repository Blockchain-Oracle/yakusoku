import { PublicProof } from "./public-proof";
import { CheckEvidence } from "../pay/payment-evidence";
import type { GrantPlan } from "@/lib/business";
import type { PaymentView } from "@/lib/server/payments";
import type { AccountView } from "@/lib/server/accounts";
import { exactMoment, money } from "@/lib/format";
import { readTx } from "@/lib/tx-read";

export function GrantReview({ plan, p, view, viewer }: { viewer?: string; plan: GrantPlan; p: PaymentView; view: AccountView }) {
  const landed = p.state === "confirmed";
  const canRead =
    viewer &&
    [...plan.reviewers, plan.arbiter, plan.owner, ...view.members.map((m) => m.key), ...view.overseers.map((m) => m.key)].includes(viewer);
  const base = "/" + view.network + "/" + view.slug;
  const make = p.kind === "grant",
    release = p.kind === "release";
  const index = Number(p.detail.index ?? 0);
  const labels = (key: string) =>
    [...view.payees, ...view.members, ...view.overseers].find((m) => m.key === key)?.label ?? key.slice(0, 12);
  const tranches = make ? plan.tranches : release ? [plan.tranches[index]] : plan.tranches.slice(index);
  const total = tranches.reduce((n, t) => n + BigInt(t.amount), 0n);
  const file = make ? plan.contract : p.detail.evidence;
  const tx = readTx(p.tx);
  const out = release ? tx.outputs[0] : null;
  const topUp = out ? out.value.lovelace - (plan.unit === "lovelace" ? total : 0n) : 0n;
  return (
    <section className="ledger-box work-paper grant-review">
      {landed && (
        <small>
          {make ? "Funded" : release ? "Released" : "Returned to " + view.name} · {p.confirmedAt && exactMoment(Date.parse(p.confirmedAt))}
        </small>
      )}
      <h2>{plan.title}</h2>
      <div className="work-total">
        <small>
          {make
            ? "Grant for " + plan.label
            : release
              ? "Release to " + plan.label
              : landed
                ? "Returned grant balance"
                : "Return to " + view.name}
        </small>
        <strong>{money(plan.unit, total, plan.token).text}</strong>
        <span>
          {release ? (tranches[0].start ? "Vesting" : "Immediate payment") : "Plus " + money("lovelace", plan.reserve).text + " reserve"}
        </span>
      </div>
      <dl>
        <div>
          <dt>Vendor</dt>
          <dd>{plan.address}</dd>
        </div>
        {tranches.map((t, i) => (
          <div key={i}>
            <dt>
              {i + index + 1} · {t.title}
            </dt>
            <dd>
              {money(plan.unit, t.amount, plan.token).text}
              <br />
              {t.start ? "Vesting " + exactMoment(t.start) + " – " + exactMoment(t.end!) : "Immediate"}
            </dd>
          </div>
        ))}
        <div>
          <dt>Reviewers</dt>
          <dd>
            {plan.needed} of {plan.reviewers.length} · {plan.reviewers.map(labels).join(", ")}
          </dd>
        </div>
        <div>
          <dt>Arbiter</dt>
          <dd>{plan.arbiter ? labels(plan.arbiter) : "None"}</dd>
        </div>
        <div>
          <dt>Grant deadline</dt>
          <dd>{exactMoment(plan.deadline)}</dd>
        </div>
        <div>
          <dt>{landed ? "Signed by" : "Signing now"}</dt>
          <dd>{(landed ? p.signed : p.signers).map(labels).join(", ")}</dd>
        </div>
        {topUp > 0n && (
          <div>
            <dt>Additional ADA from drafter</dt>
            <dd>{money("lovelace", topUp).text}</dd>
          </div>
        )}
        <div>
          <dt>Network fee</dt>
          <dd>
            {money("lovelace", tx.fee).text} · {String(p.detail.feeBy ?? view.name)}
          </dd>
        </div>
      </dl>
      {typeof file === "string" && (
        <CheckEvidence expanded evidence={{ kind: "file", sha256: file }} scope={make ? "the agreement" : "the submitted evidence"} />
      )}
      {canRead && make && typeof p.detail.contractId === "string" && (
        <a className="pill mt-4" href={"/" + view.network + "/" + view.slug + "/pay/files/" + p.detail.contractId}>
          Download agreement
        </a>
      )}
      {landed && (
        <div className="work-links">
          <a className="pill primary" href={base + "/pay/milestones?id=" + (make ? p.id : p.detail.grant)}>
            View grant
          </a>

          {release && tranches[0].start && (
            <a className="pill" href={base + "/vesting/" + p.txHash + "-0"}>
              View vesting and claim
            </a>
          )}
        </div>
      )}
      {landed && <PublicProof network={view.network} hash={p.txHash} index={out?.index} />}
    </section>
  );
}
