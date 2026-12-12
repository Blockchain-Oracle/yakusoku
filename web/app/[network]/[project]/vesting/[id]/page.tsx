import { ArrowLeft, ArrowUpRight, ExternalLink, ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CopyText } from "@/components/app/copy-text";
import { Art } from "@/components/app/art";
import { Left } from "@/components/app/live-time";
import { ScheduleActions } from "@/components/app/vesting/schedule-actions";
import { UnlockCalendar } from "@/components/app/vesting/unlock-calendar";
import { money, moneyShort, moment, shortHash, possessive } from "@/lib/format";
import { explorerTx, NETWORK, type Network } from "@/lib/networks";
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

function ScheduleNav({ base, network }: { base: string; network: Network }) {
  return (
    <nav aria-label="Schedule navigation" className="browse-line">
      <Link href={base + "/vesting"} className="back-link">
        <ArrowLeft size={16} /> Vesting & locks
      </Link>
      <Link href={"/" + network + "/explore/wallet"} className="back-link">
        My wallet <ChevronRight size={15} />
      </Link>
    </nav>
  );
}

function ScheduleLinks({ base, name }: { base: string; name: string }) {
  return (
    <footer className="release-links">
      <Link className="back-link" href={base}>
        {name}
      </Link>
      <Link className="back-link" href={base + "/activity"}>
        Activity
      </Link>
      <Link className="back-link" href={base + "/proof#parts"}>
        Account rules <ArrowUpRight size={15} />
      </Link>
    </footer>
  );
}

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
  const lock = s.cliff === s.end;
  const kind = lock ? "Timed lock" : s.stoppable ? "Continuous pay" : "Vesting";
  const next = lock ? s.end : Math.min(s.next ?? s.end, s.end);
  const canClaim = BigInt(s.claimable) > 0n;
  const status =
    s.state === "recoverable"
      ? "Recovery open"
      : BigInt(s.vested) === BigInt(s.total)
        ? "Fully unlocked"
        : canClaim
          ? "Partly unlocked"
          : s.state === "releasing"
            ? "Releasing"
            : "Locked";
  return (
    <main className="product-page transfer-page release-page">
      <ScheduleNav base={base} network={network} />
      <header className="transfer-head">
        <div>
          <small>
            {NETWORK[network].label} · {view.name}
          </small>
          <h1>
            {kind} for {s.recipient.label}
          </h1>
        </div>
        <Art name={lock ? "safe" : s.stoppable ? "payroll" : "coin1"} />
      </header>
      <div className="transfer-grid release-grid">
        <div className="release-stack">
          <section className="ledger-box release-progress" aria-label="Unlock calendar">
            <div className="browse-line">
              <h2>Release schedule</h2>
              <span className="release-state">{status}</span>
            </div>
            <div className="release-summary">
              <div>
                <small>Total promised</small>
                <strong>{money(s.unit, s.total).text}</strong>
              </div>
              <div>
                <small>Claimed</small>
                <strong>{money(s.unit, s.claimed).text}</strong>
              </div>
              <div>
                <small>Still locked</small>
                <strong>{money(s.unit, locked > 0n ? locked : 0n).text}</strong>
              </div>
            </div>
            {!lock && (
              <UnlockCalendar
                start={s.start}
                cliff={s.cliff}
                end={s.end}
                atCliff={s.atCliff}
                total={s.total}
                unit={s.unit}
                claimed={s.claimed}
                now={now}
              />
            )}
            <dl className="release-dates">
              {!lock && (
                <div>
                  <dt>Starts</dt>
                  <dd>{moment(s.start)}</dd>
                </div>
              )}
              {s.cliff !== null && (
                <div>
                  <dt>{lock ? "Unlock date" : "First unlock"}</dt>
                  <dd>
                    {moment(s.cliff)}
                    {!lock && <small>{money(s.unit, s.atCliff ?? "0").text} at once</small>}
                  </dd>
                </div>
              )}
              {!lock && (
                <div>
                  <dt>Fully unlocked</dt>
                  <dd>{moment(s.end)}</dd>
                </div>
              )}
              <div>
                <dt>Unlocked so far</dt>
                <dd>{money(s.unit, s.vested).text}</dd>
              </div>
            </dl>
            {next > now && (
              <p>
                <Left
                  key={next}
                  to={next}
                  prefix={
                    lock
                      ? "Unlocks in "
                      : s.state === "scheduled"
                        ? "Starts in "
                        : s.state === "cliff"
                          ? "First unlock in "
                          : "Next update in "
                  }
                  done="Updating…"
                />
              </p>
            )}
            {lastClaim && (
              <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-ink-2">
                <span>
                  {claimedByYou ? "You" : s.recipient.named ? s.recipient.label : "The recipient"} claimed{" "}
                  <span className="whitespace-nowrap font-mono text-ink">{money(lastClaim.unit, lastClaim.quantity).text}</span> on{" "}
                  <span suppressHydrationWarning className="whitespace-nowrap">
                    {moment(lastClaim.at)}
                  </span>
                  .
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono text-[12px]">
                  tx <CopyText text={lastClaim.tx} label={shortHash(lastClaim.tx)} />
                  {explorerTx(network, lastClaim.tx) && (
                    <a
                      href={explorerTx(network, lastClaim.tx)!}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="On the explorer"
                      className="text-blue hover:text-ink"
                    >
                      <ExternalLink className="size-3" />
                    </a>
                  )}
                </span>
              </p>
            )}
          </section>
          <section className="ledger-box">
            <h2>Who controls this payment?</h2>
            <p>
              {s.stoppable
                ? view.name + " can end the schedule. The recipient keeps everything earned before it stops."
                : view.name + " cannot stop this payment. Only the recipient can claim it."}
            </p>
            {s.recovery !== null && (
              <p>
                From {moment(s.recovery)}, {view.name} can recover unclaimed funds.
              </p>
            )}
            {s.reserve !== null && (
              <p>
                The contract also holds {money("lovelace", s.reserve).text}. The final claim releases this reserve to the recipient. If the
                account stops the schedule, the reserve returns to the account.
              </p>
            )}
            <p>
              Account approval requires {view.threshold} of {view.members.length} {view.members.length === 1 ? "signature" : "signatures"}.
            </p>
          </section>
        </div>
        <aside className="release-stack">
          <section className="ledger-box schedule-preview" aria-label="What you can do here">
            <ScheduleActions
              network={network}
              slug={project}
              s={s}
              account={view.name}
              you={ctx.viewer?.keyHash ?? null}
              members={view.members.map((m) => ({ key: m.key, label: m.label, address: m.address }))}
              threshold={view.threshold}
              recipientAddress={s.recipient.address}
              peopleHref={`${base}/people#payees`}
              claimFee={claimFee}
              stopFee={stopFee === null ? null : String(stopFee)}
            />
          </section>
          <section className="ledger-box">
            <h2>Held on chain</h2>
            {s.refs.map((ref) => {
              const [hash, ix] = ref.split("#");
              return (
                <div className="browse-line mt-4" key={ref}>
                  <CopyText text={ref} label={shortHash(hash!) + "#" + ix} />
                  <Link className="back-link" href={"/" + network + "/explore/proof?receipt=" + encodeURIComponent(ref)}>
                    Verify output <ArrowUpRight size={15} />
                  </Link>
                </div>
              );
            })}
          </section>
        </aside>
      </div>
      <ScheduleLinks base={base} name={view.name} />
    </main>
  );
}

async function Gone({
  network,
  project,
  id,
  name,
  row,
  view,
}: {
  network: Network;
  project: string;
  id: string;
  name: string;
  row: ProjectRow;
  view: AccountView;
}) {
  const base = `/${network}/${project}`;
  const rows = await listPayments(network, project).catch(() => []);
  const stop = rows.find((p) => p.kind === "stop" && p.state === "confirmed" && (p.detail as Record<string, unknown>)?.schedule === id);
  const d = (stop?.detail ?? {}) as Record<string, unknown>;
  // The item that made it: its reason names what ended, and its dates say whether it was a lock.
  const { loaded } = await loadProject(row);
  const madeOf = async (sid: string) =>
    (
      await Promise.all(
        rows
          .filter((p) => p.kind === "vesting" && p.state === "confirmed" && p.tx)
          .map(async (p) => ((await scheduleIdOfTx(loaded, p.tx!).catch(() => null)) === sid ? p : null)),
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
  const recipientWords = (r: unknown) =>
    typeof r === "string" && r.includes("…") && moved && firstName ? `${possessive(firstName)} new wallet` : String(r ?? "its recipient");
  const noun = isLock(made?.detail as Record<string, unknown> | undefined)
    ? "Timed lock"
    : (made?.detail as { stoppable?: boolean } | undefined)?.stoppable
      ? "Continuous pay"
      : "Vesting";
  const end = stop ? null : await scheduleEnd(row, id).catch(() => null);
  const who = end?.to
    ? (view.payees.find((p) => p.address === end.to)?.label ?? view.members.find((m) => m.address === end.to)?.label ?? null)
    : null;
  const sum = (xs: { unit: string; quantity: string }[]) =>
    xs.map((x) => money(x.unit, x.quantity).text).join(" + ") || money("lovelace", "0").text;
  const txHash = end?.tx ?? stop?.txHash ?? null;
  const tx = txHash ? explorerTx(network, txHash) : null;

  if (!made && !stop && !end)
    return (
      <main className="product-page release-page">
        <ScheduleNav base={base} network={network} />
        <header className="transfer-head">
          <h1>Schedule unavailable</h1>
          <Art name="safe" />
        </header>
        <section className="ledger-box">
          <h2>We couldn’t verify this schedule</h2>
          <p>Check the account and network, or try again when the chain history is available. No payment has been confirmed here.</p>
          <Link className="back-link mt-5" href={base + "/activity"}>
            Check account activity <ChevronRight size={15} />
          </Link>
        </section>
      </main>
    );
  const at = stop?.confirmedAt ? new Date(stop.confirmedAt).getTime() : end?.at;
  const status = stop
    ? "Schedule stopped"
    : end?.how === "moved"
      ? "Wallet changed"
      : end?.how === "home"
        ? "Funds recovered"
        : end?.how === "claimed"
          ? "Claimed in full"
          : "Checking final payment";
  const issued = (made?.detail ?? {}) as { unit?: string; amount?: string; label?: string };
  const extraAda = end?.receivedAda && end.toRecipient.every((a) => a.unit !== "lovelace") ? end.receivedAda : null;
  return (
    <main className="product-page transfer-page release-page">
      <ScheduleNav base={base} network={network} />
      <header className="transfer-head">
        <div>
          <small>
            {NETWORK[network].label} · {name}
          </small>
          <h1>{status}</h1>
        </div>
        <Art name={end?.how === "claimed" ? "proof" : "safe"} />
      </header>
      <div className="transfer-grid">
        <section className="ledger-box release-result">
          <small>
            {noun}
            {at ? " · " + moment(at) : ""}
          </small>
          <h2>{made?.reason ?? "Release details"}</h2>
          {stop ? (
            <>
              <p>
                {recipientWords(d.recipient)} received {money(String(d.unit ?? "lovelace"), String(d.toRecipient ?? "0")).text}. The account
                recovered {money(String(d.unit ?? "lovelace"), String(d.home ?? "0")).text}.
              </p>
              <Link href={"/" + network + "/sign/" + stop.id} className="back-link mt-5">
                View stop receipt <ChevronRight size={15} />
              </Link>
            </>
          ) : end?.how === "claimed" ? (
            <>
              <p>Final release{who ? " to " + who : ""}</p>
              <div className="release-amount">{sum(end.toRecipient)}</div>
              {extraAda && <p>+ {money("lovelace", extraAda).value} ADA received with the tokens after fees</p>}
              {!!end.home.length && (
                <p>
                  {sum(end.home)} returned to {name}.
                </p>
              )}
            </>
          ) : end?.how === "home" ? (
            <p>
              {name} recovered {sum(end.home)} after the recovery date.
            </p>
          ) : end?.how === "moved" ? (
            <p>The recipient changed wallets. Future payments follow the same schedule.</p>
          ) : (
            <p>
              The original contract no longer holds funds. We couldn’t verify the final transaction. Check activity before taking any
              action.
            </p>
          )}
          {end?.to && (
            <div className="flex items-center gap-2 mt-4 flex-wrap">
              <Identicon seed={end.to} size={24} />
              {who && <Link href={base + "/people#payees"}>{who}</Link>}
              <CopyText text={end.to} label={shortAddress(end.to)} />
            </div>
          )}
          {end?.next && (
            <Link href={base + "/vesting/" + end.next} className="pill primary mt-5">
              Open current schedule <ChevronRight size={15} />
            </Link>
          )}
          {txHash && (
            <Link href={"/" + network + "/explore/proof?receipt=" + txHash} className="pill primary mt-6">
              Verify transaction <ArrowUpRight size={16} />
            </Link>
          )}
        </section>
        <aside className="ledger-box">
          <h2>Schedule history</h2>
          <dl className="release-dates">
            {issued.amount && (
              <div>
                <dt>Originally funded</dt>
                <dd>{money(issued.unit ?? "lovelace", issued.amount).text}</dd>
              </div>
            )}
            {made && (
              <div>
                <dt>Agreement</dt>
                <dd>
                  <Link className="back-link" href={"/" + network + "/sign/" + made.id}>
                    View approvals <ChevronRight size={15} />
                  </Link>
                </dd>
              </div>
            )}
            {txHash && (
              <div>
                <dt>Final transaction</dt>
                <dd>
                  <CopyText text={txHash} label={shortHash(txHash)} />
                </dd>
              </div>
            )}
          </dl>
          {tx && (
            <a href={tx} target="_blank" rel="noreferrer" className="back-link mt-4">
              Open explorer <ExternalLink size={15} />
            </a>
          )}
        </aside>
      </div>
      <ScheduleLinks base={base} name={name} />
    </main>
  );
}
