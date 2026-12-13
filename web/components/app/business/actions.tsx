"use client";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Copy, FileText } from "lucide-react";
import { defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { Select } from "../select";
import type { AccountView } from "@/lib/server/accounts";
import { type Invoice, assetsOf, fileLimit } from "@/lib/business";
import { quantity } from "@/lib/format";
import { payInvoiceAction } from "@/lib/actions";
import { invoiceForm, declineInvoice } from "@/app/[network]/[project]/pay/invoices/actions";

export function CopyLink({ path, label = "Copy link" }: { path: string; label?: string }) {
  const [msg, set] = useState(""),
    [manual, setManual] = useState("");
  return (
    <>
      <button
        type="button"
        className="pill"
        onClick={async () => {
          const href = new URL(path, location.origin).href;
          try {
            await navigator.clipboard.writeText(href);
            setManual("");
            set("Copied");
          } catch {
            setManual(href);
          }
          setTimeout(() => set(""), 2800);
        }}
      >
        <Copy size={15} />
        {msg || label}
      </button>
      {manual && <input aria-label="Copy this link" readOnly value={manual} onFocus={(e) => e.currentTarget.select()} />}
    </>
  );
}
export function WorkForm({
  submit,
  children,
  action,
}: {
  submit: string;
  children: ReactNode;
  action: (form: FormData) => Promise<string>;
}) {
  const router = useRouter(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <form
      className="work-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const form = new FormData(e.currentTarget);
        setBusy(true);
        setError("");
        try {
          const f = form.get("file");
          if (f instanceof File && f.size > fileLimit) throw Error("Choose a file up to 4 MB.");
          const path = await action(form);
          if (path) router.push(path);
          router.refresh();
        } catch (e) {
          setError(e instanceof Error ? e.message : "Please try again.");
          setBusy(false);
        }
      }}
    >
      {children}
      {error && (
        <p className="work-error" role="alert">
          {error}
        </p>
      )}
      <button disabled={busy} type="submit" className="pill primary">
        {busy ? "Saving…" : submit}
      </button>
    </form>
  );
}
export function SignerSet({ view, you, signers, set }: { view: AccountView; you: string; signers: string[]; set: (v: string[]) => void }) {
  const selected = signers.filter((k) => view.members.some((m) => m.key === k));
  const extras = signers.filter((k) => !selected.includes(k));
  return (
    <>
      <SignersPick members={view.members} threshold={view.threshold} you={you} value={selected} onChange={(v) => set([...v, ...extras])} />
      {view.overseers.length > 0 && (
        <details>
          <summary>Include overseers</summary>
          {view.overseers.map((m) => (
            <label className="work-check" key={m.key}>
              <input
                type="checkbox"
                checked={extras.includes(m.key)}
                onChange={(e) => set(e.target.checked ? [...signers, m.key] : signers.filter((k) => k !== m.key))}
              />
              {m.label}
            </label>
          ))}
        </details>
      )}
    </>
  );
}
export function InvoiceForm({
  view,
  you,
  previous,
  parent,
  target,
  adjustment,
}: {
  adjustment?: boolean;
  view: AccountView;
  you: string;
  previous?: Invoice;
  parent?: string;
  target?: string;
}) {
  const { network, slug } = view;
  const people = view.payees.filter((m) => m.key === you);
  const today = new Date().toISOString().slice(0, 10);
  const [selected, set] = useState(previous?.token.unit ?? "lovelace");
  const [item,selectItem] = useState(previous?.adjustment ?? (adjustment ? "Expense" : ""));
  const [reference] = useState(()=>previous?.reference ?? (adjustment ? "PAY-"+crypto.randomUUID().slice(0,8).toUpperCase() : ""));
  const assets = assetsOf(view);
  return (
    <WorkForm
      submit={adjustment?"Send to signers":previous ? "Send revised invoice" : "Send invoice"}
      action={async (form) => {
        const r = await invoiceForm(network, slug, form);
        if (!r.id) throw Error(r.error);
        return "/" + network + "/" + slug + "/pay/invoices?id=" + r.id;
      }}
    >
      {parent && <input type="hidden" name="parent" value={parent} />}
      {adjustment && <label>Item type
        <Select
          variant="field"
          name="adjustment"
          value={item}
          onChange={selectItem}
          options={[
            { value: "Expense", label: "Expense reimbursement" },
            { value: "Bonus", label: "Bonus" },
            { value: "Overtime", label: "Overtime" },
          ]}
        />
      </label>}
      <label>
        Pay to
        <Select
          variant="field"
          name="address"
          defaultValue={previous?.address ?? target}
          options={people.map((m) => ({ value: m.address, label: m.label + " · " + m.address.slice(-10) }))}
        />
      </label>
      <div className="work-cols">
        <label>
          {adjustment?"Reference":"Invoice number"}
          <input name="reference" required maxLength={32} placeholder="INV-001" defaultValue={reference} />
        </label>
        <label>
          Due date · UTC
          <input
            name="due"
            type="date"
            required
            defaultValue={previous?.due ?? new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)}
          />
        </label>
      </div>
      <label>
        What’s the payment for?
        <textarea
          name="description"
          maxLength={220}
          required
          rows={2}
          placeholder="Design and development"
          defaultValue={previous?.description}
        />
      </label>
      <div className="work-cols">
        <label>
          Service period starts
          <input name="start" type="date" defaultValue={previous?.start ?? today} required />
        </label>
        <label>
          Ends
          <input name="end" type="date" defaultValue={previous?.end ?? today} required />
        </label>
        <label>
          Amount
          <input
            required
            inputMode="decimal"
            placeholder="0.00"
            name="amount"
            defaultValue={previous ? quantity(previous.amount, previous.token.decimals) : ""}
          />
        </label>
        <label>
          Asset
          <Select
            variant="field"
            name="asset"
            value={selected}
            onChange={set}
            options={assets.map((a) => ({
              value: a.unit,
              label: a.ticker + (a.unit === "lovelace" ? "" : " " + a.unit.slice(0, 8) + "…" + a.unit.slice(-6)),
            }))}
          />
        </label>
      </div>
      {selected !== "lovelace" && <code>{selected}</code>}
      <label>
        <span>
          <FileText size={16} /> {item==="Expense"?"Receipt PDF · required":"Invoice PDF · optional"}
        </span>
        <input type="file" accept=".pdf,application/pdf" name="file" required={item==="Expense"} />
      </label>
      <small>
        {item==="Expense"?"Attach your receipt up to 4 MB.":"Attach a PDF up to 4 MB or we’ll create one from these details."} Only you and the account’s signers and overseers can open it. The
        payment records the file’s fingerprint publicly.
      </small>
    </WorkForm>
  );
}
export function InvoiceReview({ view, you, id, revision }: { view: AccountView; you: string; id: string; revision: number }) {
  const [signers, set] = useState(() => defaultSigners(view.members, view.threshold, you));
  const { network, slug } = view;
  const d = useDraftItem(network);
  return (
    <div className="work-form">
      <h2>Review invoice</h2>
      <p>
        Check the PDF against the amount and recipient. The payment needs {view.threshold} of {view.members.length} signers.
      </p>
      <SignerSet {...{ view, you, signers, set }} />
      <button
        disabled={d.busy}
        className="pill primary"
        onClick={() => d.draft("Connect your signer wallet.", (payer) => payInvoiceAction(network, slug, id, revision, payer, signers))}
      >
        {d.busy ? "Preparing…" : "Review payment"}
      </button>
      <TroubleNote trouble={d.trouble} />
      <details>
        <summary>Decline invoice</summary>
        <WorkForm
          submit="Send decision"
          action={async (f) => {
            const r = await declineInvoice(network, slug, id, revision, String(f.get("reason")));
            if (!r.id) throw Error(r.error);
            return "";
          }}
        >
          <label>
            Reason for declining
            <textarea name="reason" required maxLength={320} rows={3} />
          </label>
        </WorkForm>
      </details>
    </div>
  );
}
