"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useWallet } from "../wallet";
import { SignerSet } from "../business/actions";
import { defaultSigners } from "../chain-action";
import { payrollRun } from "@/app/[network]/[project]/payroll/actions";
import { money, moneyShort, usd, type Token } from "@/lib/format";
import { displayDate } from "@/lib/pay-cycle";
import type { Price } from "@/lib/server/prices";
import type { AccountView } from "@/lib/server/accounts";
import { Rate } from "./terms";

type Due = { id: string; name: string; role: string; address: string; token: Token; amount: string; through: string; count: number };
export function RunReview({
  view,
  due,
  you,
  price,
  fee,
}: {
  view: AccountView;
  due: Due[];
  you: string;
  price: Price | null;
  fee: string;
}) {
  function capNotice(d: Due) {
    const cap = view.payees.find((x) => x.address === d.address)?.totals.find((x) => x.unit === d.token.unit);
    if (!cap) return "";
    const left = BigInt(cap.total) - BigInt(cap.paid);
    if (left >= BigInt(d.amount)) return "";
    return "Over recipient limit · " + money(d.token.unit, left, d.token).text + " left. Review limits in People.";
  }
  const payable = due.filter((x) => !capNotice(x));
  const [checked, pick] = useState(payable.map((x) => x.id)),
    [signers, set] = useState(() => defaultSigners(view.members, view.threshold, you));
  const [busy, setBusy] = useState(false),
    [error, report] = useState("");
  const w = useWallet(),
    router = useRouter();
  const selected = due.filter((x) => checked.includes(x.id));
  const totals = new Map<string, { token: Token; total: bigint }>();
  let reserve = BigInt(fee);
  for (const x of selected) {
    const unit = x.token.unit;
    totals.set(unit, { token: x.token, total: (totals.get(unit)?.total ?? 0n) + BigInt(x.amount) });
    if (unit !== "lovelace") reserve += 1300000n;
  }
  const balance = (unit: string) => BigInt(view.balances.find((b) => b.unit === unit)?.quantity ?? 0);
  const remaining = balance("lovelace") - (totals.get("lovelace")?.total ?? 0n) - reserve;
  async function approve() {
    if (!w.signedIn || w.session?.keyHash !== you) return w.openConnect();
    setBusy(true);
    report("");
    try {
      const result = await payrollRun(
        view.network,
        view.slug,
        selected.map(({ id, amount, through }) => ({ id, amount, through })),
        signers,
        await w.payer(),
      );
      if (!result.ok) report(result.error);
      else router.push(result.value);
    } catch {
      report("Check the queue before trying again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pay-split">
      <section className="panel">
        <div className="desk-row">
          <h2>Due now · {due.length}</h2>
          <button disabled={!payable.length} onClick={() => pick(checked.length ? [] : payable.map((d) => d.id))}>
            {checked.length ? "Clear" : "Select all"}
          </button>
        </div>
        {due.map((d) => (
          <label key={d.id} className="run-row">
            <input
              type="checkbox"
              disabled={!!capNotice(d)}
              checked={checked.includes(d.id)}
              onChange={(e) => pick(e.target.checked ? [...checked, d.id] : checked.filter((id) => d.id !== id))}
            />
            <span title={d.address}>
              {d.name}
              <small>
                {d.role} · {displayDate(d.through)}
                {d.count > 1 ? " · " + d.count + " cycles" : ""}
              </small>
              {capNotice(d) && <small role="alert">{capNotice(d)}</small>}
            </span>
            <span className="compensation">
              <span title={money(d.token.unit, d.amount, d.token).text}>{moneyShort(d.token.unit, d.amount, d.token).text}</span>
              <small>{usd(d.token.unit, d.amount, price?.adaUsd ?? null) ?? "No price yet"}</small>
            </span>
          </label>
        ))}
      </section>
      <section className="panel pay-summary stack">
        <h2>
          Pay {selected.length} {selected.length === 1 ? "person" : "people"}
        </h2>
        <div className="pay-rollup">
          {[...totals].map(([unit, { token, total }]) => (
            <div className="desk-row" key={unit}>
              <span>{unit === "lovelace" ? "ADA" : token.name}</span>
              <strong title={money(unit, total, token).text}>
                {moneyShort(unit, total, token).text} {usd(unit, total, price?.adaUsd ?? null)}
              </strong>
            </div>
          ))}
          <div className="desk-row">
            <span>Estimated fee</span>
            <b>{money("lovelace", fee).text}</b>
          </div>
          {reserve > BigInt(fee) && (
            <small>Includes an estimated {money("lovelace", reserve - BigInt(fee)).text} sent alongside tokens.</small>
          )}
          <div className="desk-row">
            <span>Estimated ADA left</span>
            <b title={money("lovelace", remaining).text}>{moneyShort("lovelace", remaining).text}</b>
          </div>
          <Rate price={price} test={view.network !== "mainnet"} />
        </div>
        <SignerSet {...{ view, you, signers, set }} />
        {due.length > payable.length && (
          <a className="underline" href={"/" + view.network + "/" + view.slug + "/people#payees"}>
            Review recipient limits
          </a>
        )}
        <p>Review the exact transaction and sign in your wallet next. Funds leave after all required signatures arrive.</p>
        {error && <p role="alert">{error}</p>}
        <button className="pill primary" disabled={busy || !selected.length} onClick={approve}>
          {busy ? "Preparing review…" : "Approve and pay"}
        </button>
      </section>
    </div>
  );
}
