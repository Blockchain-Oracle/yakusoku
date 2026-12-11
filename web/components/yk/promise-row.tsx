"use client";

import { StatusBar } from "@/components/ui/status-bar";
import type { StatusBarData } from "@/components/ui/status-bar-utils/status.types";
import { day } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Tick, VerifyLink } from "./bits";

/** A day's slot. "before" is a day before the account opened: drawn fainter than a day with no payments. */
export type Slot = { day: string; status: "success" | "error" | "degraded" | "empty" | "before"; value: string };

const toData = (slots: Slot[]): StatusBarData[] =>
  slots.map((x) => {
    // The status bar has no "before" status; `info` is drawn with the strip's own faint colour (globals.css, .yk-slots).
    const status = x.status === "before" ? "info" : x.status;
    return { day: x.day, bar: [{ status, height: 100 }], card: [{ status, value: x.value }], events: [] };
  });

const STRIPS = [
  { days: 30, from: "", below: "" },
  { days: 60, from: "hidden sm:block", below: "sm:hidden" },
  { days: 90, from: "hidden lg:block", below: "lg:hidden" },
] as const;

/**
 * One promise: a tick, the sentence, where it stands now, "verify", and a slot per day the account
 * has been open (up to 90), each day's payments checked against it.
 */
export function PromiseRow({
  text,
  now,
  slots,
  note,
  tone = "kept",
  verifyHref,
  verify,
  compact,
  id,
  bar = true,
}: {
  text: React.ReactNode;
  now?: string;
  slots: Slot[];
  note?: { tone: "refused" | "waiting"; text: string };
  tone?: "kept" | "waiting" | "refused";
  verifyHref?: string;
  /** In place of the link: a control (the proof page's in-browser Verify) and what it checks. */
  verify?: React.ReactNode;
  compact?: boolean;
  id?: string;
  /** Off when one shared bar above the list already says what this row's would. */
  bar?: boolean;
}) {
  return (
    <div id={id} className={cn("group scroll-mt-32 py-5", compact && "py-4")}>
      <div className="flex items-start gap-3">
        <Tick tone={tone} className="mt-[1px]" />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-[21px] text-ink">{text}</p>
          {now && <p className="mt-1 font-mono text-[11.5px] text-ink-3">{now}</p>}
          {note && <p className={cn("mt-1 text-[13px]", note.tone === "refused" ? "text-refused-text" : "text-waiting-text")}>{note.text}</p>}
          {!bar && verify && <div className="mt-1.5 sm:hidden">{verify}</div>}
        </div>
        {verify ? <div className="mt-[3px] hidden shrink-0 sm:block">{verify}</div> : verifyHref && <VerifyLink href={verifyHref} className="mt-[3px] hidden sm:inline-flex" />}
      </div>
      {/* 90 days at 1024 px and up, 60 from 640, 30 on phones: a slot stays wide enough to read. */}
      {bar && STRIPS.filter((v, i) => i === 0 || slots.length > STRIPS[i - 1]!.days).map((v, i, shown) => {
        const last = i === shown.length - 1;
        const part = slots.slice(-v.days);
        // The widest strip this row has shows from its breakpoint up; each narrower one only below the next.
        const cls = cn(i > 0 && v.from, !last && shown[i + 1]!.below);
        // Opened inside this strip: the days before it are faint, and the right end says when it opened.
        const firstOpen = part.findIndex((x) => x.status !== "before");
        const opened = firstOpen > 0 ? part[firstOpen]! : null;
        const openedOn = opened ? (firstOpen === part.length - 1 ? "Opened today" : `Opened ${day(Date.parse(opened.day)).replace(/ /g, "\u00a0")} → today`) : null;
        return (
          <div key={v.days} className={cn("yk-slots mt-3 pl-[30px]", cls)}>
            <StatusBar
              data={toData(part)}
              renderCard={(c) => (
                <div className="flex items-center gap-2 text-[13px]">
                  <span
                    className={cn(
                      "size-2 rounded-[2px]",
                      c.status === "error"
                    ? "bg-refused"
                    : c.status === "degraded"
                      ? "bg-waiting"
                      : c.status === "empty"
                        ? "bg-dot-empty"
                        : c.status === "info"
                          ? "border border-hairline"
                          : "bg-kept",
                    )}
                  />
                  <span className="text-ink">{c.value}</span>
                </div>
              )}
            />
            <div className="mt-1.5 flex justify-between font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3">
              <span>{opened ? (firstOpen >= part.length / 4 ? "Before it opened" : "") : `${part.length} days ago`}</span>
              {(verify || verifyHref) && <span className="sm:hidden">{verify ?? <VerifyLink href={verifyHref!} />}</span>}
              <span className="hidden sm:inline">{openedOn ?? "Today"}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
