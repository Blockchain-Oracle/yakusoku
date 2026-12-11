"use client";

// "Is anything here yours?" (the visitor's action box): an address checked against the account's
// payees, in the browser, without connecting. Connecting is only for signing.

import { useState } from "react";
import { decodeAddress } from "@/lib/address";
import { money } from "@/lib/format";
import { Label } from "@/components/yk/bits";
import { Btn, TextField } from "../form";

type Payee = { address: string; label: string; key: string; totals: { unit: string; total: string; paid: string }[] };

export function CheckBox({ name, payees, paidTo }: { name: string; payees: Payee[]; paidTo: Record<string, { unit: string; quantity: string }[]> }) {
  const [address, setAddress] = useState("");
  const [result, setResult] = useState<null | { found: false } | { found: true; payee: Payee }>(null);
  const check = () => {
    const a = address.trim();
    const key = decodeAddress(a)?.paymentHash;
    const p = payees.find((x) => x.address === a || (key && x.key === key));
    setResult(p ? { found: true, payee: p } : { found: false });
  };
  return (
    <>
      <Label>Is anything here yours?</Label>
      <h2 className="mt-2 text-[21px] leading-[26px] tracking-[-0.02em]">See what {name} pays you</h2>
      <p className="mt-1.5 text-[14px] leading-5 text-ink-2">Paste your address. You don&apos;t need to connect to look.</p>
      <div className="mt-5 space-y-3">
        <TextField label="Wallet address" value={address} onChange={(v) => (setAddress(v), setResult(null))} mono placeholder="addr_test1…" />
        <Btn full onClick={check} disabled={!address.trim()}>
          Check
        </Btn>
      </div>
      {result && (
        <div className="rise mt-4 rounded-[14px] bg-sunken p-4 text-[13.5px] leading-5">
          {result.found ? (
            <>
              <div className="text-ink">You&apos;re a payee, as {result.payee.label}.</div>
              <ul className="mt-2 space-y-1 font-mono text-[12px] text-ink-2">
                {(paidTo[result.payee.address] ?? []).map((q) => (
                  <li key={q.unit}>{money(q.unit, q.quantity).text} paid to you so far</li>
                ))}
                {result.payee.totals.map((t) => (
                  <li key={t.unit}>
                    {money(t.unit, t.paid).text} of {money(t.unit, t.total).text} total
                  </li>
                ))}
                {!(paidTo[result.payee.address] ?? []).length && !result.payee.totals.length && <li>Nothing paid yet.</li>}
              </ul>
            </>
          ) : (
            <span className="text-ink-2">This address isn&apos;t one of {name}&apos;s payees. Money can&apos;t leave to it.</span>
          )}
        </div>
      )}
      <p className="mt-4 text-center text-[12.5px] text-ink-3">Connecting is only for signing and adding money.</p>
    </>
  );
}
