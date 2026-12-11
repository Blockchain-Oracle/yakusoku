"use client";

// The component gallery (SHELL-12): every shared piece in each of its states, with example values,
// in the approved look. For building and reviewing screens; not linked from the product.

import { useState } from "react";
import { Btn, Problem, Segmented, TextField } from "@/components/app/form";
import { RefusalBox } from "@/components/app/refusal";
import { BalanceChart } from "@/components/app/account/balance-chart";
import { TestFunds } from "@/components/app/test-funds";
import { Banner, ProjectMark } from "@/components/app/shell";
import { Amount, Chip, Glyph, Identicon, Label, Numerals, Tick } from "@/components/yk/bits";
import { SignatureDots } from "@/components/yk/decision";
import { DotMeter } from "@/components/yk/dots";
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

const EXAMPLES: { id: ConditionId; label: string; vars: Record<string, string> }[] = [
  { id: "over-month-cap", label: "over the period's cap", vars: { left: "₳ 1,200", reset_date: "2 Jan" } },
  { id: "over-payee-total", label: "over a payee's total", vars: { payee: "Yaw", left: "₳ 400", total: "₳ 12,000" } },
  { id: "over-balance", label: "not enough", vars: { balance: "₳ 419", needed: "₳ 900.6" } },
  { id: "payee-not-listed", label: "not a payee", vars: { address: "addr_test1qz8…" } },
  { id: "over-tier", label: "needs a higher approval tier", vars: { line: "₳ 3,000", who: "Efua" } },
  { id: "paused", label: "the account is paused", vars: { account: "preprod/example" } },
  { id: "fee-over-cap", label: "fee over the cap", vars: { fee: "of this payment", cap: "₳ 3" } },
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
        <Label>Component gallery · example values</Label>
        <h1 className="t-display-sm mt-3">
          Every piece, every state. <span className="text-ink-2">The values here are examples; the product shows only the chain.</span>
        </h1>
      </header>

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
        <div className="flex flex-wrap gap-2">
          <Chip pill tone="waiting">
            Preprod
          </Chip>
          <Chip pill tone="accent">
            Mainnet
          </Chip>
          <Chip tone="kept">kept</Chip>
          <Chip tone="waiting">signing</Chip>
          <Chip tone="refused">expired</Chip>
          <Chip>signer</Chip>
          <Chip tone="kept">independent</Chip>
          <Chip tone="waiting">also a payee</Chip>
        </div>
      </Section>

      <Section title="Amounts, identities, marks">
        <div className="flex flex-wrap items-center gap-6">
          <Amount unit="₳" value="12,000" size="lg" usd="≈ $1,476" />
          <Amount unit="₳" value="100" />
          <Amount unit="tUSDM" value="250.5" size="sm" />
          <Identicon seed="addr_test1qq-example-1" size={24} />
          <Identicon seed="addr_test1qq-example-2" size={24} you />
          <ProjectMark name="Glacier" color="#0033AD" size={28} />
          <Numerals className="text-[40px] leading-none">42</Numerals>
          <Tick />
          <Tick tone="waiting" />
          <Tick tone="refused" />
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
          <TextField label="Amount" value={text} onChange={setText} mono prefix="₳" placeholder="0" hint="≈ $0" />
          <TextField label="Reason" value="December contributor pay" onChange={() => {}} error="One line, at most 64 characters." />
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
          <Problem title="Couldn't build the payment">The chain provider didn&apos;t answer. Nothing was sent.</Problem>
          <Problem title="This wallet isn't the one you signed in with" tone="waiting">
            Switch to it in your wallet, or sign in again with this one.
          </Problem>
          {EXAMPLES.map((e) => {
            const r: Refusal = { label: e.label, message: "", fix: null, condition: condition(e.id, e.vars), setAmount: { address: null, unit: "lovelace", amount: "1" } };
            return <RefusalBox key={e.id} r={r} onFix={() => {}} depositHref="#" />;
          })}
        </div>
      </Section>

      <Section title="Banners">
        <div className="space-y-2 overflow-hidden rounded-lg border border-hairline">
          <Banner tone="waiting">You&apos;re offline. What you see is as it was; signing waits until you&apos;re back.</Banner>
          <Banner tone="waiting">{condition("catching-up", { pct: 64 }).copy}</Banner>
          <Banner tone="accent">{condition("mainnet-beta").copy}</Banner>
          <Banner tone="refused">{condition("provider-down").copy}</Banner>
        </div>
      </Section>

      <Section title="Signatures, meters, promises">
        <div className="flex flex-wrap gap-8">
          <SignatureDots have={0} need={2} of={2} />
          <SignatureDots have={1} need={2} of={2} names={[{ short: "Lead", signed: true, you: true }, { short: "Kofi", signed: false }]} />
          <SignatureDots have={2} need={2} of={3} />
        </div>
        <DotMeter value={18.6} total={40} segments={40} className="mt-6 max-w-[380px]" label="₳ 18,600 of ₳ 40,000 used" />
        <div className="mt-6 divide-y divide-hairline rounded-lg bg-raised px-5">
          <PromiseRow text="Pays only these 2 people." now="Opened 3 days ago" slots={slots((i) => (i < 87 ? "empty" : "success"))} verifyHref="#" compact />
          <PromiseRow
            text="At most ₳ 5,000 every 30 days."
            slots={slots((i) => (i === 60 ? "error" : i % 7 === 3 ? "success" : "empty"))}
            note={{ tone: "refused", text: "Held: an attempt over the cap was refused." }}
            verifyHref="#"
            compact
          />
          <PromiseRow text="A change waits 7 days, in public." tone="waiting" slots={slots(() => "success")} note={{ tone: "waiting", text: "A change can apply in 3 days." }} verifyHref="#" compact />
        </div>
      </Section>

      <Section title="Balance over time">
        <div className="max-w-[380px] rounded-lg bg-raised p-5">
          <BalanceChart series={{ lovelace: SAMPLE_SERIES }} opened={SAMPLE_OPENED} adaUsd={0.42} />
        </div>
      </Section>

      <Section title="Test money (Preprod only)">
        <div className="grid max-w-[760px] gap-3">
          <TestFunds network="preprod" initial={{ kind: "ready", ada: "250000000", stable: "100000000" }} />
          <TestFunds network="preprod" initial={{ kind: "used", next: SAMPLE_NEXT, txHash: null }} />
          <TestFunds network="preprod" initial={{ kind: "empty" }} />
          <TestFunds network="preprod" initial={{ kind: "off" }} />
          <div className="rounded-lg bg-raised p-5">
            <Problem title="Your wallet doesn't hold enough" fix={<TestFunds network="preprod" initial={{ kind: "ready", ada: "250000000", stable: null }} compact />}>
              Opening takes about ₳ 160 of test ada: fees, the scripts&apos; deposits and your opening deposit.
            </Problem>
          </div>
        </div>
      </Section>
    </main>
  );
}

// Sample inputs for the gallery only: a balance that took deposits and paid out over 60 days.
const DAY_MS = 86_400_000;
const SAMPLE_OPENED = Date.UTC(2026, 9, 12);
const SAMPLE_NEXT = Date.UTC(2026, 11, 12, 9, 30);
const SAMPLE_SERIES = [
  [0, 20], [2, 5020], [9, 4120], [16, 3220], [23, 2320], [30, 7320], [37, 6420], [44, 5520], [51, 4620], [58, 3720],
].map(([d, ada]) => ({ t: SAMPLE_OPENED + d * DAY_MS, q: String(ada * 1_000_000) }));

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-4 border-b border-hairline pb-2 text-[17px] tracking-[-0.01em] text-ink">{title}</h2>
      {children}
    </section>
  );
}
