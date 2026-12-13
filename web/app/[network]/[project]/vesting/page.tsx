import {StopDesk} from "@/components/app/vesting/stop-desk";
import {stopLines} from "@/lib/stream-stop";
import { ChevronRight, Download } from "lucide-react";
import Link from "next/link";
import { TabHead } from "@/components/app/account/header";
import { PaymentCard } from "@/components/app/pay/payment-card";
import { Art } from "@/components/app/art";
import { UnlockCalendar } from "@/components/app/vesting/unlock-calendar";
import { Left } from "@/components/app/live-time";
import { Chip, Identicon, Label } from "@/components/yk/bits";
import { itemTitle } from "@/lib/item-words";
import { day, moment, money } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { paymentView } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";
import { type ScheduleView, scheduleEnd } from "@/lib/server/vesting";
import { scheduleList } from "@/lib/server/schedule-list";
import { schedulePath } from "@/lib/schedule-list";

export const metadata = { title: "Vesting & locks" };

const STATE: Record<ScheduleView["state"], string> = {
  scheduled: "Scheduled",
  cliff: "Before the cliff",
  releasing: "Unlocking",
  released: "All unlocked",
  recoverable: "Recovery open",
};

const DOORS = [
  { door: "vest", art: "coin1", label: "Vesting", line: "Release funds gradually, with an optional first unlock date." },
  { door: "lock", art: "safe", label: "Timed lock", line: "Set aside the entire amount for a single date." },
  {
    door: "stream",
    art: "payroll",
    label: "Continuous pay",
    line: "Earn by the second. If payments stop, the recipient keeps what they earned.",
  },
] as const;

export default async function VestingPage({ params }: PageProps<"/[network]/[project]/vesting">) {
  const { network: n, project } = await params;
  const network = n as Network;
  await freshPayments(network, project);
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, role, viewer } = ctx;
  const base = `/${network}/${project}`;
  const list = await scheduleList(ctx.row).catch(() => null);
  if (!list)
    return (
      <main className="desk flex-1 pt-8">
        <section className="ledger-box">
          <h1>Schedules unavailable</h1>
          <p>We couldn’t read the latest releases on {NETWORK[network].label}. Check again before creating a schedule.</p>
          <a href={base + "/vesting"} className="pill mt-4">
            Try again
          </a>
        </section>
      </main>
    );
  const { live, mine, history, byId, asOf } = list;
  const waiting = mine.filter((p) => ["collecting", "ready", "sending"].includes(p.state)).map(paymentView);
  const signer = role === "signer" && viewer && !view.paused && !view.closed && view.mode !== "community";
  const streams = live.filter(s=>s.stoppable&&s.stopNow);
  const latest = await Promise.all(
    history.slice(0, 6).map(async ({ p, id }) => {
      if (p.kind === "stop") {
        return { p, id, outcome: "Stopped", at: p.confirmedAt?.getTime() };
      }
      const end = id
        ? await Promise.race([
            scheduleEnd(ctx.row, id).catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
          ])
        : null;
      return {
        p,
        id,
        at: end?.at,
        outcome:
          end?.how === "stopped"
            ? "Stopped"
            : end?.how === "home"
              ? "Funds recovered"
              : end?.how === "claimed"
                ? end.automatic?"Sent automatically":"Claimed in full"
                : "Checking final payment",
      };
    }),
  );

  return (
    <>
      <TabHead
        ctx={ctx}
        title="Vesting & locks"
        line={NETWORK[network].label + " · Track what’s funded, when it unlocks and what reached each recipient."}
        action={
          <div className="desk-actions">
            {!list.skipped && (live.length > 0 || history.length > 0) && (
              <a className="pill" href={base + "/vesting/csv"} title="Active schedules and recorded history, with exact amounts">
                <Download size={16} /> Export CSV
              </a>
            )}
            {signer && live.length > 0 && (
              <Link className="pill primary" href={base + "/vesting/new"}>
                New schedule <ChevronRight size={16} />
              </Link>
            )}
          </div>
        }
      />
      <main className="desk flex-1 space-y-8 pt-6">
        {list.skipped > 0 && <section className="ledger-box" role="status">
          <h2>Some schedules could not be displayed</h2>
          <p>We couldn’t read or support {list.skipped} {list.skipped === 1 ? "output" : "outputs"}. The CSV will be available when we can verify the whole list.</p>
          <Link className="back-link mt-3" href={base + "/activity"}>Check account activity</Link>
        </section>}
        {signer&&viewer&&streams.length>0&&<StopDesk you={viewer.keyHash} members={view.members} threshold={view.threshold} slug={project} network={network} tokens={view.tokens} streams={streams} blocked={waiting.flatMap(p=>p.kind==="stop"?stopLines(p.detail).map(x=>x.schedule):[])}/>}
        {waiting.length > 0 && (
          <section aria-labelledby="waiting">
            <Label>
              <span id="waiting">Waiting for signatures · {waiting.length}</span>
            </Label>
            <ul className="mt-3 space-y-3">
              {waiting.map((p) => (
                <PaymentCard key={p.id} p={p} view={view} network={network} you={viewer?.keyHash ?? null} role={role} />
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="schedules">
          <Label>
            <span id="schedules">Active schedules · {live.length}</span>
          </Label>
          {live.length === 0 ? (
            signer ? (
              <div className="schedule-doors">
                {DOORS.map((x) => (
                  <Link className="ledger-box" key={x.door} href={base + "/vesting/new?mode=" + x.door}>
                    <Art name={x.art} />
                    <div className="browse-line">
                      <h2>{x.label}</h2>
                      <ChevronRight size={18} />
                    </div>
                    <p>{x.line}</p>
                  </Link>
                ))}
              </div>
            ) : (
              <section className="ledger-box mt-3">
                <h2>{list.skipped ? "No other active schedules" : "No active schedules"}</h2>
                <p>Future unlock dates and claimable amounts will appear here.</p>
              </section>
            )
          ) : (
            <ul className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
              {live.map((s) => {
                const lock = s.cliff === s.end;
                const kind = lock ? "Timed lock" : s.stoppable ? "Continuous pay" : "Vesting";
                return (
                  <li key={s.id} className="ledger-box min-w-0 [overflow-wrap:anywhere]">
                    <div className="browse-line">
                      <small>{kind}</small>
                      <Chip tone={s.state === "released" ? "kept" : undefined}>
                        {lock && s.state === "cliff" ? "Locked" : STATE[s.state]}
                      </Chip>
                    </div>
                    <h2 className="mt-3 text-xl font-medium tracking-tight">
                      {byId.get(s.id)?.reason || kind + " for " + s.recipient.label}
                    </h2>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-2 text-sm text-ink-2">
                        <Identicon seed={s.recipient.address ?? s.recipient.key} size={16} />
                        {s.recipient.label}
                      </span>
                      <strong className="font-medium tabular-nums">{money(s.unit, s.total).text}</strong>
                    </div>
                    <UnlockCalendar
                      className="mt-5"
                      start={s.start}
                      cliff={s.cliff}
                      end={s.end}
                      atCliff={s.atCliff}
                      total={s.total}
                      unit={s.unit}
                      claimed={s.claimed}
                      now={asOf}
                      compact
                    />
                    <p suppressHydrationWarning>
                      {s.waitingForBlock ? (
                        "Waiting for the next Cardano block"
                      ) : s.state === "scheduled" && s.next ? (
                        <Left to={s.next} prefix="Starts in " done="Starting…" />
                      ) : s.state === "cliff" && s.next ? (
                        <>
                          {s.atCliff && money(s.unit, s.atCliff).text + " unlocks on "}
                          {moment(s.next)}
                        </>
                      ) : s.state === "releasing" ? (
                        <>
                          {money(s.unit, s.claimable).text} claimable now · unlocking until {day(s.end)}
                        </>
                      ) : (
                        <>{money(s.unit, s.claimable).text} left to claim</>
                      )}
                    </p>
                    <div className="browse-line mt-5">
                      <small>{s.stoppable ? "The account can stop it" : "Nobody can stop it"}</small>
                      <Link
                        href={schedulePath(network, project, s.id)}
                        className="pill"
                        aria-label={`Open ${kind} for ${s.recipient.label}`}
                      >
                        Open <ChevronRight size={16} />
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {latest.length > 0 && (
          <section className="ledger-box [overflow-wrap:anywhere]" aria-labelledby="history">
            <h2 id="history" className="text-xl font-medium tracking-tight">
              Schedule history
            </h2>
            {history.length > latest.length && (
              <p>
                Latest {latest.length} of {history.length}. Export CSV for the full list.
              </p>
            )}
            <ul className="mt-4 divide-y divide-hairline">
              {latest.map(({ p, id, outcome, at }) => (
                <li key={p.id+":"+id} className="flex flex-col gap-2 py-4 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-5">
                  <div className="min-w-0">
                    <small>{itemTitle(p.kind, p.number, p.detail)}</small>
                    {id ? (
                      <Link href={schedulePath(network, project, id)} className="mt-1 block font-medium hover:underline">
                        {p.kind==="stop"&&stopLines(p.detail).length>1?"Continuous pay · "+stopLines(p.detail).find(x=>x.schedule===id)?.recipient+" · "+id.slice(0,8):p.reason}
                      </Link>
                    ) : (
                      <span className="mt-1 block">{p.reason}</span>
                    )}
                    <span suppressHydrationWarning className="mt-1 block text-ink-2">
                      {outcome}
                      {at ? " · " + moment(at) : ""}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 sm:shrink-0">
                    <Link href={`/${network}/sign/${p.id}`} className="back-link">
                      {p.kind === "stop" ? "Stop receipt" : "Funding receipt"}
                    </Link>
                    {id && (
                      <Link className="pill" href={schedulePath(network, project, id)}>
                        Open <ChevronRight size={16} />
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <Link href={base + "/activity"} className="back-link mt-3">
              Account activity <ChevronRight size={16} />
            </Link>
          </section>
        )}
      </main>
    </>
  );
}
