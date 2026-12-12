import { ArrowLeft, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CopyText } from "@/components/app/copy-text";
import { ProgramIdentity } from "@/components/app/program-identity";
import { LinkButton } from "@/components/app/ctas";
import { ScheduleActions } from "@/components/app/vesting/schedule-actions";
import { UnlockCalendar } from "@/components/app/vesting/unlock-calendar";
import { ActionBox } from "@/components/yk/action";
import { Chip, Glyph, Label, Tick, VerifyLink } from "@/components/yk/bits";
import { Countdown } from "@/components/yk/countdown";
import { money, moneyShort, moment, shortHash, possessive } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import { listPayments } from "@/lib/server/payments";
import { lastFeeOf } from "@/lib/server/chain-actions";
import { projectContext } from "@/lib/server/project";
import { lastClaimOf, movedFrom, scheduleById, scheduleEnd, scheduleIdOfTx } from "@/lib/server/vesting";
import { loadProject } from "@/lib/server/accounts";
import { isLock } from "@/lib/item-words";
import { shortAddress } from "@/lib/address";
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
  releasing: { text: "unlocking", tone: undefined },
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
  // What a claim and a stop cost, from the last ones built here: a figure before the wallet shows the exact one.
  const claimFee = lastFeeOf(network, "schedule", "claim");
  const lastClaim = BigInt(s.claimed) > 0n ? await lastClaimOf(ctx.row, s).catch(() => null) : null;
  const claimedByYou = !!ctx.viewer && ctx.viewer.keyHash === s.recipient.key;
  const stopFee = s.stoppable ? ((await listPayments(network, project).catch(() => [])).find((p) => p.kind === "stop")?.fee ?? null) : null;
  const countdown = (s.state === "scheduled" || s.state === "cliff") && s.next ? s.next : null;
  const lock = s.cliff !== null && s.cliff === s.end;
  const recipientAddress = s.recipient.address;
  const promises = [
    lock
      ? `${money(s.unit, s.total).text} to ${s.recipient.label}, all at once on ${moment(s.end)}.`
      : `${money(s.unit, s.total).text} to ${s.recipient.label}, unlocking in a straight line from ${moment(s.start)} to ${moment(s.end)}.`,
    ...(s.cliff !== null && !lock ? [`Nothing before the cliff on ${moment(s.cliff)}; then ${moneyShort(s.unit, s.atCliff ?? "0").text} at once.`] : []),
    s.stoppable ? `${possessive(view.name)} signers can stop it; what has vested by then stays ${s.recipient.named ? possessive(s.recipient.label) : "the recipient's"}.` : `Nobody can stop it, not even ${possessive(view.name)} signers.`,
    s.recovery !== null ? `After ${moment(s.recovery)}, what was never claimed can come home.` : "No recovery date: the account can stop it instead.",
    `Claiming costs ${s.recipient.named ? s.recipient.label : "the recipient"} only the network fee.`,
  ];

  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-28 pt-8 sm:px-8 md:pt-10">
      <Link href={`${base}/vesting`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Vesting
      </Link>
      <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-[332px_minmax(0,566px)] lg:justify-center lg:gap-8">
        {/* What it promises, who runs it, and where to check: after the ticket on phones, beside it from 1024 px. */}
        <aside className="order-2 min-w-0 space-y-7 lg:order-1">
          <ProgramIdentity name={view.name} color={view.color} sub={`${view.threshold} of ${view.members.length} signers`} className="hidden lg:flex" />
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
                      <a href={href} target="_blank" rel="noreferrer" aria-label="On the explorer" className="text-blue hover:text-ink">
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
          <ProgramIdentity compact name={view.name} color={view.color} sub={`${view.threshold} of ${view.members.length} signers`} className="mb-4 lg:hidden" />
          <div className="flex flex-wrap items-center gap-2">
            <Glyph place="vesting" size={14} />
            <Label>{lock ? "A lock" : "A vesting"}</Label>
            <Chip tone={STATE[s.state]?.tone}>{lock && s.state === "cliff" ? "locked" : (STATE[s.state]?.text ?? s.state)}</Chip>
          </div>
          {/* The promises say who can stop it and what stays the recipient's; the heading says it once, short. */}
          <h1 className="t-display-sm -mt-4 text-balance">
            {money(s.unit, s.total).text} to {s.recipient.label} {lock && s.state === "cliff" ? "is locked" : HEAD[s.state]}.{" "}
            <span className="text-ink-2">{s.stoppable ? "The account can stop it." : "Nobody can stop it."}</span>
          </h1>

          <ActionBox>
            <ScheduleActions
              network={network}
              slug={project}
              s={s}
              account={view.name}
              you={ctx.viewer?.keyHash ?? null}
              members={view.members.map((m) => ({ key: m.key, label: m.label, address: m.address }))}
              threshold={view.threshold}
              recipientAddress={recipientAddress}
              peopleHref={`${base}/people#payees`}
              claimFee={claimFee}
              stopFee={stopFee === null ? null : String(stopFee)}
            />
          </ActionBox>
          {lastClaim && (
            <p className="-mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-ink-2">
              <span>
                {claimedByYou ? "You" : s.recipient.named ? s.recipient.label : "The recipient"} claimed <span className="whitespace-nowrap font-mono text-ink">{moneyShort(lastClaim.unit, lastClaim.quantity).text}</span> on{" "}
                <span suppressHydrationWarning className="whitespace-nowrap">
                  {moment(lastClaim.at)}
                </span>
                .
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono text-[12px]">
                tx <CopyText text={lastClaim.tx} label={shortHash(lastClaim.tx)} />
                {explorerTx(network, lastClaim.tx) && (
                  <a href={explorerTx(network, lastClaim.tx)!} target="_blank" rel="noreferrer" aria-label="On the explorer" className="text-blue hover:text-ink">
                    <ExternalLink className="size-3" />
                  </a>
                )}
              </span>
            </p>
          )}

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

/** A schedule that holds nothing now: what ended it (a stop from the account's items, else the transaction that last spent it), when, and the way on. The same two columns as the live page. */
async function Gone({ network, project, id, name, row, view }: { network: Network; project: string; id: string; name: string; row: ProjectRow; view: AccountView }) {
  const base = `/${network}/${project}`;
  const rows = await listPayments(network, project).catch(() => []);
  const stop = rows.find((p) => p.kind === "stop" && p.state === "confirmed" && (p.detail as Record<string, unknown>)?.schedule === id);
  const d = (stop?.detail ?? {}) as Record<string, unknown>;
  // The item that made it: its reason names what ended, and its dates say whether it was a lock.
  const { loaded } = await loadProject(row);
  const madeOf = async (sid: string) =>
    (
      await Promise.all(
        rows.filter((p) => p.kind === "vesting" && p.state === "confirmed" && p.tx).map(async (p) => ((await scheduleIdOfTx(loaded, p.tx!).catch(() => null)) === sid ? p : null)),
      )
    ).find((p) => p !== null);
  // A moved schedule has no item of its own: its name is on the one it was moved from (a move can follow a move).
  let made = await madeOf(id);
  let moved = false;
  for (let sid = id, hops = 0; !made && hops < 3; hops++) {
    const prev = await movedFrom(row, sid).catch(() => null);
    if (!prev) break;
    sid = prev;
    made = await madeOf(sid);
    moved = true;
  }
  // A moved schedule pays its recipient's new wallet: say whose it is rather than its short address.
  const firstName = (made?.detail as { label?: string } | undefined)?.label;
  const recipientWords = (r: unknown) => (typeof r === "string" && r.includes("…") && moved && firstName ? `${possessive(firstName)} new wallet` : String(r ?? "its recipient"));
  const noun = isLock(made?.detail as Record<string, unknown> | undefined) ? "A lock" : "A vesting";
  const end = stop ? null : await scheduleEnd(row, id).catch(() => null);
  const who = end?.to ? (view.payees.find((p) => p.address === end.to)?.label ?? view.members.find((m) => m.address === end.to)?.label ?? null) : null;
  const sum = (xs: { unit: string; quantity: string }[]) => xs.map((x) => money(x.unit, x.quantity).text).join(" + ") || money("lovelace", "0").text;
  const txHash = end?.tx ?? stop?.txHash ?? null;
  const tx = txHash ? explorerTx(network, txHash) : null;
  const when = (t: number) => (
    <span suppressHydrationWarning className="whitespace-nowrap">
      {moment(t)}
    </span>
  );
  // Its name, else what it held and for whom (from the stop that ended it), else "This vesting".
  const what =
    made?.reason ??
    (d.total ? `The ${moneyShort(String(d.unit ?? "lovelace"), String(d.total)).text} ${noun.toLowerCase().replace(/^an? /, "")} to ${String(d.recipient)}` : noun.replace(/^an? /i, "This "));
  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-24 pt-8 sm:px-8 md:pt-10">
      <Link href={`${base}/vesting`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Vesting
      </Link>
      <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-[332px_minmax(0,566px)] lg:justify-center lg:gap-8">
        <aside className="order-2 min-w-0 lg:order-1">
          <ProgramIdentity name={name} color={view.color} sub={`${view.threshold} of ${view.members.length} signers`} className="hidden lg:flex" />
        </aside>
        <div className="order-1 min-w-0 lg:order-2">
          <ProgramIdentity compact name={name} color={view.color} sub={`${view.threshold} of ${view.members.length} signers`} className="mb-6 lg:hidden" />
          <div className="flex flex-wrap items-center gap-2">
            <Glyph place="vesting" size={14} />
            <Label>
              {stop ? `${noun} · stopped` : end?.how === "home" ? `${noun} · recovered` : end?.how === "moved" ? `${noun} · moved` : end ? `${noun} · claimed in full` : `${noun} · ended`}
            </Label>
          </div>
          {stop ? (
            <>
              <h1 className="t-display-sm mt-3 text-balance">
              {what}: stopped by {possessive(name)} signers.
              </h1>
              <p className="mt-3 max-w-[56ch] text-pretty text-[16px] leading-6 text-ink-2">
                {/* A headline is a summary: two places, the exact amount on hover (the receipt has it exact). */}
                {recipientWords(d.recipient)} got{" "}
                <span title={money(String(d.unit ?? "lovelace"), String(d.toRecipient ?? "0")).text}>{moneyShort(String(d.unit ?? "lovelace"), String(d.toRecipient ?? "0")).text}</span> and{" "}
                <span title={money(String(d.unit ?? "lovelace"), String(d.home ?? "0")).text}>{moneyShort(String(d.unit ?? "lovelace"), String(d.home ?? "0")).text}</span> came home
                {stop.confirmedAt ? <>, on {when(new Date(stop.confirmedAt).getTime())}</> : null}.
              </p>
            </>
          ) : end?.how === "claimed" ? (
            <>
              <h1 className="t-display-sm mt-3 text-balance">
              {what}: claimed in full{who ? ` by ${who}` : ""}.
              </h1>
              <p className="mt-3 max-w-[56ch] text-pretty text-[16px] leading-6 text-ink-2">
                {sum(end.toRecipient)} on {when(end.at)}
                {end.home.length ? `; its ${sum(end.home)} fee reserve came home to ${name}` : ""}.
              </p>
            </>
          ) : end?.how === "moved" ? (
            <>
              <h1 className="t-display-sm mt-3 text-balance">
              {what}: moved to a new wallet.
              </h1>
              <p className="mt-3 max-w-[56ch] text-pretty text-[16px] leading-6 text-ink-2">
                Its recipient moved it on {when(end.at)}; the same terms go on there, and the new wallet claims from now on.
              </p>
            </>
          ) : end?.how === "home" ? (
            <>
              <h1 className="t-display-sm mt-3 text-balance">
              {what}: its recovery date passed and what was never claimed came home.
              </h1>
              <p className="mt-3 max-w-[56ch] text-pretty text-[16px] leading-6 text-ink-2">
                {sum(end.home)} back to {name} on {when(end.at)}.
              </p>
            </>
          ) : (
            <>
              <h1 className="t-display-sm mt-3 text-balance">{what} holds nothing now.</h1>
              <p className="mt-3 max-w-[56ch] text-pretty text-[16px] leading-6 text-ink-2">Its recipient claimed it all, or what was never claimed came home after its recovery date.</p>
            </>
          )}
          {end?.how === "moved" && end.next && (
            <div className="mt-5 space-y-3">
              {end.to && (
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[14px]">
                  <span className="text-ink-2">Now vesting to</span>
                  <Identicon seed={end.to} size={20} />
                  {who ? (
                    <Link href={`${base}/people#payees`} className="text-blue underline-offset-[3px] hover:underline">
                      {who}
                    </Link>
                  ) : null}
                  <CopyText text={end.to} label={shortAddress(end.to)} className="min-w-0 truncate font-mono text-[12.5px] text-ink-2" />
                </div>
              )}
              <LinkButton href={`${base}/vesting/${end.next}`}>Open it where it is now</LinkButton>
            </div>
          )}
          {end?.to && end.how === "claimed" && (
            <div className="mt-5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[14px]">
              <Identicon seed={end.to} size={20} />
              <Link href={`${base}/people#payees`} className="text-blue underline-offset-[3px] hover:underline">
                {who ?? "Its recipient"}
              </Link>
              <CopyText text={end.to} label={shortAddress(end.to)} className="min-w-0 truncate font-mono text-[12.5px] text-ink-2" />
            </div>
          )}
          {txHash && (
            <div className="mt-3 flex items-center gap-2 font-mono text-[12.5px] text-ink-2">
              <span>tx</span>
              <CopyText text={txHash} label={shortHash(txHash)} />
              {tx && (
                <a href={tx} target="_blank" rel="noreferrer" aria-label="On the explorer" className="text-blue hover:text-ink">
                  <ExternalLink className="size-3.5" />
                </a>
              )}
            </div>
          )}
          <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-[14px]">
            {stop && (
              <Link href={`/${network}/sign/${stop.id}`} className="text-blue hover:underline">
                The stop&apos;s receipt
              </Link>
            )}
            {made && (
              <Link href={`/${network}/sign/${made.id}`} className="text-blue hover:underline">
                What its signers signed
              </Link>
            )}
            <Link href={`${base}/activity`} className="text-blue hover:underline">
              Every step in Activity
            </Link>
            <Link href={`${base}/vesting`} className="text-blue hover:underline">
              Back to Vesting
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
