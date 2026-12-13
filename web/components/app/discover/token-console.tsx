import Link from "next/link";
import { ArrowRight, ArrowUpRight, Check } from "lucide-react";
import type { Network } from "@/lib/networks";
import { explorerTx } from "@/lib/networks";
import { quantity, moment, duration } from "@/lib/format";
import { shareOf } from "@/lib/token-distribution";
import type { reserveQuote } from "@/lib/server/minswap";
import { adaPrice } from "@/lib/server/prices";
import { lockedSupply } from "@/lib/server/token-distribution";
import { decodeAddress } from "@/lib/address";
import type { AccountView, ProjectRow } from "@/lib/server/accounts";
import type { GovernView } from "@/lib/server/govern";
import { governOf } from "@/lib/server/govern";

type Item = { done: boolean; title: string; detail: string; href?: string; act?: string };

/**
 * The signers' console on the token page: what a holder checks before trusting the token, the
 * project's share of the Minswap pool, and every move the project can make with the token. Every
 * line is read from the chain or the project's records; every button opens an existing flow.
 */
export async function TokenConsole({
  network,
  view,
  row,
  token,
  active,
  g,
  signer,
}: {
  network: Network;
  view: AccountView;
  row: ProjectRow;
  token: NonNullable<GovernView["token"]> & { unit: string };
  active: Awaited<ReturnType<typeof reserveQuote>> | null | undefined;
  g: GovernView;
  signer: boolean;
}) {
  const base = "/" + network + "/" + view.slug,
    unit = token.unit,
    total = BigInt(token.supply),
    act = signer && view.mode !== "community";
  const [locks, lpLocks, reference] = await Promise.all([
    lockedSupply(row, unit, token.supply).catch(() => null),
    active ? lockedSupply(row, active.lpUnit, String(active.liquidity)).catch(() => null) : null,
    active ? adaPrice(network).catch(() => null) : null,
  ]);
  const amount = (v: string | bigint) => quantity(v, token.decimals) + " " + token.ticker;
  const issuance = governOf(row).token?.issuance;
  const receipt = (hash: string | undefined, id: string | undefined) =>
    id ? "/" + network + "/sign/" + id : hash ? (explorerTx(network, hash) ?? base + "/proof") : undefined;
  const vest = token.budgets?.filter((b) => b.category === "team" || b.category === "investor") ?? [];
  // Schedules pay personal wallets the rules approve (the vesting form asks for one first).
  const recipients = view.payees.some((p) => decodeAddress(p.address)?.keyPayment);
  const treasuryLp = active ? BigInt(view.balances.find((b) => b.unit === active.lpUnit)?.quantity ?? "0") : 0n;
  const lockedLp = lpLocks?.amount ?? 0n;
  const liveLp = lpLocks?.live.filter((s) => s.state !== "recoverable") ?? [];

  const checks: Item[] = [
    {
      done: true,
      title: "Supply issued once",
      detail: amount(total) + ", minted by a one-time policy. Nobody can mint more.",
      href: receipt(issuance?.hash, g.mintItem?.id),
      act: "Issuance receipt",
    },
    token.holders.length === 0
      ? { done: true, title: "Supply starts in the treasury", detail: "No initial recipients: every " + token.ticker + " leaves only by a payment the rules allow." }
      : g.steps.holders === "done"
        ? { done: true, title: "First distribution sent", detail: token.holders.length + (token.holders.length === 1 ? " initial recipient" : " initial recipients") + " paid.", href: receipt(issuance?.distribution, g.handoutItem?.id), act: "Distribution receipt" }
        : { done: false, title: "First distribution sent", detail: "The initial recipients haven't been paid yet.", href: "#launch-step", act: signer ? "Send it" : "See the step" },
    ...(vest.length
      ? [
          {
            done: !!locks?.live.length,
            title: "Team and investor tokens on a schedule",
            detail: locks
              ? locks.live.length
                ? amount(locks.amount) + " still locked in " + locks.live.length + (locks.live.length === 1 ? " schedule" : " schedules") + "."
                : "The plan sets " + vest.map((b) => amount(b.amount)).join(" and ") + " to vest; no schedule holds them yet." +
                  (act && !recipients ? " A schedule pays a personal wallet, so add the team's wallets as recipients first." : "")
              : "Schedules couldn't be read just now.",
            href: act && !recipients ? base + "/people/recipients" : base + "/vesting/new?asset=" + unit + "&allocation=" + vest[0]!.category,
            act: act && !locks?.live.length ? (recipients ? "Schedule them" : "Add recipients") : undefined,
          },
        ]
      : []),
    active
      ? { done: true, title: "Tradable on Minswap", detail: quantity(active.ada, 6) + " ADA + " + amount(active.tokens) + " in the pool.", href: "#trade", act: "Trade" }
      : { done: false, title: "Tradable on Minswap", detail: "No ADA / " + token.ticker + " pool yet, so nobody can buy or sell it.", href: "#pool", act: act ? "Open the pool" : undefined },
    ...(active
      ? [
          {
            done: liveLp.length > 0,
            title: "Liquidity locked",
            detail: liveLp.length
              ? quantity(lockedLp, 0) + " LP locked until " + moment(Math.max(...liveLp.map((s) => s.end))) + "."
              : treasuryLp > 0n
                ? quantity(treasuryLp, 0) + " LP sit unlocked in the treasury, so the signers could withdraw the pool."
                : "The project holds no LP tokens for this pool.",
            href: base + "/vesting/new?mode=lock&asset=" + active.lpUnit,
            act: act && treasuryLp > 0n ? "Lock LP tokens" : undefined,
          },
        ]
      : []),
    {
      done: view.noticeMs >= 86_400_000,
      title: "Rule changes wait in public",
      detail:
        "A change to signers, payees or limits waits " +
        duration(view.noticeMs) +
        (view.noticeMs >= 86_400_000
          ? ", so holders see it coming."
          : ". It was set when the project opened and can't change; a day or longer gives holders more warning."),
      href: base + "/proof#people",
      act: "See the rules",
    },
    {
      done: !!(token.logo && token.description),
      title: "Name, artwork and description",
      detail: token.logo && token.description ? token.description : "Set when the token is issued; " + (token.logo ? "the description" : "the artwork") + " was left out.",
    },
  ];
  const ready = checks.filter((c) => c.done).length;

  const share = active && active.liquidity > 0n ? Number(((treasuryLp + lockedLp) * 1_000_000n) / active.liquidity) / 1_000_000 : 0;
  const shareAda = active ? (Number(active.ada) / 1e6) * share : 0,
    shareTokens = active ? (Number(active.tokens) / 10 ** token.decimals) * share : 0;

  const moves: { href: string; title: string; detail: string }[] = act
    ? [
        ...(BigInt(token.inWallet) > 0n
          ? [
              { href: base + "/pay/new?asset=" + encodeURIComponent(unit), title: "Send " + token.ticker, detail: "Pay contributors or partners from the treasury." },
              { href: base + "/vesting/new?asset=" + encodeURIComponent(unit), title: "Vest or stream " + token.ticker, detail: "Release it over time; the schedule is enforced on chain." },
              { href: base + "/campaigns?new=1&allocation=airdrop", title: "Airdrop to a list", detail: "Publish a list of wallets; each collects its share." },
              { href: base + "/campaigns?new=1&allocation=campaign", title: "Run a reward campaign", detail: "Pay a community campaign from its own budget." },
            ]
          : []),
        ...(active && treasuryLp > 0n
          ? [{ href: base + "/vesting/new?mode=lock&asset=" + active.lpUnit, title: "Lock LP tokens", detail: "Holders see the pool can't be pulled before the date." }]
          : []),
        ...(!active ? [{ href: "#pool", title: "Open the Minswap pool", detail: "Pair " + token.ticker + " with ADA so anyone can trade it." }] : []),
        { href: base + "/proof", title: "Public proof", detail: "The rules, scripts and receipts holders can check." },
      ]
    : view.mode === "community" && signer
      ? [{ href: base + "/govern", title: "Propose a " + token.ticker + " payment", detail: "Holders vote. If the proposal passes, stewards must sign the payment." }]
      : [];

  return (
    <section id="manage" className="token-console ledger-box" aria-labelledby="manage-title">
      <div className="console-head">
        <div>
          <h2 id="manage-title">Manage this token</h2>
          <p>{signer ? "Only the project's signers see this panel." : "You oversee this project; signers act from here."}</p>
        </div>
        <strong className="console-score">
          {ready} of {checks.length} checks
        </strong>
      </div>
      <div className="console-grid">
        <div>
          <h3>What holders check</h3>
          <ul className="console-checks">
            {checks.map((c) => (
              <li key={c.title} data-done={c.done}>
                <span className="console-mark" aria-label={c.done ? "Done" : "Not yet"}>
                  {c.done && <Check size={13} strokeWidth={3} />}
                </span>
                <div>
                  <b>{c.title}</b>
                  <small>{c.detail}</small>
                </div>
                {c.href && c.act && (
                  <Link className="back-link" href={c.href}>
                    {c.act} {c.href.startsWith("http") ? <ArrowUpRight size={14} /> : <ArrowRight size={14} />}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="console-side">
          {active && (
            <div className="console-pool">
              <h3>Project&apos;s pool position</h3>
              {treasuryLp + lockedLp > 0n ? (
                <>
                  <strong>{(share * 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}% of the pool</strong>
                  <p>
                    Worth {shareAda.toLocaleString("en-US", { maximumFractionDigits: 2 })} ADA +{" "}
                    {shareTokens.toLocaleString("en-US", { maximumFractionDigits: 2 })} {token.ticker} now
                    {reference ? " (≈ $" + (shareAda * 2 * reference.adaUsd).toLocaleString("en-US", { maximumFractionDigits: 2 }) + ", test estimate)" : ""}.
                  </p>
                  <small>
                    {quantity(treasuryLp, 0)} LP in the treasury · {quantity(lockedLp, 0)} LP locked. Each trade pays{" "}
                    {Number(active.feeA) / 100}% into the pool, so this share grows with volume.
                  </small>
                </>
              ) : (
                <p>The project holds no LP tokens for this pool.</p>
              )}
            </div>
          )}
          {moves.length > 0 && (
            <div>
              <h3>Do something with {token.ticker}</h3>
              <ul className="console-moves">
                {moves.map((m) => (
                  <li key={m.title}>
                    <Link href={m.href}>
                      <b>
                        {m.title} <ArrowRight size={14} />
                      </b>
                      <small>{m.detail}</small>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
