"use client";

import { useEffect, useMemo, useState } from "react";
import type { NetworkTip } from "@/lib/live/tips";

type Conn = "connecting" | "open" | "reconnecting";

const NAMES: Record<string, string> = { preprod: "Preprod", mainnet: "Mainnet" };

/** Keep the newest of two views of a network; a rollback is the one time height goes down. */
function merge(prev: NetworkTip[], next: Partial<NetworkTip> & { network: string }, rollback = false) {
  return prev.map((t) => {
    if (t.network !== next.network) return t;
    if (!rollback && next.height != null && t.height != null && next.height < t.height) return t;
    return { ...t, ...next } as NetworkTip;
  });
}

export function LiveTips({ initial, initialError }: { initial: NetworkTip[]; initialError: string | null }) {
  const [tips, setTips] = useState(initial);
  const [conn, setConn] = useState<Conn>("connecting");
  const [error, setError] = useState(initialError);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const es = new EventSource("/api/events");
    es.onopen = () => setConn("open");
    es.onerror = () => setConn("reconnecting"); // the browser retries on its own (retry: 3000)
    es.addEventListener("snapshot", (m) => {
      // Sent first on every connection: the whole state, so nothing missed while away stays missed.
      setTips((JSON.parse((m as MessageEvent).data) as { tips: NetworkTip[] }).tips);
      setError(null);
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

  // "Live" only when the stream is open and a network is being followed; an open stream with nothing
  // to follow (a refused key) says so instead of looking healthy.
  const following = tips.some((t) => t.status === "live" || t.status === "catching_up");
  const [dot, label] =
    conn === "reconnecting"
      ? ["bg-waiting", "Reconnecting…"]
      : conn === "connecting"
        ? ["bg-hairline", "Connecting…"]
        : following
          ? ["bg-kept", "Live"]
          : ["bg-waiting", "Connected, not following the chain yet"];

  return (
    <section className="mt-12 md:mt-16" aria-live="polite">
      <div className="t-ui mb-4 flex items-center gap-2 text-ink-3">
        <span className={`size-2 rounded-full ${dot}`} aria-hidden />
        {label}
      </div>
      {error ? <p className="t-body rounded-lg border border-hairline bg-raised p-5 text-ink-2">{error}</p> : null}
      <div className="grid gap-4 md:grid-cols-2">
        {tips.map((t) => (
          <TipCard key={t.network} tip={t} now={now} />
        ))}
      </div>
    </section>
  );
}

function ago(seconds: number) {
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  const m = Math.floor(seconds / 60);
  return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
}

function TipCard({ tip, now }: { tip: NetworkTip; now: number }) {
  const status = useMemo(() => {
    switch (tip.status) {
      case "live":
        return { text: "Up to date", tone: "kept" };
      case "catching_up":
        return { text: `Catching up: ${tip.behind ?? "?"} blocks behind`, tone: "waiting" };
      case "degraded":
        return { text: "Not following", tone: "refused" };
      case "standby":
        return { text: "Standby (another instance is following)", tone: "waiting" };
      case "off":
        return { text: "Off", tone: "none" };
      default:
        return { text: "Starting…", tone: "waiting" };
    }
  }, [tip.status, tip.behind]);

  const toneText =
    status.tone === "kept" ? "text-kept-text" : status.tone === "waiting" ? "text-waiting-text" : status.tone === "refused" ? "text-refused-text" : "text-ink-3";

  return (
    <article className="rounded-xl border border-hairline bg-raised/90 p-6 backdrop-blur-sm">
      <div className="flex items-center justify-between">
        <h2 className="t-title text-ink">{NAMES[tip.network] ?? tip.network}</h2>
        <span className={`t-ui ${toneText}`}>{status.text}</span>
      </div>
      {tip.enabled && tip.height == null ? (
        <p className={`t-body mt-6 ${tip.error ? "text-refused-text" : "text-ink-2"}`}>
          {tip.error ?? "Reading the chain's latest block…"}
        </p>
      ) : tip.enabled ? (
        <>
          <p className="t-label mt-6 text-ink-3">Block</p>
          <p className="t-numerals mt-1 text-ink" data-testid={`height-${tip.network}`}>
            {tip.height != null ? tip.height.toLocaleString("en-US") : "—"}
          </p>
          <dl className="t-ui mt-5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-ink-2">
            <dt className="text-ink-3">Hash</dt>
            <dd className="t-amount" title={tip.hash ?? undefined}>{tip.hash ? `${tip.hash.slice(0, 10)}…${tip.hash.slice(-6)}` : "—"}</dd>
            <dt className="text-ink-3">Made</dt>
            <dd>{tip.time ? ago(Math.max(0, Math.floor(now / 1000 - tip.time))) : "—"}</dd>
          </dl>
          {tip.error ? <p className="t-ui mt-4 text-refused-text">{tip.error}</p> : null}
        </>
      ) : (
        <p className="t-body mt-6 text-ink-2">{tip.reason}</p>
      )}
    </article>
  );
}
