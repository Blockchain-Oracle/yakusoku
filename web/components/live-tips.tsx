"use client";

import NumberFlow from "@number-flow/react";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Chip, type Tone } from "@/components/chip";
import type { NetworkTip } from "@/lib/live/tips";

type Conn = "connecting" | "open" | "reconnecting";

const NAMES: Record<string, string> = { preprod: "Preprod", mainnet: "Mainnet" };
// The block page on an explorer that serves both networks without a bot wall; it takes the hash.
const EXPLORER: Record<string, string> = {
  preprod: "https://preprod.cexplorer.io/block/",
  mainnet: "https://cexplorer.io/block/",
};
const DEMETER = "https://demeter.run";
// DESIGN.md motion: numbers roll like an odometer, 900 ms, ease-out-expo. Held still under reduced motion.
const ROLL = { duration: 900, easing: "cubic-bezier(0.16, 1, 0.3, 1)" };

/** Keep the newest of two views of a network; a rollback is the one time height goes down. */
function merge(prev: NetworkTip[], next: Partial<NetworkTip> & { network: string }, rollback = false) {
  return prev.map((t) => {
    if (t.network !== next.network) return t;
    if (!rollback && next.height != null && t.height != null && next.height < t.height) return t;
    return { ...t, ...next } as NetworkTip;
  });
}

// Standby with a block is still fresh: another instance follows and this one hears every block it writes.
const isFollowing = (t: NetworkTip) => t.status === "live" || t.status === "catching_up" || (t.status === "standby" && t.height != null);
const firstSentence = (s: string) => s.split(/(?<=\.)\s/)[0];

/**
 * The first page's live part: what the app is doing, in words, then one card per network.
 * `renderedAt` is the server's clock at render, so "Made N s ago" hydrates to the same text it was
 * served with (a mismatch makes React rebuild from the root and drop the theme class).
 */
export function LiveTips({
  initial,
  initialError,
  renderedAt,
}: {
  initial: NetworkTip[];
  initialError: string | null;
  renderedAt: number;
}) {
  const [tips, setTips] = useState(initial);
  const [conn, setConn] = useState<Conn>("connecting");
  const [dbError, setDbError] = useState(initialError);
  const [now, setNow] = useState(renderedAt);

  useEffect(() => {
    setNow(Date.now());
    const es = new EventSource("/api/events");
    es.onopen = () => setConn("open");
    es.onerror = () => setConn("reconnecting"); // the browser retries on its own (retry: 3000)
    es.addEventListener("snapshot", (m) => {
      // Sent first on every connection: the whole state, so nothing missed while away stays missed.
      setTips((JSON.parse((m as MessageEvent).data) as { tips: NetworkTip[] }).tips);
      setDbError(null);
    });
    es.addEventListener("tip", (m) => {
      const e = JSON.parse((m as MessageEvent).data);
      setTips((p) => merge(p, { network: e.network, height: e.height, hash: e.hash, time: e.time, status: e.status, behind: e.behind, error: null }));
    });
    es.addEventListener("rollback", (m) => {
      const e = JSON.parse((m as MessageEvent).data);
      setTips((p) => merge(p, { network: e.network, height: e.toHeight }, true));
    });
    es.addEventListener("status", (m) => {
      const e = JSON.parse((m as MessageEvent).data);
      setTips((p) => merge(p, { network: e.network, status: e.status, error: e.error }));
    });
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      es.close();
      clearInterval(tick);
    };
  }, []);

  const enabled = tips.filter((t) => t.enabled);
  const following = tips.filter(isFollowing);
  const refused = enabled.find((t) => t.status === "degraded");

  // The heading says what is true now: a promise when following, the reason when not.
  let headline = "Every block, as it lands.";
  let sub: string | null;
  if (dbError) {
    headline = "Not following the chain.";
    sub = "The database is not ready yet.";
  } else if (following.length) {
    sub = `Following ${following.map((t) => NAMES[t.network].toLowerCase()).join(" and ")}.`;
  } else if (refused) {
    headline = "Not following the chain.";
    sub = `${NAMES[refused.network]}: ${firstSentence(refused.error ?? "the provider is not answering.")}`;
  } else if (!enabled.length) {
    headline = "Not following the chain.";
    sub = "No network has a key yet.";
  } else {
    sub = "Reading the latest block…";
  }

  const [connTone, connText]: [Tone, string] =
    conn === "reconnecting"
      ? ["waiting", "Reconnecting"]
      : conn === "connecting"
        ? ["none", "Connecting"]
        : following.length
          ? ["kept", "Live"]
          : ["waiting", "Connected · not following"];

  return (
    <>
      {/* On the grain the second line is ink-2: ink-3 falls under 3:1 on its darker patches (DESIGN.md, proposed). */}
      <h1 className="t-display max-w-[15em] text-balance text-ink">
        {headline} {sub ? <span className="text-ink-2">{sub}</span> : null}
      </h1>
      <div className="mt-8" role="status" aria-live="polite">
        <Chip tone={connTone}>{connText}</Chip>
      </div>

      {dbError ? (
        <section className="mt-10 max-w-xl rounded-lg bg-raised p-5 sm:p-6">
          <h2 className="t-title text-ink">Waiting for the database</h2>
          <p className="t-body mt-2">
            Yakusoku can&apos;t read its database right now. It keeps retrying on its own; the{" "}
            <a className="text-blue underline-offset-4 hover:underline" href="/api/health">
              health check
            </a>{" "}
            names the cause.
          </p>
        </section>
      ) : (
        <div className="mt-10 grid gap-3 md:grid-cols-2 [&>*]:min-w-0">
          {tips.map((t) => (
            <TipCard key={t.network} tip={t} now={now} stale={conn !== "open"} />
          ))}
        </div>
      )}
    </>
  );
}

function ago(seconds: number) {
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  const m = Math.floor(seconds / 60);
  return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
}

function cardStatus(tip: NetworkTip, stale: boolean): [Tone, string] {
  switch (tip.status) {
    case "live":
      return stale ? ["waiting", "Last seen"] : ["kept", "Up to date"];
    case "catching_up":
      return ["waiting", "Catching up"];
    case "degraded":
      return ["refused", "Not following"];
    case "standby":
      return ["waiting", "Standby"];
    case "off":
      return ["none", "Off"];
    default:
      return ["waiting", "Starting"];
  }
}

function TipCard({ tip, now, stale }: { tip: NetworkTip; now: number; stale: boolean }) {
  const [tone, text] = cardStatus(tip, stale);
  const name = NAMES[tip.network] ?? tip.network;
  return (
    <article className="rounded-lg bg-raised p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="t-title text-ink">{name}</h2>
        <Chip tone={tone}>{text}</Chip>
      </div>

      {!tip.enabled ? (
        <p className="t-body mt-5">
          <Reason text={tip.reason ?? "Off."} />
        </p>
      ) : tip.height == null ? (
        <div className="mt-5">
          <p className={`t-body ${tip.error ? "text-refused-text" : ""}`}>
            {tip.error ? <Reason text={tip.error} /> : "Reading the chain's latest block…"}
          </p>
          {tip.status === "degraded" ? <KeyLink /> : null}
        </div>
      ) : (
        <>
          <p className="t-label mt-6">Block</p>
          <p className={`t-numerals mt-1 transition-colors duration-200 ${stale ? "text-ink-3" : "text-ink"}`} data-testid={`height-${tip.network}`}>
            <NumberFlow value={tip.height} locales="en-US" transformTiming={ROLL} spinTiming={ROLL} willChange />
          </p>
          <dl className="t-ui mt-5 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1.5 text-ink-2">
            <dt className="text-ink-3">Hash</dt>
            <dd className="flex min-w-0 items-center gap-1">{tip.hash ? <BlockHash network={tip.network} hash={tip.hash} /> : "—"}</dd>
            <dt className="text-ink-3">Made</dt>
            <dd>{tip.time ? ago(Math.max(0, Math.floor(now / 1000 - tip.time))) : "—"}</dd>
            {tip.status === "catching_up" && tip.behind != null ? (
              <>
                <dt className="text-ink-3">Behind</dt>
                <dd>{tip.behind.toLocaleString("en-US")} blocks to the tip</dd>
              </>
            ) : null}
          </dl>
          {tip.status === "standby" ? (
            <p className="t-ui mt-4 text-ink-2">Another Yakusoku instance is following; this one takes over if it stops.</p>
          ) : null}
          {tip.error ? (
            <p className="t-ui mt-4 text-refused-text">
              <Reason text={tip.error} />
            </p>
          ) : null}
        </>
      )}
    </article>
  );
}

/** A block's hash: short, linked to its explorer page, with copy. */
function BlockHash({ network, hash }: { network: string; hash: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <a
        href={`${EXPLORER[network]}${hash}`}
        target="_blank"
        rel="noreferrer"
        title={hash}
        className="t-amount inline-flex items-center gap-0.5 whitespace-nowrap text-blue underline-offset-4 hover:underline"
      >
        {hash.slice(0, 8)}…{hash.slice(-6)}
        <ArrowUpRight className="size-3.5" strokeWidth={1.6} aria-hidden />
        <span className="sr-only">(opens the block on an explorer)</span>
      </a>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(hash).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
        className="grid size-7 place-items-center rounded-md text-ink-3 transition-colors duration-200 hover:bg-sunken hover:text-ink"
        aria-label={copied ? "Copied" : "Copy block hash"}
      >
        {copied ? <Check className="size-3.5" strokeWidth={1.8} /> : <Copy className="size-3.5" strokeWidth={1.6} />}
      </button>
    </>
  );
}

/** Plain text with environment variable names set in mono, so the fix reads as something to type. */
function Reason({ text }: { text: string }) {
  return (
    <>
      {text.split(/\b([A-Z][A-Z0-9]*_[A-Z0-9_]+)\b/).map((part, i) =>
        i % 2 ? (
          <code key={i} className="font-mono text-[0.9em] [overflow-wrap:anywhere]">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}

function KeyLink() {
  return (
    <a
      href={DEMETER}
      target="_blank"
      rel="noreferrer"
      className="t-ui mt-3 inline-flex items-center gap-0.5 text-blue underline-offset-4 hover:underline"
    >
      Get a port key on Demeter
      <ArrowUpRight className="size-3.5" strokeWidth={1.6} aria-hidden />
    </a>
  );
}
