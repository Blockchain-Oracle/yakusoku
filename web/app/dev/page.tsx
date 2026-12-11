"use client";

// The component gallery (SHELL-12): every shared piece in each of its states, with example values,
// in the approved look. For building and reviewing screens; not linked from the product.

import { useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Btn, Problem, Segmented, TextField } from "@/components/app/form";
import { RefusalBox, RetryNote } from "@/components/app/refusal";
import { BalanceChart } from "@/components/app/account/balance-chart";
import { TestFunds } from "@/components/app/test-funds";
import { Banner, ProjectMark } from "@/components/app/shell";
import { ActionBox } from "@/components/yk/action";
import { OUTCOME, State as OutcomeState } from "@/components/app/pay/sign-panel";
import { Address, Amount, Chip, Glyph, Identicon, Numerals, Tick } from "@/components/yk/bits";
import { DecisionRow, Phases, SignatureDots } from "@/components/yk/decision";
import { DotField, DotMeter } from "@/components/yk/dots";
import { PausedStrip } from "@/components/app/account/paused-strip";
import { PromiseRow, type Slot } from "@/components/yk/promise-row";
import { condition, type ConditionId } from "@/lib/graph/conditions";
import type { PlaceKey } from "@/lib/places";
import type { Refusal } from "@/lib/server/payments";

const DAY = 86_400_000;
const slots = (pattern: (i: number) => Slot["status"]): Slot[] =>
  Array.from({ length: 90 }, (_, i) => {
    const status = pattern(i);
    return { day: new Date(Date.now() - (89 - i) * DAY).toISOString(), status, value: status === "success" ? "Kept · 2 payments checked" : status === "error" ? "Refused an attempt" : "No payments" };
  });

// Each refusal as the product shows it: the condition in words, and the fix the server writes beside it.
const EXAMPLES: { id: ConditionId; label: string; vars: Record<string, string>; fix?: string }[] = [
  { id: "over-month-cap", label: "over the period's cap", vars: { left: "₳ 1,200", reset_date: "2 Jan, in 22 days" } },
  { id: "over-payee-total", label: "over a payee's total", vars: { payee: "Yaw", left: "₳ 400", total: "₳ 12,000" } },
  { id: "over-balance", label: "not enough", vars: { balance: "₳ 419", needed: "₳ 900.60" } },
  { id: "payee-not-listed", label: "not a payee", vars: { address: "Kwabena (addr_test1qz8…3k7d)" }, fix: "Adding them as a payee is a terms change: it applies after the public notice period." },
  { id: "over-tier", label: "needs a higher approval tier", vars: { line: "₳ 3,000", who: "Efua" } },
  { id: "paused", label: "the account is paused", vars: { account: "preprod/example" }, fix: "An overseer or the signers can resume it." },
  { id: "fee-over-cap", label: "fee over the cap", vars: { fee: "of ₳ 3.40", cap: "of ₳ 3" }, fix: "Try again when the network is quieter, or raise the cap with a terms change." },
  { id: "window-closed", label: "window closed", vars: { date: "11 Dec, 15:09 UTC" } },
  { id: "stale", label: "stale", vars: {} },
];

const PLACES: PlaceKey[] = ["overview", "pay", "cards", "token", "vesting", "airdrops", "campaigns", "membership", "revenue", "govern", "agents", "proof", "wallet"];

export default function Gallery() {
  const [seg, setSeg] = useState<"a" | "b" | "c">("a");
  const [text, setText] = useState("");
  return (
    <main className="mx-auto w-full max-w-[1100px] flex-1 space-y-16 px-4 pb-24 pt-10 sm:px-8">
      <header>
        <h1 className="t-display-sm">
          Every piece, every state. <span className="text-ink-2">The values here are examples; the product shows only the chain.</span>
        </h1>
        <p className="mt-4 max-w-[44em] text-[14px] leading-[21px] text-ink-2">
          Live on every app page rather than here: the top bar with its network and wallet menus, the connect sheet (Devnet&apos;s test wallets included) and the bell. The action box
          with a real account is on each account&apos;s Overview.
        </p>
      </header>

      <Section title="Whole pages">
        <div className="flex flex-wrap gap-2">
          {[
            ["/devnet/nothing-here-at-all", "Not found"],
            ["/dev/crash", "The error page (breaks on purpose)"],
            ["/status", "Status"],
          ].map(([href, label]) => (
            <a key={href} href={href} className="inline-flex h-10 items-center rounded-[10px] border border-hairline bg-raised px-4 text-[14px] text-ink hover:bg-sheet">
              {label}
            </a>
          ))}
        </div>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap gap-2">
          <Btn>Primary</Btn>
          <Btn variant="quiet">Quiet</Btn>
          <Btn variant="ghost">Ghost</Btn>
          <Btn busy>Busy</Btn>
          <Btn disabled>Disabled</Btn>
        </div>
      </Section>

      <Section title="Chips">
        <div className="flex flex-wrap items-start gap-6">
          <Sample caption="Networks">
            <div className="flex gap-2">
              <Chip pill>Preprod</Chip>
              <Chip pill>Mainnet beta</Chip>
            </div>
          </Sample>
          <Sample caption="States: their colour with their word">
            <div className="flex gap-2">
              <Chip tone="kept">kept</Chip>
              <Chip tone="waiting">signing</Chip>
              <Chip tone="refused">expired</Chip>
            </div>
          </Sample>
          <Sample caption="Roles">
            <div className="flex gap-2">
              <Chip>signer</Chip>
              <Chip>independent</Chip>
              <Chip>also a payee</Chip>
            </div>
          </Sample>
        </div>
      </Section>

      <Section title="Amounts, identities, marks">
        <div className="flex flex-wrap items-end gap-8">
          <Sample caption="Amount, large, with ≈ USD">
            <Amount unit="₳" value="12,000" size="lg" usd="≈ $1,476" />
          </Sample>
          <Sample caption="Amount">
            <Amount unit="₳" value="100" usd="≈ $12" />
          </Sample>
          <Sample caption="A stable token">
            <Amount unit="tUSDM" value="250.50" size="sm" />
          </Sample>
          <Sample caption="Someone's identicon">
            <Identicon seed="addr_test1qq-example-1" size={24} />
          </Sample>
          <Sample caption="Yours (blue)">
            <Identicon seed="addr_test1qq-example-2" size={24} you />
          </Sample>
          <Sample caption="An account with no logo: its initial in its colour">
            <ProjectMark name="Glacier" color="#2F6F73" size={28} />
          </Sample>
          <Sample caption="Numerals">
            <Numerals className="text-[40px] leading-none">42</Numerals>
          </Sample>
          <Sample caption="Kept · waiting · refused">
            <div className="flex gap-2">
              <Tick />
              <Tick tone="waiting" />
              <Tick tone="refused" />
            </div>
          </Sample>
        </div>
        <div className="mt-6 flex flex-wrap gap-8">
          <Sample caption="Address: a name first, the short form under it">
            <Address short="addr_test1qz8…3k7d" name="Kwabena" />
          </Sample>
          <Sample caption="Your address">
            <Address short="addr_test1qq4…9xa2" name="Kofi" you />
          </Sample>
        </div>
        <div className="mt-5 flex flex-wrap gap-4">
          {PLACES.map((p) => (
            <span key={p} className="flex items-center gap-1.5 text-[12.5px] text-ink-2">
              <Glyph place={p} size={16} /> {p}
            </span>
          ))}
        </div>
      </Section>

      <Section title="Fields">
        <div className="grid gap-4 sm:grid-cols-2">
          <Focused>
            <TextField label="Amount, focused" value={text} onChange={setText} mono prefix="₳" placeholder="0" hint="The accent border and ring show where typing goes." />
          </Focused>
          <TextField label="Amount, filled" value="6000" onChange={() => {}} mono prefix="₳" inputMode="decimal" hint="≈ $2,520. Separators show once you leave the field." />
          <TextField label="Reason" value="December contributor pay" onChange={() => {}} hint="One line. It goes on chain with the payment." />
          <TextField
            label="Reason, too long"
            value="December contributor pay for the core team, the design review and the audit fixes"
            onChange={() => {}}
            error="One line, at most 64 characters: this one has 82."
          />
          <TextField label="Return address, can't change" value="addr_test1qr…74t9rr" onChange={() => {}} mono disabled hint="Fixed once the account opens." />
          <Segmented
            label="Period"
            value={seg}
            onChange={setSeg}
            options={[
              { value: "a", label: "Day" },
              { value: "b", label: "Week" },
              { value: "c", label: "30 days" },
            ]}
          />
        </div>
      </Section>

      <Section title="Problems and refusals (from the capability graph)">
        <div className="grid gap-3 sm:grid-cols-2">
          <Problem title="Couldn't build the payment" fix={<RetryNote />}>
            The chain provider didn&apos;t answer.
          </Problem>
          <Problem
            title="This wallet isn't the one you signed in with"
            tone="waiting"
            fix={
              <Btn variant="quiet" onClick={() => {}}>
                Sign in with this one
              </Btn>
            }
          >
            Switch back to it in your wallet, or sign in again with this one.
          </Problem>
          {EXAMPLES.map((e) => {
            const r: Refusal = { label: e.label, message: "", fix: e.fix ?? null, condition: condition(e.id, e.vars), setAmount: { address: null, unit: "lovelace", amount: "1" } };
            return <RefusalBox key={e.id} r={r} onFix={() => {}} depositHref="#" />;
          })}
        </div>
      </Section>

      <Section title="Banners">
        <div className="space-y-2 overflow-hidden rounded-lg border border-hairline">
          <Banner tone="waiting">You&apos;re offline. What you see is as it was; signing waits until you&apos;re back.</Banner>
          <Banner tone="waiting">Catching up with Preprod: 1,204 blocks behind. Balances may lag until it&apos;s level.</Banner>
          <Banner tone="waiting">{condition("mainnet-beta").copy}.</Banner>
          <Banner tone="refused">
            <span>
              {condition("provider-down").copy}. It tries again by itself;{" "}
              <a href="/status" className="text-blue hover:underline">
                Status
              </a>{" "}
              shows when it&apos;s back.
            </span>
          </Banner>
        </div>
      </Section>

      <Section title="Signatures, meters, promises">
        <div className="flex flex-wrap gap-8">
          <SignatureDots have={0} need={2} of={2} words />
          <SignatureDots have={1} need={2} of={2} names={[{ short: "Lead", signed: true, you: true }, { short: "Kofi", signed: false }]} words />
          <SignatureDots have={2} need={2} of={3} words />
        </div>
        <div className="mt-6 max-w-[380px]">
          <div className="mb-2 flex items-baseline justify-between text-[13px]">
            <span className="text-ink-2">This period</span>
            <span className="font-mono text-ink">
              ₳&nbsp;18,600 <span className="text-ink-3">of ₳&nbsp;40,000</span>
            </span>
          </div>
          <DotMeter value={18.6} total={40} segments={40} label="₳ 18,600 of ₳ 40,000 used" />
        </div>
        <div className="mt-8 max-w-[760px]">
          <DecisionRow
            project="Glacier core team"
            place="pay"
            what="Pay Ama ₳ 1,200"
            detail="December contributor pay. Needs 2 of 3 signers; Lead has signed."
            meter={<SignatureDots have={1} need={2} of={3} words />}
            when="Signable 23 h more"
            action={<Btn>Sign</Btn>}
          />
          <Phases
            className="mt-6"
            phases={[
              { label: "Drafted by Lead", when: "11 Dec, 09:12", state: "done" },
              { label: "Signatures: 1 of 2", when: "now", state: "now" },
              { label: "Sent to the network", state: "next" },
              { label: "On chain", state: "next" },
            ]}
          />
        </div>
        <div className="mt-6 divide-y divide-hairline rounded-lg bg-raised px-5">
          <PromiseRow text="Pays only these 2 people." now="Opened 3 days ago" slots={slots((i) => (i < 87 ? "empty" : "success"))} verifyHref="#" compact />
          <PromiseRow
            text="At most ₳ 5,000 every 30 days."
            slots={slots((i) => (i === 60 ? "error" : i % 7 === 3 ? "success" : "empty"))}
            note={{ tone: "refused", text: "Held: an attempt over the limit was refused." }}
            verifyHref="#"
            compact
          />
          <PromiseRow text="A change waits 7 days, in public." tone="waiting" slots={slots(() => "success")} note={{ tone: "waiting", text: "A change can apply in 3 days." }} verifyHref="#" compact />
        </div>
      </Section>

      <Section title="Loading">
        <Sample caption="A sheet or box while its figures load: the payment sheet, the deposit box">
          <div className="max-w-[420px] space-y-3 rounded-lg bg-raised p-5">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-10 w-full" />
          </div>
        </Sample>
      </Section>

      <Section title="Paused strip">
        <Sample caption="Under the tabs of a paused account, on every tab">
          <div className="overflow-hidden rounded-lg border border-hairline">
            <PausedStrip name="Glacier core team" resumers="2 of its 2 overseers" />
          </div>
        </Sample>
      </Section>

      <Section title="Dot field">
        <Sample caption="One dot per claim: 412 of 1,000 claimed, yours in blue, two refused">
          <DotField total={1000} filled={412} cols={50} yours={37} refused={[600, 777]} label="412 of 1,000 claimed" className="max-w-[380px]" />
        </Sample>
      </Section>

      <Section title="Action box">
        <ActionBox className="max-w-[420px]">
          <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">Nothing needs you</div>
          <p className="mt-2 text-[14px] text-ink-2">No payment is waiting for your signature.</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Btn>New payment</Btn>
            <Btn variant="quiet">Add money</Btn>
          </div>
        </ActionBox>
      </Section>

      {/* A test chain never refuses a well-built payment, so this one is shown here, in the panel's own words. */}
      <Section title="A payment the network refused (signing page)">
        <ActionBox className="max-w-[420px] space-y-4">
          <div className="space-y-3 border-b border-hairline pb-4">
            <div className="t-amount text-[20px] leading-7 text-ink">₳ 25 to Abena</div>
            <SignatureDots have={2} need={2} of={2} words names={[{ short: "Kofi", signed: true }, { short: "Ama", signed: true, you: true }]} />
          </div>
          <OutcomeState tone="refused" title={OUTCOME.failed}>
            <span className="block">The node gave its reason here, word for word.</span>
            {OUTCOME.rebuildSigner}
          </OutcomeState>
          <Btn full>Build it again</Btn>
        </ActionBox>
      </Section>

      <Section title="Balance over time">
        <div className="grid gap-4 sm:grid-cols-3">
          <Sample caption="Paid out more than it took in">
            <div className="rounded-lg bg-raised p-5">
              <BalanceChart series={{ lovelace: SAMPLE_SERIES }} opened={SAMPLE_OPENED} adaUsd={0.42} />
            </div>
          </Sample>
          <Sample caption="Growing">
            <div className="rounded-lg bg-raised p-5">
              <BalanceChart series={{ lovelace: RISING }} opened={SAMPLE_OPENED} adaUsd={0.42} />
            </div>
          </Sample>
          <Sample caption="Just opened, nothing in it yet">
            <div className="rounded-lg bg-raised p-5">
              <BalanceChart series={{ lovelace: [] }} opened={JUST_OPENED} adaUsd={0.42} />
            </div>
          </Sample>
        </div>
      </Section>

      <Section title="Test money (Preprod only)">
        <div className="grid max-w-[760px] gap-3">
          <TestFunds network="preprod" initial={{ kind: "ready", ada: "250000000", stable: "100000000" }} />
          <TestFunds network="preprod" initial={{ kind: "ready", ada: "250000000", stable: "100000000" }} initialPhase={{ p: "sending" }} />
          <TestFunds network="preprod" initial={{ kind: "ready", ada: "250000000", stable: "100000000" }} initialPhase={{ p: "sent", txHash: "9f3c2a71e0b45d8c6a1f2e3d4c5b6a7980f1e2d3c4b5a6978877665544332211" }} />
          <TestFunds network="preprod" initial={{ kind: "ready", ada: "250000000", stable: "100000000" }} initialPhase={{ p: "error", message: "Our test-funds wallet couldn't reach the network" }} />
          <TestFunds network="preprod" initial={{ kind: "used", next: SAMPLE_NEXT, txHash: null }} />
          <TestFunds network="preprod" initial={{ kind: "empty" }} />
          <TestFunds network="preprod" initial={{ kind: "off" }} />
          <Problem title="Kofi doesn't hold enough" fix={<TestFunds network="preprod" initial={{ kind: "ready", ada: "250000000", stable: null }} compact />}>
            Opening takes about ₳ 171 of test ada: the network&apos;s fees, the deposits and your opening deposit. Get test ada below, then see the cost again.
          </Problem>
        </div>
      </Section>
    </main>
  );
}

// Sample inputs for the gallery only: a balance that took deposits and paid out over 60 days.
const DAY_MS = 86_400_000;
const SAMPLE_OPENED = Date.UTC(2026, 9, 12);
const SAMPLE_NEXT = Date.now() + 14 * 3_600_000;
const JUST_OPENED = Date.now() - 20 * 60_000;
const SAMPLE_SERIES = [
  [0, 20], [2, 5020], [9, 4120], [16, 3220], [23, 2320], [30, 7320], [37, 6420], [44, 5520], [51, 4620], [58, 3720],
].map(([d, ada]) => ({ t: SAMPLE_OPENED + d * DAY_MS, q: String(ada * 1_000_000) }));
const RISING = [
  [0, 20], [3, 1020], [10, 2520], [17, 2100], [24, 3900], [31, 5100], [38, 4700], [45, 6800], [52, 8300], [58, 9100],
].map(([d, ada]) => ({ t: SAMPLE_OPENED + d * DAY_MS, q: String(ada * 1_000_000) }));

/** One sample with a caption saying what it is. */
function Sample({ caption, children }: { caption: string; children: React.ReactNode }) {
  return (
    <figure className="min-w-0">
      {children}
      <figcaption className="mt-2 text-pretty text-[12px] leading-4 text-ink-3">{caption}</figcaption>
    </figure>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-4 border-b border-hairline pb-2 text-[17px] tracking-[-0.01em] text-ink">{title}</h2>
      {children}
    </section>
  );
}

/** Puts real focus in the field inside, without scrolling to it, so its focus style shows. */
function Focused({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("input")?.focus({ preventScroll: true });
  }, []);
  return <div ref={ref}>{children}</div>;
}
