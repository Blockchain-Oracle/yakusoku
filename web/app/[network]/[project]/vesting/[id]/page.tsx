import { ArrowLeft, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ScheduleActions } from "@/components/app/vesting/schedule-actions";
import { VestCurve } from "@/components/app/vesting/curve";
import { ActionBox } from "@/components/yk/action";
import { Chip, Label } from "@/components/yk/bits";
import { Countdown } from "@/components/yk/countdown";
import { money, moment, shortHash } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import { projectContext } from "@/lib/server/project";
import { scheduleById } from "@/lib/server/vesting";

export const metadata = { title: "Schedule" };

const HEAD: Record<string, string> = {
  scheduled: "hasn't started",
  cliff: "is waiting for its cliff",
  releasing: "is unlocking",
  released: "has all unlocked",
  recoverable: "is past its recovery date",
};

export default async function SchedulePage({ params }: PageProps<"/[network]/[project]/vesting/[id]">) {
  const { network: n, project, id } = await params;
  const network = n as Network;
  if (!/^[0-9a-f]{16}$/.test(id)) notFound();
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const r = await scheduleById(network, project, id);
  const base = `/${network}/${project}`;
  if (!r?.schedule)
    return (
      <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-14 sm:px-8">
        <h1 className="t-display-sm text-balance">
          This schedule holds nothing now.{" "}
          <span className="text-ink-2">
            It was claimed in full, stopped or recovered; every step is in the account&apos;s{" "}
            <Link href={`${base}/activity`} className="text-blue hover:underline">
              Activity
            </Link>
            .
          </span>
        </h1>
        <Link href={`${base}/vesting`} className="mt-6 inline-flex text-[14px] text-blue hover:underline">
          Back to Vesting
        </Link>
      </main>
    );
  const s = r.schedule.view;
  const now = Date.now();
  const total = BigInt(s.total);
  const atCliff = s.atCliff && total > 0n ? Number((BigInt(s.atCliff) * 10_000n) / total) / 10_000 : 0;
  const locked = total - BigInt(s.vested);
  const countdown = (s.state === "scheduled" || s.state === "cliff") && s.next ? s.next : null;

  return (
    <main className="mx-auto w-full max-w-[1100px] flex-1 px-4 pb-28 pt-8 sm:px-8 md:pt-10">
      <Link href={`${base}/vesting`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Vesting
      </Link>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Label>{s.kind === "stream" ? "A stream" : "A vesting"}</Label>
        <Chip tone={s.stoppable ? "waiting" : "kept"}>{s.stoppable ? "the account can stop it" : "nobody can stop it"}</Chip>
      </div>
      <div className="mt-5 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12">
        <div className="min-w-0 space-y-8">
          <h1 className="t-display-sm text-balance">
            {money(s.unit, s.total).text} to {s.recipient.label} {HEAD[s.state]}.{" "}
            <span className="text-ink-2">
              {s.stoppable
                ? `${ctx.view.name}'s signers can stop it; what has vested by then stays ${s.recipient.label}'s.`
                : `Nobody can stop it, not even ${ctx.view.name}'s signers.`}
            </span>
          </h1>

          {countdown && (
            <div className="rounded-[18px] bg-raised p-5">
              <div className="t-label mb-3">{s.state === "scheduled" ? "Starts in" : `${money(s.unit, s.atCliff ?? "0").text} unlocks at the cliff in`}</div>
              <Countdown to={new Date(countdown).toISOString()} label={s.state === "scheduled" ? "Starts in" : "Cliff in"} size={3} />
            </div>
          )}

          <div className="rounded-[18px] bg-raised p-5">
            <VestCurve start={s.start} cliff={s.cliff} end={s.end} now={now} atCliff={atCliff} label={`How ${money(s.unit, s.total).text} unlocks`} />
          </div>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
            {[
              ["Unlocked", money(s.unit, s.vested).text],
              ["Claimed", money(s.unit, s.claimed).text],
              ["Claimable", money(s.unit, s.claimable).text],
              ["Still locked", money(s.unit, locked > 0n ? locked : 0n).text],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="t-label">{k}</dt>
                <dd className="mt-1 font-mono text-[15px] text-ink">{v}</dd>
              </div>
            ))}
          </dl>

          <section aria-labelledby="dates">
            <Label>
              <span id="dates">Dates</span>
            </Label>
            <ul className="mt-3 divide-y divide-hairline border-y border-hairline text-[14px]">
              {[
                ["Starts", moment(s.start)],
                ...(s.cliff ? [["Cliff", `${moment(s.cliff)} · ${money(s.unit, s.atCliff ?? "0").text} at once`]] : []),
                ["Ends", moment(s.end)],
                ...(s.recovery ? [["Recovery", `${moment(s.recovery)} · after this, what is unclaimed can come home`]] : []),
              ].map(([k, v]) => (
                <li key={k} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3">
                  <span className="text-ink-2">{k}</span>
                  <span className="text-ink">{v}</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="held">
            <Label>
              <span id="held">Held on chain at</span>
            </Label>
            <ul className="mt-3 space-y-1.5">
              {s.refs.map((ref) => {
                const [hash] = ref.split("#");
                const href = explorerTx(network, hash!);
                return (
                  <li key={ref} className="font-mono text-[12.5px] text-ink-2">
                    {href ? (
                      <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-blue">
                        {shortHash(hash!)}#{ref.split("#")[1]} <ExternalLink className="size-3" />
                      </a>
                    ) : (
                      `${shortHash(hash!)}#${ref.split("#")[1]}`
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-pretty text-[12.5px] leading-[18px] text-ink-3">
              {s.kind === "stream" ? "The account's stream script" : "The vesting script"} holds it; the rules are on the{" "}
              <Link href={`${base}/proof`} className="text-blue hover:underline">
                Proof page
              </Link>
              .
            </p>
          </section>
        </div>
        <div className="lg:sticky lg:top-[88px] lg:self-start">
          <ActionBox>
            <ScheduleActions
              network={network}
              slug={project}
              s={s}
              you={ctx.viewer?.keyHash ?? null}
              members={ctx.view.members.map((m) => ({ key: m.key, label: m.label }))}
              threshold={ctx.view.threshold}
            />
          </ActionBox>
        </div>
      </div>
    </main>
  );
}
