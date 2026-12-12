"use client";

import { useState } from "react";
import { ChevronRight, CircleStop, ArrowDownLeft } from "lucide-react";
import { draftStopAction } from "@/lib/actions";
import { money, exactMoment } from "@/lib/format";
import { shortAddress } from "@/lib/address";
import type { AccountView } from "@/lib/server/accounts";
import type { ScheduleView } from "@/lib/server/vesting";
import { defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { Btn } from "../form";

type Props = Pick<AccountView, "members" | "threshold" | "slug" | "network" | "tokens"> & {
  streams: ScheduleView[];
  you: string;
  blocked: string[];
};

export function StopDesk({ streams, network, slug, members, threshold, tokens, you, blocked }: Props) {
  const [open, toggle] = useState(false);
  const [selected, pick] = useState<string[]>([]);
  const [signers, change] = useState(() => defaultSigners(members, threshold, you));
  const d = useDraftItem(network);
  const available = streams.filter((s) => !blocked.includes(s.id));
  const rows = available.filter((s) => selected.includes(s.refs[0]));
  const people = Array.from(new Map(available.map((s) => [s.recipient.key, s.recipient])).values()).filter(
    (person) => available.filter((s) => s.recipient.key === person.key).length > 1,
  );
  const changed = rows.length !== selected.length;
  const amount = (u: string, n: string | bigint) =>
    money(
      u,
      n,
      tokens.find((t) => t.unit === u),
    ).text;
  function sums(home: boolean) {
    const m = new Map<string, bigint>();
    const add = (u: string, n: string) => m.set(u, (m.get(u) ?? 0n) + BigInt(n));
    for (const s of rows) {
      add(s.unit, home ? s.stopNow!.home : s.stopNow!.toRecipient);
      if (home && s.unit !== "lovelace") add("lovelace", s.reserve ?? "0");
    }
    return [...m].map(([u, n]) => amount(u, n)).join(" + ") || "—";
  }
  return (
    <section className="ledger-box mt-4 min-w-0 overflow-hidden" aria-label="Stop continuous pay">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-xl bg-orange-100 p-3 text-orange-800">
          <CircleStop size={21} />
        </span>
        <div className="min-w-0 flex-1">
          <h2>Continuous pay</h2>
          <p>
            {streams.length} {streams.length === 1 ? "stream" : "streams"} · Stop one or more in a single approval.
          </p>
        </div>
        <button
          className="pill"
          aria-expanded={open}
          disabled={d.busy}
          onClick={() => {
            toggle(!open);
            pick([]);
          }}
        >
          {open ? "Cancel" : "Stop streams"}
          {!open && <ChevronRight size={15} />}
        </button>
      </div>
      {open && (
        <div className="mt-5 space-y-4">
          <p className="text-sm">
            Estimated earnings through <strong>{exactMoment(streams[0].stopNow!.by)}</strong>. The final amounts and fee appear before
            signing.
          </p>
          <label className="flex items-center gap-3 text-sm font-medium">
            <input
              className="size-4 accent-orange-600"
              type="checkbox"
              disabled={d.busy || !available.length}
              checked={!!available.length && rows.length === available.length}
              onChange={(e) => pick(e.currentTarget.checked ? available.map((s) => s.refs[0]) : [])}
            />
            Select all available ({available.length})
          </label>
          {people.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {people.map((person) => (
                <button
                  key={person.key}
                  className="pill"
                  disabled={d.busy}
                  onClick={() => pick(available.filter((s) => s.recipient.key === person.key).map((s) => s.refs[0]))}
                >
                  All for {person.label}
                </button>
              ))}
            </div>
          )}
          <div className="divide-y divide-hairline border-y border-hairline">
            {streams.map((s) => {
              const ref = s.refs[0],
                active = selected.includes(ref),
                busy = blocked.includes(s.id);
              return (
                <label
                  key={ref}
                  className="grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 py-4 sm:grid-cols-[auto_minmax(0,1fr)_1fr_1fr]"
                >
                  <input
                    className="size-4 accent-orange-600"
                    type="checkbox"
                    checked={active && !busy}
                    disabled={busy || d.busy}
                    onChange={(e) => pick(e.currentTarget.checked ? [...selected, ref] : selected.filter((x) => x !== ref))}
                  />
                  <span className="min-w-0 break-words">
                    <strong>{s.recipient.label}</strong>{" "}
                    <small className="block">
                      {amount(s.unit, s.total)} · {s.id.slice(0, 8)}…{s.id.slice(-4)}
                    </small>
                    {s.recipient.address && <small className="block">{shortAddress(s.recipient.address)}</small>}
                  </span>
                  {busy ? (
                    <span className="col-start-2 text-sm sm:col-span-2 sm:col-start-3">Stop in progress</span>
                  ) : (
                    <>
                      <span className="col-start-2 break-words tabular-nums sm:col-start-auto">
                        <small className="block">Recipient earns</small>
                        {amount(s.unit, s.stopNow!.toRecipient)}
                      </span>
                      <span className="col-start-2 break-words tabular-nums sm:col-start-auto">
                        <small className="block">Returns with reserve</small>
                        {amount(s.unit, s.stopNow!.home)}
                        {s.unit !== "lovelace" && " + " + amount("lovelace", s.reserve ?? "0")}
                      </span>
                    </>
                  )}
                </label>
              );
            })}
          </div>
          {changed && (
            <p role="alert">
              A selected stream changed. Clear the selection and review the latest balances.{" "}
              <button className="underline" onClick={() => pick([])}>
                Clear
              </button>
            </p>
          )}
          <div className="grid gap-4 rounded-2xl bg-stone-950 p-5 text-white sm:grid-cols-2" aria-live="polite">
            <div>
              <span className="text-sm text-orange-200">Earned · {rows.length} selected</span>
              <strong className="block break-words text-xl tabular-nums">{sums(false)}</strong>
            </div>
            <div>
              <span className="flex items-center gap-1 text-sm text-orange-200">
                <ArrowDownLeft size={14} />
                Back to treasury
              </span>
              <strong className="block break-words text-xl tabular-nums">{sums(true)}</strong>
            </div>
          </div>
          <p>
            All selected streams stop together. Your wallet covers the network fee and any minimum ADA top-up. If the group exceeds network
            limits, choose fewer streams.
          </p>
          <SignersPick members={members} threshold={threshold} you={you} value={signers} onChange={change} />
          <Btn
            busy={d.busy}
            disabled={!rows.length || changed || signers.length !== threshold}
            onClick={() =>
              d.draft("Connect the wallet you signed in with.", (payer) =>
                draftStopAction(
                  network,
                  slug,
                  rows.map((s) => ({ id: s.id, input: s.refs[0] })),
                  signers,
                  payer,
                ),
              )
            }
          >
            Review {rows.length || ""} {rows.length === 1 ? "stop" : "stops"}
          </Btn>
          <TroubleNote trouble={d.trouble} />
        </div>
      )}
    </section>
  );
}
