"use client";

// Issue a card (CARD-01, CARD-03; J47): who holds it, its limit each period, who it may pay, when it
// ends, and who signs its wallet. The review sentence says it all back; issuing plans every step
// (two seeds and the card's record, which the issuer sends; the card's wallet, which the signers
// sign), then opens the card's page, where each step shows its state.

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { planCardAction } from "@/lib/actions";
import { addressProblem, decodeAddress, shortAddress } from "@/lib/address";
import { day, listWords, money, parseAmount, possessive } from "@/lib/format";
import { Identicon } from "@/components/yk/bits";
import { NETWORK, type Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import { cn } from "@/lib/utils";
import { defaultSigners, SignersPick, TroubleNote, type Trouble } from "../chain-action";
import { Btn, Segmented, TextField } from "../form";
import { useWallet } from "../wallet";
import type { CardDraft } from "@/lib/server/cards";

type Period = "day" | "week" | "month";
const PERIOD_WORD: Record<Period, string> = { day: "a day", week: "a week", month: "every 30 days" };

/** `firstCard`: the account has no card admin at its store yet, so this card's seeds put it there. */
export function IssueCard({
  network,
  view,
  you,
  firstCard,
  from,
  agent,
  ended = [],
}: {
  network: Network;
  view: AccountView;
  you: string;
  firstCard: boolean;
  from?: CardDraft | null;
  /** Card wallets that take no more money (revoked, never issued). */
  agent?:{address:string;label:string};
  ended?: string[];
}) {
  const w = useWallet();
  const router = useRouter();
  // The account's allow list (null: it pays anyone). The card can share it only when it names someone:
  // a Company opens with none but its own addresses, so its cards pay who the issuer picks.
  const listed = view.ref.settings.payees;
  // A holder signs with a wallet key: People with one (not another card's or a script's address).
  // Everyone the account knows by name, signers and overseers too, once each.
  const people = [...view.payees, ...view.members, ...view.overseers]
    .filter((p): p is typeof p & { address: string } => !!p.address && !!decodeAddress(p.address)?.keyPayment)
    .filter((p, i, all) => all.findIndex((x) => decodeAddress(x.address)?.paymentHash === decodeAddress(p.address)?.paymentHash) === i);
  // A revoked card's wallet stays on the account's list until a change takes it off; a new card never pays it.
  const payees = view.payees.filter((p) => !ended.includes(p.address));
  const shared = listed && payees.length > 0 ? payees : null;
  // "Issue it again" starts from the card that never finished: its holder, limit, payees and their names.
  const known = (a: string) => payees.some((p) => p.address === a);
  const [holder, setHolder] = useState(agent?.address ?? from?.holder ?? "");
  const [label, setLabel] = useState(agent?.label ?? from?.label ?? "");
  // What the card is for, apart from who holds it: "Kojo" holds the "travel" card.
  const [purpose, setPurpose] = useState(agent?"Agent allowance":from?.purpose ?? "");
  const [cap, setCap] = useState(from ? String(Number(BigInt(from.cap)) / 1e6) : "200");
  const [period, setPeriod] = useState<Period>(from?.period ?? "month");
  const [pays, setPays] = useState<"account" | "any" | "these">(agent?"these":from ? (from.payees ? "these" : "any") : shared ? "account" : "these");
  const [picked, setPicked] = useState<string[]>(from?.payees?.filter(known) ?? []);
  const [other, setOther] = useState(from?.payees?.filter((a) => !known(a)).join("\n") ?? "");
  // Names for pasted addresses, so the holder pays "Abena", not six characters.
  const [names, setNames] = useState<Record<string, string>>(from?.names ?? {});
  const [ends, setEnds] = useState<"never" | "date">(from && from.until === null ? "never" : "date");
  const [until, setUntil] = useState(() =>
    new Date(from?.until && from.until > Date.now() ? from.until : Date.now() + 90 * 86_400_000).toISOString().slice(0, 10),
  );
  const [signers, setSigners] = useState(() => defaultSigners(view.members, view.threshold, you));
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);

  const h = decodeAddress(holder.trim());
  const holderProblem = holder.trim() ? addressProblem(holder, network, { who: "A card's holder" }) : null;
  const lovelace = parseAmount(cap, 6);
  const extra = other
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const these = [...picked, ...extra];
  const nameOf = (a: string) => names[a]?.trim() || view.payees.find((p) => p.address === a)?.label || shortAddress(a);
  const payeeNames = these.map(nameOf);
  const badExtra = extra.filter((a) => {
    const d = decodeAddress(a);
    return !d || d.networkId !== NETWORK[network].networkId;
  });
  const untilMs = ends === "date" ? Date.parse(`${until}T23:59:59Z`) : null;

  const problem = useMemo(() => {
    if (!h || holderProblem) return "Paste the holder's wallet address.";
    if (!label.trim()) return "Name the holder.";
    if (lovelace === null || lovelace < 1_000_000n) return "A limit of at least ₳1.";
    if (pays === "these" && these.length === 0) return "Pick at least one payee.";
    if (pays === "these" && badExtra.length) return `${shortAddress(badExtra[0])}: ${addressProblem(badExtra[0]!, network)}`;
    if (untilMs !== null && !(untilMs > Date.now())) return "An end date in the future.";
    if (signers.length < view.threshold) return `Pick ${view.threshold} signers.`;
    return null;
  }, [h, holderProblem, label, lovelace, pays, these.length, badExtra, network, untilMs, signers.length, view.threshold]);

  const sentence = !problem
    ? `${label.trim()} can spend up to ${money("lovelace", lovelace!).text} ${PERIOD_WORD[period]}, paying ${
        pays === "any" ? "anyone" : pays === "account" ? `${possessive(view.name)} payees` : listWords(payeeNames, "or")
      }, alone with one signature${untilMs ? `, until the end of ${day(untilMs, { year: true })}, 23:59 UTC` : ""}. Any one signer can revoke it at once; everything in it comes home.`
    : null;

  const issue = async () => {
    setTrouble(null);
    if (!w.connected) return w.openConnect("Connect the wallet you signed in with. It sends the card's first steps.");
    setBusy(true);
    try {
      const r = await planCardAction(
        network,
        view.slug,
        {
          holder: holder.trim(),
          label: label.trim(),
          purpose: purpose.trim() || undefined,
          cap: lovelace!.toString(),
          period,
          until: untilMs,
          payees: pays === "these" ? these : pays === "account" ? (shared??[]).map(p=>p.address) : pays,
          names: pays === "these" ? Object.fromEntries(extra.filter((a) => names[a]?.trim()).map((a) => [a, names[a].trim()])) : {},
          signers,
        },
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
      {people.length > 0 && (
        <div>
          <div className="mb-1.5 text-[13px] text-ink-2">Pick the holder from People, or paste any wallet below</div>
          <div className="flex flex-wrap gap-1.5">
            {people.slice(0, 10).map((p) => (
              <button
                key={p.address}
                type="button"
                onClick={() => {
                  setHolder(p.address);
                  setLabel(p.label);
                }}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[13px] transition-colors",
                  holder.trim() === p.address ? "border-blue bg-blue-tint text-ink" : "border-hairline text-ink-2 hover:bg-sunken hover:text-ink",
                )}
              >
                <Identicon seed={p.address} size={14} />
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField label="Holder's wallet address" value={holder} onChange={setHolder} mono placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"} error={holderProblem} />
        <TextField label="Holder's name" value={label} onChange={setLabel} placeholder="Efua" maxLength={60} />
      </div>
      <TextField
        label="What it's for (optional)"
        value={purpose}
        onChange={setPurpose}
        placeholder="design tools, travel"
        maxLength={40}
        hint={purpose.trim() && label.trim() ? `It reads "${possessive(label.trim())} ${purpose.trim()} card".` : "A short name for the card, apart from who holds it."}
      />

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
              ...(shared ? ([["account", `${possessive(view.name)} payees`, `The ${shared.length} on the account's list, and only them.`]] as const) : []),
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
            {payees.length > 0 && (
              <ul className="space-y-1">
                {payees.map((p) => (
                  <li key={p.address}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-1.5 text-[14px] hover:bg-sunken">
                      <input
                        type="checkbox"
                        checked={picked.includes(p.address)}
                        onChange={(e) => setPicked((s) => (e.target.checked ? [...s, p.address] : s.filter((x) => x !== p.address)))}
                        className="size-4 accent-[var(--color-blue)]"
                      />
                      <Identicon seed={p.address} size={16} />
                      {/* On a phone the address goes under the name, so the name is never cut. */}
                      <span className="min-w-0 flex-1">
                        <span className="block break-words">{p.label}</span>
                        <span className="block font-mono text-[11.5px] text-ink-3 sm:hidden">{shortAddress(p.address)}</span>
                      </span>
                      <span className="ml-auto hidden shrink-0 font-mono text-[11.5px] text-ink-3 sm:inline">{shortAddress(p.address)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <TextField label="Other addresses" value={other} onChange={setOther} mono placeholder="addr_test1…, addr_test1…" hint="Separate several with commas, then name each." />
            {extra.length > 0 && (
              <ul className="space-y-2">
                {extra.map((a) => {
                  const bad = badExtra.includes(a);
                  return (
                    <li key={a} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[10px] bg-sunken px-3 py-2">
                      <Identicon seed={a} size={16} />
                      <span className={cn("font-mono text-[12px]", bad ? "text-refused-text" : "text-ink-2")}>{bad ? `${shortAddress(a)} · not a ${NETWORK[network].label} address` : shortAddress(a)}</span>
                      {!bad && (
                        <label className="flex min-w-0 items-center gap-2 max-[479px]:basis-full sm:ml-auto sm:max-w-[240px] min-[480px]:flex-1">
                          <span className="sr-only">Name for {shortAddress(a)}</span>
                          <input
                            value={names[a] ?? ""}
                            onChange={(e) => setNames((s) => ({ ...s, [a]: e.target.value.slice(0, 40) }))}
                            placeholder="Who is this? e.g. Abena, supplier"
                            className="h-8 w-full min-w-0 rounded-[8px] border border-hairline bg-sheet px-2.5 text-[13px] text-ink outline-none placeholder:text-ink-3 focus:border-blue"
                          />
                        </label>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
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
          {ends === "date" && (
            <TextField label="Last day" type="date" value={until} onChange={setUntil} className="min-w-[180px]" />
          )}
        </div>
        {ends === "date" && untilMs ? <p className="mt-1.5 text-[12.5px] leading-[17px] text-ink-2">{day(untilMs, { year: true })} · it stops at 23:59 UTC</p> : null}
      </fieldset>

      <SignersPick members={view.members} threshold={view.threshold} you={you} value={signers} onChange={setSigners} label="Who signs the card's wallet" />

      {sentence && (
        <section className="rounded-[14px] bg-raised p-5" aria-label="Review">
          <p className="text-pretty text-[15px] leading-[22px] text-ink">{sentence}</p>
          <ol className="mt-4 space-y-1.5 text-[13px] leading-[19px] text-ink-2">
            <li>
              1. You send two small transactions: the card&apos;s seeds and its record (about ₳ 2 each in deposits and fees).
              {firstCard && ` ${possessive(view.name)} first card also keeps the card admin script with the account: about ₳15, back when the account closes.`}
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
          Draft the card
        </Btn>
      </div>
    </div>
  );
}
