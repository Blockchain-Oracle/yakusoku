"use client";

// New vesting (VEST-01, VEST-05; J15). Three doors into one form: vest someone (a start, an optional
// cliff, an end), lock until a date (everything at once), or pay by the second (a straight line from
// now, the account can stop it). One recipient from the account's payees, an amount, the dates in
// the app's own format and in UTC, "who can stop it?" asked in words and repeated in the review, and
// the account's rules checked live as you type, as Pay's sheet does. The draft goes through the
// payment flow and opens on its signing page with the drafter first to sign.

import { useEffect, useMemo, useRef, useState } from "react";
import { checkPaymentAction, draftVestingAction } from "@/lib/actions";
import { duration, moment, money, moneyShort, parseAmount, tokenOf, possessive } from "@/lib/format";
import type { Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import { cn } from "@/lib/utils";
import { Identicon } from "@/components/yk/bits";
import { defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { Btn, Segmented, TextField } from "../form";
import { type Check, CheckLine } from "../pay/new-payment";
import { SheetButton, SheetFooter, SheetScroll } from "../sheet";
import { KEEP_LOVELACE } from "@/lib/rules";
import { UnlockCalendar } from "./unlock-calendar";

const MIN = 60_000;
const DAY = 86_400_000;
const RESERVE = 2_000_000n;

export type VestingDoor = "vest" | "lock" | "stream";
const DOORS: Record<VestingDoor, { label: string; title: string }> = {
  vest: { label: "New vesting", title: "Vest someone" },
  lock: { label: "Lock until a date", title: "Lock until a date" },
  stream: { label: "Pay by the second", title: "Pay by the second" },
};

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

export function NewVestingButton(props: { network: Network; view: AccountView; you: string; units: string[]; variant?: "primary" | "quiet"; door?: VestingDoor; className?: string }) {
  const door = props.door ?? "vest";
  return (
    <SheetButton label={DOORS[door].label} kicker={props.view.name} title={DOORS[door].title} variant={props.variant} className={props.className}>
      {(close) => <NewVesting {...props} door={door} close={close} />}
    </SheetButton>
  );
}

function NewVesting({ network, view, you, units, door, close }: { network: Network; view: AccountView; you: string; units: string[]; door: VestingDoor; close: () => void }) {
  const payees = view.payees.filter((p) => p.address);
  const short = network === "devnet";
  // Times a walk can see move: a few minutes on the devnet, an hour or so elsewhere.
  const [now] = useState(() => Date.now());
  const [mode, setMode] = useState<VestingDoor>(door);
  const [recipient, setRecipient] = useState(payees[0]?.address ?? "");
  const [unit, setUnit] = useState(units[0] ?? "lovelace");
  const [amount, setAmount] = useState("");
  const [start, setStart] = useState(local(now + (door === "stream" ? 1 : short ? 3 : 10) * MIN));
  const [cliffOn, setCliffOn] = useState(door === "vest");
  const [cliff, setCliff] = useState(local(now + (short ? 6 : 60) * MIN));
  const [end, setEnd] = useState(local(now + (short ? 20 * MIN : 30 * DAY)));
  const [stop, setStop] = useState<"nobody" | "account">(door === "stream" ? "account" : "nobody");
  const [recovery, setRecovery] = useState(local(now + (short ? 20 * MIN : 30 * DAY) + 90 * DAY));
  const [signers, setSigners] = useState(() => defaultSigners(view.members, view.threshold, you));
  const [reason, setReason] = useState("");
  const d = useDraftItem(network);

  const lock = mode === "lock";
  const stream = mode === "stream";
  // By the second: from now, no cliff, and the account can stop it. Vest asks who can stop it; a lock is nobody's to stop.
  const stoppable = stream || (!lock && stop === "account");
  const t = tokenOf(unit);
  const q = parseAmount(amount, t.decimals);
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
  const who = payees.find((p) => p.address === recipient);
  const held = BigInt(view.balances.find((b) => b.unit === unit)?.quantity ?? "0");
  const theirs = who?.totals.find((x) => x.unit === unit);
  const theirLeft = theirs ? BigInt(theirs.total) - BigInt(theirs.paid) : null;
  const problem = useMemo(() => {
    if (!who) return "Pick who it vests to.";
    if (q === null || q <= 0n) return `Enter how much ${t.ticker} ${lock ? "it locks" : "vests"}.`;
    if (!(times.start < times.end)) return "Pick a start before the end.";
    if (times.end <= Date.now()) return lock ? "Pick an unlock date in the future." : "Pick an end in the future.";
    if (times.cliff !== null && !(times.cliff > times.start && times.cliff < times.end)) return "Pick a cliff between the start and the end.";
    if (!stoppable && !(times.recovery > times.end)) return "Pick a recovery date after the end.";
    if (signers.length < view.threshold) return `Pick ${view.threshold} signers.`;
    return null;
  }, [who, q, t.ticker, lock, times.start, times.end, times.cliff, times.recovery, stoppable, signers.length, view.threshold]);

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
    if (!payouts.length) return setCheck({ state: "idle" });
    const n = ++seq.current;
    setCheck({ state: "checking" });
    const timer = setTimeout(async () => {
      const r = await checkPaymentAction(network, view.slug, payouts, signers, "Use");
      if (n !== seq.current) return;
      if (!r.ok) setCheck({ state: "error", message: r.error });
      else if (r.value.ok) setCheck({ state: "ok", fee: r.value.fee, after: r.value.after });
      else setCheck({ state: "refused", refusal: r.value.refusal });
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(payouts), signers.join(","), network, view.slug]);

  // The share the cliff unlocks at once: what has accrued from the start by then.
  const span = times.end - times.start;
  const atCliffShare = times.cliff !== null && span > 0 ? (times.cliff - times.start) / span : 0;
  const atCliff = q && times.cliff !== null && span > 0 ? (q * BigInt(Math.round(atCliffShare * 1e6))) / 1_000_000n : null;
  const when = (v: number) => (Number.isFinite(v) ? [inZone(v), moment(v), v > Date.now() ? `in ${duration(v - Date.now())}` : `${duration(Date.now() - v)} ago`].filter(Boolean).join(" · ") : "");
  const lengths = !lock && Number.isFinite(span) && span > 0 ? `${times.cliff !== null ? `Cliff ${duration(times.cliff - times.start)} after the start · ` : ""}unlocks over ${duration(span)}` : null;
  const spare = held - (unit === "lovelace" ? KEEP_LOVELACE + fee + (stoppable ? RESERVE : 0n) : 0n);
  // The same most the server's "Use" offers: the same fee, ada to the cent, down.
  const most = theirLeft !== null && theirLeft < spare ? theirLeft : spare;
  const max = unit === "lovelace" ? (most / 10_000n) * 10_000n : most;
  const amountHint = `${view.name} holds ${moneyShort(unit, held).text}${theirLeft !== null && who ? ` · ${moneyShort(unit, theirLeft > 0n ? theirLeft : 0n).text} left of ${possessive(who.label)} total` : ""}${units.length > 1 ? "" : ` · only ${t.ticker} here`}`;
  const sentence =
    who && q && q > 0n
      ? lock
        ? `${money(unit, q).text} to ${who.label}, all at once on ${moment(times.end)}. Nobody can stop it, not even the signers; what is unclaimed after the recovery date can come home.`
        : `${money(unit, q).text} to ${who.label} from ${moment(times.start)}: ${
            times.cliff !== null && atCliff !== null
              ? `nothing until the cliff on ${moment(times.cliff)}, then ${moneyShort(unit, atCliff).text} at once and the rest`
              : "unlocking by the second"
          } in a straight line to ${moment(times.end)}. ${
            stoppable
              ? `${view.name} can stop it: ${who.label} keeps what has vested by then and the rest comes home.`
              : "Nobody can stop it, not even the signers; what is unclaimed after the recovery date can come home."
          }`
      : null;

  const draft = () =>
    d.draft("Connect the wallet you signed in with. It signs this vesting first.", (payer) =>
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
          end: times.end,
          recovery: stoppable ? times.end + 90 * DAY : times.recovery,
          stoppable,
          signers,
          reason: reason.trim(),
        },
        payer,
      ),
    );

  if (payees.length === 0)
    return (
      <SheetScroll>
        <p className="text-pretty text-[15px] leading-[22px] text-ink">
          A vesting pays one of {possessive(view.name)} payees, and the account lists none yet.{" "}
          <span className="text-ink-2">Add the person on People; the change waits its notice, then they can be vested.</span>
        </p>
      </SheetScroll>
    );

  const footer =
    problem ??
    (check.state === "ok" && q
      ? `${moneyShort(unit, q).text} to ${who!.label}${stoppable ? ` and ${moneyShort("lovelace", RESERVE).text} reserve` : ""} · fee about ${moneyShort("lovelace", check.fee).text} · every rule passes${reason.trim() ? "" : " · add a reason"}`
      : check.state === "refused"
        ? "Refused by a rule. The fix is above."
        : check.state === "checking"
          ? "Checking the rules…"
          : null);

  return (
    <>
      <SheetScroll>
        <Segmented
          label="What it does"
          value={mode}
          onChange={(v) => {
            setMode(v as VestingDoor);
            if (v === "stream") setStart(local(Date.now() + MIN));
            if (v === "vest") setCliffOn(true);
          }}
          options={[
            { value: "vest", label: "Vest" },
            { value: "lock", label: "Lock" },
            { value: "stream", label: "By the second" },
          ]}
        />

        <fieldset>
          <legend className="t-label mb-2">Who it {lock ? "is locked for" : "vests to"}</legend>
          <ul className="space-y-1">
            {payees.map((p) => {
              const total = p.totals.find((x) => x.unit === unit);
              return (
                <li key={p.address}>
                  <label className={cn("flex cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-2 text-[14px] hover:bg-sunken", recipient === p.address && "bg-sunken")}>
                    <input type="radio" name="recipient" checked={recipient === p.address} onChange={() => setRecipient(p.address)} className="size-4 accent-[var(--color-blue)]" />
                    <Identicon seed={p.address} size={18} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-ink">{p.label}</span>
                      {total && <span className="block truncate font-mono text-[11px] text-ink-3">{`${money(unit, total.paid).text} of ${money(unit, total.total).text} counted`}</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>

        <div className="space-y-2" ref={amountRef}>
          {units.length > 1 ? (
            <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-[minmax(0,240px)_auto]">
              <TextField label="Amount" value={amount} onChange={setAmount} inputMode="decimal" suffix={t.ticker} placeholder="0" hint={amountHint} />
              <Segmented
                label="Asset"
                value={unit}
                onChange={setUnit}
                options={units.map((u) => ({
                  value: u,
                  label: tokenOf(u).ticker,
                }))}
              />
            </div>
          ) : (
            <div className="max-w-[300px]">
              <TextField label="Amount" value={amount} onChange={setAmount} inputMode="decimal" suffix={t.ticker} placeholder="0" hint={amountHint} />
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

        {lock ? (
          <TextField label="Unlocks on" type="datetime-local" value={end} onChange={setEnd} hint={when(times.end)} />
        ) : (
          <>
            <TextField label="Starts" type="datetime-local" value={start} onChange={setStart} hint={when(times.start)} />
            {!stream && (
              <div className="space-y-3">
                <label className="flex items-center gap-2.5 text-[14px] text-ink">
                  <input type="checkbox" checked={cliffOn} onChange={(e) => setCliffOn(e.target.checked)} className="size-4 accent-[var(--color-blue)]" />A cliff: nothing unlocks before it
                </label>
                {cliffOn && <TextField label="Cliff" type="datetime-local" value={cliff} onChange={setCliff} hint={when(parse(cliff))} />}
              </div>
            )}
            <TextField label="Ends" type="datetime-local" value={end} onChange={setEnd} hint={[when(times.end), lengths].filter(Boolean).join(" · ")} />
          </>
        )}

        {stream ? (
          <p className="text-pretty text-[13px] leading-[19px] text-ink-2">
            {view.name} can stop it: {who?.label ?? "the recipient"} keeps what has unlocked by then and the rest comes home.
          </p>
        ) : lock ? (
          <p className="text-pretty text-[13px] leading-[19px] text-ink-2">Nobody can stop a lock, not even the signers: it is {possessive(who?.label ?? "the recipient")} for certain on its date.</p>
        ) : (
          <fieldset>
            <legend className="t-label mb-2">Who can stop it?</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  ["nobody", "Nobody", "Not even the signers. The recipient's for certain."],
                  ["account", "The account", "The signers can stop it; what has vested stays the recipient's."],
                ] as const
              ).map(([k, title, line]) => (
                <label key={k} className={cn("cursor-pointer rounded-[12px] border p-3.5", stop === k ? "border-blue bg-sheet" : "border-hairline hover:bg-sunken")}>
                  <span className="flex items-center gap-2 text-[14px] text-ink">
                    <input type="radio" name="stop" checked={stop === k} onChange={() => setStop(k)} className="size-4 accent-[var(--color-blue)]" />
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
            label="Recovery"
            type="datetime-local"
            value={recovery}
            onChange={setRecovery}
            hint={`${when(times.recovery)} · after it, what ${who?.label ?? "the recipient"} never claimed can come back to the account.`}
          />
        ) : (
          <p className="text-pretty text-[12.5px] leading-[18px] text-ink-3">
            No recovery date: the account can stop it instead. {moneyShort("lovelace", RESERVE).text} goes with it for its claim fees and comes home at the end.
          </p>
        )}

        <TextField label="Reason (on chain with it)" value={reason} onChange={setReason} placeholder="Core contributor grant, year one" maxLength={120} />

        <SignersPick members={view.members} threshold={view.threshold} you={you} value={signers} onChange={setSigners} />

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

        {sentence && Number.isFinite(times.start) && Number.isFinite(times.end) && times.end > times.start && q && (
          <section className="rounded-[14px] bg-raised p-4" aria-label="Review">
            <p className="text-pretty text-[14px] leading-5 text-ink">{sentence}</p>
            <div className="mt-4">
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
            </div>
          </section>
        )}
      </SheetScroll>
      <SheetFooter>
        <TroubleNote trouble={d.trouble} />
        {footer && <p className={cn("text-[12.5px] leading-[18px]", problem ? "text-ink-3" : check.state === "refused" ? "text-refused-text" : "text-ink-2")}>{footer}</p>}
        <div className="flex gap-2">
          <Btn variant="ghost" onClick={close}>
            Cancel
          </Btn>
          <Btn className="min-w-0 flex-1" busy={d.busy} disabled={!!problem || check.state === "refused"} onClick={draft}>
            Build it and read it back
          </Btn>
        </div>
      </SheetFooter>
    </>
  );
}
