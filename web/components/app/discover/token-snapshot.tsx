import Link from "next/link";
import { NETWORK } from "@/lib/networks";
import { shortAddress, decodeAddress } from "@/lib/address";
import { quantity, moment, moneyShort } from "@/lib/format";
import { shareOf } from "@/lib/token-distribution";
import { schedulePath } from "@/lib/schedule-list";
import type { reserveQuote } from "@/lib/server/minswap";
import { assetPrices, adaPrice } from "@/lib/server/prices";
import { holdings, lockedSupply } from "@/lib/server/token-distribution";
import type { AccountView, ProjectRow } from "@/lib/server/accounts";
import type { GovernView } from "@/lib/server/govern";
import { TokenShare } from "./token-share";

export async function TokenSnapshot({
  token,
  view,
  row,
  active,
}: {
  active?: Awaited<ReturnType<typeof reserveQuote>>;
  token: NonNullable<GovernView["token"]>;
  view: AccountView;
  row: ProjectRow;
}) {
  if (!token.unit) return null;
  const n = view.network,
    base = "/" + n + "/" + view.slug,
    unit = token.unit,
    total = BigInt(token.supply);
  const [holders, locks, price, reference, lpLocks] = await Promise.all([
    holdings(n, unit, token.supply).catch(() => null),
    lockedSupply(row, unit, token.supply).catch(() => null),
    assetPrices(n, [unit])
      .then((r) => r.get(unit))
      .catch(() => null),
    active ? adaPrice(n) : null,
    active ? lockedSupply(row, active.lpUnit, String(active.liquidity)).catch(() => null) : null,
  ]);
  const exact = (value: string | bigint) => quantity(value, token.decimals) + " " + token.ticker;
  const amount = (value: string | bigint) => moneyShort(unit, value, { ...token, unit }).value + " " + token.ticker;
  const names = new Map(
    [...token.holders, ...view.payees, ...view.members].flatMap((x) => (x.address ? [[x.address, x.label] as const] : [])),
  );
  names.set(view.addresses.wallet, "Project treasury");
  if (active) names.set(active.address, "Minswap V2 pool");
  const bucket = holders?.filter((h) => h.address !== view.addresses.wallet && decodeAddress(h.address)?.keyPayment);
  const addresses = new Set(bucket?.map((h) => decodeAddress(h.address)?.paymentHash));
  return (
    <section className="token-snapshot ledger-box">
      <div className="token-metrics">
        <div>
          <small>Fixed supply</small>
          <strong title={exact(total)}>{amount(total)}</strong>
          <small>{shareOf(BigInt(token.inWallet), total)} in treasury</small>
        </div>
        <div>
          <small>Holder wallets</small>
          <strong>{holders ? addresses.size : "Unavailable"}</strong>
          <small>{holders ? holders.length + " holding addresses incl. scripts" : "Waiting for balances to match supply"}</small>
        </div>
        <div>
          <small>Locked in schedules</small>
          <strong>{locks ? shareOf(locks.amount, total) : "Unavailable"}</strong>
          <small>{locks ? exact(locks.amount) : "Schedules could not be verified"}</small>
        </div>
        <div>
          <small>{active ? "Pool price" : "Market price"}</small>
          {active ? (
            <>
              <strong>{active.adaPerToken.toLocaleString("en-US", { maximumSignificantDigits: 6 })} ADA</strong>
              <small>
                {reference
                  ? "≈ $" +
                    (active.adaPerToken * reference.adaUsd).toLocaleString("en-US", { maximumSignificantDigits: 5 }) +
                    " · test estimate"
                  : NETWORK[n].label + " reserves"}
              </small>
            </>
          ) : (
            <>
              <strong>{price?.usd ? "≈ $" + price.usd.toLocaleString("en-US", { maximumSignificantDigits: 5 }) : "No quote"}</strong>
              <small>{price?.usd ? price.source + " · " + moment(price.at) : "No verified price on " + NETWORK[n].label}</small>
            </>
          )}
        </div>
      </div>
      {active && (
        <div id="pool" className="active-pool">
          <h2>Minswap V2 · ADA / {token.ticker}</h2>
          <p>
            {quantity(active.ada, 6)} ADA + {exact(active.tokens)} in reserves · {Number(active.feeA) / 100}% /{" "}
            {Number(active.feeB) / 100}% fees · {NETWORK[n].label}
          </p>
          {lpLocks?.live.length ? (
            lpLocks.live.map((s) => (
              <p key={s.id}>
                <Link className="back-link" href={schedulePath(n, view.slug, s.id)}>
                  {quantity(s.total, 0)} LP · {s.state === "recoverable" ? "Return to treasury" : "Locked until " + moment(s.end)}
                </Link>
              </p>
            ))
          ) : (
            <p>{lpLocks ? "No project LP lock found" : "LP lock unavailable"}</p>
          )}
          <p>Reserve ratio only. Test tokens have no cash value. Orders require a batcher.</p>
          <details>
            <summary>Pool on chain</summary>
            <p className="break-all">{active.address}</p>
            <p className="break-all">
              Output · {active.ref.txHash}#{active.ref.outputIndex}
            </p>
            <p className="break-all">LP · {active.lpUnit}</p>
          </details>
        </div>
      )}
      <div className="token-records">
        <details open>
          <summary>Current distribution</summary>
          {!holders ? (
            <p>Current address balances are incomplete. Check the issuance receipt below.</p>
          ) : (
            <>
              <p>Wallet count groups addresses by payment key. Treasury and contract balances are listed separately.</p>
              {holders.slice(0, 10).map((h) => (
                <div key={h.address} className="token-owner">
                  <span title={h.address}>
                    {names.get(h.address) ||
                      (decodeAddress(h.address)?.keyPayment ? shortAddress(h.address) : "Contract · " + shortAddress(h.address))}
                  </span>
                  <b title={exact(h.quantity)}>{amount(h.quantity)}</b>
                  <small>{shareOf(BigInt(h.quantity), total)}</small>
                </div>
              ))}
              {holders.length > 10 && <small>Showing the ten largest addresses.</small>}
            </>
          )}
        </details>
        <details open>
          <summary>Unlocks</summary>
          <p>Only unvested amounts count as locked. Already claimable balances are excluded.</p>
          {locks && !locks.live.length && <p>No open release schedules for {token.ticker}.</p>}
          {locks?.live.slice(0, 6).map((s) => (
            <Link key={s.id} href={schedulePath(n, view.slug, s.id)} className="token-release">
              <b>{s.recipient.label}</b>
              <span>{exact(BigInt(s.total) - BigInt(s.vested))} locked</span>
              <small>
                {s.next === null
                  ? "Fully vested"
                  : s.state === "releasing"
                    ? "Releasing until " + moment(s.end)
                    : "Next unlock " + moment(s.cliff ?? s.next)}
              </small>
            </Link>
          ))}
          <Link className="back-link" href={base + "/vesting"}>
            All release schedules ↗
          </Link>
        </details>
      </div>
      <TokenShare path={base + "/launch"} name={token.name} ticker={token.ticker} network={NETWORK[n].label} />
    </section>
  );
}
