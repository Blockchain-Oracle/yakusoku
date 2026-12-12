"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X, Check } from "lucide-react";
import {
  freshTerms,
  frequencies,
  firstOptions,
  kinds,
  displayDate,
  validateTerms,
  schedule,
  type TermsForm,
  type PayTerms,
} from "@/lib/pay-cycle";
import { money, quantity, usd, parseAmount } from "@/lib/format";
import { assetsOf } from "@/lib/business";
import { createPerson } from "@/app/[network]/[project]/payroll/actions";
import type { AccountView } from "@/lib/server/accounts";
import type { Price } from "@/lib/server/prices";
import { Rate, Terms } from "./terms";

const steps = ["Person", "Pay", "Dates", "Review", "Invite"];
const labels = ["Who are you adding?", "How will they be paid?", "When does work start?", "Review the agreement", "Invite your payee"];
function fromTerms(t: PayTerms, email = "") {
  const q = (n: string) => quantity(n, t.token.decimals).replaceAll(",", "");
  return { ...freshTerms(), ...t, email, amount: q(t.amount), unit: t.token.unit, custom: t.custom ? q(t.custom) : "" };
}
export function Add({
  view,
  price,
  templates,
  edit,
  mail,
}: {
  view: AccountView;
  price: Price | null;
  templates: PayTerms[];
  edit?: { id: string; terms: PayTerms; email: string };
  mail: boolean;
}) {
  const [open, show] = useState(false),
    [step, go] = useState(0),
    [busy, setBusy] = useState(false),
    [error, report] = useState("");
  const [form, set] = useState<TermsForm>(() => (edit ? fromTerms(edit.terms, edit.email) : freshTerms()));
  const router = useRouter();
  const assets = assetsOf(view),
    token = assets.find((t) => t.unit === form.unit);
  const pay = parseAmount(form.amount, token?.decimals ?? 0);
  const field = (name: keyof TermsForm) => ({
    value: form[name],
    onChange: (e: { target: { value: string } }) => {
      set({ ...form, [name]: e.target.value });
      report("");
    },
  });
  let terms: PayTerms | undefined,
    issue = "";
  try {
    terms = validateTerms(form, view).terms;
  } catch (e) {
    issue = (e as Error).message;
  }
  const test = view.network !== "mainnet";
  function close(v: boolean) {
    if (!busy) show(v);
  }
  return (
    <Dialog.Root open={open} onOpenChange={close}>
      <Dialog.Trigger className={edit ? "pill" : "pill primary"}>
        {edit ? (
          "Edit terms"
        ) : (
          <>
            <Plus size={16} /> Add person
          </>
        )}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="focus-shade" />
        <Dialog.Content className="hiring" aria-describedby={undefined}>
          <div className="desk-row">
            <small>
              {view.name} · {edit ? "New version" : "Add person"}
            </small>
            <Dialog.Close disabled={busy} className="tool-button" aria-label="Close">
              <X size={16} />
            </Dialog.Close>
          </div>
          <ol>
            {steps.map((name, i) => (
              <li key={name} data-done={i <= step}>
                {i < step ? <Check size={14} /> : i + 1} {name}
              </li>
            ))}
          </ol>
          <Dialog.Title>{labels[step]}</Dialog.Title>
          <form
            className="pay-fields"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              if (step > 0 && !terms) {
                report(issue);
                return;
              }
              const draft = step === 3 && (e.nativeEvent as SubmitEvent).submitter?.getAttribute("name") === "draft";
              if (step < 4 && !draft) {
                go(step + 1);
                report("");
                return;
              }
              setBusy(true);
              try {
                const r = await createPerson(view.network, view.slug, form, edit?.id, draft);
                if (!r.ok) {
                  report(r.error);
                  return;
                }
                show(false);
                go(0);
                set(freshTerms());
                router.replace("/" + view.network + "/" + view.slug + "/payroll?review=" + r.value);
                router.refresh();
              } catch {
                report("Check the people list before trying again.");
              } finally {
                setBusy(false);
              }
            }}
          >
            {step === 0 && (
              <>
                {!edit && templates.length > 0 && (
                  <label>
                    Start from a template
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        if (!e.target.value) return;
                        const f = fromTerms(templates[Number(e.target.value)]);
                        set({ ...f, name: form.name, email: form.email, start: freshTerms().start, end: "", note: "" });
                      }}
                    >
                      <option value="">New terms</option>
                      {templates.map((t, i) => (
                        <option value={i} key={i}>
                          {t.role} · {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Full name
                  <input required autoFocus maxLength={40} {...field("name")} />
                </label>
                <label>
                  Role
                  <input required maxLength={70} placeholder="Product designer" {...field("role")} />
                </label>
                <label>
                  Email (optional)
                  <input type="email" placeholder="name@example.com" {...field("email")} />
                </label>
                <small>Leave email blank to share a private link. A payee can receive payments but cannot sign for the project.</small>
              </>
            )}
            {step === 1 && (
              <>
                <label>
                  Pay type
                  <select {...field("kind")}>
                    {kinds.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <div className="pay-pair">
                  <label>
                    Amount
                    <input autoFocus required inputMode="decimal" placeholder="0.00" {...field("amount")} />
                  </label>
                  <label>
                    Asset
                    <select {...field("unit")}>
                      {assets.map((a) => (
                        <option key={a.unit} value={a.unit}>
                          {a.unit === "lovelace" ? "ADA" : a.ticker}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {form.unit === "lovelace" ? (
                  <div>
                    <b>{pay ? usd(form.unit, pay, price?.adaUsd ?? null) : null}</b>
                    <Rate price={price} test={test} />
                  </div>
                ) : (
                  <small className="break-all">Asset ID · {form.unit}</small>
                )}
                {form.kind === "Fixed" ? (
                  <label>
                    Frequency
                    <select {...field("frequency")}>
                      {frequencies.map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <p>
                    {form.kind === "Per task"
                      ? "The payee submits an invoice for each task."
                      : "Set aside the funds in Milestones after approval."}{" "}
                    These terms don’t create automatic payments.
                  </p>
                )}
              </>
            )}
            {step === 2 && (
              <>
                <div className="pay-pair">
                  <label>
                    Start date
                    <input required type="date" {...field("start")} />
                  </label>
                  <label>
                    End date (optional)
                    <input type="date" min={form.start} {...field("end")} />
                  </label>
                </div>
                <label>
                  Notice in days
                  <input required type="number" min="0" max="365" {...field("notice")} />
                </label>
                {form.kind === "Fixed" && (
                  <>
                    <label>
                      First payment
                      <select {...field("first")}>
                        {firstOptions.map((f) => (
                          <option key={f}>{f}</option>
                        ))}
                      </select>
                    </label>
                    {form.first === "Custom" && (
                      <label>
                        First amount
                        <input required inputMode="decimal" {...field("custom")} />
                      </label>
                    )}
                    <small>
                      {form.frequency === "Monthly"
                        ? "Last day of each month."
                        : form.frequency === "Twice a month"
                          ? "The 15th and last day of each month."
                          : "Intervals start on the first day of work."}{" "}
                      Calculated pay uses calendar days worked, including the start date. Dates are in UTC.
                    </small>
                    {terms && (
                      <div className="terms-card">
                        {schedule(terms).map((line) => (
                          <div key={line.due} className="desk-row">
                            <span>{displayDate(line.due)}</span>
                            <strong>{money(terms!.token.unit, line.amount, terms!.token).text}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </>
            )}
            {step === 3 && terms && (
              <>
                <Terms terms={terms} price={price} test={test} />
                <p>These are the terms your payee will see. They’ll sign with their wallet before you approve their address.</p>
              </>
            )}
            {step === 4 && (
              <>
                <p>
                  {form.name} · {form.role}
                </p>
                <label>
                  Invitation email (optional)
                  <input type="email" {...field("email")} />
                </label>
                <label>
                  Personal note (optional)
                  <textarea rows={3} maxLength={500} {...field("note")} />
                </label>
                <small>
                  {mail && form.email ? "We’ll email a single-use link." : "Share the private link yourself. No email will be sent."}{" "}
                  It expires after seven days.{edit ? " The previous link will stop working." : ""}
                </small>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="desk-row">
              {step > 0 ? (
                <button
                  type="button"
                  className="pill"
                  disabled={busy}
                  onClick={() => {
                    go(step - 1);
                    report("");
                  }}
                >
                  Back
                </button>
              ) : (
                <Dialog.Close className="pill" type="button">
                  Cancel
                </Dialog.Close>
              )}
              {step === 3 && !edit && (
                <button className="pill" type="submit" name="draft" disabled={busy}>
                  Save draft
                </button>
              )}
              <button className="pill primary" type="submit" disabled={busy}>
                {busy
                  ? "Saving…"
                  : step === 4
                    ? mail && form.email
                      ? "Send invitation"
                      : "Create invite link"
                    : step === 3
                      ? "Approve terms"
                      : step === 2
                        ? "Review terms"
                        : "Continue"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
