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
const DEMETER_CONSOLE = "https://console.demeter.run"; // where port keys are made (sign-in first)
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
const lower = (network: string) => (NAMES[network] ?? network).toLowerCase();
/** The heading's short form of a follower's failure; the card keeps the detail and the fix. */
const shortFailure = (t: NetworkTip) =>
  t.error?.includes("refused the key") ? `Demeter refused the ${lower(t.network)} key.` : firstSentence(t.error ?? "The provider is not answering.");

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
  // The server read this state a moment ago, so it counts as fresh while the stream opens; only a
  // stream that drops, or still hasn't opened after 5 s, makes the numbers "last seen".
  const [graceOver, setGraceOver] = useState(false);

  useEffect(() => {
    setNow(Date.now());
    const grace = setTimeout(() => setGraceOver(true), 5000);
    // A tab hidden for a while lets its stream go (six connections to a host over HTTP/1.1, one per
    // tab's stream) and opens it again when shown; the first message, a snapshot, brings it up to date.
    let es: EventSource | null = null;
    let sleep: ReturnType<typeof setTimeout> | null = null;
    const start = () => {
      if (es) return;
      const s = new EventSource("/api/events");
      es = s;
      s.onopen = () => setConn("open");
      s.onerror = () => setConn("reconnecting"); // the browser retries on its own (retry: 3000)
      s.addEventListener("snapshot", (m) => {
        // Sent first on every connection: the whole state, so nothing missed while away stays missed.
        setTips((JSON.parse((m as MessageEvent).data) as { tips: NetworkTip[] }).tips);
        setDbError(null);
      });
      s.addEventListener("tip", (m) => {
        const e = JSON.parse((m as MessageEvent).data);
        setTips((p) => merge(p, { network: e.network, height: e.height, hash: e.hash, time: e.time, status: e.status, behind: e.behind, error: null }));
      });
      s.addEventListener("rollback", (m) => {
        const e = JSON.parse((m as MessageEvent).data);
        setTips((p) => merge(p, { network: e.network, height: e.toHeight }, true));
      });
      s.addEventListener("status", (m) => {
        const e = JSON.parse((m as MessageEvent).data);
        setTips((p) => merge(p, { network: e.network, status: e.status, error: e.error }));
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        sleep ??= setTimeout(() => {
          sleep = null;
          es?.close();
          es = null;
        }, 15_000);
        return;
      }
      if (sleep) clearTimeout(sleep);
      sleep = null;
      start();
    };
    if (document.visibilityState !== "hidden") start();
    document.addEventListener("visibilitychange", onVisibility);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (sleep) clearTimeout(sleep);
      es?.close();
      clearInterval(tick);
      clearTimeout(grace);
    };
  }, []);

  const stale = conn === "reconnecting" || (conn === "connecting" && graceOver);
  const enabled = tips.filter((t) => t.enabled);
  const following = tips.filter(isFollowing);
  const catching = following.find((t) => t.status === "catching_up");
  const refused = enabled.find((t) => t.status === "degraded");
  const standby = tips.some((t) => t.status === "standby" && t.height != null);

  // The heading says what is true now: a promise when following, the reason when not.
  let headline = "Every block, as it lands.";
  let sub: string | null;
  let state: [Tone, string];
  if (dbError) {
    headline = "Not following the chain.";
    sub = "The database is not ready yet.";
    state = ["refused", "Not following"];
  } else if (catching) {
    headline = `Catching up on ${lower(catching.network)}.`;
    sub = catching.behind != null ? `${catching.behind.toLocaleString("en-US")} blocks to the tip.` : null;
    state = ["waiting", "Catching up"];
  } else if (following.length) {
    sub = `Following ${following.map((t) => lower(t.network)).join(" and ")}.`;
    state = ["kept", "Live"];
  } else if (refused) {
    headline = "Not following the chain.";
    sub = shortFailure(refused);
    state = ["refused", "Not following"];
  } else if (!enabled.length) {
    headline = "Not following the chain.";
    sub = "No network has a key yet.";
    state = ["none", "No keys"];
  } else {
    sub = "Reading the latest block…";
    state = ["waiting", "Starting"];
  }
  const [chipTone, chipText]: [Tone, string] =
    conn === "reconnecting" ? ["waiting", "Reconnecting"] : stale ? ["none", "Connecting"] : state;

  return (
    <>
      {/* On the grain the second line is ink-2: ink-3 falls under 3:1 on its darker patches (DESIGN.md P1).
          inline-block moves a second line that doesn't fit to its own line whole, instead of stranding words. */}
      <h1 className="t-display max-w-[15em] text-balance text-ink">
        {headline} {sub ? <span className="inline-block text-ink-2">{sub}</span> : null}
      </h1>
      <div className="mt-8" role="status" aria-live="polite">
        <Chip tone={chipTone}>{chipText}</Chip>
      </div>

      {dbError ? (
        <p className="t-body mt-10 max-w-xl rounded-lg bg-raised p-5 sm:p-6">
          Yakusoku keeps retrying on its own. The{" "}
          <a className="text-blue underline-offset-4 hover:underline" href="/api/health">
            health check
          </a>{" "}
          names the cause.
        </p>
      ) : (
        <>
          <div className="mt-10 grid gap-3 md:grid-cols-2 [&>*]:min-w-0">
            {tips.map((t) => (
              <TipCard key={t.network} tip={t} now={now} stale={stale} />
            ))}
          </div>
          {standby ? (
            <p className="t-ui mt-3 rounded-lg bg-raised px-5 py-3 text-ink-2">
              Another Yakusoku instance is following the chain; this one shows what it writes and takes over if it stops.
            </p>
          ) : null}
        </>
      )}
    </>
  );
}

function ago(seconds: number) {
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.floor(h / 24)} days ago`;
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
      // The role is this process's (the panel under the cards says so); the chain's state is the leader's.
      return tip.height != null ? (stale ? ["waiting", "Last seen"] : ["kept", "Up to date"]) : ["waiting", "Standby"];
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
        <div className="mt-5">
          <p className="t-body">
            <Reason text={tip.reason ?? "Off."} />
          </p>
          {/key/i.test(tip.reason ?? "") ? <KeyLink network={tip.network} /> : null}
        </div>
      ) : tip.height == null ? (
        <div className="mt-5">
          <p className={`t-body ${tip.error ? "text-refused-text" : ""}`}>
            {tip.error ? <Reason text={tip.error} /> : "Reading the chain's latest block…"}
          </p>
          {tip.error?.includes("refused the key") ? <KeyLink network={tip.network} /> : null}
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
          {tip.error ? (
            <>
              <p className="t-ui mt-4 text-refused-text">
                <Reason text={tip.error} />
              </p>
              {tip.error.includes("refused the key") ? <KeyLink network={tip.network} /> : null}
            </>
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

function KeyLink({ network }: { network: string }) {
  return (
    <a
      href={DEMETER_CONSOLE}
      target="_blank"
      rel="noreferrer"
      className="t-ui mt-3 inline-flex items-center gap-0.5 text-blue underline-offset-4 hover:underline"
    >
      Get a {lower(network)} port key on Demeter
      <ArrowUpRight className="size-3.5" strokeWidth={1.6} aria-hidden />
    </a>
  );
}
