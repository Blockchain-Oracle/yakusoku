"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Repeat2 } from "lucide-react";
import Link from "next/link";
import { schedulePlanAction } from "@/lib/actions";
import { exactMoment } from "@/lib/format";
import { frequencies, type PlanView } from "@/lib/schedule-plan";
import type { Network } from "@/lib/networks";

const names = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", final: "Final unlock only" };
export function DeliveryControls({
  network,
  project,
  id,
  recipient,
  push,
  initial,
  canEdit,
}: {
  network: Network;
  project: string;
  id: string;
  recipient: string;
  push: boolean;
  initial: PlanView | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [plan, update] = useState(initial);
  const [choice, set] = useState(initial?.cadence && initial.cadence !== "off" ? initial.cadence : "daily");
  const [busy, wait] = useState(false);
  const [error, problem] = useState("");
  const active = plan?.state === "active";
  const pending = plan?.state === "pending";
  const label = push ? "Auto-send" : "Claim reminders";
  async function save(value: string) {
    wait(true);
    problem("");
    try {
      const r = await schedulePlanAction(network, project, id, recipient, value, plan?.revision ?? null);
      if (r.ok) {
        update(r.value);
        router.refresh();
      } else problem(r.error);
    } catch {
      problem("Refresh to check the saved plan before trying again.");
    } finally {
      wait(false);
    }
  }
  return (
    <section className="ledger-box space-y-4" aria-label={label}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-xl bg-orange-100 p-2 text-orange-800">{push ? <Repeat2 size={20} /> : <Bell size={20} />}</span>
        <h2>{label}</h2>
        <span className="ml-auto rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-900">
          {pending ? "Confirming" : active ? "On" : plan?.state === "finished" ? "Complete" : "Off"}
        </span>
      </div>
      <p>
        {push
          ? "Only the current recipient can receive earned funds. A dedicated Devnet wallet covers fees and minimum ADA."
          : "Only you can claim. Get a reminder in your Yakusoku inbox when funds are available."}
      </p>
      {active && (
        <div className="rounded-xl bg-stone-950 p-4 text-sm text-white">
          <span className="text-orange-200">Next check · {names[plan.cadence as keyof typeof names]}</span>
          <strong className="mt-1 block">{exactMoment(plan.next)}</strong>
        </div>
      )}
      {plan?.last && (
        <p>
          {push ? "Last confirmation" : "Last reminder"} · {exactMoment(plan.last)}
        </p>
      )}
      {push && plan?.hash && (
        <Link className="back-link" href={"/" + network + "/explore/proof?receipt=" + plan.hash}>
          {pending ? "Check submitted transaction" : "View release receipt"} ↗
        </Link>
      )}
      {plan?.problem && <p role="status">{plan.problem}</p>}
      {canEdit && !pending && (
        <>
          <label className="block text-sm">
            Frequency
            <select
              value={choice}
              onChange={(e) => set(e.target.value)}
              disabled={busy}
              className="mt-2 block w-full rounded-xl border border-hairline bg-sheet p-3 text-ink"
            >
              {frequencies.map((f) => (
                <option key={f} value={f}>
                  {names[f]}
                </option>
              ))}
            </select>
          </label>
          <p className="text-sm">
            {choice === "final"
              ? "Check once at full unlock."
              : "First check in about a minute or after the first unlock. Includes a final check at the end."}
            {push ? " Moving wallets pauses this plan." : ""}
          </p>
          <div className="flex flex-wrap gap-2">
            {(!active || choice !== plan.cadence) && (
              <button className="pill primary" disabled={busy} onClick={() => save(choice)}>
                {active ? "Update frequency" : push ? "Enable auto-send" : "Enable reminders"}
              </button>
            )}
            {active && (
              <button className="pill" disabled={busy} onClick={() => save("off")}>
                {push ? "Turn off auto-send" : "Turn off reminders"}
              </button>
            )}
          </div>
          {busy && <p role="status">Saving…</p>}
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
