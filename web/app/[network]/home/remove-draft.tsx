"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { deleteDraftAction } from "@/lib/actions";

export function RemoveDraft({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [asking, ask] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!asking)
    return (
      <button className="pill" aria-label={"Delete draft " + name} onClick={() => ask(true)}>
        <Trash2 size={15} />
      </button>
    );
  return (
    <div className="flex basis-full flex-wrap items-center gap-3 pb-4 text-sm">
      <span>Delete the draft for {name}? This can’t be undone.</span>
      <button className="pill" disabled={busy} onClick={() => ask(false)}>
        Keep draft
      </button>
      <button
        className="pill primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const result = await deleteDraftAction(id);
            if (!result.ok) setError(result.error);
            else router.refresh();
          } catch {
            setError("Check your drafts before trying again.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Deleting…" : "Delete draft"}
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
