import {DeliveryControls} from "@/components/app/vesting/delivery-controls";
import {deliveryPlan} from "@/lib/server/schedule-plans";
import {stopLines} from "@/lib/stream-stop";
import { ArrowLeft, ArrowUpRight, ExternalLink, ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CopyText } from "@/components/app/copy-text";
import { Art } from "@/components/app/art";
import { Left } from "@/components/app/live-time";
import { ScheduleActions } from "@/components/app/vesting/schedule-actions";
import { UnlockCalendar } from "@/components/app/vesting/unlock-calendar";
import { exactMoment, money, moneyShort, moment, shortHash } from "@/lib/format";
import { explorerTx, NETWORK, type Network } from "@/lib/networks";
import { listPayments } from "@/lib/server/payments";
import { lastFeeOf } from "@/lib/server/chain-actions";
import { projectContext } from "@/lib/server/project";
import { fundsSchedule, termsOfTx, scheduleById, scheduleEnd, scheduleIdOfTx } from "@/lib/server/vesting";
import { loadProject } from "@/lib/server/accounts";
import { ReleaseSplit } from "@/components/app/vesting/release-split";
import { ScheduleShare } from "@/components/app/vesting/schedule-share";
import { schedulePattern } from "@/lib/schedule-path";
import { scheduleLedger, type ScheduleEvent } from "@/lib/server/schedule-ledger";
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
  if (!schedulePattern.test(id) && !/^[0-9a-f]{16}$/.test(id)) notFound();
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const r = await scheduleById(network, project, id);
  const base = `/${network}/${project}`;
  if (r?.canonical && id !== r.canonical) redirect(base + "/vesting/" + r.canonical);
  if (r && r.choices.length > 1) {
    const payments = await listPayments(network, project);
    return (
      <main className="product-page release-page">
        <ScheduleNav base={base} network={network} />
        <header className="transfer-head">
          <div>
            <small>
              {NETWORK[network].label} · {ctx.view.name}
            </small>
            <h1>Choose an agreement</h1>
          </div>
          <Art name="safe" />
        </header>
        <section className="ledger-box">
          <h2>These agreements have the same terms</h2>
          <p>Check the reason and funding output before choosing. Each agreement has its own link.</p>
          {r.choices.map((choice) => {
            const [hash, ix] = choice.split("-");
            const made = payments.find((p) => p.txHash === hash && p.state === "confirmed");
            return (
              <Link key={choice} href={base + "/vesting/" + choice} className="browse-line mt-5 flex-wrap">
                <span>{made?.reason ?? "View agreement"}</span>
                <span className="back-link">
                  {shortHash(hash)}#{ix}
                  <ChevronRight size={16} />
                </span>
              </Link>
            );
          })}
        </section>
      </main>
    );
  }
  if (!r?.schedule) return <Gone network={network} project={project} id={id} name={ctx.view.name} row={ctx.row} view={ctx.view} />;
  const s = r.schedule.view;
  const ownLock=s.recipient.key===r.loaded.scripts.scripts.home.hash;
  const canManage=ctx.viewer?.keyHash===s.recipient.key||(s.stoppable&&ctx.role==="signer");
  const supported=s.stoppable?network==="devnet":canManage&&s.state!=="recoverable";
  const delivery=supported?await deliveryPlan(network,project,id):null;
  const { view } = ctx;
  const now = Date.now();
  const locked = BigInt(s.total) - BigInt(s.vested);
  // What a claim and a stop cost, from the last ones built here: a figure before the wallet shows the exact one.
  const claimFee = s.stoppable ? null : lastFeeOf(network, "schedule", "claim");
  const events = await scheduleLedger(network, project, r.loaded)
    .then((l) => l.history(s.id, s.refs))
    .catch(() => null);
  const made = (await listPayments(network, project)).find(
    (p) => fundsSchedule(p) && p.state === "confirmed" && p.txHash === id.split("-")[0],
  );
  const stopFee = s.stoppable ? ((await listPayments(network, project).catch(() => [])).find((p) => p.kind === "stop")?.fee ?? null) : null;
  const lock = s.cliff === s.end;
  const kind = lock ? "Timed lock" : s.stoppable ? "Continuous pay" : "Vesting";
  const next = lock ? s.end : Math.min(s.next ?? s.end, s.end);
  const canClaim = BigInt(s.claimable) > 0n;
  const status = s.waitingForBlock ? "Waiting for a block"
    : s.state === "recoverable"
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
                <strong>{moneyShort(s.unit, s.total).text}</strong>
              </div>
              <div>
                <small>Claimed</small>
                <strong>{moneyShort(s.unit, s.claimed).text}</strong>
              </div>
              <div>
                <small>Still locked</small>
                <strong>{moneyShort(s.unit, locked > 0n ? locked : 0n).text}</strong>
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
            {s.recovery !== null && s.end <= now && s.recovery > now && (
              <p>
                <Left key={s.recovery} to={s.recovery} prefix="Recovery opens in " done="Checking recovery…" />
              </p>
            )}
            {s.waitingForBlock ? (
              <p><Left to={next} done="Checking for the next block…" repeat /></p>
            ) : next > now && (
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
          </section>
          <History events={events} network={network} />
          <section className="ledger-box">
            <h2>Who controls this payment?</h2>
            {ownLock?<p>The account owns this lock. From {moment(s.recovery??s.end)}, anyone can return the tokens and the ADA held with them to {view.name}. The transaction cannot redirect them to another wallet.</p>:<>
            <p>
              {s.stoppable
                ? view.name + " can end the schedule. The recipient keeps everything earned before it stops."
                : view.name + " cannot stop this payment. Only the recipient can claim it."}
            </p>
            {s.recovery !== null && (
              <p>
                From {moment(s.recovery)}, anyone can return unclaimed funds to {view.name}. The recipient can still claim until a return is
                confirmed.
              </p>
            )}
            </>}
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
              key={s.refs.join(",")}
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
          {supported&&(canManage||delivery?.state==="active"||delivery?.state==="pending")&&<DeliveryControls key={delivery?.revision??id} canEdit={canManage} recipient={s.recipient.key} network={network} project={project} id={id} initial={delivery} push={s.stoppable}/>}
          <section className="ledger-box">
            <h2>Held on chain</h2>
            {made && (
              <>
                <p>{made.reason}</p>
                <Link href={"/" + network + "/sign/" + made.id} className="back-link mt-4">
                  View approvals <ChevronRight size={15} />
                </Link>
              </>
            )}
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
          <ScheduleShare
            network={network}
            project={project}
            name={view.name}
            id={s.id}
            kind={kind}
            status={status}
            amount={money(s.unit, s.total).text}
            end={s.end}
          />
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
  const end = await scheduleEnd(row, id).catch(() => null);
  const stop = rows.find((p) => p.kind === "stop" && p.state === "confirmed" && p.txHash === end?.tx);
  const d = (stopLines(stop?.detail).find(x=>x.schedule===id)??stop?.detail??{}) as Record<string,unknown>;
  const { loaded } = await loadProject(row);
  const funding = rows.find((p) => fundsSchedule(p) && p.state === "confirmed" && p.txHash === id.split("-")[0]);
  const made = funding?.tx && (await scheduleIdOfTx(loaded, funding.tx)) === id ? funding : null;
  const terms = made?.tx ? await termsOfTx(loaded, made.tx) : null;
  const noun = isLock(made?.detail as Record<string, unknown> | undefined)
    ? "Timed lock"
    : (made?.detail as { stoppable?: boolean } | undefined)?.stoppable
      ? "Continuous pay"
      : "Vesting";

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
  const status =
    end?.how === "stopped"
      ? "Schedule stopped"
      : end?.how === "moved"
        ? "Wallet changed"
        : end?.how === "home"
          ? "Funds recovered"
          : end?.how === "claimed"
            ? end.automatic?"Sent automatically":"Claimed in full"
            : "Checking final payment";
  const issued = (made?.detail ?? {}) as { unit?: string; amount?: string; label?: string };
  const comparable = end?.toRecipient.length === 1 && end.home.length === 1 && end.toRecipient[0].unit === end.home[0].unit;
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
            {at ? " · " + (stop ? exactMoment(at) : moment(at)) : ""}
          </small>
          <h2>{made?.reason ?? "Release details"}</h2>
          {end?.how === "stopped" ? (
            <>
              <ReleaseSplit
                first={{
                  label: "Paid to " + String(d.recipient ?? who ?? "recipient"),
                  value: sum(end.toRecipient),
                  units: comparable ? BigInt(end.toRecipient[0].quantity) : undefined,
                }}
                rest={{
                  label: "Back to account",
                  value: sum(end.home),
                  units: comparable ? BigInt(end.home[0].quantity) : undefined,
                }}
              />
              {stop && <p>Payment covers earnings through <strong>{exactMoment(stop.validUntil)}</strong>, the signing deadline.</p>}
              {typeof d.topUp === "string" && BigInt(d.topUp) > 0n && (
                <p>The signer added {money("lovelace", d.topUp).text} to meet the network minimum.</p>
              )}
              {stop && (
                <Link href={"/" + network + "/sign/" + stop.id} className="back-link mt-5">
                  View stop receipt <ChevronRight size={15} />
                </Link>
              )}
            </>
          ) : end?.how === "claimed" ? (
            <>
              <p>Final release{who ? " to " + who : ""}</p>
              <div className="release-amount">{sum(end.toRecipient)}</div>
              {end.receivedAda && !extraAda && (
                <p>
                  {money("lovelace", end.receivedAda).text} in the recipient output
                  {end.fee && end.feeFromRelease
                    ? " after the " + money("lovelace", end.fee).text + " network fee."
                    : ". The sender paid the network fee separately."}
                </p>
              )}
              {extraAda && <p>+ {money("lovelace", extraAda).value} ADA in the same output as the tokens</p>}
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
            <p>We couldn’t verify the current balance or final transaction. Check activity before taking any action.</p>
          )}
          {end?.to && (
            <div className="flex items-center gap-2 mt-4 flex-wrap">
              <Identicon seed={end.to} size={24} />
              {who && <Link href={base + "/people#payees"}>{who}</Link>}
              <CopyText text={end.to} label={shortAddress(end.to)} />
            </div>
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
            {terms?.reserve && (
              <div>
                <dt>Additional ADA reserve</dt>
                <dd>{money("lovelace", terms.reserve).text}</dd>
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
      <History events={end?.events ?? null} network={network} />
      <div className="mt-6">
        <ScheduleShare
          network={network}
          project={project}
          name={name}
          id={id}
          kind={noun}
          status={status}
          amount={issued.amount ? money(issued.unit ?? "lovelace", issued.amount).text : undefined}
        />
      </div>
      <ScheduleLinks base={base} name={name} />
    </main>
  );
}

function History({ network, events }: { network: Network; events: ScheduleEvent[] | null }) {
  if (events?.length === 0) return null;
  return (
    <section className="ledger-box mt-5">
      <h2>Release history</h2>
      {!events && <p>We couldn’t confirm the complete history. Check the original transaction before acting.</p>}
      {events?.map((e) => {
        const target = e.tx + (e.output !== undefined ? "#" + e.output : "");
        const amount = (xs: ScheduleEvent["home"]) => xs.map((a) => money(a.unit, a.quantity).text).join(" + ");
        return (
          <div key={e.tx} id={"release-" + e.tx} className="scroll-mt-28 mt-4 border-t border-hairline pt-4">
            <div className="browse-line flex-wrap">
              <strong>
                {e.how === "moved"
                  ? "Wallet changed"
                  : e.how === "home"
                    ? "Returned to account"
                    : e.how === "stopped"
                      ? "Schedule stopped"
                      : e.automatic?"Sent automatically":"Released"}
              </strong>
              <small>{moment(e.at)}</small>
            </div>
            {e.toRecipient.length > 0 && <p>{amount(e.toRecipient)} released from the contract</p>}
            {e.to && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Identicon seed={e.to} size={18} />
                <CopyText text={e.to} label={shortAddress(e.to)} />
              </div>
            )}
            {e.home.length > 0 && <p>{amount(e.home)} back to the account</p>}
            {e.receivedAda && <small className="mt-2">{money("lovelace", e.receivedAda).text} in the recipient output</small>}
            {e.fee && (
              <small className="mt-1">
                Network fee {money("lovelace", e.fee).text}
                {e.sharedFee?" for all streams in this stop":e.automatic?" paid by the Devnet sponsor":e.feeFromRelease ? " from the release" : ""}
              </small>
            )}
            <Link href={"/" + network + "/explore/proof?receipt=" + encodeURIComponent(target)} className="back-link mt-3">
              {shortHash(e.tx)}
              {e.output !== undefined ? "#" + e.output : ""} <ArrowUpRight size={14} />
            </Link>
          </div>
        );
      })}
    </section>
  );
}
