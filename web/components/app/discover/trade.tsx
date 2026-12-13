"use client";

// Buy and sell a project's token through its Minswap V2 pool, with the live price from the pool's
// reserves (the page re-reads them on every block). The wallet signs a market order holding the amount,
// the batcher fee and a deposit; Minswap's batcher fills it (a ₳5 Preprod buy filled in 31 seconds) and
// pays the wallet. If the price moves past the minimum, Minswap returns the order instead. Yakusoku never holds the money.

import Link from "next/link";
import { ArrowDownUp, Check, ExternalLink, LoaderCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ChainActionButton } from "../chain-action";
import { explorerTx, type Network } from "@/lib/networks";
import { quantity, shortHash } from "@/lib/format";
import { swapOpenOrdersAction, swapOrderStateAction } from "@/lib/swap-actions";
import { useWallet } from "../wallet";
import { cn } from "@/lib/utils";

export type TradeProps = {
  network: Network;
  slug: string;
  unit: string;
  ticker: string;
  decimals: number;
  /** Pool reserves in base units: lovelace and token units. */
  ada: string;
  tokens: string;
  /** Pool fee numerators over 10,000 for ada → token (A) and token → ada (B). */
  feeA: string;
  feeB: string;
  adaUsd: number | null;
};

const FEE_DENOMINATOR = 10_000n;
const ORDER_FEE = 2_000_000n;
/** ADA the order holds so the batcher can send the result home; it comes back with it. */
const ORDER_DEPOSIT = 2_000_000n;
const swapOut = (rIn: bigint, rOut: bigint, amountIn: bigint, fee: bigint) => {
  if (rIn <= 0n || rOut <= 0n || amountIn <= 0n) return 0n;
  const inWithFee = (FEE_DENOMINATOR - fee) * amountIn;
  return (inWithFee * rOut) / (FEE_DENOMINATOR * rIn + inWithFee);
};
/** "12.5" in a token with `decimals` places → base units, or null when it isn't a number. */
function toBase(text: string, decimals: number): bigint | null {
  const t = text.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(t) || t === "" || t === ".") return null;
  const [whole = "0", frac = ""] = t.split(".");
  if (frac.length > decimals) return null;
  return BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0");
}
const pct = (x: number) => (x < 0.01 ? "under 0.01 %" : x.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " %");

/** ₳ per token at these reserves. */
export function poolPrice(ada: string, tokens: string, decimals: number) {
  const a = Number(ada) / 1e6,
    t = Number(tokens) / 10 ** decimals;
  return t > 0 ? a / t : 0;
}
export function priceText(p: number) {
  return p.toLocaleString("en-US", { maximumSignificantDigits: 4 });
}

export function TradePanel(p: TradeProps) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [text, setText] = useState("");
  const [slip, setSlip] = useState(2);
  const [order, setOrder] = useState<{ hash: string; side: "buy" | "sell"; label: string } | null>(null);
  const inDecimals = side === "buy" ? 6 : p.decimals,
    outDecimals = side === "buy" ? p.decimals : 6;
  const inName = side === "buy" ? "₳" : p.ticker,
    outName = side === "buy" ? p.ticker : "₳";
  const reserves = { ada: BigInt(p.ada), tokens: BigInt(p.tokens) };
  const amountIn = toBase(text, inDecimals);
  const q = useMemo(() => {
    if (!amountIn || amountIn <= 0n) return null;
    const [rIn, rOut, fee] = side === "buy" ? [reserves.ada, reserves.tokens, BigInt(p.feeA)] : [reserves.tokens, reserves.ada, BigInt(p.feeB)];
    const out = swapOut(rIn, rOut, amountIn, fee);
    const ideal = Number(amountIn) * (Number(rOut) / Number(rIn));
    const impact = ideal > 0 ? Math.max(0, (1 - Number(out) / ideal) * 100 - Number(fee) / 100) : 0;
    const min = (out * BigInt(Math.round((100 - slip) * 100))) / 10_000n;
    return { out, min, impact, fee: Number(fee) / 100 };
    // reserves change on every block; their strings are the dependency
  }, [amountIn, side, p.ada, p.tokens, p.feeA, p.feeB, slip]); // eslint-disable-line react-hooks/exhaustive-deps
  const price = poolPrice(p.ada, p.tokens, p.decimals);
  const quick = side === "buy" ? ["10", "50", "100", "500"] : ["100", "1000", "10000"];
  const tooBig = !!amountIn && (side === "buy" ? amountIn * 2n > reserves.ada : amountIn * 2n > reserves.tokens);
  const ready = !!q && q.min > 0n && !tooBig;

  return (
    <section className="trade-box" id="trade" aria-label={"Trade " + p.ticker}>
      <div className="trade-head">
        <h2>Trade {p.ticker}</h2>
        <span className="trade-price">
          ₳ {priceText(price)}
          {p.adaUsd ? <small> ≈ ${priceText(price * p.adaUsd)}</small> : null}
        </span>
      </div>
      <div className="trade-sides" role="tablist" aria-label="Buy or sell">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={side === s}
            className={cn(side === s && "on", s)}
            onClick={() => {
              setSide(s);
              setText("");
            }}
          >
            {s === "buy" ? "Buy" : "Sell"}
          </button>
        ))}
      </div>
      <label className="trade-field">
        <span>You pay</span>
        <div>
          <input
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label={"Amount of " + inName + " to pay"}
          />
          <b>{inName}</b>
        </div>
      </label>
      <div className="trade-quick">
        {quick.map((v) => (
          <button key={v} className="pill" onClick={() => setText(v)}>
            {side === "buy" ? "₳ " + v : Number(v).toLocaleString("en-US")}
          </button>
        ))}
      </div>
      <div className="trade-arrow" aria-hidden>
        <ArrowDownUp size={15} />
      </div>
      <div className="trade-field out">
        <span>You receive about</span>
        <div>
          <output>{q ? quantity(q.out, outDecimals, side === "buy" ? Math.min(outDecimals, 4) : 4) : "0"}</output>
          <b>{outName}</b>
        </div>
      </div>
      {amountIn === null && text.trim() !== "" && <p className="trade-note" role="alert">Enter a number with at most {inDecimals} decimal places.</p>}
      {tooBig && <p className="trade-note" role="alert">That's more than half the pool. Try a smaller amount.</p>}
      <dl className="trade-terms">
        <div>
          <dt>At least</dt>
          <dd>{q ? quantity(q.min, outDecimals, 4) + " " + outName : "–"}</dd>
        </div>
        <div>
          <dt>Price impact</dt>
          <dd>{q ? pct(q.impact) : "–"}</dd>
        </div>
        <div>
          <dt>Pool fee</dt>
          <dd>{(Number(side === "buy" ? p.feeA : p.feeB) / 100).toLocaleString("en-US")} %</dd>
        </div>
        <div>
          <dt>Minswap order fee</dt>
          <dd>up to ₳ {quantity(ORDER_FEE, 6, 0)} · the unused part comes back</dd>
        </div>
        <div>
          <dt>Deposit</dt>
          <dd>₳ {quantity(ORDER_DEPOSIT, 6, 0)} · comes back with what you receive</dd>
        </div>
        <div>
          <dt>If the price moves</dt>
          <dd className="trade-slip">
            {[1, 2, 5].map((s) => (
              <button key={s} className={cn("pill", slip === s && "on")} aria-pressed={slip === s} onClick={() => setSlip(s)}>
                {s} %
              </button>
            ))}
          </dd>
        </div>
      </dl>
      <ChainActionButton
        network={p.network}
        slug={p.slug}
        full
        disabled={!ready}
        connect={"Connect a wallet to " + side + " " + p.ticker + "."}
        what={(side === "buy" ? "Buy " : "Sell ") + p.ticker + " on Minswap"}
        sentLine="Order sent to Minswap."
        action={() =>
          ready && amountIn
            ? { kind: "swap", unit: p.unit, side, amount: String(amountIn), min: String(q!.min) }
            : "Enter an amount first."
        }
        onSent={(hash) =>
          setOrder({
            hash,
            side,
            label: (side === "buy" ? "Buying " : "Selling ") + p.ticker,
          })
        }
      >
        {side === "buy" ? "Buy " + p.ticker : "Sell " + p.ticker}
      </ChainActionButton>
      <p className="trade-fine">
        Orders go to Minswap&apos;s order contract, and Minswap&apos;s batcher fills them against this token&apos;s pool.{" "}
        An open order stays yours until it fills, and Cancel below returns everything in it.{" "}
        If the price moves past your minimum, Minswap returns your {inName} instead.
      </p>
      {order && <OrderStatus network={p.network} {...order} />}
      <YourOrders {...p} bump={order?.hash ?? ""} />
    </section>
  );
}

function OrderStatus({ network, hash, label }: { network: Network; hash: string; side: "buy" | "sell"; label: string }) {
  const [state, setState] = useState<"waiting" | "open" | "done">("waiting");
  useEffect(() => {
    if (state === "done") return;
    let stop = false;
    const tick = async () => {
      const s = await swapOrderStateAction(network, hash).catch(() => "waiting" as const);
      if (!stop) setState(s);
    };
    void tick();
    const id = setInterval(tick, 8000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [network, hash, state]);
  const link = explorerTx(network, hash);
  return (
    <div className="trade-order" role="status">
      {state === "done" ? <Check size={16} /> : <LoaderCircle size={16} className="animate-spin" />}
      <div>
        <strong>{state === "done" ? label + ": done" : state === "open" ? label + ": waiting for Minswap" : label + ": order on its way"}</strong>
        <small>
          {state === "done"
            ? "Minswap processed your order. Your wallet has the result (or your refund, if the price moved)."
            : state === "open"
              ? "Your order is on chain. Minswap usually fills it within a minute."
              : "Waiting for the network to include your order."}
        </small>
      </div>
      {link && (
        <Link href={link} target="_blank" rel="noreferrer" className="back-link">
          {shortHash(hash)} <ExternalLink size={13} />
        </Link>
      )}
    </div>
  );
}

/** The pool's price over its recorded states, and its latest swaps. */
export function PoolChart({
  network,
  points,
  trades,
  ticker,
  decimals,
}: {
  network: Network;
  points: { at: number; ada: string; tokens: string }[];
  trades: { at: number; side: "buy" | "sell"; ada: string; tokens: string; hash: string }[];
  ticker: string;
  decimals: number;
}) {
  const prices = points.map((x) => poolPrice(x.ada, x.tokens, decimals));
  const W = 560,
    H = 140;
  let path = "";
  if (prices.length > 1) {
    const lo = Math.min(...prices),
      hi = Math.max(...prices);
    const span = hi - lo || hi || 1;
    path = prices
      .map((v, i) => (i ? "L" : "M") + ((i / (prices.length - 1)) * W).toFixed(1) + " " + (H - 8 - ((v - lo) / span) * (H - 16)).toFixed(1))
      .join(" ");
  }
  const first = prices[0],
    last = prices[prices.length - 1];
  const change = first && last ? ((last - first) / first) * 100 : null;
  return (
    <section className="trade-chart" aria-label={"Price of " + ticker}>
      <div className="trade-head">
        <h2>Price</h2>
        {change !== null && prices.length > 1 && (
          <span className={cn("trade-change", change >= 0 ? "up" : "down")}>
            {change >= 0 ? "+" : ""}
            {change.toLocaleString("en-US", { maximumFractionDigits: 2 })} % since the pool opened
          </span>
        )}
      </div>
      {path ? (
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={"Price line for " + ticker}>
          <path d={path} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <p className="trade-fine">The line starts with the first trade.</p>
      )}
      <h3>Latest trades</h3>
      {trades.length ? (
        <ul className="trade-list">
          {trades.slice(0, 12).map((t) => {
            const link = explorerTx(network, t.hash);
            return (
              <li key={t.hash}>
                <span className={cn("trade-side", t.side)}>{t.side === "buy" ? "Buy" : "Sell"}</span>
                <span>₳ {quantity(t.ada, 6, 2)}</span>
                <span>
                  {quantity(t.tokens, decimals, 2)} {ticker}
                </span>
                <time dateTime={new Date(t.at).toISOString()}>{ago(t.at)}</time>
                {link && (
                  <a href={link} target="_blank" rel="noreferrer" aria-label="Open the trade on the explorer">
                    <ExternalLink size={13} />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="trade-fine">No trades yet. The first buy sets the line moving.</p>
      )}
    </section>
  );
}

function ago(t: number) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return s + " s ago";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return Math.round(s / 86400) + " d ago";
}

/** The connected wallet's orders still waiting at Minswap for this token, each with Cancel. */
function YourOrders({ network, slug, unit, ticker, decimals, bump }: TradeProps & { bump: string }) {
  const w = useWallet();
  const address = w.connected?.address ?? w.session?.address;
  const [orders, setOrders] = useState<Awaited<ReturnType<typeof swapOpenOrdersAction>>>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!address) return setOrders([]);
    let stop = false;
    const read = () => swapOpenOrdersAction(network, address, unit).then((o) => !stop && setOrders(o));
    void read();
    const id = setInterval(read, 15000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [network, address, unit, bump, tick]);
  if (!orders.length) return null;
  const now = Date.now();
  return (
    <div className="trade-mine">
      <h3>Your open orders</h3>
      {orders.map((o) => {
        const stuck = now - o.at > 5 * 60_000;
        return (
          <div className="trade-mine-row" key={o.ref}>
            <div>
              <strong>
                {o.side === "buy" ? "Buy with ₳ " + quantity(o.amount, 6, 2) : "Sell " + quantity(o.amount, decimals, 2) + " " + ticker}
              </strong>
              <small>
                at least {o.side === "buy" ? quantity(o.min, decimals, 2) + " " + ticker : "₳ " + quantity(o.min, 6, 2)} ·{" "}
                {stuck ? "waiting " + ago(o.at).replace(" ago", "") + ", longer than usual" : "placed " + ago(o.at)}
              </small>
            </div>
            <ChainActionButton
              network={network}
              slug={slug}
              variant="quiet"
              what={"Cancel Minswap order " + o.ref.slice(0, 8)}
              sentLine="Order cancelled. Everything in it returns to your wallet."
              action={{ kind: "swap-cancel", order: o.ref }}
              onSent={() => setTick((t) => t + 1)}
            >
              Cancel
            </ChainActionButton>
          </div>
        );
      })}
    </div>
  );
}
