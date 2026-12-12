import { ArrowLeft, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CopyText } from "@/components/app/copy-text";
import { ProjectMark } from "@/components/app/shell";
import { ScheduleActions } from "@/components/app/vesting/schedule-actions";
import { UnlockCalendar } from "@/components/app/vesting/unlock-calendar";
import { ActionBox } from "@/components/yk/action";
import { Chip, Glyph, Label, Tick, VerifyLink } from "@/components/yk/bits";
import { Countdown } from "@/components/yk/countdown";
import { money, moneyShort, moment, shortHash, possessive } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import { listPayments } from "@/lib/server/payments";
import { projectContext } from "@/lib/server/project";
import { scheduleById, scheduleEnd } from "@/lib/server/vesting";
import type { AccountView, ProjectRow } from "@/lib/server/accounts";
import { Identicon } from "@/components/yk/bits";

export const metadata = { title: "Schedule" };

const HEAD: Record<string, string> = {
  scheduled: "hasn't started",
  cliff: "is waiting for its cliff",
  releasing: "is unlocking",
  released: "has all unlocked",
  recoverable: "is past its recovery date",
};
const STATE: Record<string, { text: string; tone: "accent" | "kept" | "ink" | undefined }> = {
  scheduled: { text: "scheduled", tone: undefined },
  cliff: { text: "before the cliff", tone: undefined },
  releasing: { text: "unlocking", tone: "accent" },
  released: { text: "all unlocked", tone: "kept" },
  recoverable: { text: "recoverable", tone: "ink" },
};

/** A schedule's public page (VEST-05): the program page's two columns, what it promises on the left, the person's ticket and the unlock calendar on the right. */
export default async function SchedulePage({ params }: PageProps<"/[network]/[project]/vesting/[id]">) {
  const { network: n, project, id } = await params;
  const network = n as Network;
  if (!/^[0-9a-f]{16}$/.test(id)) notFound();
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const r = await scheduleById(network, project, id);
  const base = `/${network}/${project}`;
  if (!r?.schedule) return <Gone network={network} project={project} id={id} name={ctx.view.name} row={ctx.row} view={ctx.view} />;
  const s = r.schedule.view;
  const { view } = ctx;
  const now = Date.now();
  const locked = BigInt(s.total) - BigInt(s.vested);
  const countdown = (s.state === "scheduled" || s.state === "cliff") && s.next ? s.next : null;
  const lock = s.cliff !== null && s.cliff === s.end;
  const recipientAddress = s.recipient.address;
  const promises = [
    lock
      ? `${money(s.unit, s.total).text} to ${s.recipient.label}, all at once on ${moment(s.end)}.`
      : `${money(s.unit, s.total).text} to ${s.recipient.label}, unlocking in a straight line from ${moment(s.start)} to ${moment(s.end)}.`,
    ...(s.cliff !== null && !lock ? [`Nothing before the cliff on ${moment(s.cliff)}; then ${moneyShort(s.unit, s.atCliff ?? "0").text} at once.`] : []),
    s.stoppable ? `${possessive(view.name)} signers can stop it; what has vested by then stays ${possessive(s.recipient.label)}.` : `Nobody can stop it, not even ${possessive(view.name)} signers.`,
    s.recovery !== null ? `After ${moment(s.recovery)}, what was never claimed can come home.` : "No recovery date: the account can stop it instead.",
    `Claiming costs ${s.recipient.label} only the network fee.`,
  ];

  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-28 pt-8 sm:px-8 md:pt-10">
      <Link href={`${base}/vesting`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Vesting
      </Link>
      <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-[332px_minmax(0,566px)] lg:justify-center lg:gap-16">
        {/* What it promises, who runs it, and where to check: after the ticket on phones, beside it from 1024 px. */}
        <aside className="order-2 min-w-0 space-y-7 lg:order-1">
          <div className="flex items-center gap-3 rounded-[14px] bg-raised p-4">
            <ProjectMark name={view.name} color={view.color} size={40} />
            <div className="min-w-0">
              <div className="truncate text-[16px] text-ink">{view.name}</div>
              <div className="text-[13px] text-ink-2">
                {view.threshold} of {view.members.length} signers
              </div>
            </div>
          </div>
          <section aria-labelledby="promises">
            <Label>
              <span id="promises">This schedule promises</span>
            </Label>
            <ul className="mt-3 space-y-2.5">
              {promises.map((t) => (
                <li key={t} className="flex items-start gap-2.5 text-pretty text-[14px] leading-5 text-ink">
                  <Tick className="mt-0.5" />
                  <span suppressHydrationWarning>{t}</span>
                </li>
              ))}
            </ul>
            <VerifyLink href={`${base}/proof#parts`} className="mt-4">
              Verify on chain
            </VerifyLink>
          </section>
          <section aria-labelledby="held" className="border-t border-hairline pt-5">
            <Label>
              <span id="held">Held on chain at</span>
            </Label>
            <ul className="mt-2 space-y-1.5">
              {s.refs.map((ref) => {
                const [hash, ix] = ref.split("#");
                const href = explorerTx(network, hash!);
                return (
                  <li key={ref} className="flex items-center gap-2 font-mono text-[12px] text-ink-2">
                    <CopyText text={ref} label={`${shortHash(hash!)}#${ix}`} />
                    {href && (
                      <a href={href} target="_blank" rel="noreferrer" aria-label="On the explorer" className="text-ink-3 hover:text-blue">
                        <ExternalLink className="size-3" />
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-pretty text-[12.5px] leading-[18px] text-ink-3">
              The account&apos;s vesting rules hold it, and anyone can read them on the{" "}
              <Link href={`${base}/proof#parts`} className="text-blue hover:underline">
                Proof page
              </Link>
              . This page reads the chain, so it stays right without Yakusoku.
            </p>
          </section>
        </aside>

        <div className="order-1 min-w-0 space-y-8 lg:order-2">
          <div className="flex flex-wrap items-center gap-2">
            <Glyph place="vesting" size={14} />
            <Label>{lock ? "A lock" : "A vesting"}</Label>
            <Chip tone={STATE[s.state]?.tone}>{STATE[s.state]?.text ?? s.state}</Chip>
            <Chip>{s.stoppable ? "the account can stop it" : "nobody can stop it"}</Chip>
          </div>
          <h1 className="t-display-sm -mt-4 text-balance">
            {money(s.unit, s.total).text} to {s.recipient.label} {HEAD[s.state]}.{" "}
            <span className="text-ink-2">
              {s.stoppable ? `${possessive(view.name)} signers can stop it; what has vested by then stays ${possessive(s.recipient.label)}.` : `Nobody can stop it, not even ${possessive(view.name)} signers.`}
            </span>
          </h1>

          <ActionBox>
            <ScheduleActions
              network={network}
              slug={project}
              s={s}
              account={view.name}
              you={ctx.viewer?.keyHash ?? null}
              members={view.members.map((m) => ({
                key: m.key,
                label: m.label,
              }))}
              threshold={view.threshold}
              recipientAddress={recipientAddress}
              peopleHref={`${base}/people#payees`}
            />
          </ActionBox>

          {countdown && (
            <div className="rounded-[18px] bg-raised p-5">
              <div className="t-label mb-3">{s.state === "scheduled" ? "Starts in" : `${moneyShort(s.unit, s.atCliff ?? "0").text} unlocks at the cliff in`}</div>
              <Countdown to={new Date(countdown).toISOString()} label={s.state === "scheduled" ? "Starts in" : "Cliff in"} size={3} />
            </div>
          )}

          <section aria-label="Unlock calendar" className="rounded-[18px] bg-raised p-5">
            <UnlockCalendar start={s.start} cliff={s.cliff} end={s.end} atCliff={s.atCliff} total={s.total} unit={s.unit} claimed={s.claimed} now={now} />
          </section>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
            {[
              ["Unlocked", s.vested],
              ["Claimed", s.claimed],
              ["Claimable", s.claimable],
              ["Still locked", (locked > 0n ? locked : 0n).toString()],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="t-label">{k}</dt>
                <dd className="mt-1 font-mono text-[15px] text-ink" title={money(s.unit, v!).text}>
                  {moneyShort(s.unit, v!).text}
                </dd>
              </div>
            ))}
          </dl>

          <section aria-labelledby="dates">
            <Label>
              <span id="dates">Dates</span>
            </Label>
            <ul className="mt-3 divide-y divide-hairline border-y border-hairline text-[14px]">
              {[
                ...(lock ? [] : [["Starts", moment(s.start)]]),
                ...(s.cliff !== null ? [[lock ? "Unlocks" : "Cliff", `${moment(s.cliff)} · ${moneyShort(s.unit, s.atCliff ?? "0").text} at once`]] : []),
                ...(lock ? [] : [["Ends", moment(s.end)]]),
                ["Recovery", s.recovery !== null ? `${moment(s.recovery)} · after this, what is unclaimed can come home` : "None: the account can stop it instead"],
              ].map(([k, v]) => (
                <li key={k} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3">
                  <span className="text-ink-2">{k}</span>
                  <span suppressHydrationWarning className="text-ink">
                    {v}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </main>
  );
}

/** A schedule that holds nothing now: what ended it (a stop from the account's items, else the transaction that last spent it), when, and the way on. */
async function Gone({ network, project, id, name, row, view }: { network: Network; project: string; id: string; name: string; row: ProjectRow; view: AccountView }) {
  const base = `/${network}/${project}`;
  const rows = await listPayments(network, project).catch(() => []);
  const stop = rows.find((p) => p.kind === "stop" && p.state === "confirmed" && (p.detail as Record<string, unknown>)?.schedule === id);
  const d = (stop?.detail ?? {}) as Record<string, unknown>;
  const end = stop ? null : await scheduleEnd(row, id).catch(() => null);
  const who = end?.to ? (view.payees.find((p) => p.address === end.to)?.label ?? view.members.find((m) => m.address === end.to)?.label ?? null) : null;
  const sum = (xs: { unit: string; quantity: string }[]) => xs.map((x) => money(x.unit, x.quantity).text).join(" + ") || money("lovelace", "0").text;
  const tx = end ? explorerTx(network, end.tx) : null;
  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-24 pt-8 sm:px-8 md:pt-10">
      <Link href={`${base}/vesting`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Vesting
      </Link>
      <div className="mt-6 max-w-[720px]">
        <Label>{stop ? "A vesting · stopped" : end?.how === "home" ? "A vesting · recovered" : end ? "A vesting · claimed in full" : "A vesting · ended"}</Label>
        {stop ? (
          <h1 className="t-display-sm mt-3 text-balance">
            {possessive(name)} signers stopped this schedule.{" "}
            <span className="text-ink-2">
              {String(d.recipient)} got {money(String(d.unit ?? "lovelace"), String(d.toRecipient ?? "0")).text} and {money(String(d.unit ?? "lovelace"), String(d.home ?? "0")).text} came home
              {stop.confirmedAt ? <span suppressHydrationWarning>, on {moment(new Date(stop.confirmedAt).getTime())}</span> : null}.
            </span>
          </h1>
        ) : end?.how === "claimed" ? (
          <h1 className="t-display-sm mt-3 text-balance">
            Claimed in full{who ? ` by ${who}` : ""}.{" "}
            <span className="text-ink-2">
              {sum(end.toRecipient)} on <span suppressHydrationWarning>{moment(end.at)}</span>
              {end.home.length ? `; its ${sum(end.home)} fee reserve came home to ${name}` : ""}.
            </span>
          </h1>
        ) : end?.how === "home" ? (
          <h1 className="t-display-sm mt-3 text-balance">
            Its recovery date passed and what was never claimed came home.{" "}
            <span className="text-ink-2">
              {sum(end.home)} back to {name} on <span suppressHydrationWarning>{moment(end.at)}</span>.
            </span>
          </h1>
        ) : (
          <h1 className="t-display-sm mt-3 text-balance">
            This schedule holds nothing now. <span className="text-ink-2">Its recipient claimed it all, or what was never claimed came home after its recovery date.</span>
          </h1>
        )}
        {end?.to && end.how === "claimed" && (
          <div className="mt-5 flex min-w-0 items-center gap-2.5 text-[14px]">
            <Identicon seed={end.to} size={20} />
            <span className="text-ink">{who ?? "Its recipient"}</span>
            <CopyText text={end.to} label={`${end.to.slice(0, 12)}…${end.to.slice(-6)}`} className="min-w-0 truncate font-mono text-[12.5px] text-ink-2" />
          </div>
        )}
        <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-[14px]">
          {stop && (
            <Link href={`/${network}/sign/${stop.id}`} className="text-blue hover:underline">
              The stop&apos;s receipt
            </Link>
          )}
          {tx && (
            <a href={tx} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue hover:underline">
              The transaction <ExternalLink className="size-3.5" />
            </a>
          )}
          <Link href={`${base}/activity`} className="text-blue hover:underline">
            Every step in Activity
          </Link>
          <Link href={`${base}/vesting`} className="text-blue hover:underline">
            Back to Vesting
          </Link>
        </div>
      </div>
    </main>
  );
}
