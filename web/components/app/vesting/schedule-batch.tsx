"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Download, Upload } from "lucide-react";
import { checkScheduleBatch, draftScheduleRow } from "@/app/[network]/[project]/vesting/new/batch-actions";
import { firstUnlock } from "@/lib/cliff";
import { shortAddress } from "@/lib/address";
import { counted, moment, money, tokenOf, type Token } from "@/lib/format";
import { MAX_PAYROLL_BYTES, type PayrollPreview } from "@/lib/payroll";
import { scheduleTemplate, remainingSchedules, scheduleProgress, type ScheduleBatch } from "@/lib/schedule-batch";
import type { AccountView } from "@/lib/server/accounts";
import { ReleaseSplit } from "./release-split";
import { Btn } from "../form";
import { TroubleNote, useDraftItem } from "../chain-action";

function download(file: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ScheduleImport({
  payees,
  token,
  text,
  update,
  preview,
  base,
}: {
  payees: AccountView["payees"];
  token: Token;
  text: string;
  update: (text: string) => void;
  preview: PayrollPreview | null;
  base: string;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  async function read(source: File) {
    update("");
    setError("");
    if (source.size > MAX_PAYROLL_BYTES) return setError("Use a CSV under 512 KB.");
    setReading(true);
    try {
      const content = await source.text();
      if (!content.trim()) return setError("The file is empty. Add one approved address and amount per row.");
      update(content);
    } catch {
      setError("Couldn’t read the file. Try again or paste the rows below.");
    } finally {
      setReading(false);
    }
  }
  return (
    <div className="space-y-4 mt-4">
      <p>One approved address and amount per row. The optional label must match the account. Every row uses the dates and asset below.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="pill" onClick={() => download("schedule-recipients", scheduleTemplate(payees))}>
          <Download size={15} />
          Template
        </button>
        <button type="button" className="pill" disabled={reading} onClick={() => file.current?.click()}>
          <Upload size={15} />
          {reading ? "Reading…" : "Upload CSV"}
        </button>
        <input
          type="file"
          className="hidden"
          accept=".csv,text/csv"
          ref={file}
          onChange={(e) => {
            const selected = e.target.files?.[0];
            e.target.value = "";
            if (selected) void read(selected);
          }}
        />
      </div>
      <label className="block text-sm">
        Paste or correct rows in {token.ticker}
        <textarea
          value={text}
          disabled={reading}
          spellCheck={false}
          placeholder="Address,Amount,Label"
          className="mt-2 block w-full resize-y rounded-xl border border-hairline bg-sunken p-3 font-mono text-xs leading-5"
          rows={5}
          onChange={(e) => {
            setError("");
            update(e.target.value);
          }}
        />
      </label>
      {error && <div role="alert">{error}</div>}
      {preview?.errors.length ? (
        <div className="space-y-3">
          <ul className="space-y-2 max-h-60 overflow-auto text-sm" role="alert">
            {preview.errors.map(({ row, message }) => (
              <li key={row}>
                <strong>Row {row}</strong> · {message}
              </li>
            ))}
          </ul>
          {preview.correction && (
            <button className="pill" type="button" onClick={() => download("schedules-to-correct", preview.correction!)}>
              <Download size={15} />
              Get retry CSV
            </button>
          )}
          <Link className="back-link" href={base + "/people/recipients"}>
            Propose new recipients <ArrowRight size={15} />
          </Link>
        </div>
      ) : preview ? (
        <div>
          <div className="browse-line">
            <strong>{counted(preview.lines.length, "agreement")}</strong>
            <strong>
              {
                money(
                  token.unit,
                  preview.lines.reduce((n, r) => n + BigInt(r.amount), 0n),
                  token,
                ).text
              }
            </strong>
          </div>
          <ul className="mt-3 max-h-72 overflow-auto divide-y divide-hairline">
            {preview.lines.map((r) => (
              <li key={r.address} className="browse-line py-3">
                <span>
                  {payees.find((p) => p.address === r.address)?.label}
                  <small>{shortAddress(r.address)}</small>
                </span>
                {money(token.unit, r.amount, token).text}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

type Check = Awaited<ReturnType<typeof checkScheduleBatch>>;
const status: Record<string, string> = {
  collecting: "Waiting for signatures",
  ready: "Ready to submit",
  sending: "Checking confirmation",
  confirmed: "Confirmed",
  stale: "Account changed",
  discarded: "Discarded",
  expired: "Expired",
  failed: "Check receipt",
};

export function ScheduleQueue({ batch, view, you, clear }: { batch: ScheduleBatch; view: AccountView; you: string; clear: () => void }) {
  const { terms, rows } = batch;
  const [result, setResult] = useState<Check>();
  const [revision, recheck] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const { network, slug } = view;
  const d = useDraftItem(network);
  const router = useRouter();
  const cost = rows.reduce((n, r) => n + BigInt(r.amount), 0n);
  const t = tokenOf(
    terms.unit,
    view.tokens.find((t) => t.unit === terms.unit),
  );
  const format = (amount: string | bigint) => money(terms.unit, amount, { ...t, decimals: batch.decimals }).text;
  useEffect(() => {
    let current = true;
    setResult(undefined);
    checkScheduleBatch(network, slug, batch, you).then(
      (result) => {
        if (current) setResult(result);
      },
      () => {
        if (current) setResult(null);
      },
    );
    return () => {
      current = false;
    };
  }, [network, slug, batch, you, view.walletRef, revision]);
  const progress = result && scheduleProgress(batch, result.drafts);
  const index = progress?.index ?? -1;
  const row = rows[index];
  const initial = row ? firstUnlock(BigInt(row.amount), terms) : null;
  const remaining = result && !result.pending ? remainingSchedules(batch, result.drafts) : null;
  const recipient = view.payees.find((p) => p.address === row?.address);
  const locked = progress?.blocked ? progress.current?.id : result?.pending;
  const issue = !recipient
    ? "This address is no longer approved. Check recipients before continuing."
    : terms.end <= Date.now()
      ? "The unlock date has passed. Choose new dates for the remaining rows."
      : t.decimals !== batch.decimals
        ? "The token precision has changed. Check the account."
        : null;
  function draft() {
    if (!progress || !row || locked || issue) return;
    void d.draft("Connect your signer wallet to review this agreement.", async (payer) => {
      try {
        return await draftScheduleRow(network, slug, batch, you, index, view.walletRef, payer);
      } finally {
        recheck((n) => n + 1);
      }
    });
  }
  const lock = !terms.stoppable && terms.end - terms.start <= 1000;
  return (
    <div className="transfer-grid schedule-editor">
      <section className="ledger-box min-w-0 [overflow-wrap:anywhere]">
        <div className="browse-line">
          <h2>{progress ? (index < 0 ? rows.length : index) + " of " + rows.length + " confirmed" : "Schedule list"}</h2>
          <button
            className="pill"
            type="button"
            disabled={d.busy || result === undefined}
            onClick={() => {
              router.refresh();
              recheck((n) => n + 1);
            }}
          >
            Refresh
          </button>
        </div>
        <p>{terms.reason}</p>
        <p>
          {format(cost)} across {rows.length} {rows.length === 1 ? "agreement" : "agreements"}. Each requires separate approval and its own
          fee.
        </p>
        {terms.stoppable && <p>Each agreement also needs a 2 ADA reserve.</p>}
        <ol className="divide-y divide-hairline mt-5">
          {rows.map((r, i) => {
            const payment = progress?.byIndex.get(i);
            const label = view.payees.find((p) => p.address === r.address)?.label;
            return (
              <li className="py-4 space-y-2" key={r.address} aria-current={i === index ? "step" : undefined}>
                <div className="browse-line">
                  <strong>
                    {i + 1} · {label ?? shortAddress(r.address)}
                  </strong>
                  <strong>{format(r.amount)}</strong>
                </div>
                <div className="browse-line">
                  <small>{shortAddress(r.address)}</small>
                  {payment ? (
                    <Link className="back-link" href={`/${network}/sign/${payment.id}`}>
                      {status[payment.state] ?? "Check review"} <ArrowRight size={14} />
                    </Link>
                  ) : (
                    <small>{progress ? (i === index ? "Next review" : "In queue") : "Checking…"}</small>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        <p>Saved in this browser for this signer. Return to New schedule to continue.</p>
        {remaining && index > 0 && (
          <button className="pill mt-3" type="button" onClick={() => download("remaining-schedules", remaining)}>
            <Download size={15} />
            Remaining rows CSV
          </button>
        )}
        {confirm ? (
          <div className="mt-4">
            <p>Remove this local list? Existing reviews and funded schedules stay on the account.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className="pill" onClick={() => setConfirm(false)}>
                Keep list
              </button>
              <button className="pill primary" onClick={clear} disabled={d.busy}>
                Remove list
              </button>
            </div>
          </div>
        ) : (
          <button className="back-link mt-4" disabled={d.busy} onClick={() => setConfirm(true)}>
            Remove local list
          </button>
        )}
      </section>
      <section className="ledger-box schedule-preview min-w-0 [overflow-wrap:anywhere]">
        {!progress ? (
          <div role="status">{result === undefined ? "Checking approvals…" : "Couldn’t verify this list. Refresh before continuing."}</div>
        ) : index < 0 ? (
          <>
            <h2>Every agreement is funded</h2>
            <Link href={`/${network}/${slug}/vesting`} className="pill primary mt-3">
              View schedules <ArrowRight size={16} />
            </Link>
          </>
        ) : (
          <>
            <small>
              Agreement {index + 1} of {rows.length}
            </small>
            <h2>{format(row.amount)}</h2>
            <p>{recipient?.label}</p>
            <small>{row.address}</small>
            {!lock && <p>Starts {moment(terms.start)}</p>}
            {terms.cliff !== null && initial !== null && (
              <>
                <p>First unlock {moment(terms.cliff)}</p>
                <ReleaseSplit
                  first={{ label: "First unlock", value: format(initial), units: initial }}
                  rest={{ label: "Gradual release", value: format(BigInt(row.amount) - initial), units: BigInt(row.amount) - initial }}
                />
              </>
            )}
            <p>
              {lock ? "Unlocks" : "Fully unlocked"} {moment(terms.end)}
            </p>
            <p>
              {terms.stoppable
                ? "The account may stop future payments."
                : "Nobody can stop this payment. Recovery opens " + moment(terms.recovery) + "."}
            </p>
            {terms.unit !== "lovelace" && <small>Asset · {terms.unit}</small>}
            <p>
              Signers ·{" "}
              {terms.signers
                .map((key) => [...view.members, ...view.overseers].find((m) => m.key === key)?.label ?? "Former signer")
                .join(", ")}
            </p>
            {locked ? (
              <>
                <p>Finish the current review before drafting another payment.</p>
                <Link className="pill primary" href={`/${network}/sign/${locked}`}>
                  Open review <ArrowRight size={16} />
                </Link>
              </>
            ) : issue ? (
              <p role="alert">{issue}</p>
            ) : (
              <>
                <p>Review checks the current limits and fee. Only this row will be drafted.</p>
                <Btn full busy={d.busy} onClick={draft}>
                  {progress.current ? "Review again" : "Review next"} <ArrowRight size={15} />
                </Btn>
              </>
            )}
            <TroubleNote trouble={d.trouble} />
          </>
        )}
      </section>
    </div>
  );
}
