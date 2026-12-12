"use client";
import { ContractInput, contractForm } from "../pay/contract-input";

// VEST-01, VEST-05 · The interactive calendar and rule check share the same
// amount, dates, beneficiary and signers as the subsequent transaction review.
import Link from "next/link";
import { ArrowRight, Search } from "lucide-react";
import { Art } from "../art";
import { decodeAddress, shortAddress } from "@/lib/address";
import { VestCurve } from "./curve";
import { firstUnlock, parseCliffShare } from "@/lib/cliff";
import { useEffect, useMemo, useRef, useState } from "react";
import { checkPaymentAction, draftVestingAction } from "@/lib/actions";
import { duration, moment, money, moneyShort, tokenOf, possessive } from "@/lib/format";
import type { Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import { cn } from "@/lib/utils";
import { Identicon } from "@/components/yk/bits";
import { SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { Btn, TextField } from "../form";
import { type Check, CheckLine } from "../pay/new-payment";
import { KEEP_LOVELACE } from "@/lib/rules";
import { ReleaseSplit } from "./release-split";
import { UnlockCalendar } from "./unlock-calendar";
import { ScheduleImport, ScheduleQueue } from "./schedule-batch";
import { scheduleImport, validScheduleBatch, type ScheduleBatch } from "@/lib/schedule-batch";
import { paymentAmount } from "@/lib/payroll";

const MIN = 60_000;
const DAY = 86_400_000;
const RESERVE = 2_000_000n;

export type VestingDoor = "vest" | "lock" | "stream";
const modes = [
  { id: "vest", label: "Vesting", art: "coin1" },
  { id: "lock", label: "Timed lock", art: "safe" },
  { id: "stream", label: "Continuous pay", art: "payroll" },
] as const;

/** A time as the datetime-local input wants it, in the browser's own zone. */
const local = (t: number) => {
  const d = new Date(t - new Date(t).getTimezoneOffset() * MIN);
  return d.toISOString().slice(0, 16);
};
const parse = (v: string) => (v ? new Date(v).getTime() : NaN);
/** The time in the browser's own zone, when that isn't UTC ("12 Dec, 00:57 GMT+1"). */
const inZone = (t: number) =>
  new Date(t).getTimezoneOffset() === 0
    ? null
    : new Date(t).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: new Date(t).getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
        hour: "2-digit",
        minute: "2-digit",
        timeZoneName: "short",
      });

type Props = { network: Network; view: AccountView; you: string; units: string[]; door: VestingDoor; initialUnit: string; preset?:{amount:string;cliff:number;end:number;share:string} };
export function NewVesting(props: Props) {
  // Local dates depend on the browser time zone. Hydrate before suggesting dates.
  const [now, setNow] = useState<number | null>(null);
  const { network, view, you } = props;
  const storageKey = ["yk:schedule:v1", network, view.slug, view.marker, you].join(":");
  const [batch, save] = useState<ScheduleBatch | null>(null);
  const [error, warn] = useState("");
  useEffect(() => {
    function restore() {
      try {
        const raw = localStorage.getItem(storageKey);
        const saved = raw ? JSON.parse(raw) : null;
        if (saved && !validScheduleBatch(saved)) throw new Error();
        save(saved);
        warn("");
      } catch {
        warn("Couldn’t read the saved schedule list. Check storage before importing another CSV.");
      }
      setNow(Date.now());
    }
    restore();
    function sync(e: StorageEvent) {
      if (!e.key || e.key === storageKey) restore();
    }
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", restore);
    };
  }, [storageKey]);
  function update(next: ScheduleBatch | null) {
    try {
      const current = localStorage.getItem(storageKey);
      if ((batch ? JSON.stringify(batch) : null) !== current) return warn("This list changed in another tab. Refresh before continuing.");
      if (next) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
      save(next);
      warn("");
      window.scrollTo(0, 0);
    } catch {
      warn("Couldn’t update this list. Allow storage in this browser and try again.");
    }
  }
  if (batch)
    return (
      <>
        {error && <p role="alert">{error}</p>}
        <ScheduleQueue batch={batch} view={view} you={you} clear={() => update(null)} />
      </>
    );
  return now === null ? (
    <section role="status" className="ledger-box">
      Checking local dates…
    </section>
  ) : (
    <ScheduleEditor now={now} {...props} saveBatch={update} storageProblem={error} />
  );
}

function ScheduleEditor({
  network,
  view,
  you,
  units,
  door,
  initialUnit,
  preset,
  now,
  saveBatch,
  storageProblem,
}: Props & { now: number; saveBatch: (b: ScheduleBatch) => void; storageProblem: string }) {
  const payees = view.payees.filter((p) => decodeAddress(p.address)?.keyPayment);
  const short = network === "devnet";
  const [filter, search] = useState("");
  const [retry, recheck] = useState(0);
  const [overseers, setOverseers] = useState<string[]>([]);
  const visible = payees.filter((p) => (p.label + " " + p.address).toLowerCase().includes(filter.trim().toLowerCase()));
  const [mode, setMode] = useState<VestingDoor>(door);
  const [recipient, setRecipient] = useState("");
  const [unit, setUnit] = useState(initialUnit);
  const [amount, setAmount] = useState(preset?.amount??"");
  const [start, setStart] = useState(local(now + (door === "stream" ? 1 : short ? 3 : 10) * MIN));
  const [cliffOn, setCliffOn] = useState(door === "vest");
  const [shareText, setShareText] = useState(preset?.share??"");
  const [cliff, setCliff] = useState(local(preset?.cliff??now + (short ? 6 : 60) * MIN));
  const [end, setEnd] = useState(local(preset?.end??now + (short ? 20 * MIN : 30 * DAY)));
  const [stop, setStop] = useState<"nobody" | "account">(door === "stream" ? "account" : "nobody");
  const [recovery, setRecovery] = useState(local((preset?.end??now + (short ? 20 * MIN : 30 * DAY)) + 90 * DAY));
  const [members, setSigners] = useState(() => (view.members.length === view.threshold ? view.members.map((m) => m.key) : [you]));
  const signers = [...members, ...overseers];
  const [contract, attachContract] = useState<File>();
  const [reason, setReason] = useState("");
  const d = useDraftItem(network);

  const lock = mode === "lock";
  const stream = mode === "stream";
  // By the second: from now, no cliff, and the account can stop it. Vest asks who can stop it; a lock is nobody's to stop.
  const stoppable = stream || (!lock && stop === "account");
  const t = tokenOf(
    unit,
    view.tokens.find((a) => a.unit === unit),
  );
  const [importing, setImporting] = useState(false);
  const [text, setText] = useState("");
  const preview = importing && text.trim() ? scheduleImport(text, payees, t) : null;
  const lines = preview?.lines ?? [];
  const q = importing ? (lines.length ? BigInt(lines[0].amount) : null) : paymentAmount(amount, t.decimals);
  // A lock is a vesting one second long that ends on its date: everything unlocks at once.
  const times = lock
    ? {
        start: parse(end) - 1_000,
        cliff: null as number | null,
        end: parse(end),
        recovery: parse(recovery),
      }
    : {
        start: parse(start),
        cliff: cliffOn && !stream ? parse(cliff) : null,
        end: parse(end),
        recovery: parse(recovery),
      };
  const who = payees.find((p) => p.address === (importing ? lines[0]?.address : recipient));
  const custom = !stoppable && times.cliff !== null && shareText.trim() !== "";
  const cliffBps = custom ? (parseCliffShare(shareText) ?? undefined) : undefined;
  const release = { ...times, stoppable, cliffBps };
  const held = BigInt(view.balances.find((b) => b.unit === unit)?.quantity ?? "0");
  const theirs = who?.totals.find((x) => x.unit === unit);
  const theirLeft = theirs ? BigInt(theirs.total) - BigInt(theirs.paid) : null;
  const problem = useMemo(() => {
    if (importing) {
      if (!lines.length) return "Add a valid schedule list before continuing.";
      const required =
        lines.reduce((sum, r) => sum + BigInt(r.amount), 0n) + (stoppable && unit === "lovelace" ? BigInt(lines.length) * RESERVE : 0n);
      if (required > held) return "The schedule list exceeds this account’s balance.";
    }
    if (!who) return "Select an approved recipient.";
    if (q === null || q <= 0n) return `Enter how much ${t.ticker} ${lock ? "it locks" : "vests"}.`;
    if (!(times.start < times.end)) return "Pick a start before the end.";
    if (times.end <= Date.now()) return lock ? "Pick an unlock date in the future." : "Pick an end in the future.";
    if (times.cliff !== null && !(times.cliff > times.start && times.cliff < times.end))
      return "Pick a cliff between the start and the end.";
    if (custom) {
      if (cliffBps === undefined) return "Use a percentage from 0.01 to 99.99 with up to two decimal places.";
      const small = (importing ? lines : [{ amount: q.toString() }]).findIndex((r) => !firstUnlock(BigInt(r.amount), release));
      if (small !== -1)
        return (
          (importing ? "Agreement " + (small + 1) + " · " : "") + "Increase the amount or percentage so at least one base unit unlocks."
        );
    }
    if (!stoppable && !(times.recovery > times.end)) return "Pick a recovery date after the end.";
    if (members.length < view.threshold) return `Pick ${view.threshold} signers.`;
    return null;
  }, [
    importing,
    lines,
    held,
    unit,
    who,
    q,
    t.ticker,
    lock,
    times.start,
    times.end,
    times.cliff,
    custom,
    cliffBps,
    times.recovery,
    stoppable,
    members.length,
    view.threshold,
  ]);

  // The live check: the account's rules, counted for the recipient as the draft will be (with a stoppable one's reserve).
  const [check, setCheck] = useState<Check>({ state: "idle" });
  // The fee Max leaves room for: the last check's, else the one the server's bounds assumed, else a cautious guess.
  const [fee, setFee] = useState(1_000_000n);
  useEffect(() => {
    if (check.state === "ok") setFee(BigInt(check.fee));
    else if (check.state === "refused" && check.refusal.feeAssumed) setFee(BigInt(check.refusal.feeAssumed));
  }, [check]);
  const amountRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const payouts = useMemo(
    () =>
      who && q && q > 0n
        ? [
            {
              address: who.address,
              label: who.label,
              unit,
              amount: q.toString(),
            },
            ...(stoppable
              ? [
                  {
                    address: who.address,
                    label: who.label,
                    unit: "lovelace",
                    amount: RESERVE.toString(),
                  },
                ]
              : []),
          ]
        : [],
    [who, q, unit, stoppable],
  );
  useEffect(() => {
    const n = ++seq.current;
    if (!payouts.length || members.length !== view.threshold) return setCheck({ state: "idle" });
    setCheck({ state: "checking" });
    const timer = setTimeout(async () => {
      const r = await checkPaymentAction(network, view.slug, payouts, signers, "Use").catch(() => ({
        ok: false as const,
        error: "Couldn’t check account rules. Reconnect and try again.",
      }));
      if (n !== seq.current) return;
      if (!r.ok) setCheck({ state: "error", message: r.error });
      else if (r.value.ok) setCheck({ state: "ok", fee: r.value.fee, after: r.value.after });
      else setCheck({ state: "refused", refusal: r.value.refusal });
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(payouts), signers.join(","), network, view.slug, retry, view.walletRef]);

  // Sum separately rounded shares, so the preview matches the signed outputs.
  const span = times.end - times.start;
  const validDates = Number.isFinite(span) && span > 0 && (times.cliff === null || (times.start < times.cliff && times.cliff < times.end));
  const atCliff = validDates && q && (!custom || cliffBps !== undefined) ? firstUnlock(q, release) : null;
  const atCliffShare = q && atCliff !== null ? Number((atCliff * 1_000_000n) / q) / 1_000_000 : 0;
  const total = lines.reduce((sum, r) => sum + BigInt(r.amount), 0n);
  const initial = lines.reduce((sum, r) => sum + (firstUnlock(BigInt(r.amount), release) ?? 0n), 0n);
  const when = (v: number) =>
    Number.isFinite(v)
      ? [inZone(v), moment(v), v > Date.now() ? `in ${duration(v - Date.now())}` : `${duration(Date.now() - v)} ago`]
          .filter(Boolean)
          .join(" · ")
      : "";
  const lengths =
    !lock && Number.isFinite(span) && span > 0
      ? `${times.cliff !== null ? `Cliff ${duration(times.cliff - times.start)} after the start · ` : ""}unlocks over ${duration(span)}`
      : null;
  const spare = held - (unit === "lovelace" ? KEEP_LOVELACE + fee + (stoppable ? RESERVE : 0n) : 0n);
  // The same most the server's "Use" offers: the same fee, ada to the cent, down.
  const remaining = theirLeft !== null && stoppable && unit === "lovelace" ? theirLeft - RESERVE : theirLeft;
  const most = remaining !== null && remaining < spare ? remaining : spare;
  const max = unit === "lovelace" ? (most / 10_000n) * 10_000n : most;
  const amountHint = `${view.name} holds ${moneyShort(unit, held).text}${theirLeft !== null && who ? ` · ${moneyShort(unit, theirLeft > 0n ? theirLeft : 0n).text} left of ${possessive(who.label)} total` : ""}${units.length > 1 ? "" : ` · only ${t.ticker} here`}`;
  const base = "/" + network + "/" + view.slug;
  const ready = !problem && check.state === "ok" && !!reason.trim() && new TextEncoder().encode(reason.trim()).length <= 64;
  function prepare() {
    if (!ready || !importing || !lines.length) return;
    saveBatch({
      id: crypto.randomUUID().replaceAll("-", ""),
      rows: lines.map(({ address, amount }) => ({ address, amount })),
      decimals: t.decimals,
      terms: {
        unit,
        start: times.start,
        cliff: times.cliff,
        cliffBps,
        end: times.end,
        recovery: stoppable ? times.end + 90 * DAY : times.recovery,
        stoppable,
        signers,
        reason: reason.trim(),
      },
    });
  }
  const draft = () =>
    !importing &&
    ready &&
    d.draft("Connect your signer wallet to review the schedule.", (payer) =>
      draftVestingAction(
        network,
        view.slug,
        {
          recipient,
          label: who?.label ?? "",
          unit,
          amount: q!.toString(),
          start: times.start,
          cliff: times.cliff,
          cliffBps,
          end: times.end,
          recovery: stoppable ? times.end + 90 * DAY : times.recovery,
          stoppable,
          signers,
          reason: reason.trim(),
        },
        payer,
        contractForm(contract),
      ),
    );

  if (!payees.length)
    return (
      <section className="ledger-box">
        <h2>Add a recipient first</h2>
        <p>Schedules require a personal wallet approved by this account.</p>
        <Link className="pill primary mt-5" href={base + "/people/recipients"}>
          Add recipients <ArrowRight size={16} />
        </Link>
      </section>
    );
  return (
    <div className="transfer-grid schedule-editor">
      <fieldset className="transfer-inputs" disabled={d.busy} onChangeCapture={() => d.setTrouble(null)}>
        <div className="schedule-modes" role="group" aria-label="Release method">
          {modes.map((m) => (
            <button
              key={m.id}
              aria-pressed={mode === m.id}
              onClick={() => {
                setMode(m.id);
                if (m.id === "stream") setStart(local(Date.now() + MIN));
              }}
            >
              <Art name={m.art} />
              <span>{m.label}</span>
            </button>
          ))}
        </div>
        <section className="ledger-box">
          <div className="browse-line">
            <h2>{importing ? "Schedule list" : "Recipient"}</h2>
            <Link href={base + "/people#payees"} className="back-link">
              Manage
            </Link>
          </div>
          <button className="pill mt-4" type="button" onClick={() => setImporting(!importing)}>
            {importing ? "Choose one recipient" : "Import CSV"}
          </button>
          {importing ? (
            <ScheduleImport payees={payees} token={t} base={base} text={text} update={setText} preview={preview} />
          ) : (
            <>
              {payees.length > 3 && (
                <label className="browse-find mt-4">
                  <Search size={16} />
                  <input
                    aria-label="Search recipients"
                    placeholder="Search name or address"
                    value={filter}
                    onChange={(e) => search(e.target.value)}
                  />
                </label>
              )}
              <ul className="schedule-pick">
                {!visible.length && <li>No matching recipients.</li>}
                {visible.map((p) => {
                  const total = p.totals.find((x) => x.unit === unit);
                  return (
                    <li key={p.address}>
                      <label
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-2 text-[14px] hover:bg-sunken",
                          recipient === p.address && "bg-sunken",
                        )}
                      >
                        <input
                          type="radio"
                          name="recipient"
                          checked={recipient === p.address}
                          onChange={() => setRecipient(p.address)}
                          className="size-4 accent-[var(--color-blue)]"
                        />
                        <Identicon seed={p.address} size={28} />
                        <span className="min-w-0 flex-1">
                          <strong>{p.label}</strong>
                          <small>{shortAddress(p.address)}</small>
                          {total && (
                            <span className="block truncate font-mono text-[11px] text-ink-3">{`${money(unit, total.paid).text} of ${money(unit, total.total).text} counted`}</span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
        <section className="ledger-box transfer-note">
          <h2>{importing ? "Shared terms" : "Amount and dates"}</h2>
          {importing ? (
            <label className="schedule-asset">
              Asset for all rows
              <select
                value={unit}
                onChange={(e) => {
                  setUnit(e.target.value);
                  setAmount("");
                }}
              >
                {units.map((u) => (
                  <option key={u} value={u}>
                    {
                      tokenOf(
                        u,
                        view.tokens.find((a) => a.unit === u),
                      ).ticker
                    }
                  </option>
                ))}
              </select>
              <small className="mt-2 [overflow-wrap:anywhere]">
                {unit === "lovelace" ? "ADA" : unit} · {t.decimals} decimal places
              </small>
            </label>
          ) : (
            <div className="space-y-2" ref={amountRef}>
              {units.length > 1 ? (
                <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-[minmax(0,240px)_auto]">
                  <TextField
                    label="Amount"
                    value={amount}
                    onChange={setAmount}
                    inputMode="decimal"
                    suffix={t.ticker}
                    placeholder="0"
                    hint={amountHint}
                  />
                  <label className="schedule-asset">
                    Asset
                    <select
                      value={unit}
                      onChange={(e) => {
                        setUnit(e.target.value);
                        setAmount("");
                      }}
                    >
                      {units.map((u) => (
                        <option key={u} value={u}>
                          {
                            tokenOf(
                              u,
                              view.tokens.find((a) => a.unit === u),
                            ).ticker
                          }
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : (
                <div className="max-w-[300px]">
                  <TextField
                    label="Amount"
                    value={amount}
                    onChange={setAmount}
                    inputMode="decimal"
                    suffix={t.ticker}
                    placeholder="0"
                    hint={amountHint}
                  />
                </div>
              )}
              {max > 0n && (
                <button
                  type="button"
                  onClick={() => setAmount(money(unit, max).value)}
                  className="h-8 rounded-[6px] border border-hairline bg-raised px-3 text-[12.5px] text-ink-2 hover:bg-sheet hover:text-ink"
                >
                  Max · {moneyShort(unit, max).text}
                </button>
              )}
            </div>
          )}

          {lock ? (
            <TextField label="Unlocks on" type="datetime-local" value={end} onChange={setEnd} hint={when(times.end)} />
          ) : (
            <>
              <TextField label="Starts" type="datetime-local" value={start} onChange={setStart} hint={when(times.start)} />
              {!stream && (
                <div className="space-y-3">
                  <label className="flex items-center gap-2.5 text-[14px] text-ink">
                    <input
                      type="checkbox"
                      checked={cliffOn}
                      onChange={(e) => setCliffOn(e.target.checked)}
                      className="size-4 accent-[var(--color-blue)]"
                    />
                    Set a first unlock date (cliff)
                  </label>
                  {cliffOn && (
                    <TextField label="First unlock" type="datetime-local" value={cliff} onChange={setCliff} hint={when(parse(cliff))} />
                  )}
                  {cliffOn && !stoppable && (
                    <TextField
                      label="First unlock (%)"
                      value={shareText}
                      onChange={setShareText}
                      placeholder="Based on time elapsed"
                      inputMode="decimal"
                      hint="Leave blank to use time elapsed. Each recipient’s first amount rounds down to whole base units. The rest releases gradually."
                      error={custom && cliffBps === undefined ? "Enter 0.01 to 99.99, with up to two decimal places." : null}
                    />
                  )}
                </div>
              )}
              <TextField
                label="Ends"
                type="datetime-local"
                value={end}
                onChange={setEnd}
                hint={[when(times.end), lengths].filter(Boolean).join(" · ")}
              />
            </>
          )}
        </section>
        <section className="ledger-box transfer-note">
          <h2>Control and recovery</h2>
          {stream ? (
            <p className="text-pretty text-[13px] leading-[19px] text-ink-2">
              {view.name} can stop future payments. The recipient keeps what has already unlocked.
            </p>
          ) : lock ? (
            <p className="text-pretty text-[13px] leading-[19px] text-ink-2">
              The account cannot cancel this lock. The recipient can claim the full amount on the unlock date.
            </p>
          ) : (
            <fieldset>
              <legend className="t-label mb-2">Who can stop it?</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(
                  [
                    ["nobody", "Nobody", "The agreement runs to its end date."],
                    ["account", "The account", "The recipient keeps what has vested if signers stop the schedule."],
                  ] as const
                ).map(([k, title, line]) => (
                  <label
                    key={k}
                    className={cn(
                      "cursor-pointer rounded-[12px] border p-3.5",
                      stop === k ? "border-blue bg-sheet" : "border-hairline hover:bg-sunken",
                    )}
                  >
                    <span className="flex items-center gap-2 text-[14px] text-ink">
                      <input
                        type="radio"
                        name="stop"
                        checked={stop === k}
                        onChange={() => setStop(k)}
                        className="size-4 accent-[var(--color-blue)]"
                      />
                      {title}
                    </span>
                    <span className="mt-1 block text-[12.5px] leading-[18px] text-ink-2">{line}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {!stoppable ? (
            <TextField
              label="Recover unclaimed funds after"
              type="datetime-local"
              value={recovery}
              onChange={setRecovery}
              hint={`${when(times.recovery)} · after it, what ${who?.label ?? "the recipient"} never claimed can come back to the account.`}
            />
          ) : (
            <p className="text-pretty text-[12.5px] leading-[18px] text-ink-3">
              The account sets aside {money("lovelace", RESERVE).text} with the payment. The recipient gets this reserve at the final claim.
              If signers stop payments, the reserve returns to the account.
            </p>
          )}

          {!importing && <ContractInput file={contract} change={attachContract}/>}
          <TextField
            label="Public reason"
            value={reason}
            onChange={setReason}
            placeholder="What is the schedule for?"
            maxLength={64}
            hint="This reason appears on the public receipt."
            error={new TextEncoder().encode(reason.trim()).length > 64 ? "Use at most 64 bytes." : null}
          />
        </section>
      </fieldset>
      <div className="transfer-review">
        <section className="ledger-box schedule-preview">
          {importing && lines.length > 0 && atCliff !== null && (
            <div className="release-list-total">
              <small>Total for {lines.length} {lines.length === 1 ? "agreement" : "agreements"}</small>
              <h2>{money(unit, total, t).text}</h2>
              <ReleaseSplit
                first={{ label: "First unlock", value: money(unit, initial, t).text, units: initial }}
                rest={{ label: "Gradual release", value: money(unit, total - initial, t).text, units: total - initial }}
              />
            </div>
          )}
          <small>
            {importing && lines.length > 0 && "First agreement · "}
            {lock ? "Single unlock" : stream ? "Continuous pay" : "Vesting schedule"}
          </small>
          <h2>{q ? money(unit, q, t).text : "Release preview"}</h2>
          {who && (
            <p>
              For {who.label} · {shortAddress(who.address)}
            </p>
          )}
          {validDates && (
            <div className="schedule-chart">
              {lock ? (
                <div className="schedule-lock">
                  <Art name="safe" />
                  <strong>{moment(times.end)}</strong>
                </div>
              ) : (
                <VestCurve
                  start={times.start}
                  end={times.end}
                  now={now}
                  cliff={times.cliff}
                  atCliff={atCliffShare}
                  label="Share released over time"
                  height={145}
                />
              )}
              {q !== null && atCliff !== null && atCliff > 0n && (
                <ReleaseSplit
                  first={{ label: "First unlock", value: money(unit, atCliff, t).text, units: atCliff }}
                  rest={{ label: "Gradual release", value: money(unit, q - atCliff, t).text, units: q - atCliff }}
                />
              )}
              {q && q > 0n ? (
                <UnlockCalendar
                  start={times.start}
                  cliff={lock ? times.end : times.cliff}
                  end={times.end}
                  atCliff={lock ? q.toString() : (atCliff?.toString() ?? null)}
                  total={q.toString()}
                  unit={unit}
                  claimed="0"
                  now={now}
                  compact
                />
              ) : null}
            </div>
          )}
          <p>{stoppable ? "The account may stop future releases." : "The account can’t cancel this schedule."}</p>
          {!stoppable && Number.isFinite(times.recovery) && <small>Recovery opens {moment(times.recovery)}</small>}
        </section>
        <fieldset className="ledger-box transfer-note" disabled={d.busy}>
          <h2>Approvals</h2>
          {view.threshold === 1 ? (
            <p>Only your signature is needed{view.overseers.length ? " below the oversight limit" : ""}.</p>
          ) : (
            <SignersPick members={view.members} threshold={view.threshold} you={you} value={members} onChange={setSigners} />
          )}
          {view.overseers.length > 0 && (
            <details>
              <summary>Overseer signatures</summary>
              {view.overseers.map((o) => (
                <label className="transfer-signer" key={o.key}>
                  <input
                    type="checkbox"
                    checked={overseers.includes(o.key)}
                    onChange={(e) => setOverseers(e.target.checked ? [...overseers, o.key] : overseers.filter((k) => k !== o.key))}
                  />
                  {o.label}
                </label>
              ))}
            </details>
          )}
          {importing && (
            <p>
              Each agreement needs its own approval and fee. The initial check covers the first row. We’ll recheck each recipient before
              review.
            </p>
          )}
          {d.trouble ? null : importing && check.state === "refused" ? (
            <p role="alert">{check.refusal.message} Correct the first row above.</p>
          ) : (
            <CheckLine
              check={check}
              view={view}
              payouts={payouts}
              adaUsd={null}
              network={network}
              onFix={(fix, r) => {
                // The one fix a vesting can take here: the amount that fits.
                if (fix.target === "amount=max" && r.setAmount) {
                  setAmount(money(r.setAmount.unit, r.setAmount.amount).value);
                  // The field it fills is far above on a phone: bring it into view, so the change is seen.
                  amountRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                }
              }}
            />
          )}

          {check.state === "error" && (
            <button className="pill" onClick={() => recheck((n) => n + 1)}>
              Retry check
            </button>
          )}
          <TroubleNote trouble={d.trouble} />
          {problem ? <p>{problem}</p> : !reason.trim() && <p>Add a public reason before review.</p>}
          {importing && storageProblem && <p role="alert">{storageProblem}</p>}
          <Btn full busy={d.busy} disabled={!ready} onClick={importing ? prepare : draft}>
            {importing ? "Prepare list" : "Review schedule"} <ArrowRight size={16} />
          </Btn>
          <small>
            {importing
              ? "Saves this list in your browser. You choose when to draft each agreement."
              : "Review saves a draft. Check the exact fee before signing."}
          </small>
        </fieldset>
      </div>
    </div>
  );
}
