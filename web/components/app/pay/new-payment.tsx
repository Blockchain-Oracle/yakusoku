"use client";
import { ContractInput, contractForm } from "../pay/contract-input";

// New payment (PAY-01 to PAY-04): payees from the account's list (no free address: someone new is
// a change, not a payment), an amount each with presets, the rules checked as you type, exactly
// the threshold of signers (the body names each one), a reason, then the read-back decoded from
// the built transaction, then your wallet. A refusal names its rule and the fix before any wallet
// opens.

import { AttachEvidence, type EvidenceState } from "./payment-evidence";
import { PayrollTools, type Source } from "./payroll-tools";
import { displayAmount, paymentAmount, type PayrollLine, type ConfirmedRun } from "@/lib/payroll";
import { SignersPick } from "../chain-action";
import { shortAddress } from "@/lib/address";
import { ArrowRight, Check, Search, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { checkPaymentAction, draftPaymentAction } from "@/lib/actions";
import { day, money, moneyShort, tokenOf, usd } from "@/lib/format";
import type { Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import type { Refusal } from "@/lib/server/payments";
import { cn } from "@/lib/utils";
import { Identicon } from "@/components/yk/bits";
import { Btn, Problem, TextField } from "../form";
import { useWallet } from "../wallet";
import { KEEP_LOVELACE, refusalTitle } from "@/lib/rules";
import type { Fix } from "@/lib/graph/conditions";
import { RefusalBox } from "../refusal";

type Row = { on: boolean; unit: string; amount: string; tag?: string };

type After = { unit: string; left: string; cap: string | null; spent: string };
export type Check =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "ok"; fee: string; after: After[] }
  | { state: "refused"; refusal: Refusal }
  | { state: "error"; message: string };
export function NewPayment({
  network,
  view,
  you,
  adaUsd,
  initialAsset,
  payroll = false,
  repeat,
  recent = null,
}: {
  network: Network;
  view: AccountView;
  you: string;
  adaUsd: number | null;
  initialAsset?: string;
  payroll?: boolean;
  repeat?: string;
  recent?: ConfirmedRun[] | null;
}) {
  const w = useWallet();
  const router = useRouter();
  const base = "/" + network + "/" + view.slug;
  const units = [...new Set(["lovelace", ...view.balances.map((b) => b.unit), ...view.limits.map((l) => l.unit)])];
  const defaultUnit = initialAsset && units.includes(initialAsset) ? initialAsset : "lovelace";
  const [rows, setRows] = useState<Record<string, Row>>({});
  const recipientsHeading = useRef<HTMLHeadingElement>(null);
  const [toolsOpen, setToolsOpen] = useState(payroll || !!repeat);
  const [source, setSource] = useState<Source | null>(repeat ? "Repeat payment" : null);
  const [query, search] = useState("");
  const [bulk, setBulk] = useState("");
  const [bulkUnit, setBulkUnit] = useState(defaultUnit);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [unknown, setUnknown] = useState(false);
  const [retry, recheck] = useState(0);
  const filtered = view.payees.filter((p) =>
    [p.label, p.address, rows[p.address]?.tag].join(" ").toLowerCase().includes(query.toLowerCase().trim()),
  );
  const removed = Object.keys(rows).filter(
    (address) => rows[address].on && (!view.payees.some((p) => p.address === address) || !units.includes(rows[address].unit)),
  );
  const selected = view.payees.filter((p) => rows[p.address]?.on);
  const [signers, setSigners] = useState<string[]>(() =>
    view.threshold === view.members.length ? view.members.map((m) => m.key) : [you],
  );
  const unitInfo = (unit: string) => view.tokens.find((t) => t.unit === unit) ?? tokenOf(unit);
  const available = (unit: string) => BigInt(view.balances.find((b) => b.unit === unit)?.quantity ?? "0");
  const format = (unit: string, q: bigint | string) => money(unit, q, unitInfo(unit)).text;
  const change = (address: string, patch: Partial<Row>) => {
    setProblem(null);
    setRows((old) => ({ ...old, [address]: { ...(old[address] ?? { unit: defaultUnit, on: false, amount: "" }), ...patch } }));
  };

  const [overseers, setOverseers] = useState<string[]>([]);
  const [contract, attachContract] = useState<File>();
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState<EvidenceState>();
  const [evidenceKey, resetEvidence] = useState(0);
  const [link, setLink] = useState("");
  const [check, setCheck] = useState<Check>({ state: "idle" });
  // The network fee counts against the limit, so Max leaves room for it: the last check's figure, else a cautious guess.
  const [fee, setFee] = useState(900_000n);
  useEffect(() => {
    if (check.state === "ok") setFee(BigInt(check.fee));
    else if (check.state === "refused" && check.refusal.feeAssumed) setFee(BigInt(check.refusal.feeAssumed));
  }, [check]);

  const [problem, setProblem] = useState<{ title: string; message: string; fix: string | null; refusal?: Refusal } | null>(null);

  // A refusal's fix, done for them: fill the amount that fits, or add the overseers to who signs.
  const applyFix = (fix: Fix, r: Refusal) => {
    if (fix.target === "amount=max" && r.setAmount) {
      const payee = view.payees.find((p) => p.address === r.setAmount!.address);
      if (payee)
        setRows((x) => ({
          ...x,
          [payee.address]: {
            ...x[payee.address]!,
            unit: r.setAmount!.unit,
            amount: money(r.setAmount!.unit, r.setAmount!.amount, unitInfo(r.setAmount!.unit)).value,
          },
        }));
    } else if (fix.target === "signers=overseers") setOverseers(view.overseers.map((o) => o.key));
    setProblem(null);
  };

  const payouts = useMemo(
    () =>
      view.payees
        .filter((p) => rows[p.address]?.on)
        .map((p) => {
          const r = rows[p.address]!;
          const q = paymentAmount(r.amount, unitInfo(r.unit).decimals);
          return { address: p.address, label: p.label, unit: r.unit, amount: q === null ? "" : q.toString() };
        }),
    [rows, view.payees, view.tokens],
  );
  const applyRun = (lines: PayrollLine[]) => {
    setRows(
      Object.fromEntries(
        lines.map((line) => [
          line.address,
          {
            on: true,
            unit: line.unit,
            amount: displayAmount(line, unitInfo(line.unit)),
            tag: line.tag,
          },
        ]),
      ),
    );
    search("");
    setBulk("");
    setBulkUnit(defaultUnit);
    setProblem(null);
    setReason("");
    setLink("");
    setEvidence(undefined);
    attachContract(undefined);
    resetEvidence((n) => n + 1);
    setCheck({ state: "idle" });
    recheck((n) => n + 1);
    // The preview collapses when applied. Keep the first recipient in view on narrow screens.
    requestAnimationFrame(() => {
      const heading = recipientsHeading.current;
      if (!heading) return;
      heading.focus({ preventScroll: true });
      if (heading.getBoundingClientRect().top < 90) heading.scrollIntoView({ block: "start" });
    });
  };
  const complete = removed.length === 0 && payouts.length > 0 && payouts.every((p) => p.amount !== "" && BigInt(p.amount) > 0n);
  const crossed=view.limits.flatMap(l=>{
    const paid=payouts.reduce((total,p)=>p.unit===l.unit&&p.amount?total+BigInt(p.amount):total,0n);
    const extra=l.unit==="lovelace"&&payouts.length?fee+BigInt(payouts.filter(p=>p.unit!=="lovelace").length)*1300000n:0n;
    return paid+extra>0n?l.tiers.filter(t=>BigInt(l.spent)+paid+extra>BigInt(t.over)):[];
  });
  const tierNeeded=crossed.some(t=>t.needs==="overseers");
  const minimum=Math.max(view.threshold,...crossed.filter(t=>t.needs!=="overseers").map(t=>Number(t.needs)));
  const required=Math.min(minimum,view.members.length);
  const selectedSigners=signers.slice(0,required);
  const enough = selectedSigners.length >= minimum;
  const picked = [...selectedSigners, ...overseers];

  // The live check, a moment after typing stops. The latest answer wins.
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    if (!complete || !enough) return setCheck({ state: "idle" });
    setCheck({ state: "checking" });
    const t = setTimeout(async () => {
      const r = await checkPaymentAction(network, view.slug, payouts, picked).catch(() => ({
        ok: false as const,
        error: "Couldn’t reach the account. Reconnect and check the amount again.",
      }));
      if (n !== seq.current) return;
      if (!r.ok) setCheck({ state: "error", message: r.error });
      else if (r.value.ok) setCheck({ state: "ok", fee: r.value.fee, after: r.value.after });
      else setCheck({ state: "refused", refusal: r.value.refusal });
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    JSON.stringify(payouts),
    picked.join(","),
    complete,
    enough,
    network,
    view.slug,
    JSON.stringify(view.balances),
    JSON.stringify(view.limits),
    retry,
  ]);

  // Past the overseers' line, the overseers sign too: picked for the person, who can still untick.
  useEffect(() => {
    if (tierNeeded) setOverseers((o) => (o.length ? o : view.overseers.map((x) => x.key)));
  }, [tierNeeded, view.overseers]);

  const totals = new Map<string, bigint>();
  for (const p of payouts) if (p.amount) totals.set(p.unit, (totals.get(p.unit) ?? 0n) + BigInt(p.amount));
  const reasonTooLong = new TextEncoder().encode(reason.trim()).length > 64;
  const ready = (!contract || payouts.length === 1) && evidence !== "incomplete" && !source && complete && enough && check.state === "ok" && !!reason.trim() && !reasonTooLong;
  const missingAsset = initialAsset && !units.includes(initialAsset);
  const build = async () => {
    if (busy || lock.current || unknown || !ready || missingAsset) return;
    if (!w.connected || !w.signedIn || w.connected.keyHash !== you)
      return w.openConnect("Sign in with the wallet named in this payment.");
    lock.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const payer = await w.payer();
      const r = await draftPaymentAction(
        network,
        view.slug,
        { payouts, signers: picked, reason: reason.trim(), link: link.trim() || undefined, evidence },
        payer,
        contractForm(contract),
      );
      if (!r.ok) {
        setProblem({
          title: r.refusal ? refusalTitle(r.refusal.label) : "Couldn’t prepare this payment",
          message: r.error,
          fix: r.refusal?.fix ?? null,
          refusal: r.refusal,
        });
        setBusy(false);
        lock.current = false;
        return;
      }
      // A prepared body has its own durable ID. Everyone, including the first
      // signer, reviews the same transaction and follows the same receipt.
      router.replace("/" + network + "/sign/" + r.value.id);
    } catch {
      setProblem({
        title: "Check your drafts",
        message: "We lost the connection. Reopen Payments and check whether this draft was saved before creating another.",
        fix: null,
      });
      setUnknown(true);
      setBusy(false);
    }
  };
  const allVisible = filtered.length > 0 && filtered.every((p) => rows[p.address]?.on);
  const selectVisible = () => {
    setProblem(null);
    setRows((old) => {
      const next = { ...old };
      for (const p of filtered) next[p.address] = { ...(next[p.address] ?? { unit: defaultUnit, amount: "" }), on: !allVisible };
      return next;
    });
  };
  const applyBulk = () => {
    setProblem(null);
    setRows((old) => {
      const next = { ...old };
      for (const p of selected) next[p.address] = { ...old[p.address], on: true, unit: bulkUnit, amount: bulk };
      return next;
    });
  };
  const options = units.map((u) => (
    <option key={u} value={u}>
      {unitInfo(u).ticker}
      {u !== "lovelace" ? " · " + u.slice(0, 6) : ""}
    </option>
  ));
  if (missingAsset)
    return (
      <section className="ledger-box">
        <h2>Asset unavailable</h2>
        <p>This token is no longer available in the account. Check the current balance before preparing a payment.</p>
        <Link className="pill mt-4" href={base}>
          View account
        </Link>
      </section>
    );
  return (
    <div className="transfer-grid">
      <fieldset disabled={busy || unknown} className="transfer-inputs">
        {view.payees.length > 0 && (
          <PayrollTools
            view={view}
            you={you}
            tokens={units.map(unitInfo)}
            unit={defaultUnit}
            recent={recent}
            repeat={repeat}
            current={
              complete
                ? payouts.map(({ address, unit, amount }) => ({ address, unit, amount, tag: rows[address].tag?.trim() }))
                : []
            }
            open={toolsOpen}
            setOpen={setToolsOpen}
            source={source}
            setSource={setSource}
            apply={applyRun}
          />
        )}
        <section className="ledger-box">
          <div className="browse-line">
            <h2 ref={recipientsHeading} tabIndex={-1} className="scroll-mt-28">Recipients</h2>
            <span>{selected.length} selected</span>
          </div>
          {initialAsset && (
            <small>
              {format(defaultUnit, available(defaultUnit))} available in {view.name}
            </small>
          )}
          {!!removed.length && (
            <div role="alert">
              <p>A recipient or asset is no longer available. Check the remaining payments before review.</p>
              <button
                className="pill mt-2"
                onClick={() =>
                  setRows((old) => Object.fromEntries(Object.entries(old).filter(([address]) => !removed.includes(address))))
                }
              >
                Remove {removed.length} unavailable
              </button>
            </div>
          )}
          {view.payees.length === 0 ? (
            <p>There are no approved recipients yet.</p>
          ) : (
            <>
              {view.payees.length > 1 && (
                <div className="transfer-filter">
                  <label className="browse-find">
                    <Search size={16} />
                    <input
                      aria-label="Find a recipient"
                      type="search"
                      placeholder="Name, address or tag"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                  </label>
                  <button className="pill" disabled={!filtered.length} onClick={selectVisible}>
                    {allVisible ? "Clear selection" : query.trim() ? "Select matches" : "Select all"}
                  </button>
                </div>
              )}
              {selected.length > 1 && (
                <details className="transfer-equal">
                  <summary>
                    <Users size={16} />
                    Pay the same amount to {selected.length} recipients
                  </summary>
                  <div className="transfer-amount">
                    {units.length > 1 && (
                      <select
                        aria-label="Shared asset"
                        value={bulkUnit}
                        onChange={(e) => {
                          setBulkUnit(e.target.value);
                          setBulk("");
                        }}
                      >
                        {options}
                      </select>
                    )}
                    <TextField
                      className="grow min-w-0"
                      label="Amount each"
                      value={bulk}
                      inputMode="decimal"
                      placeholder="0"
                      onChange={setBulk}
                      prefix={units.length === 1 ? "₳" : undefined}
                    />
                    <button
                      className="pill"
                      disabled={(paymentAmount(bulk, unitInfo(bulkUnit).decimals) ?? 0n) <= 0n}
                      onClick={applyBulk}
                    >
                      Apply to all
                    </button>
                  </div>
                </details>
              )}
              {!filtered.length && <p>No approved recipients match this search.</p>}
              <ul>
                {filtered.map((p) => {
                  const r = rows[p.address] ?? { unit: defaultUnit, on: false, amount: "" };
                  const unit = r.unit;
                  const token = unitInfo(unit);
                  const set = (patch: Partial<Row>) => change(p.address, patch);
                  const total = p.totals.find((t) => t.unit === unit);
                  const limit = view.limits.find((l) => l.unit === unit);
                  const remaining = total ? BigInt(total.total) - BigInt(total.paid) : null;
                  const other = payouts
                    .filter((x) => x.unit === unit && x.address !== p.address && x.amount)
                    .reduce((sum, x) => sum + BigInt(x.amount), 0n);
                  const overhead =
                    unit === "lovelace" ? fee + BigInt(payouts.filter((x) => x.unit !== "lovelace").length) * 1300000n : 0n;
                  const balance = available(unit);
                  const bounds = [balance - other - overhead - (unit === "lovelace" ? KEEP_LOVELACE : 0n)];
                  if (limit?.cap) bounds.push(BigInt(limit.cap) - BigInt(limit.spent) - other - overhead);
                  if (remaining !== null) bounds.push(remaining);
                  const max = bounds.reduce((a, b) => (b < a ? b : a));
                  const amount = paymentAmount(r.amount, token.decimals);
                  const error =
                    r.amount.trim() && (amount === null || amount <= 0n)
                      ? "Use a positive amount with up to " + token.decimals + " decimal places."
                      : null;
                  return (
                    <li className="transfer-row" key={p.address}>
                      <label>
                        <input
                          type="checkbox"
                          aria-label={"Pay " + p.label}
                          checked={r.on}
                          onChange={(e) => set({ on: e.target.checked })}
                        />
                        <Identicon seed={p.address} size={29} />
                        <span>
                          <b>{p.label}</b>
                          <small>
                            {shortAddress(p.address)}
                            {r.tag && " · " + r.tag}
                          </small>
                        </span>
                      </label>
                      {r.on && (
                        <div className="transfer-fields">
                          <div className="transfer-amount">
                            {units.length > 1 && (
                              <select
                                value={unit}
                                aria-label={"Asset for " + p.label}
                                onChange={(e) => set({ unit: e.target.value, amount: "" })}
                              >
                                {options}
                              </select>
                            )}
                            <TextField
                              label={"Amount to " + p.label}
                              className="grow min-w-0 [&_label]:sr-only"
                              prefix={units.length === 1 ? token.ticker : undefined}
                              inputMode="decimal"
                              value={r.amount}
                              onChange={(amount) => set({ amount })}
                              placeholder="0"
                              invalid={!!error}
                              maxLength={42}
                            />
                            {max > 0n && (
                              <button
                                className="pill"
                                title={format(unit, max)}
                                onClick={() => set({ amount: money(unit, max, token).value })}
                              >
                                Max
                              </button>
                            )}
                          </div>
                          {toolsOpen && (
                            <TextField
                              label={"Tag for " + p.label}
                              className="mt-3"
                              value={r.tag ?? ""}
                              onChange={(tag) => set({ tag })}
                              placeholder="Team, investors, marketing…"
                              maxLength={32}
                            />
                          )}
                          {error && (
                            <p className="text-refused-text" role="alert">
                              {error}
                            </p>
                          )}
                          <small>
                            {format(unit, balance)} held
                            {max > 0n
                              ? " · Up to " + format(unit, max) + (unit === "lovelace" ? " after estimated costs" : "")
                              : ""}
                          </small>
                          {remaining !== null && (
                            <small>
                              {format(unit, total!.paid)} of {format(unit, total!.total)} paid · {format(unit, remaining)}{" "}
                              remaining
                            </small>
                          )}
                          {amount && amount > 0n && usd(unit, amount, adaUsd) ? <small>{usd(unit, amount, adaUsd)}</small> : null}
                          <details>
                            <summary>Recipient address</summary>
                            <code>{p.address}</code>
                          </details>
                          {unit !== "lovelace" && (
                            <details>
                              <summary>Token identifier</summary>
                              <code>{unit}</code>
                            </details>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <Link className="transfer-manage" href={base + (view.payees.length ? "/people#payees" : "/people/recipients")}>
            {view.payees.length ? "Manage approved recipients" : "Add recipients"} <ArrowRight size={15} />
          </Link>
        </section>
        <section className="ledger-box transfer-note">
          <h2>Payment details</h2>
          <TextField
            label="Reason"
            value={reason}
            onChange={setReason}
            placeholder="What is this payment for?"
            hint="This appears on the public receipt. Keep personal details out."
            maxLength={64}
            error={reasonTooLong ? "Use up to 64 bytes." : null}
          />
          {!contract && <AttachEvidence key={evidenceKey} onChange={setEvidence} publicLink={!!link.trim()} />}
          {!evidence && (payouts.length === 1 || contract) && <ContractInput file={contract} change={attachContract}/>}
          {contract && payouts.length !== 1 && <p role="alert">Pay one recipient or remove the private contract.</p>}
          {!(evidence && (evidence === "incomplete" || evidence.kind === "link")) && (
            <TextField label="Public link (optional)" value={link} onChange={setLink} placeholder="Public report" hint="Visible to anyone with the receipt. Keep private links out." maxLength={200} />
          )}
        </section>
      </fieldset>
      <div className="transfer-review">
        <fieldset disabled={busy} className="ledger-box">
          <h2>Approvals</h2>
          {minimum>view.threshold&&<p className="text-sm">This period’s spending brings the approval requirement to {minimum} signers, including you.</p>}
          {required === 1 ? (
            <div className="transfer-signer">
              <Identicon seed={w.connected?.keyHash === you ? w.connected.address : you} size={28} />
              <div>
                {view.members.find((m) => m.key === you)?.label ?? "You"}
                <small>Only your signature is needed{view.overseers.length ? " below the oversight limit" : ""}.</small>
              </div>
            </div>
          ) : (
            <SignersPick
              members={view.members}
              threshold={required}
              you={you}
              value={selectedSigners}
              onChange={setSigners}
              label="Choose signers"
            />
          )}
          {view.overseers.length > 0 && (
            <details open={tierNeeded || undefined}>
              <summary>Additional approvals · {overseers.length}</summary>
              <p>{view.overseerThreshold} required above the spending threshold.</p>
              {view.overseers.map((m) => (
                <label key={m.key} className="flex gap-2 my-2">
                  <input
                    type="checkbox"
                    aria-label={m.label + " signs too"}
                    checked={overseers.includes(m.key)}
                    onChange={(e) => setOverseers((old) => (e.target.checked ? [...old, m.key] : old.filter((k) => k !== m.key)))}
                  />
                  {m.label}
                </label>
              ))}
            </details>
          )}
        </fieldset>
        <section className="ledger-box">
          <h2>Payment summary</h2>
          <div className="transfer-totals">
            {!selected.length && <small>Select the people you want to pay.</small>}
            {payouts.map((p) => (
              <div className="browse-line" key={p.address}>
                <span>{p.label}</span>
                <strong>{p.amount ? format(p.unit, p.amount) : "—"}</strong>
              </div>
            ))}
            {selected.length > 1 &&
              [...totals].map(([unit, total]) => (
                <div className="browse-line" key={unit}>
                  <b>Total</b>
                  <strong>{format(unit, total)}</strong>
                </div>
              ))}
            {payouts.some((p) => p.unit !== "lovelace") && (
              <small>Each token payment includes ADA. Review the exact amount before signing.</small>
            )}
          </div>
          <CheckLine check={check} view={view} payouts={payouts} adaUsd={adaUsd} network={network} onFix={applyFix} />
          {check.state === "error" && (
            <button className="pill mt-2" onClick={() => recheck((n) => n + 1)}>
              Retry check
            </button>
          )}
          {problem &&
            (problem.refusal ? (
              <RefusalBox r={problem.refusal} onFix={applyFix} depositHref={base + "/deposit"} />
            ) : (
              <Problem title={problem.title}>{problem.message}</Problem>
            ))}
          {unknown && (
            <Link href={base + "/pay"} className="pill mt-2">
              Check saved payments
            </Link>
          )}
          {source && <p>Finish or close the payroll tools above before reviewing this payment.</p>}
          {complete && !enough && <p>Choose {minimum - selectedSigners.length} more to sign.</p>}
          {evidence === "incomplete" && <p>Finish adding evidence or remove it to continue.</p>}
          {complete && !reason.trim() && <p>Add a reason before review.</p>}
          <Btn full className="mt-5" busy={busy} disabled={!ready || unknown} onClick={build}>
            {busy ? (
              "Preparing…"
            ) : !w.connected ? (
              "Connect wallet"
            ) : (
              <>
                Review payment <ArrowRight size={16} />
              </>
            )}
          </Btn>
          <small className="mt-3">Review saves a draft. You sign on the next page.</small>
        </section>
      </div>
    </div>
  );
}

export function CheckLine({
  check,
  view,
  payouts,
  adaUsd,
  network,
  onFix,
}: {
  check: Check;
  view: AccountView;
  payouts: { unit: string; amount: string }[];
  adaUsd: number | null;
  network: Network;
  onFix: (fix: Fix, r: Refusal) => void;
}) {
  if (check.state === "idle") return null;
  if (check.state === "checking")
    return (
      <div className="flex items-center gap-2 rounded-[12px] bg-sunken px-3.5 py-3 text-[13px] text-ink-2" aria-live="polite">
        <span className="size-1.5 animate-pulse rounded-[1px] bg-ink-3" /> Checking the rules…
      </div>
    );
  if (check.state === "error")
    return (
      <Problem title="Couldn't check the rules" tone="waiting">
        {check.message}
      </Problem>
    );
  if (check.state === "refused")
    return (
      <div aria-live="polite">
        <RefusalBox r={check.refusal} onFix={onFix} depositHref={`/${network}/${view.slug}/deposit`} />
      </div>
    );
  const out = new Set(payouts.filter((p) => p.amount).map((p) => p.unit));
  return (
    <div className="rounded-[12px] bg-sunken px-3.5 py-3 text-[13px] leading-[19px]" aria-live="polite">
      <div className="flex items-center gap-1.5 text-kept-text">
        <Check className="size-3.5" /> Initial checks passed
      </div>
      <ul className="mt-1 space-y-0.5 text-ink-2">
        {/* What the chain's rule will count: the payment, and on ada its fee too. */}
        {check.after
          .filter((a) => a.cap !== null && (out.has(a.unit) || a.unit === "lovelace"))
          .map((a) => {
            const l = view.limits.find((x) => x.unit === a.unit);
            const left = BigInt(a.left) > 0n ? BigInt(a.left) : 0n;
            return (
              <li key={a.unit} title={money(a.unit, left).text}>
                {moneyShort(a.unit, left).text} of the limit left this period after it
                {a.unit === "lovelace" ? ", fee included" : ""}
                {l ? ` · resets ${day(l.resetsAt)}` : ""}
              </li>
            );
          })}
        <li>
          Network fee about {moneyShort("lovelace", check.fee).text}
          {usd("lovelace", check.fee, adaUsd) ? ` (${usd("lovelace", check.fee, adaUsd)})` : ""}, paid by {view.name}
        </li>
      </ul>
    </div>
  );
}
