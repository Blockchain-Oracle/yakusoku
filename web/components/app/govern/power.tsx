import Link from "next/link";
import type { GovernView, ProposalView } from "@/lib/server/govern";
import type { AccountView } from "@/lib/server/accounts";
import { counted, tokenAmount } from "@/lib/format";
import { votingPower } from "@/lib/governance-power";
import { pricedBalances, adaPrice } from "@/lib/server/prices";
import { holdings } from "@/lib/server/token-distribution";
import { decodeAddress } from "@/lib/address";

type Props = { g: GovernView; you: string | null; base: string; proposal?: ProposalView };
export function Power({ g, you, base, proposal: p }: Props) {
  const t = g.token;
  if (!t?.unit || !g.dao) return null;
  const tok = { ...t, unit: t.unit };
  const amount = (n: bigint) => tokenAmount(tok, n);
  const v = votingPower(g.stakes, you, g.dao.thresholds.vote, p);
  const closed = p && (p.ended || !["draft", "voting"].includes(p.phase));
  const action = v.backing ? "back this draft" : "vote";
  return (
    <section className="voting-power ledger-box">
      <small>{closed ? "Current voting power" : "Your voting power"}</small>
      <strong>{you ? amount(v.total) : "Connect a wallet"}</strong>
      <p>
        {!you
          ? "Connect to check your stake and delegations."
          : closed
            ? "Voting is closed. Current stake may differ from the amounts in the record."
            : !v.total
              ? v.given
                ? "You delegated your stake. The delegate controls those votes."
                : "Stake at least " + amount(v.need) + " in one position to " + action + "."
              : !v.next
                ? v.held
                  ? v.total === v.held ? "All of your voting power is committed to this proposal." : "No other position meets the voting minimum."
                  : "You need at least " + amount(v.need) + " in a single position to " + action + "."
                : p
                  ? "Your next " + (v.backing ? "endorsement" : "vote") + " uses " + amount(v.next) + " from one eligible position."
                  : "You control " +
                    amount(v.available) +
                    " in positions that meet the voting minimum. Each proposal checks which positions you have used."}
      </p>
      {!!v.delegated && <p>Delegated to you · {amount(v.delegated)}</p>}
      {!!v.held && <p>Already committed here · {amount(v.held)}</p>}
      {you && !closed && (
        <Link className="back-link" href={base + "/govern#positions"}>
          Manage stake
        </Link>
      )}
    </section>
  );
}

export async function CommunitySummary({ view, g, base }: { view: AccountView; g: GovernView; base: string }) {
  const token = g.token;
  const [balances, rows] = await Promise.all([
    adaPrice(view.network)
      .then((a) => pricedBalances(view.network, view.balances, a, view.tokens))
      .catch(() => []),
    token?.unit ? holdings(view.network, token.unit, token.supply).catch(() => null) : null,
  ]);
  const priced = balances.filter((b) => b.amount != null);
  const dollars = priced.reduce((s, b) => s + (b.amount ?? 0), 0);
  const wallets = rows
    ? new Set(
        rows.flatMap((h) => {
          const a = decodeAddress(h.address);
          return a?.keyPayment ? [a.paymentHash] : [];
        }),
      ).size
    : null;
  const voting = g.proposals.filter((p) => p.phase === "voting").length;
  return (
    <section className="token-metrics community-overview">
      <div>
        <small>Treasury · priced assets</small>
        <strong>
          {priced.length
            ? "≈ $" + dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            : "No quote"}
        </strong>
        <small>
          {view.network !== "mainnet" ? "Test estimate · " : ""}
          {balances.length - priced.length} unpriced
        </small>
      </div>
      <div>
        <small>Voting now</small>
        <strong>{voting}</strong>
        <Link className="back-link" href="#proposals">
          {counted(g.proposals.length + g.ended.length, "proposal")}
        </Link>
      </div>
      <div>
        <small>Holder wallets</small>
        <strong>{wallets ?? "Unavailable"}</strong>
        <Link className="back-link" href={base + "/launch"}>
          {token?.ticker} distribution
        </Link>
      </div>
      <div>
        <small>Stakers</small>
        <strong>{new Set(g.stakes.map((s) => s.owner)).size}</strong>
        <Link className="back-link" href="#stakes">
          {new Set(g.stakes.map((s) => s.delegate ?? s.owner)).size} voting wallets
        </Link>
      </div>
    </section>
  );
}
