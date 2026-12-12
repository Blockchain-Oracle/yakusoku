import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { TabHead } from "@/components/app/account/header";
import { PaymentCard } from "@/components/app/pay/payment-card";
import { NewVestingButton } from "@/components/app/vesting/new-vesting";
import { UnlockCalendar } from "@/components/app/vesting/unlock-calendar";
import { Left } from "@/components/app/live-time";
import { Chip, Glyph, Identicon, Label } from "@/components/yk/bits";
import { itemTitle } from "@/lib/item-words";
import { day, moment, moneyShort, money } from "@/lib/format";
import type { Network } from "@/lib/networks";
import { listPayments, paymentView } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";
import { type ScheduleView, scheduleEnd, scheduleIdOfTx, schedulesOf } from "@/lib/server/vesting";

export const metadata = { title: "Vesting" };

const STATE: Record<ScheduleView["state"], { text: string; tone: "accent" | "kept" | "ink" | undefined }> = {
  scheduled: { text: "scheduled", tone: undefined },
  cliff: { text: "before the cliff", tone: undefined },
  releasing: { text: "unlocking", tone: undefined },
  released: { text: "all unlocked", tone: "kept" },
  recoverable: { text: "recoverable", tone: "ink" },
};

const DOORS = [
  {
    door: "vest",
    line: "A start, a cliff if you want one, an end: it unlocks in a straight line.",
  },
  { door: "lock", line: "Everything at once on one date, for certain." },
  {
    door: "stream",
    line: "From now, by the second, and the account can stop it.",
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
  const [{ found, loaded }, rows] = await Promise.all([schedulesOf(ctx.row), listPayments(network, project)]);
  const schedules = found.map((f) => f.view).sort((a, b) => a.start - b.start);
  const mine = rows.filter((p) => p.kind === "vesting" || p.kind === "stop");
  const waiting = mine.filter((p) => ["collecting", "ready", "sending"].includes(p.state)).map(paymentView);
  const units = ["lovelace", ...view.deposits.flatMap((d) => d.names.map((nm) => d.policy + nm))];
  const signer = role === "signer" && viewer;
  const now = Date.now();
  // A schedule's reason lives on the item that locked it: the same recipient, amount and end. One its
  // recipient moved to a new wallet keeps its terms but names the new wallet, so a stoppable one also
  // matches on its terms alone when no schedule still pays the item's own recipient.
  const terms = (d: Record<string, unknown>, s: ScheduleView) => String(d.amount) === s.total && Number(d.end) === s.end && (d.start === undefined || Number(d.start) === s.start);
  const locks = (p: (typeof mine)[number], s: ScheduleView) => {
    const d = (p.detail ?? {}) as Record<string, unknown>;
    if (p.kind !== "vesting" || p.state !== "confirmed" || !terms(d, s)) return false;
    if (d.recipient === s.recipient.address) return true;
    return s.stoppable && !!d.stoppable && !schedules.some((x) => x.recipient.address === d.recipient && terms(d, x));
  };
  const reasonOf = (s: ScheduleView) => mine.find((p) => locks(p, s))?.reason ?? null;
  // What ended here: schedules this account locked that hold nothing now, and its stops, newest first.
  const endedItems = mine
    .filter((p) => p.state === "confirmed" && (p.kind === "stop" || !schedules.some((s) => locks(p, s))))
    .sort((a, b) => b.number - a.number)
    .slice(0, 6);
  // Each row says how it ended and opens the schedule's own page. A stop says what it paid; a schedule
  // that ran out says who claimed it, read from the chain once (cached), or just "Ended" if that is slow.
  const nameOf = (a: string | null) => (a ? (view.payees.find((p) => p.address === a)?.label ?? view.members.find((m) => m.address === a)?.label ?? null) : null);
  const stoppedIds = new Set(endedItems.filter((p) => p.kind === "stop").map((p) => String((p.detail as Record<string, unknown>)?.schedule ?? "")));
  const ended = (
    await Promise.all(
      endedItems.map(async (p) => {
        const d = (p.detail ?? {}) as Record<string, unknown>;
        if (p.kind === "stop") {
          const at = p.confirmedAt ? new Date(p.confirmedAt).getTime() : null;
          return { p, id: String(d.schedule ?? ""), outcome: `Stopped${at ? ` ${moment(at)}` : ""} · ${String(d.recipient ?? "its recipient")} got ${moneyShort(String(d.unit ?? "lovelace"), String(d.toRecipient ?? "0")).text}` };
        }
        const id = p.tx ? await scheduleIdOfTx(loaded, p.tx).catch(() => null) : null;
        if (id && stoppedIds.has(id)) return null;
        const end = id ? await Promise.race([scheduleEnd(ctx.row, id).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 2500))]) : null;
        const outcome = !end
          ? "Ended"
          : end.how === "home"
            ? `Came home after its recovery date · ${moment(end.at)}`
            : `Claimed in full${nameOf(end.to) ? ` by ${nameOf(end.to)}` : ""} · ${moment(end.at)}`;
        return { p, id, outcome };
      }),
    )
  ).filter((x) => x !== null);

  return (
    <>
      <TabHead
        ctx={ctx}
        title="Vesting."
        line="Money promised over time, unlocking on dates the chain keeps."
        action={signer && schedules.length > 0 ? <NewVestingButton network={network} view={view} you={viewer.keyHash} units={units} /> : undefined}
      />
      <main className="mx-auto w-full max-w-[1264px] flex-1 space-y-12 px-4 pb-24 pt-8 sm:px-8 lg:pt-10">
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
            <span id="schedules">Schedules · {schedules.length}</span>
          </Label>
          {schedules.length === 0 ? (
            <div className="mt-3 rounded-[18px] bg-raised p-6">
              <Glyph place="vesting" size={22} />
              <p className="mt-3 max-w-[560px] text-pretty text-[15px] leading-[22px] text-ink">
                Nothing vesting now. <span className="text-ink-2">Each schedule gets a page its recipient and anyone else can check.</span>
              </p>
              {signer ? (
                <ul className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
                  {DOORS.map((x) => (
                    <li key={x.door} className="flex flex-col gap-3 rounded-[14px] bg-sheet p-4">
                      <p className="text-pretty text-[13px] leading-[19px] text-ink-2">{x.line}</p>
                      <NewVestingButton
                        network={network}
                        view={view}
                        you={viewer.keyHash}
                        units={units}
                        door={x.door}
                        variant={x.door === "vest" ? "primary" : "quiet"}
                        className="mt-auto self-start"
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-[13px] text-ink-3">The account&apos;s signers vest, lock and pay by the second.</p>
              )}
            </div>
          ) : (
            <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              {schedules.map((s) => {
                const st = STATE[s.state];
                const reason = reasonOf(s);
                const lock = s.cliff !== null && s.cliff === s.end;
                return (
                  <li key={s.id} className="group relative rounded-[18px] bg-raised p-5 transition-colors duration-200 hover:bg-sheet has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-blue/50">
                      <div className="flex flex-col-reverse items-start gap-2 min-[400px]:flex-row min-[400px]:justify-between min-[400px]:gap-3">
                        <div className="min-w-0">
                          {/* The title's link covers the card; the person's link sits above it. */}
                          <Link
                            href={`${base}/vesting/${s.id}`}
                            className="line-clamp-2 text-pretty text-[15px] text-ink outline-none after:absolute after:inset-0 after:rounded-[18px] after:content-['']"
                          >
                            {reason ?? `${lock ? "A lock" : "A vesting"} for ${s.recipient.label}`}
                          </Link>
                          <div className="mt-1 flex min-w-0 items-center gap-2 text-[13px] text-ink-2">
                            <Identicon seed={s.recipient.address ?? s.recipient.key} size={16} />
                            <Link href={`${base}/people#payees`} className="relative z-10 truncate underline-offset-[3px] hover:text-blue hover:underline">
                              {s.recipient.label}
                            </Link>
                            <span className="font-mono text-ink" title={money(s.unit, s.total).text}>
                              {moneyShort(s.unit, s.total).text}
                            </span>
                          </div>
                        </div>
                        <Chip tone={st.tone}>{lock && s.state === "cliff" ? "locked" : st.text}</Chip>
                      </div>
                      <p className="mt-4 text-[14px] leading-5 text-ink" suppressHydrationWarning>
                        {s.state === "scheduled" && s.next ? (
                          <>
                            <Left to={s.next} prefix="Starts in " done="Starting…" />
                          </>
                        ) : s.state === "cliff" && s.next ? (
                          <>
                            {moneyShort(s.unit, s.atCliff ?? "0").text} unlocks {lock ? "" : "at the cliff "}on {moment(s.next)}
                          </>
                        ) : s.state === "releasing" ? (
                          <>
                            {moneyShort(s.unit, s.claimable).text} claimable now · unlocking until {day(s.end)}
                          </>
                        ) : (
                          <>{moneyShort(s.unit, s.claimable).text} left to claim</>
                        )}
                      </p>
                      <UnlockCalendar className="mt-3" start={s.start} cliff={s.cliff} end={s.end} atCliff={s.atCliff} total={s.total} unit={s.unit} claimed={s.claimed} now={now} compact />
                      <div className="mt-3 flex items-center justify-between gap-3 text-[12.5px] text-ink-2">
                        <span>{s.stoppable ? "The account can stop it" : "Nobody can stop it"}</span>
                        <span className="inline-flex items-center gap-0.5 text-blue">
                          Open <ChevronRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {ended.length > 0 && (
          <section aria-labelledby="ended">
            <Label>
              <span id="ended">Ended or stopped · latest {ended.length}</span>
            </Label>
            <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
              {ended.map(({ p, id, outcome }) => (
                <li key={p.id} className="flex flex-col gap-1 py-3 text-[14px] min-[640px]:flex-row min-[640px]:items-center min-[640px]:justify-between min-[640px]:gap-4">
                  <span className="min-w-0">
                    <span className="mr-2 font-mono text-[11.5px] text-ink-3">{itemTitle(p.kind, p.number, p.detail)}</span>
                    {id ? (
                      <Link href={`${base}/vesting/${id}`} className="text-ink underline-offset-[3px] hover:text-blue hover:underline">
                        {p.reason}
                      </Link>
                    ) : (
                      <span className="text-ink">{p.reason}</span>
                    )}
                    <span suppressHydrationWarning className="block text-[13px] text-ink-2">
                      {outcome}
                    </span>
                  </span>
                  <Link href={`/${network}/sign/${p.id}`} className="shrink-0 text-[13.5px] text-blue hover:underline">
                    Receipt
                  </Link>
                </li>
              ))}
            </ul>
            <Link href={`${base}/activity`} className="mt-3 inline-flex text-[13.5px] text-blue hover:underline">
              Every step in Activity
            </Link>
          </section>
        )}
      </main>
    </>
  );
}
