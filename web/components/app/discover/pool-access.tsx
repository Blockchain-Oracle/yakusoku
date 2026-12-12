"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useWallet } from "../wallet";
import { SignerSet } from "../business/actions";
import { defaultSigners } from "../chain-action";
import { allowPool } from "@/app/[network]/[project]/launch/liquidity";
import type { AccountView } from "@/lib/server/accounts";
export function PoolAccess({ view, you, unit }: { view: AccountView; you: string; unit: string }) {
  const [signers, set] = useState(() => defaultSigners(view.members, view.threshold, you));
  const [busy, start] = useState(false),
    [error, report] = useState("");
  const w = useWallet(),
    router = useRouter();
  return (
    <div className="pay-fields">
      <SignerSet {...{ view, you, signers, set }} />
      <button
        className="pill"
        disabled={busy}
        onClick={async () => {
          if (!w.signedIn || w.session?.keyHash !== you) return w.openConnect();
          start(true);
          try {
            const r = await allowPool(view.network, view.slug, unit, signers, await w.payer());
            if (r.href) router.push(r.href);
            else report(r.error ?? "Please refresh.");
          } catch {
            report("Review pending changes before trying again.");
          } finally {
            start(false);
          }
        }}
      >
        {busy ? "Preparing…" : "Review pool permissions"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

import { fundPool } from "@/app/[network]/[project]/launch/liquidity";
import { parseAmount, quantity } from "@/lib/format";

export function PoolForm({
  view,
  you,
  unit,
  ticker,
  decimals,
  available,
  planned,
}: {
  planned?: string;
  view: AccountView;
  you: string;
  unit: string;
  ticker: string;
  decimals: number;
  available: string;
}) {
  const [signers, set] = useState(() => defaultSigners(view.members, view.threshold, you));
  const [busy, start] = useState(false),
    [error, report] = useState("");
  const [ada, setAda] = useState(""),
    [tokens, setTokens] = useState(planned ? quantity(planned, decimals).replace(/,/g, "") : ""),
    [date, setDate] = useState("");
  const w = useWallet(),
    router = useRouter();
  const a = parseAmount(ada, 6),
    b = parseAmount(tokens, decimals);
  const ok = !!(a && b && a > 0n && b > 0n && b <= BigInt(available));
  const balance = view.balances.find((x) => x.unit === "lovelace")?.quantity ?? "0";
  return (
    <form
      className="pay-fields pool-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!w.signedIn || w.session?.keyHash !== you) return w.openConnect();
        start(true);
        report("");
        try {
          const r = await fundPool(view.network, view.slug, unit, signers, await w.payer(), { ada, tokens, date });
          if (r.href) router.push(r.href);
          else report(r.error ?? "Please refresh.");
        } catch {
          report("Refresh the treasury balances and try again.");
        } finally {
          start(false);
        }
      }}
    >
      <p>Choose the opening price with the two reserves. The pool charges a 0.30% trading fee in both directions.</p>
      <div className="pool-entries">
        <label>
          ADA reserve
          <input required inputMode="decimal" value={ada} onChange={(e) => setAda(e.target.value)} placeholder="0.00" />
          <small>{quantity(balance, 6)} ADA in treasury</small>
        </label>
        <label>
          Token reserve
          <input required inputMode="decimal" value={tokens} onChange={(e) => setTokens(e.target.value)} placeholder="0.00" />
          <small>
            {quantity(available, decimals)} {ticker} in treasury
          </small>
        </label>
        <label>
          Unlock LP on
          <input required type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <small>00:00 UTC</small>
        </label>
      </div>
      <strong aria-live="polite">
        {ok
          ? "1 " +
            ticker +
            " = " +
            (Number(a) / 1e6 / (Number(b) / 10 ** decimals)).toLocaleString("en-US", { maximumSignificantDigits: 7 }) +
            " ADA"
          : ada && tokens
            ? "Check both reserves against treasury balances."
            : "Enter reserves to see the starting price."}
      </strong>
      <p>
        The treasury also provides 4.5 ADA held by the pool, minimum ADA for the factory and lock, and the network fee. Review the
        exact amounts before signing.
      </p>
      <p>
        All available LP tokens stay locked for this account until the date above. You cannot withdraw liquidity or migrate it during
        the lock. Swaps require a running Minswap batcher on this network.
      </p>
      <SignerSet {...{ view, you, signers, set }} />
      <button type="submit" className="pill" disabled={!ok || !date || busy}>
        {busy ? "Checking the factory…" : "Review pool creation"}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
