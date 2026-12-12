"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { leaveSignerAction, proposeSignersAction } from "@/lib/actions";
import type { AccountView } from "@/lib/server/accounts";
import { duration } from "@/lib/format";
import { Btn, TextField } from "../form";
import { SignersPick, TroubleNote, useDraftItem } from "../chain-action";

export function SignerChange({ view, you, leaving, waiting }: { view: AccountView; you: string; leaving: string[]; waiting: boolean }) {
  const router = useRouter();
  const [keep, setKeep] = useState(view.members.map((m) => m.key));
  const [add, setAdd] = useState<{ label: string; address: string }[]>([]);
  const [threshold, setThreshold] = useState(view.threshold);
  const [signers, pick] = useState(view.threshold === view.members.length ? view.members.map((m) => m.key) : [you]);
  const [message, setMessage] = useState("");
  const [saving, save] = useState(false);
  const { draft, busy, trouble } = useDraftItem(view.network);
  const next = keep.length + add.length;
  const exiting = leaving.includes(you);
  async function request() {
    save(true);
    try {
      const r = await leaveSignerAction(view.network, view.slug, exiting);
      setMessage(r.ok ? (r.value ? "Removal requested. You still sign until a change takes effect." : "Request withdrawn.") : r.error);
      router.refresh();
    } finally {
      save(false);
    }
  }
  return (
    <section className="ledger-box space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Signing authority</h2>
        <p className="mt-1 text-sm text-ink-2">
          On chain · {view.threshold} of {view.members.length} sign today. A change needs their approval and {duration(view.noticeMs)}{" "}
          of public notice.{view.overseers.length > 0 ? " The overseers then put it into force." : ""}
        </p>
      </div>
      {view.members
        .filter((m) => leaving.includes(m.key))
        .map((m) => (
          <div className="rounded-xl bg-raised p-3 text-sm" key={m.key}>
            {m.label} requested removal. Review their replacement before changing the threshold.
          </div>
        ))}
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-blue">Change signers or threshold</summary>
        {waiting ? (
          <p className="mt-3">Finish the current change first.</p>
        ) : (
          <div className="mt-4 space-y-4">
            <fieldset>
              <legend className="t-label">Keep on the account</legend>
              {view.members.map((m) => (
                <label key={m.key} className="flex items-center gap-2 py-2">
                  <input
                    type="checkbox"
                    checked={keep.includes(m.key)}
                    onChange={(e) => setKeep(e.target.checked ? [...keep, m.key] : keep.filter((k) => k !== m.key))}
                  />
                  {m.label} {m.key === you ? "(you)" : ""} · …{m.key.slice(-6)}
                </label>
              ))}
            </fieldset>
            {add.map((x, i) => (
              <div key={i} className="space-y-2 rounded-xl border border-hairline p-3">
                <TextField
                  label="New signer’s name"
                  value={x.label}
                  onChange={(label) => setAdd(add.map((a, j) => (i === j ? { ...a, label } : a)))}
                />
                <TextField
                  label="New signer’s wallet"
                  value={x.address}
                  onChange={(address) => setAdd(add.map((a, j) => (i === j ? { ...a, address } : a)))}
                />
                <button className="text-blue" onClick={() => setAdd(add.filter((_, j) => j !== i))}>
                  Remove row
                </button>
              </div>
            ))}
            <Btn variant="quiet" onClick={() => setAdd([...add, { label: "", address: "" }])}>
              Add a signer
            </Btn>
            <label className="block">
              New threshold{" "}
              <select
                className="ml-2 rounded-lg bg-raised p-2"
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
              >
                {Array.from({ length: next }, (_, i) => (
                  <option value={i + 1} key={i}>
                    {i + 1} of {next}
                  </option>
                ))}
                {threshold > next && (
                  <option disabled value={threshold}>
                    Choose a valid threshold
                  </option>
                )}
              </select>
            </label>
            {view.members
              .filter((m) => !keep.includes(m.key))
              .map((m) => (
                <p key={m.key}>Remove {m.label} from signing authority.</p>
              ))}
            <SignersPick
              members={view.members}
              threshold={view.threshold}
              you={you}
              value={signers}
              onChange={pick}
              label="Who approves this change"
            />
            <TroubleNote trouble={trouble} />
            <Btn
              disabled={busy || !next || threshold > next || signers.length < view.threshold}
              onClick={() =>
                draft("Connect your signer wallet.", (payer) =>
                  proposeSignersAction(view.network, view.slug, keep, add, threshold, signers, payer),
                )
              }
            >
              Review signer change
            </Btn>
          </div>
        )}
      </details>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-blue">Leave as a signer</summary>
        <p className="my-3">
          The other signers will see your request. You keep your responsibilities until they replace or remove you on chain. Withdrawing
          a request does not cancel an existing proposal.
        </p>
        <Btn variant="quiet" onClick={request} disabled={saving}>
          {exiting ? "Withdraw request" : "Request removal"}
        </Btn>
        <p role="status" className="mt-2">
          {message}
        </p>
      </details>
    </section>
  );
}
