"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Network } from "@/lib/networks";
import { forumAction } from "@/app/[network]/[project]/govern/[id]/discussion";

type Device = { id: string; code: string; activate: string; interval: number };
export function ForumReply({ network: n, project, proposal }: { network: Network; project: string; proposal: string }) {
  const [device, pair] = useState<Device | null>(null);
  const [name, identify] = useState(""),
    [body, edit] = useState(""),
    [error, fail] = useState("");
  const [posted, receipt] = useState<{ link: string; moderation: boolean } | null>(null);
  const [busy, wait] = useState(false);
  const router = useRouter();
  useEffect(() => {
    if (!device || name) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const r = await forumAction(n, project, proposal, { kind: "check", id: device.id });
        if (disposed) return;
        if (r.error) {
          fail(r.error);
          pair(null);
        } else if (r.name) identify(r.name);
        else timer = setTimeout(poll, device.interval);
      } catch {
        if (!disposed) {
          pair(null);
          fail("Could not check forum approval.");
        }
      }
    };
    timer = setTimeout(poll, device.interval);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [device, name, n, project, proposal]);
  async function send(kind: "post" | "clear" | "connect") {
    if (busy) return;
    wait(true);
    fail("");
    try {
      const action = kind === "connect" ? { kind } : kind === "clear" ? { kind, id: device!.id } : { kind, id: device!.id, body };
      const result = await forumAction(n, project, proposal, action);
      if (result.error) fail(result.error);
      if (result.device) pair(result.device);
      if (result.posted) {
        receipt(result.posted);
        edit("");
        router.refresh();
      }
    } catch {
      fail("Check the thread on the forum before trying again.");
    } finally {
      if (kind !== "connect") {
        pair(null);
        identify("");
      }
      wait(false);
    }
  }
  return (
    <details className="forum-reply">
      <summary>Reply on Cardano Forum</summary>
      <p>
        Replies are public under your forum username. Discourse grants broad write access. Yakusoku holds the key in memory for one
        reply or up to 10 minutes. Revoke access in your forum preferences.
      </p>
      {posted && (
        <a className="back-link" href={posted.link} target="_blank" rel="noreferrer">
          {posted.moderation ? "Awaiting moderation" : "Reply posted"} · Open thread ↗
        </a>
      )}
      {!device ? (
        <button type="button" disabled={busy} onClick={() => send("connect")} className="pill">
          Connect forum account
        </button>
      ) : (
        <>
          {name ? (
            <>
              <label>
                Public reply as @{name}
                <textarea
                  value={body}
                  onChange={(e) => edit(e.target.value)}
                  rows={4}
                  maxLength={3000}
                  placeholder="Write at least 20 characters"
                />
              </label>
              <button className="pill primary" type="button" disabled={busy || body.trim().length < 20} onClick={() => send("post")}>
                Post publicly as @{name}
              </button>
            </>
          ) : (
            <p>
              <a className="back-link" href={device.activate} target="_blank" rel="noreferrer">
                Approve on Cardano Forum ↗
              </a>{" "}
              using code <strong>{device.code}</strong>. Waiting for approval…
            </p>
          )}
          <button type="button" className="pill" disabled={busy} onClick={() => send("clear")}>
            Disconnect
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
