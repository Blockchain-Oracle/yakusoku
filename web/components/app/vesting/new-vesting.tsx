"use client";

// New vesting (VEST-01, VEST-05; J15): one recipient from the account's payees, an asset, an amount, a
// start, an optional cliff, an end and, when nobody can stop it, a recovery date. "Who can stop it?"
// is asked in words and repeated in the review sentence. The draft goes through the payment flow: it
// is checked against every rule, then opens on its signing page with the drafter first to sign.

import { useMemo, useState } from "react";
import { draftVestingAction } from "@/lib/actions";
import { money, parseAmount, tokenOf } from "@/lib/format";
import type { Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import { cn } from "@/lib/utils";
import { defaultSigners, SignersPick, TroubleNote, useDraftItem } from "../chain-action";
import { Btn, Segmented, TextField } from "../form";
import { SheetButton, SheetFooter, SheetScroll } from "../sheet";
import { VestCurve } from "./curve";

const MIN = 60_000;
const DAY = 86_400_000;

/** A time as the datetime-local input wants it, in the browser's own zone. */
const local = (t: number) => {
  const d = new Date(t - new Date(t).getTimezoneOffset() * MIN);
  return d.toISOString().slice(0, 16);
};
const parse = (v: string) => (v ? new Date(v).getTime() : NaN);

export function NewVestingButton(props: { network: Network; view: AccountView; you: string; units: string[]; variant?: "primary" | "quiet" }) {
  return (
    <SheetButton label="New vesting" kicker={props.view.name} title="New vesting" variant={props.variant}>
      {(close) => <NewVesting {...props} close={close} />}
    </SheetButton>
  );
}

function NewVesting({ network, view, you, units, close }: { network: Network; view: AccountView; you: string; units: string[]; close: () => void }) {
  const payees = view.payees.filter((p) => p.address);
  const short = network === "devnet";
  // Times a walk can see move: a few minutes on the devnet, an hour or so elsewhere.
  const [now] = useState(() => Date.now());
  const [recipient, setRecipient] = useState(payees[0]?.address ?? "");
  const [unit, setUnit] = useState(units[0] ?? "lovelace");
  const [amount, setAmount] = useState("");
  const [start, setStart] = useState(local(now + (short ? 3 : 10) * MIN));
  const [cliffOn, setCliffOn] = useState(true);
  const [cliff, setCliff] = useState(local(now + (short ? 6 : 60) * MIN));
  const [end, setEnd] = useState(local(now + (short ? 20 * MIN : 30 * DAY)));
  const [stop, setStop] = useState<"nobody" | "account">("nobody");
  const [recovery, setRecovery] = useState(local(now + (short ? 20 * MIN : 30 * DAY) + 90 * DAY));
  const [signers, setSigners] = useState(() => defaultSigners(view.members, view.threshold, you));
  const [reason, setReason] = useState("");
  const d = useDraftItem(network);

  const t = tokenOf(unit);
  const q = parseAmount(amount, t.decimals);
  const times = { start: parse(start), cliff: cliffOn ? parse(cliff) : null, end: parse(end), recovery: parse(recovery) };
  const who = payees.find((p) => p.address === recipient);
  const problem = useMemo(() => {
    if (!who) return "Pick who it vests to.";
    if (q === null || q <= 0n) return `How much ${t.ticker} vests.`;
    if (!(times.start < times.end)) return "It starts before it ends.";
    if (times.cliff !== null && !(times.cliff > times.start && times.cliff < times.end)) return "The cliff falls between the start and the end.";
    if (stop === "nobody" && !(times.recovery > times.end)) return "Recovery comes after the end.";
    if (signers.length < view.threshold) return `Pick ${view.threshold} signers.`;
    return null;
  }, [who, q, t.ticker, times.start, times.end, times.cliff, times.recovery, stop, signers.length, view.threshold]);

  // The share the cliff unlocks at once: what has accrued from the start by then.
  const atCliff = times.cliff !== null && times.end > times.start ? (times.cliff - times.start) / (times.end - times.start) : 0;
  const sentence =
    who && q && q > 0n
      ? `${money(unit, q).text} to ${who.label}, ${times.cliff !== null ? `nothing until the cliff, then ${Math.round(atCliff * 100)}% at once and the rest` : "unlocking"} in a straight line to the end. ${
          stop === "nobody" ? "Nobody can stop it, not even the signers; what is unclaimed after the recovery date can come home." : "The account can stop it: the recipient keeps what has vested by then and the rest comes home."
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
          recovery: stop === "nobody" ? times.recovery : times.end + 90 * DAY,
          stoppable: stop === "account",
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
          A vesting pays one of {view.name}&apos;s payees, and the account lists none yet. <span className="text-ink-2">Add the person on People; the change waits its notice, then they can be vested.</span>
        </p>
      </SheetScroll>
    );

  return (
    <>
      <SheetScroll>
        <fieldset>
          <legend className="t-label mb-2">Who it vests to</legend>
          <ul className="space-y-1">
            {payees.map((p) => (
              <li key={p.address}>
                <label className={cn("flex cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-2 text-[14px] hover:bg-sunken", recipient === p.address && "bg-sunken")}>
                  <input type="radio" name="recipient" checked={recipient === p.address} onChange={() => setRecipient(p.address)} className="size-4 accent-[var(--color-blue)]" />
                  <span className="text-ink">{p.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>

        <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-[1fr_auto]">
          <TextField label="Amount" value={amount} onChange={setAmount} inputMode="decimal" suffix={t.ticker} placeholder="0" />
          {units.length > 1 && <Segmented label="Asset" value={unit} onChange={setUnit} options={units.map((u) => ({ value: u, label: tokenOf(u).ticker }))} />}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="Starts" type="datetime-local" value={start} onChange={setStart} />
          <TextField label="Ends" type="datetime-local" value={end} onChange={setEnd} />
        </div>
        <div className="space-y-3">
          <label className="flex items-center gap-2.5 text-[14px] text-ink">
            <input type="checkbox" checked={cliffOn} onChange={(e) => setCliffOn(e.target.checked)} className="size-4 accent-[var(--color-blue)]" />
            A cliff: nothing unlocks before it
          </label>
          {cliffOn && <TextField label="Cliff" type="datetime-local" value={cliff} onChange={setCliff} />}
        </div>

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
        {stop === "nobody" && (
          <TextField
            label="Recovery"
            type="datetime-local"
            value={recovery}
            onChange={setRecovery}
            hint="After this date, what the recipient never claimed can come back to the account."
          />
        )}

        <TextField label="Reason (on chain with it)" value={reason} onChange={setReason} placeholder="Core contributor grant, year one" maxLength={120} />

        <SignersPick members={view.members} threshold={view.threshold} you={you} value={signers} onChange={setSigners} />

        {sentence && Number.isFinite(times.start) && Number.isFinite(times.end) && times.end > times.start && (
          <section className="rounded-[14px] bg-raised p-4" aria-label="Review">
            <p className="text-pretty text-[14px] leading-5 text-ink">{sentence}</p>
            <div className="mt-4">
              <VestCurve start={times.start} cliff={times.cliff} end={times.end} now={now} atCliff={atCliff} height={90} label="How it unlocks" />
            </div>
          </section>
        )}
      </SheetScroll>
      <SheetFooter>
        <TroubleNote trouble={d.trouble} />
        {problem && <p className="text-[12.5px] leading-[18px] text-ink-3">{problem}</p>}
        <div className="flex gap-2">
          <Btn variant="ghost" onClick={close}>
            Cancel
          </Btn>
          <Btn className="min-w-0 flex-1" busy={d.busy} disabled={!!problem} onClick={draft}>
            Check it and sign
          </Btn>
        </div>
      </SheetFooter>
    </>
  );
}
