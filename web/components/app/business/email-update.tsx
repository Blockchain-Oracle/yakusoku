"use client";
import { useState } from "react";
import { sendUpdate } from "@/app/[network]/[project]/pay/send-update";
import type { Network } from "@/lib/networks";

export function EmailUpdate({
  network,
  project,
  kind,
  id,
}: {
  network: Network;
  project: string;
  kind: "invoice" | "grant" | "receipt" | "review";
  id: string;
}) {
  const [busy, setBusy] = useState(false),
    [note, set] = useState(""),
    [sent, done] = useState(false);
  return (
    <div className="mt-5">
      <button
        className="pill"
        disabled={sent || busy}
        onClick={async () => {
          setBusy(true);
          try {
            const result = await sendUpdate(network, project, kind, id);
            done(result.sent);
            set(result.sent ? "Resend accepted the message." : "Not sent · " + result.reason);
          } catch {
            set("Couldn’t confirm delivery. Try again.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy
          ? "Sending…"
          : sent
            ? "Email sent"
            : kind === "review"
              ? "Email me this review"
              : kind === "receipt"
                ? "Email me this receipt"
                : "Email payee a private link"}
      </button>
      {note && <p role="status">{note}</p>}
    </div>
  );
}
