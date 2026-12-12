"use client";
import { useState } from "react";
import type { AccountView } from "@/lib/server/accounts";
import { assetsOf, planOf, fileLimit, type GrantInput, type GrantPlan } from "@/lib/business";
import { defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { fundGrantAction, releaseGrantAction } from "@/lib/actions";
import { SignerSet, WorkForm } from "./actions";
import { declineAction, evidenceAction } from "@/app/[network]/[project]/pay/milestones/actions";
import { money, exactMoment } from "@/lib/format";
import { shortAddress } from "@/lib/address";

export function GrantForm({ view, you }: { view: AccountView; you: string }) {
  const { network, slug } = view;
  const d = useDraftItem(network);
  const [signers, set] = useState(() => defaultSigners(view.members, view.threshold, you));
  const [ids, change] = useState([1]);
  const [vested, toggle] = useState<number[]>([]);
  const [error, warn] = useState("");
  const [plan, preview] = useState<GrantPlan>();
  const people = Array.from(new Map([...view.members, ...view.payees, ...view.overseers].map((m) => [m.key, m])).values());
  const assets = assetsOf(view);
  function prepare(form: FormData) {
    try {
      const val = (key: string) => String(form.get(key) ?? "");
      const time = (key: string) => Date.parse(val(key) + "Z");
      const input: GrantInput = {
        title: val("title"),
        address: val("vendor"),
        unit: val("unit"),
        reviewers: form.getAll("reviewer").map(String),
        needed: Number(val("needed")),
        arbiter: val("arbiter") || null,
        deadline: time("deadline"),
        tranches: ids.map((i) => ({
          title: val("title" + i),
          amount: val("amount" + i),
          ...(vested.includes(i) ? { start: time("start" + i), end: time("end" + i) } : {}),
        })),
      };
      const result = planOf(input, view, Date.now());
      const file = form.get("file");
      if (file instanceof File && file.size > fileLimit) throw Error("Choose a PDF up to 4 MB.");
      if (!plan) {
        preview(result);
        return;
      }
      void d.draft("Connect your signer wallet.", (payer) => fundGrantAction(network, slug, input, signers, payer, form));
    } catch (e) {
      warn(e instanceof Error ? e.message : "Check the terms.");
    }
  }
  return (
    <div className="work-grid">
      <form
        className="ledger-box work-form"
        onChange={() => {
          preview(undefined);
          warn("");
        }}
        onSubmit={(e) => {
          e.preventDefault();
          prepare(new FormData(e.currentTarget));
        }}
      >
        <h2>Grant terms</h2>
        <label>
          Public grant title
          <input name="title" required maxLength={52} placeholder="Brand identity" />
        </label>
        <label>
          Vendor
          <select name="vendor" required defaultValue="">
            <option disabled value="">
              Choose a recipient
            </option>
            {view.payees.map((p) => (
              <option key={p.address} value={p.address}>
                {p.label} · {shortAddress(p.address)}
              </option>
            ))}
          </select>
        </label>
        <div className="work-cols">
          <label>
            Asset
            <select name="unit">
              {assets.map((t) => (
                <option key={t.unit} value={t.unit}>
                  {t.ticker}
                  {t.unit !== "lovelace" && " · " + t.unit.slice(0, 8) + "…" + t.unit.slice(-6)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Deadline · UTC
            <input name="deadline" type="datetime-local" required />
          </label>
        </div>
        <small>
          After the deadline, anyone can return the remaining balance to the account. Submit work in order and allow time for signatures.
        </small>
        <label>
          Agreement PDF · optional
          <input type="file" accept="application/pdf" name="file" />
        </label>
        <small>
          Up to 4 MB. The file is private to account signers, overseers, the vendor and reviewers including the arbiter. Its fingerprint is
          public.
        </small>
        {ids.map((id, index) => (
          <fieldset className="work-tranche" key={id}>
            <legend>Tranche {index + 1}</legend>
            <label>
              Acceptance criteria
              <input name={"title" + id} maxLength={160} required placeholder="Deliver final artwork" />
            </label>
            <label>
              Amount
              <input name={"amount" + id} inputMode="decimal" required placeholder="0.00" />
            </label>
            <label className="work-check">
              <input
                type="checkbox"
                checked={vested.includes(id)}
                onChange={(e) => toggle(e.target.checked ? [...vested, id] : vested.filter((v) => v !== id))}
              />
              Release as vesting
            </label>
            {vested.includes(id) && (
              <>
                <div className="work-cols">
                  <label>
                    Vesting starts · UTC
                    <input name={"start" + id} type="datetime-local" required />
                  </label>
                  <label>
                    Ends · UTC
                    <input name={"end" + id} type="datetime-local" required />
                  </label>
                </div>
                <small>
                  These dates are fixed. A late approval can make part or all of the amount immediately claimable. Unclaimed funds become
                  recoverable 365 days after vesting ends.
                </small>
              </>
            )}
            {ids.length > 1 && (
              <button
                type="button"
                className="pill"
                onClick={() => {
                  change(ids.filter((v) => v !== id));
                  toggle(vested.filter((v) => v !== id));
                  preview(undefined);
                }}
              >
                Remove tranche
              </button>
            )}
          </fieldset>
        ))}
        <button
          type="button"
          className="pill"
          onClick={() => {
            change([...ids, Math.max(...ids) + 1]);
            preview(undefined);
          }}
        >
          Add tranche
        </button>
        <h2>Reviewers</h2>
        {people.map((m) => (
          <label className="work-check" key={m.key}>
            <input name="reviewer" type="checkbox" value={m.key} />
            {m.label} · {m.key.slice(0, 8)}
          </label>
        ))}
        <div className="work-cols">
          <label>
            Approvals needed
            <input required type="number" name="needed" min="1" defaultValue={1} />
          </label>
          <label>
            Independent arbiter
            <select name="arbiter">
              <option value="">No arbiter</option>
              {people.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label} · {m.key.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <small>The arbiter can release a tranche alone. The vendor may hold neither review role.</small>
        <SignerSet {...{ view, you, signers, set }} />
        {error && (
          <p role="alert" className="work-error">
            {error}
          </p>
        )}
        {plan && (
          <div className="work-total">
            <small>
              {plan.label} · {plan.tranches.length} tranches
            </small>
            <strong>
              {
                money(
                  plan.unit,
                  plan.tranches.reduce((s, t) => s + BigInt(t.amount), 0n),
                  plan.token,
                ).text
              }
            </strong>
            <span>Plus 3 ADA reserve and network fee</span>
          </div>
        )}
        <TroubleNote trouble={d.trouble} />
        <button className="pill primary" disabled={d.busy}>
          {d.busy ? "Preparing…" : plan ? "Review funding" : "Check grant"}
        </button>
      </form>
      <aside className="ledger-box work-aside">
        <h2>How releases work</h2>
        <p>
          Funding locks all tranches and a 3 ADA reserve in one transaction. Each delivery needs evidence. The chosen reviewers sign the
          same release or the arbiter can rule.
        </p>
        <p>
          The vendor receives the agreed amount immediately or claims it on the vesting schedule. The remaining reserve returns to the
          account at the end.
        </p>
        {plan && (
          <>
            <h2>{plan.title}</h2>
            <p>
              {plan.needed} of {plan.reviewers.length} reviewers · {exactMoment(plan.deadline)}
            </p>
            {plan.tranches.map((t, i) => (
              <p key={i}>
                {i + 1} · {t.title} · {money(plan.unit, t.amount, plan.token).text}
              </p>
            ))}
          </>
        )}
      </aside>
    </div>
  );
}

export function ReviewTranche({
  view,
  you,
  id,
  index,
  plan,
  record,
  revision,
  declined,
  expired,
}: {
  view: AccountView;
  you: string;
  id: string;
  index: number;
  plan: GrantPlan;
  record?: string;
  revision?: number;
  declined: boolean;
  expired: boolean;
}) {
  const { network, slug } = view;
  const members = plan.reviewers.map((key) => ({
    key,
    label: [...view.members, ...view.payees, ...view.overseers].find((m) => m.key === key)?.label ?? key.slice(0, 12),
  }));
  const [selected, set] = useState(() => defaultSigners(members, plan.needed, you));
  const d = useDraftItem(network);
  const reviewer = plan.reviewers.includes(you),
    arbiter = plan.arbiter === you;
  function draft(kind: "review" | "rule" | "return") {
    void d.draft("Connect your signed-in wallet.", (payer) =>
      releaseGrantAction(network, slug, id, { kind, index, record, revision, selected }, payer),
    );
  }
  if (expired)
    return (
      <div className="work-form">
        <p>The deadline passed. Any wallet can return the remaining tranches and reserve to the account.</p>
        <button className="pill primary" disabled={d.busy} onClick={() => draft("return")}>
          Review return
        </button>
        <TroubleNote trouble={d.trouble} />
      </div>
    );
  if ((!record || declined) && plan.owner === you)
    return (
      <WorkForm
        submit={declined ? "Resubmit evidence" : "Submit evidence"}
        action={async (f) => {
          const result = await evidenceAction(network, slug, id, index, f);
          if (!result.ok) throw Error(result.error);
          return "";
        }}
      >
        <label>
          Delivery note
          <textarea name="note" required maxLength={300} />
        </label>
        <label>
          Evidence file · up to 4 MB
          <input type="file" required name="file" />
        </label>
        <small>Only the vendor, reviewers and arbiter can download this file. The public record shows its fingerprint.</small>
      </WorkForm>
    );
  if (!record || (!reviewer && !arbiter) || (declined && !arbiter))
    return (
      <p>
        {declined
          ? "Waiting for revised evidence or a ruling."
          : record
            ? "Waiting for the reviewers."
            : "Waiting for the vendor to submit evidence."}
      </p>
    );
  return (
    <div className="work-form">
      {reviewer && (
        <SignersPick
          label="Reviewers who sign this release"
          members={members}
          threshold={plan.needed}
          you={you}
          value={selected}
          onChange={set}
        />
      )}
      <p>
        {arbiter ? "Your signature alone releases this tranche." : "Each selected reviewer must sign the same release."} Your wallet covers
        the network fee and any extra ADA required by the output minimum.
      </p>
      <button className="pill primary" disabled={d.busy} onClick={() => draft(arbiter ? "rule" : "review")}>
        {d.busy ? "Preparing…" : arbiter ? "Rule for vendor" : "Review release"}
      </button>
      <TroubleNote trouble={d.trouble} />
      {reviewer && (
        <details>
          <summary>Request changes</summary>
          <WorkForm
            submit="Send feedback"
            action={async (f) => {
              const result = await declineAction(network, slug, id, record, revision!, String(f.get("reason")));
              if (!result.ok) throw Error(result.error);
              return "";
            }}
          >
            <label>
              Reason for declining
              <textarea name="reason" maxLength={320} required />
            </label>
          </WorkForm>
        </details>
      )}
    </div>
  );
}
