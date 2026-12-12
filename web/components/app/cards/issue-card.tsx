"use client";

// Issue a card (CARD-01, CARD-03; J47): who holds it, its limit each period, who it may pay, when it
// ends, and who signs its wallet. The review sentence says it all back; issuing plans every step
// (two seeds and the card's record, which the issuer sends; the card's wallet, which the signers
// sign), then opens the card's page, where each step shows its state.

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { planCardAction } from "@/lib/actions";
import { decodeAddress, shortAddress } from "@/lib/address";
import { listWords, money, parseAmount } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import { cn } from "@/lib/utils";
import { defaultSigners, SignersPick, TroubleNote, type Trouble } from "../chain-action";
import { Btn, Segmented, TextField } from "../form";
import { useWallet } from "../wallet";

type Period = "day" | "week" | "month";
const PERIOD_WORD: Record<Period, string> = { day: "a day", week: "a week", month: "every 30 days" };

/** `firstCard`: the account has no card admin at its store yet, so this card's seeds put it there. */
export function IssueCard({ network, view, you, firstCard }: { network: Network; view: AccountView; you: string; firstCard: boolean }) {
  const w = useWallet();
  const router = useRouter();
  // The account's allow list (null: it pays anyone). The card can share it only when it names someone:
  // a Company opens with none but its own addresses, so its cards pay who the issuer picks.
  const listed = view.ref.settings.payees;
  const shared = listed && view.payees.length > 0 ? view.payees : null;
  const [holder, setHolder] = useState("");
  const [label, setLabel] = useState("");
  const [cap, setCap] = useState("200");
  const [period, setPeriod] = useState<Period>("month");
  const [pays, setPays] = useState<"account" | "any" | "these">(shared ? "account" : "these");
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState("");
  const [ends, setEnds] = useState<"never" | "date">("date");
  const [until, setUntil] = useState(() => new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10));
  const [signers, setSigners] = useState(() => defaultSigners(view.members, view.threshold, you));
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);

  const h = decodeAddress(holder.trim());
  const holderProblem = !holder.trim() ? null : !h || h.networkId !== NETWORK[network].networkId ? `An address on ${NETWORK[network].label}.` : !h.keyPayment ? "A wallet address (a person's or an agent's), not a script." : null;
  const lovelace = parseAmount(cap, 6);
  const extra = other
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const these = [...picked, ...extra];
  const payeeNames = these.map((a) => view.payees.find((p) => p.address === a)?.label ?? shortAddress(a));
  const untilMs = ends === "date" ? Date.parse(`${until}T23:59:59Z`) : null;

  const problem = useMemo(() => {
    if (!h || holderProblem) return "Paste the holder's wallet address.";
    if (!label.trim()) return "Name the holder.";
    if (lovelace === null || lovelace < 1_000_000n) return "A limit of at least ₳1.";
    if (pays === "these" && these.length === 0) return "Pick at least one payee.";
    if (untilMs !== null && !(untilMs > Date.now())) return "An end date in the future.";
    if (signers.length < view.threshold) return `Pick ${view.threshold} signers.`;
    return null;
  }, [h, holderProblem, label, lovelace, pays, these.length, untilMs, signers.length, view.threshold]);

  const sentence = !problem
    ? `${label.trim()} can spend up to ${money("lovelace", lovelace!).text} ${PERIOD_WORD[period]}, paying ${
        pays === "any" ? "anyone" : pays === "account" ? `${view.name}'s payees` : listWords(payeeNames, "or")
      }, alone with one signature${untilMs ? `, until ${new Date(untilMs).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}. Any one signer can revoke it at once; everything in it comes home.`
    : null;

  const issue = async () => {
    setTrouble(null);
    if (!w.connected) return w.openConnect("Connect the wallet you signed in with. It sends the card's first steps.");
    setBusy(true);
    try {
      const r = await planCardAction(
        network,
        view.slug,
        { holder: holder.trim(), label: label.trim(), cap: lovelace!.toString(), period, until: untilMs, payees: pays === "these" ? these : pays, signers },
        await w.payer(),
      );
      if (!r.ok) return setTrouble({ title: "Couldn't plan the card", message: r.error, fix: null });
      router.push(`/${network}/${view.slug}/cards/${r.value.id}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField label="Holder's wallet address" value={holder} onChange={setHolder} mono placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"} error={holderProblem} />
        <TextField label="Holder's name" value={label} onChange={setLabel} placeholder="Efua, design" maxLength={60} />
      </div>

      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[1fr_auto]">
        <TextField label="Limit" value={cap} onChange={setCap} inputMode="decimal" suffix="₳" />
        <Segmented
          label="Each"
          value={period}
          onChange={setPeriod}
          options={[
            { value: "day", label: "Day" },
            { value: "week", label: "Week" },
            { value: "month", label: "30 days" },
          ]}
        />
      </div>

      <fieldset>
        <legend className="t-label mb-2">Who it may pay</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(
            [
              ...(shared ? ([["account", `${view.name}'s payees`, `The ${shared.length} on the account's list, and only them.`]] as const) : []),
              ["these", "Only these", "A short list you pick: a supplier, a service."],
              ["any", "Anyone", "Any address, within the limit."],
            ] as const
          ).map(([k, title, line]) => (
            <label key={k} className={cn("cursor-pointer rounded-[12px] border p-3.5", pays === k ? "border-blue bg-sheet" : "border-hairline hover:bg-sunken")}>
              <span className="flex items-center gap-2 text-[14px] text-ink">
                <input type="radio" name="pays" checked={pays === k} onChange={() => setPays(k)} className="size-4 accent-[var(--color-blue)]" />
                {title}
              </span>
              <span className="mt-1 block text-[12.5px] leading-[18px] text-ink-2">{line}</span>
            </label>
          ))}
        </div>
        {pays === "these" && (
          <div className="mt-4 space-y-3">
            {view.payees.length > 0 && (
              <ul className="space-y-1">
                {view.payees.map((p) => (
                  <li key={p.address}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-1.5 text-[14px] hover:bg-sunken">
                      <input
                        type="checkbox"
                        checked={picked.includes(p.address)}
                        onChange={(e) => setPicked((s) => (e.target.checked ? [...s, p.address] : s.filter((x) => x !== p.address)))}
                        className="size-4 accent-[var(--color-blue)]"
                      />
                      {p.label}
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <TextField label="Other addresses" value={other} onChange={setOther} mono placeholder="addr_test1…, addr_test1…" hint="Separate several with commas." />
          </div>
        )}
        {listed && pays !== "account" && (
          <p className="mt-3 text-pretty text-[12.5px] leading-[18px] text-ink-3">The account&apos;s own payee rule still applies to money leaving the account into the card; the card&apos;s list applies to what the card pays.</p>
        )}
      </fieldset>

      <fieldset>
        <legend className="t-label mb-2">Ends</legend>
        <div className="flex flex-wrap items-end gap-3">
          <Segmented
            label="Ends"
            value={ends}
            onChange={setEnds}
            options={[
              { value: "date", label: "On a date" },
              { value: "never", label: "Never" },
            ]}
          />
          {ends === "date" && <TextField label="Last day" type="date" value={until} onChange={setUntil} className="min-w-[180px]" />}
        </div>
      </fieldset>

      <SignersPick members={view.members} threshold={view.threshold} you={you} value={signers} onChange={setSigners} label="Who signs the card's wallet" />

      {sentence && (
        <section className="rounded-[14px] bg-raised p-5" aria-label="Review">
          <p className="text-pretty text-[15px] leading-[22px] text-ink">{sentence}</p>
          <ol className="mt-4 space-y-1.5 text-[13px] leading-[19px] text-ink-2">
            <li>
              1. You send two small transactions: the card&apos;s seeds and its record (about ₳2 each in deposits and fees).
              {firstCard && ` ${view.name}'s first card also keeps the card admin script with the account: about ₳15, back when the account closes.`}
            </li>
            <li>2. {view.threshold > 1 ? `${view.threshold} signers sign` : "You sign"} the card&apos;s wallet.</li>
            {listed && <li>3. A change adds the card to the account&apos;s payees; it waits the account&apos;s notice, in public.</li>}
            <li>{listed ? 4 : 3}. The signers fund it, and {label.trim() || "its holder"} can spend.</li>
          </ol>
        </section>
      )}

      <div className="space-y-3">
        <TroubleNote trouble={trouble} />
        {problem && <p className="text-[12.5px] text-ink-3">{problem}</p>}
        <Btn busy={busy} disabled={!!problem} onClick={issue}>
          Plan the card
        </Btn>
      </div>
    </div>
  );
}
