"use client";

// The create wizard (ACC-01, ACC-03, ACC-04, PPL-01, PPL-02, ACC-06, ACC-22): one job per step,
// saved as a draft as you type, read back in words before anything is signed, then opened in six
// transactions signed one at a time, each after the one before is on chain. Closing the tab and
// coming back carries on from the first step not on chain.

import { ArrowLeft, Check, Copy, ExternalLink, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { abandonOpeningAction, buildOpeningAction, openingAction, saveDraftAction, signOpeningStepAction, type OpeningView } from "@/lib/actions";
import { decodeAddress, shortAddress } from "@/lib/address";
import { draftProblems, emptyDraft, hasProblems, PERIOD_WORD, slugify, STEPS, type Draft, type Period, type Step } from "@/lib/draft";
import { day, duration, money, parseAmount, usd } from "@/lib/format";
import { explorerTx, FAUCETS, NETWORK, type Network } from "@/lib/networks";
import { cn } from "@/lib/utils";
import { isRefusal } from "@/lib/wallet/cip30";
import { Identicon } from "@/components/yk/bits";
import { Btn, Problem, Segmented, TextArea, TextField } from "../form";
import { useWallet } from "../wallet";
import { useOrigin } from "@/lib/use-origin";

const STEP_TITLE: Record<Step, string> = {
  start: "Start",
  name: "Name and dates",
  people: "Who signs",
  payees: "Who it pays",
  limits: "Limits",
  rest: "Where the rest goes",
  review: "Review",
};

const OPENING_STEP: Record<string, { title: string; line: string }> = {
  seeds: { title: "Prepare", line: "Four small outputs back to your wallet. They tie the account's scripts to this account alone." },
  refs: { title: "Put the account's scripts on chain", line: "Stored once, so every later transaction stays small and cheap." },
  control: { title: "Create the control record", line: "Mints the account's control token, the key every rule checks." },
  records: { title: "Write who signs and the terms", line: "Both live on chain; a change to either waits the notice period." },
  store: { title: "Store the spending rules", line: "The checks every payment and deposit runs." },
  wallet: { title: "Open the wallet", line: "With your opening deposit, every rule switched on." },
  abstain: { title: "Set the vote", line: "The account's stake abstains, as a treasury-funded account must." },
};

const NOTICE: { value: number; label: string; devOnly?: boolean }[] = [
  { value: 10 / 1440, label: "10 minutes", devOnly: false },
  { value: 1, label: "1 day" },
  { value: 2, label: "2 days" },
  { value: 7, label: "7 days" },
  { value: 14, label: "14 days" },
];

type Props = {
  network: Network;
  lead: { address: string; label: string };
  initial: OpeningView | null;
  adaUsd: number | null;
};

/** Where a resumed draft opens: its first step with something to fix, else the review. */
const resumeAt = (d: Draft, network: Network): Step => STEPS.find((s) => s !== "start" && s !== "review" && hasProblems(draftProblems(d, network, s))) ?? "review";

export function CreateWizard({ network, lead, initial, adaUsd }: Props) {
  const [id, setId] = useState<string | null>(initial?.id ?? null);
  const [draft, setDraft] = useState<Draft>(initial?.draft ?? emptyDraft(network, lead));
  const [step, setStep] = useState<Step>(initial ? resumeAt(initial.draft, network) : "start");
  const [shown, setShown] = useState<Set<Step>>(new Set());
  const [saved, setSaved] = useState<"saved" | "saving" | "error" | null>(initial ? "saved" : null);
  const [opening, setOpening] = useState<OpeningView | null>(initial && initial.state !== "draft" ? initial : null);
  const dirty = useRef(false);
  const search = useSearchParams();

  // The page re-renders on every block (live refresh) and keeps this state. A real navigation, to a
  // fresh wizard or to another draft, starts over from what the server sent.
  const asked = search.get("d");
  useEffect(() => {
    if (asked === id) return;
    if (!asked) {
      setId(null);
      setDraft(emptyDraft(network, lead));
      setStep("start");
      setOpening(null);
      setSaved(null);
      dirty.current = false;
    } else if (initial && initial.id === asked) {
      setId(initial.id);
      setDraft(initial.draft);
      setStep(resumeAt(initial.draft, network));
      setOpening(initial.state !== "draft" ? initial : null);
      setSaved("saved");
      dirty.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, initial?.id]);

  const problems = useMemo(() => draftProblems(draft, network, step === "review" ? undefined : step), [draft, network, step]);
  const all = useMemo(() => draftProblems(draft, network), [draft, network]);
  const show = shown.has(step) || step === "review";
  const p = (k: string) => (show ? (problems[k] ?? null) : null);

  const update = useCallback((f: (d: Draft) => Draft) => {
    dirty.current = true;
    setDraft((d) => f(d));
  }, []);

  // Autosave, a moment after the last change.
  useEffect(() => {
    if (!dirty.current || opening) return;
    const t = setTimeout(async () => {
      setSaved("saving");
      const r = await saveDraftAction(network, id, draft);
      if (r.ok) {
        dirty.current = false;
        setSaved("saved");
        if (!id) {
          setId(r.value);
          window.history.replaceState(null, "", `?d=${r.value}`);
        }
      } else setSaved("error");
    }, 700);
    return () => clearTimeout(t);
  }, [draft, id, network, opening]);

  const index = STEPS.indexOf(step);
  const go = (s: Step) => {
    setStep(s);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const next = () => {
    if (hasProblems(problems)) {
      setShown((x) => new Set(x).add(step));
      return;
    }
    go(STEPS[index + 1]!);
  };

  if (opening && opening.state !== "draft") {
    return <Opening network={network} opening={opening} setOpening={setOpening} adaUsd={adaUsd} onEdit={() => setOpening(null)} />;
  }

  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-28 pt-8 sm:px-8 md:pt-12">
      <div className="flex items-center justify-between gap-4">
        <Link href={`/${network}/home`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
          <ArrowLeft className="size-3.5" /> Home
        </Link>
        <span className="text-[12.5px] text-ink-3" aria-live="polite">
          {saved === "saving" ? "Saving…" : saved === "saved" ? "Draft saved" : saved === "error" ? "Couldn't save. Still trying." : ""}
        </span>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-[240px_minmax(0,640px)] lg:gap-16">
        <nav aria-label="Steps" className="lg:sticky lg:top-24 lg:self-start">
          <div className="mb-3 h-[3px] w-full overflow-hidden rounded-full bg-dot-empty lg:hidden">
            <div className="h-full bg-ink transition-[width] duration-300" style={{ width: `${((index + 1) / STEPS.length) * 100}%` }} />
          </div>
          <p className="text-[12.5px] text-ink-3 lg:hidden">
            Step {index + 1} of {STEPS.length} · {STEP_TITLE[step]}
          </p>
          <ol className="hidden space-y-0.5 lg:block">
            {STEPS.map((s, i) => {
              const done = i < index && !hasProblems(draftProblems(draft, network, s));
              return (
                <li key={s}>
                  <button
                    onClick={() => (i <= index || STEPS.slice(0, i).every((x) => !hasProblems(draftProblems(draft, network, x))) ? go(s) : undefined)}
                    aria-current={s === step ? "step" : undefined}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-[13.5px] transition-colors",
                      s === step ? "bg-sunken text-ink" : "text-ink-2 hover:text-ink",
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-5 shrink-0 place-items-center rounded-[5px] font-mono text-[10.5px]",
                        done ? "bg-ink text-on-primary" : s === step ? "border border-ink text-ink" : "bg-dot-empty text-ink-3",
                      )}
                    >
                      {done ? <Check className="size-3" strokeWidth={2.5} /> : i + 1}
                    </span>
                    {STEP_TITLE[s]}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <section aria-labelledby="step-title" className="min-w-0">
          {step === "start" && <StartStep draft={draft} network={network} lead={lead} set={(d) => update(() => d)} />}
          {step === "name" && <NameStep draft={draft} update={update} p={p} />}
          {step === "people" && <PeopleStep draft={draft} update={update} p={p} lead={lead} />}
          {step === "payees" && <PayeesStep draft={draft} update={update} p={p} network={network} />}
          {step === "limits" && <LimitsStep draft={draft} update={update} p={p} network={network} />}
          {step === "rest" && <RestStep draft={draft} update={update} p={p} network={network} adaUsd={adaUsd} />}
          {step === "review" && (
            <ReviewStep
              draft={draft}
              network={network}
              problems={all}
              go={go}
              id={id}
              adaUsd={adaUsd}
              onBuilt={(o) => setOpening(o)}
              saving={saved === "saving" || dirty.current}
            />
          )}

          {step !== "review" && (
            <div className="mt-10 flex items-center justify-between gap-3 border-t border-hairline pt-5">
              {index > 0 ? (
                <Btn variant="ghost" onClick={() => go(STEPS[index - 1]!)}>
                  Back
                </Btn>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-3">
                {shown.has(step) && hasProblems(problems) && <span className="hidden text-[13px] text-refused-text sm:inline">Fix what's marked to go on.</span>}
                <Btn onClick={next}>{index === STEPS.length - 2 ? "Review" : "Continue"}</Btn>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function StepHead({ title, line }: { title: string; line: string }) {
  return (
    <header className="mb-8">
      <h1 id="step-title" className="t-display-sm text-balance">
        {title} <span className="text-ink-2">{line}</span>
      </h1>
    </header>
  );
}

// ---- 1 start --------------------------------------------------------------------------------------

function StartStep({ draft, network, lead, set }: { draft: Draft; network: Network; lead: Props["lead"]; set: (d: Draft) => void }) {
  const choose = (template: Draft["template"]) => {
    const base = emptyDraft(network, lead);
    const keep = { name: draft.name, slug: draft.slug, purpose: draft.purpose, signers: draft.signers.length ? draft.signers : base.signers };
    if (template === "team") {
      set({
        ...base,
        ...keep,
        template,
        limits: [
          { unit: "lovelace", period: "month", cap: "5000", overseersOver: "" },
          ...(NETWORK[network].stable ? [{ unit: NETWORK[network].stable!.unit, period: "month" as Period, cap: "2000", overseersOver: "" }] : []),
        ],
      });
    } else set({ ...base, ...keep, template, limits: [], threshold: 1, payees: [] });
  };
  const cards: { key: Draft["template"]; title: string; line: string; points: string[] }[] = [
    {
      key: "team",
      title: "Team payroll",
      line: "Pays a fixed list of people, under limits each month, with an outside overseer.",
      points: ["2 of 3 signers", "A cap every 30 days", "Payees with totals", "Changes wait a notice"],
    },
    { key: "blank", title: "Blank", line: "Signers and nothing else. Add payees and limits yourself.", points: ["Any threshold", "No caps until you set them"] },
  ];
  return (
    <>
      <StepHead title="Open an account." line="Start from a template; every choice can be changed before you sign." />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Template">
        {cards.map((c) => (
          <button
            key={c.key}
            role="radio"
            aria-checked={draft.template === c.key}
            aria-label={c.title}
            onClick={() => choose(c.key)}
            className={cn(
              "flex flex-col rounded-[16px] border p-5 text-left transition-colors duration-200",
              draft.template === c.key ? "border-blue bg-sheet shadow-[var(--shadow-float)]" : "border-hairline bg-raised hover:bg-sheet",
            )}
          >
            <span className="flex items-center justify-between">
              <span className="text-[17px] tracking-[-0.015em] text-ink">{c.title}</span>
              <span className={cn("grid size-4 place-items-center rounded-full border", draft.template === c.key ? "border-blue bg-blue" : "border-hairline")}>
                {draft.template === c.key && <span className="size-1.5 rounded-full bg-white" />}
              </span>
            </span>
            <span className="mt-1.5 text-[13.5px] leading-5 text-ink-2">{c.line}</span>
            <ul className="mt-4 space-y-1">
              {c.points.map((x) => (
                <li key={x} className="flex items-center gap-2 font-mono text-[11.5px] text-ink-3">
                  <span className="size-1 rounded-[1px] bg-ink-3" /> {x}
                </li>
              ))}
            </ul>
          </button>
        ))}
      </div>
      <p className="mt-5 text-[13px] leading-5 text-ink-3">
        Company, DAO and token-project accounts, and accounts from a governance action, open in later releases of this preview.
      </p>
    </>
  );
}

// ---- 2 name ---------------------------------------------------------------------------------------

type StepProps = { draft: Draft; update: (f: (d: Draft) => Draft) => void; p: (k: string) => string | null };

function NameStep({ draft, update, p }: StepProps) {
  const [slugTouched, setSlugTouched] = useState(draft.slug !== slugify(draft.name));
  const end = draft.endDate ? Date.parse(`${draft.endDate}T00:00:00Z`) : null;
  const preset = (months: number | null) =>
    update((d) => {
      if (months === null) return { ...d, endDate: "" };
      const t = new Date();
      t.setUTCMonth(t.getUTCMonth() + months);
      return { ...d, endDate: t.toISOString().slice(0, 10) };
    });
  return (
    <>
      <StepHead title="Name it." line="The name and link everyone sees on its public page." />
      <div className="space-y-6">
        <TextField
          label="Account name"
          value={draft.name}
          autoFocus
          maxLength={60}
          placeholder="Glacier core team"
          onChange={(v) => update((d) => ({ ...d, name: v, slug: slugTouched ? d.slug : slugify(v) }))}
          error={p("name")}
        />
        <TextField
          label="Link"
          value={draft.slug}
          mono
          prefix="/"
          maxLength={32}
          onChange={(v) => {
            setSlugTouched(true);
            update((d) => ({ ...d, slug: v.toLowerCase().replace(/[^a-z0-9-]/g, "") }));
          }}
          error={p("slug")}
          hint="Lowercase letters, digits and dashes. It can't change after the account opens."
        />
        <TextArea
          label="What it's for (one sentence, public)"
          value={draft.purpose}
          rows={2}
          placeholder="Pays the core team's monthly contributors for the 2027 roadmap."
          onChange={(v) => update((d) => ({ ...d, purpose: v.slice(0, 200) }))}
        />
        <div>
          <div className="mb-1.5 text-[13px] text-ink-2">End date</div>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="End date"
              value={!draft.endDate ? "none" : "custom"}
              options={[
                { value: "none", label: "None" },
                { value: "custom", label: "On a date" },
              ]}
              onChange={(v) => preset(v === "none" ? null : 12)}
            />
            {draft.endDate && (
              <input
                type="date"
                value={draft.endDate}
                onChange={(e) => update((d) => ({ ...d, endDate: e.target.value }))}
                className="h-10 rounded-[10px] border border-hairline bg-paper px-3 font-mono text-[13px] text-ink focus:border-blue focus:outline-none"
                aria-label="End date"
              />
            )}
          </div>
          {draft.endDate && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[3, 6, 12].map((m) => (
                <button key={m} onClick={() => preset(m)} className="rounded-md border border-hairline px-2 py-1 text-[12px] text-ink-2 hover:bg-sunken hover:text-ink">
                  {m} months
                </button>
              ))}
            </div>
          )}
          <p className={cn("mt-1.5 text-[12.5px] leading-[18px]", p("endDate") ? "text-refused-text" : "text-ink-3")}>
            {p("endDate") ??
              (end
                ? `Ends ${day(end, { year: true })}, ${duration(end - Date.now())} from now. After it, anyone can send what's left to your return address.`
                : "Runs until the signers close it.")}
          </p>
        </div>
      </div>
    </>
  );
}

// ---- 3 people -------------------------------------------------------------------------------------

function PersonRows({
  list,
  kind,
  update,
  p,
  you,
}: {
  list: { address: string; label: string }[];
  kind: "signers" | "overseers";
  update: StepProps["update"];
  p: StepProps["p"];
  you?: string;
}) {
  const set = (i: number, patch: Partial<{ address: string; label: string }>) =>
    update((d) => ({ ...d, [kind]: d[kind].map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const remove = (i: number) =>
    update((d) => {
      const nextList = d[kind].filter((_, j) => j !== i);
      return kind === "signers"
        ? { ...d, signers: nextList, threshold: Math.min(d.threshold, Math.max(1, nextList.length)) }
        : { ...d, overseers: nextList, overseerThreshold: Math.min(d.overseerThreshold, Math.max(1, nextList.length)) };
    });
  return (
    <ul className="space-y-3">
      {list.map((s, i) => {
        const mine = you && decodeAddress(s.address)?.paymentHash === decodeAddress(you)?.paymentHash;
        return (
          <li key={i} className="rounded-[14px] bg-raised p-4">
            <div className="flex items-start gap-3">
              <span className="mt-8 hidden sm:block">
                <Identicon seed={s.address || String(i)} size={22} you={!!mine} />
              </span>
              <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
                <TextField label={mine ? "Name (you)" : "Name"} value={s.label} maxLength={40} onChange={(v) => set(i, { label: v })} error={p(`${kind}.${i}.label`)} />
                <TextField label="Wallet address" value={s.address} mono placeholder="addr_test1…" onChange={(v) => set(i, { address: v.trim() })} error={p(`${kind}.${i}.address`)} />
              </div>
              <button onClick={() => remove(i)} className="mt-7 grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink" aria-label={`Remove ${s.label || "this person"}`}>
                <Trash2 className="size-4" strokeWidth={1.6} />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function PeopleStep({ draft, update, p, lead }: StepProps & { lead: Props["lead"] }) {
  const n = draft.signers.length;
  return (
    <>
      <StepHead title="Who signs." line="Every payment needs this many of them. Add each by their wallet address." />
      <PersonRows list={draft.signers} kind="signers" update={update} p={p} you={lead.address} />
      {p("signers") && <p className="mt-2 text-[12.5px] text-refused-text">{p("signers")}</p>}
      <Btn variant="quiet" className="mt-3" onClick={() => update((d) => ({ ...d, signers: [...d.signers, { address: "", label: "" }] }))}>
        <Plus className="size-4" /> Add a signer
      </Btn>

      <div className="mt-8">
        <div className="mb-2 text-[13px] text-ink-2">Signatures each payment needs</div>
        <Segmented
          label="Threshold"
          value={draft.threshold}
          options={Array.from({ length: Math.max(1, n) }, (_, i) => ({ value: i + 1, label: `${i + 1} of ${Math.max(1, n)}` }))}
          onChange={(v) => update((d) => ({ ...d, threshold: v }))}
        />
        <p className={cn("mt-1.5 text-[12.5px]", p("threshold") ? "text-refused-text" : "text-ink-3")}>
          {p("threshold") ?? (draft.threshold === 1 && n > 1 ? "Any one signer can pay alone. Most teams pick 2." : `${draft.threshold} of ${Math.max(1, n)} sign every payment.`)}
        </p>
      </div>

      <div className="mt-12 border-t border-hairline pt-8">
        <h2 className="t-title">
          Overseers <span className="text-ink-3">optional</span>
        </h2>
        <p className="mt-1 max-w-[36em] text-[13.5px] leading-5 text-ink-2">
          Someone outside the team, such as an auditor or a community steward. They co-sign payments above a limit you set, approve changes, and can pause the account. They
          can't pay anyone on their own.
        </p>
        <div className="mt-4">
          <PersonRows list={draft.overseers} kind="overseers" update={update} p={p} />
        </div>
        <Btn variant="quiet" className="mt-3" onClick={() => update((d) => ({ ...d, overseers: [...d.overseers, { address: "", label: "" }] }))}>
          <Plus className="size-4" /> Add an overseer
        </Btn>
        {draft.overseers.length > 1 && (
          <div className="mt-6">
            <div className="mb-2 text-[13px] text-ink-2">Overseer signatures needed</div>
            <Segmented
              label="Overseer threshold"
              value={draft.overseerThreshold}
              options={draft.overseers.map((_, i) => ({ value: i + 1, label: `${i + 1} of ${draft.overseers.length}` }))}
              onChange={(v) => update((d) => ({ ...d, overseerThreshold: v }))}
            />
          </div>
        )}
      </div>
    </>
  );
}

// ---- 4 payees -------------------------------------------------------------------------------------

function PayeesStep({ draft, update, p, network }: StepProps & { network: Network }) {
  const [paste, setPaste] = useState<string | null>(null);
  const signerKeys = new Set(draft.signers.map((s) => decodeAddress(s.address)?.paymentHash).filter(Boolean));
  const set = (i: number, patch: Partial<Draft["payees"][number]>) => update((d) => ({ ...d, payees: d.payees.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const addPasted = () => {
    const rows = (paste ?? "")
      .split(/\r?\n/)
      .map((l) => l.split(/[,\t;]/).map((c) => c.trim()))
      .filter((r) => r.some(Boolean));
    const added = rows.map((r) => {
      const addr = r.find((c) => /^addr/.test(c)) ?? "";
      const rest = r.filter((c) => c !== addr);
      const total = rest.find((c) => /^[\d.,_]+$/.test(c)) ?? "";
      const label = rest.find((c) => c !== total) ?? "";
      return { address: addr, label, total };
    });
    update((d) => ({ ...d, payees: [...d.payees.filter((x) => x.address || x.label), ...added] }));
    setPaste(null);
  };
  return (
    <>
      <StepHead title="Who it pays." line="Money can leave only to these addresses. Anyone else is refused by the chain." />
      <ul className="space-y-3">
        {draft.payees.map((s, i) => {
          const alsoSigner = signerKeys.has(decodeAddress(s.address)?.paymentHash);
          return (
            <li key={i} className="rounded-[14px] bg-raised p-4">
              <div className="flex items-start gap-3">
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-[160px_minmax(0,1fr)_130px]">
                  <TextField label="Name" value={s.label} maxLength={40} onChange={(v) => set(i, { label: v })} error={p(`payees.${i}.label`)} />
                  <TextField label="Address" value={s.address} mono placeholder="addr_test1…" onChange={(v) => set(i, { address: v.trim() })} error={p(`payees.${i}.address`)} />
                  <TextField label="Total, all time" value={s.total} mono prefix="₳" inputMode="decimal" placeholder="no limit" onChange={(v) => set(i, { total: v })} error={p(`payees.${i}.total`)} />
                </div>
                <button
                  onClick={() => update((d) => ({ ...d, payees: d.payees.filter((_, j) => j !== i) }))}
                  className="mt-7 grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
                  aria-label={`Remove ${s.label || "this payee"}`}
                >
                  <Trash2 className="size-4" strokeWidth={1.6} />
                </button>
              </div>
              {alsoSigner && <p className="mt-2 text-[12.5px] text-waiting-text">{s.label || "This person"} signs and is paid. Everyone reading the account will see this.</p>}
            </li>
          );
        })}
      </ul>
      {p("payees") && <p className="mt-2 text-[12.5px] text-refused-text">{p("payees")}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Btn variant="quiet" onClick={() => update((d) => ({ ...d, payees: [...d.payees, { address: "", label: "", total: "" }] }))}>
          <Plus className="size-4" /> Add a payee
        </Btn>
        <Btn variant="ghost" onClick={() => setPaste(paste === null ? "" : null)}>
          Paste a list
        </Btn>
      </div>
      {paste !== null && (
        <div className="rise mt-4 rounded-[14px] bg-raised p-4">
          <TextArea label="One per line: name, address, total" value={paste} onChange={setPaste} rows={4} mono placeholder={`Kofi, addr_test1qz…, 12000\nAma, addr_test1qr…`} />
          <div className="mt-3 flex gap-2">
            <Btn onClick={addPasted} disabled={!paste.trim()}>
              Add these
            </Btn>
            <Btn variant="ghost" onClick={() => setPaste(null)}>
              Cancel
            </Btn>
          </div>
        </div>
      )}
      <p className="mt-6 text-[12.5px] leading-[18px] text-ink-3">
        Addresses are checked for {NETWORK[network].label} as you type. A payee added later waits the notice period, in public.
      </p>
    </>
  );
}

// ---- 5 limits -------------------------------------------------------------------------------------

function LimitsStep({ draft, update, p, network }: StepProps & { network: Network }) {
  const stable = NETWORK[network].stable;
  const units = ["lovelace", ...(stable && draft.stable ? [stable.unit] : [])];
  const set = (i: number, patch: Partial<Draft["limits"][number]>) => update((d) => ({ ...d, limits: d.limits.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const free = units.filter((u) => !draft.limits.some((l) => l.unit === u));
  return (
    <>
      <StepHead title="Limits." line="The most that can leave in a period. The chain refuses anything over it, whoever signs." />
      <ul className="space-y-3">
        {draft.limits.map((l, i) => {
          const ticker = money(l.unit, 0).unit;
          return (
            <li key={i} className="rounded-[14px] bg-raised p-4">
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono text-[13px] text-ink">{ticker}</span>
                <button onClick={() => update((d) => ({ ...d, limits: d.limits.filter((_, j) => j !== i) }))} className="grid size-8 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink" aria-label={`Remove the ${ticker} limit`}>
                  <X className="size-4" />
                </button>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextField label="At most" value={l.cap} mono prefix={ticker} inputMode="decimal" placeholder="no cap" onChange={(v) => set(i, { cap: v })} error={p(`limits.${i}.cap`)} />
                <div>
                  <div className="mb-1.5 text-[13px] text-ink-2">Every</div>
                  <Segmented
                    label="Period"
                    value={l.period}
                    options={(["day", "week", "month"] as Period[]).map((x) => ({ value: x, label: PERIOD_WORD[x] }))}
                    onChange={(v) => set(i, { period: v })}
                  />
                </div>
              </div>
              {draft.overseers.length > 0 && (
                <TextField
                  className="mt-4"
                  label="Overseers sign too above"
                  value={l.overseersOver}
                  mono
                  prefix={ticker}
                  inputMode="decimal"
                  placeholder="never"
                  onChange={(v) => set(i, { overseersOver: v })}
                  error={p(`limits.${i}.overseersOver`)}
                  hint={`Counted across the ${PERIOD_WORD[l.period]}: once payments pass this, each needs an overseer's signature as well.`}
                />
              )}
            </li>
          );
        })}
      </ul>
      {free.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {free.map((u) => (
            <Btn key={u} variant="quiet" onClick={() => update((d) => ({ ...d, limits: [...d.limits, { unit: u, period: "month", cap: "", overseersOver: "" }] }))}>
              <Plus className="size-4" /> Limit {money(u, 0).unit}
            </Btn>
          ))}
        </div>
      )}
      {draft.limits.length === 0 && <p className="mt-3 text-[13px] text-ink-3">No limits: signers can pay listed payees any amount the account holds.</p>}

      <div className="mt-12 border-t border-hairline pt-8">
        <h2 className="t-title">Notice before a change</h2>
        <p className="mt-1 max-w-[36em] text-[13.5px] leading-5 text-ink-2">
          New signers, payees or limits are proposed in public and apply only after this wait, so anyone watching can see them coming.
        </p>
        <div className="mt-4">
          <Segmented
            label="Notice period"
            value={NOTICE.find((x) => Math.abs(x.value - draft.noticeDays) < 1e-6)?.value ?? draft.noticeDays}
            options={NOTICE.map((x) => ({ value: x.value, label: x.label }))}
            onChange={(v) => update((d) => ({ ...d, noticeDays: v }))}
          />
        </div>
        {p("noticeDays") && <p className="mt-1.5 text-[12.5px] text-refused-text">{p("noticeDays")}</p>}
      </div>
    </>
  );
}

// ---- 6 rest ---------------------------------------------------------------------------------------

function RestStep({ draft, update, p, network, adaUsd }: StepProps & { network: Network; adaUsd: number | null }) {
  const stable = NETWORK[network].stable;
  const opening = parseAmount(draft.openingAda, 6);
  return (
    <>
      <StepHead title="Where the rest goes." line="And what the account takes in." />
      <div className="space-y-8">
        <TextField
          label="Return address"
          value={draft.returnAddress}
          mono
          onChange={(v) => update((d) => ({ ...d, returnAddress: v.trim() }))}
          error={p("returnAddress")}
          hint="When the account closes, or after its end date, everything left goes here and nowhere else."
        />
        {stable && (
          <label className="flex cursor-pointer items-start gap-3 rounded-[14px] bg-raised p-4">
            <input
              type="checkbox"
              checked={draft.stable}
              onChange={(e) =>
                update((d) => ({
                  ...d,
                  stable: e.target.checked,
                  limits: e.target.checked ? d.limits : d.limits.filter((l) => l.unit === "lovelace"),
                }))
              }
              className="mt-0.5 size-4 accent-[var(--accent)]"
            />
            <span>
              <span className="block text-[14px] text-ink">Also take {stable.ticker}</span>
              <span className="mt-0.5 block text-[13px] leading-5 text-ink-2">
                Dollars beside ada, for pay that shouldn't move with ada's price. Deposits of any other token are refused.
              </span>
            </span>
          </label>
        )}
        <TextField
          label="Opening deposit"
          value={draft.openingAda}
          mono
          prefix="₳"
          inputMode="decimal"
          onChange={(v) => update((d) => ({ ...d, openingAda: v }))}
          error={p("openingAda")}
          hint={`From your wallet into the account as it opens${opening && adaUsd ? ` (${usd("lovelace", opening, adaUsd)})` : ""}. Anyone can add more later from its deposit link.`}
        />
      </div>
    </>
  );
}

// ---- 7 review -------------------------------------------------------------------------------------

/** The account in words (ACC-03): what a stranger reads before anything is signed. */
export function sentences(d: Draft): { text: string; step: Step }[] {
  const out: { text: string; step: Step }[] = [];
  const names = (l: { label: string }[]) => l.map((x) => x.label || "someone").join(", ").replace(/, ([^,]*)$/, " and $1");
  if (d.payees.length) out.push({ text: `Pays only ${d.payees.length === 1 ? "one person" : `these ${d.payees.length} people`}: ${names(d.payees)}.`, step: "payees" });
  else out.push({ text: "Has no payees yet: nothing can leave until the signers add some, after the notice.", step: "payees" });
  for (const l of d.limits) {
    const cap = parseAmount(l.cap, 6);
    if (cap !== null) out.push({ text: `At most ${money(l.unit, cap).text} every ${PERIOD_WORD[l.period]}.`, step: "limits" });
    const over = parseAmount(l.overseersOver, 6);
    if (over !== null && d.overseers.length) out.push({ text: `Past ${money(l.unit, over).text} in a period, the overseers sign too.`, step: "limits" });
  }
  for (const p of d.payees) {
    const t = parseAmount(p.total, 6);
    if (t !== null) out.push({ text: `${p.label || "A payee"} is paid at most ${money("lovelace", t).text} in all.`, step: "payees" });
  }
  out.push({ text: `${d.threshold} of ${d.signers.length} sign every payment: ${names(d.signers)}.`, step: "people" });
  if (d.overseers.length)
    out.push({
      text: `${names(d.overseers)} ${d.overseers.length === 1 ? "oversees" : "oversee"}: co-${d.overseers.length === 1 ? "signs" : "sign"} large payments and can pause the account.`,
      step: "people",
    });
  out.push({ text: `A change to signers, payees or limits waits ${d.noticeDays < 1 ? `${Math.round(d.noticeDays * 1440)} minutes` : duration(d.noticeDays * 86_400_000)}, in public.`, step: "limits" });
  if (d.endDate) {
    const t = Date.parse(`${d.endDate}T00:00:00Z`);
    out.push({ text: `Ends on ${day(t, { year: true })}. After that anyone can send what's left to ${shortAddress(d.returnAddress)}.`, step: "name" });
  } else out.push({ text: `No end date. When it closes, what's left goes to ${shortAddress(d.returnAddress)}.`, step: "rest" });
  out.push({ text: d.stable ? "Takes ada and tUSDM. Any other token is refused." : "Takes ada only. Any other token is refused.", step: "rest" });
  return out;
}

function ReviewStep({
  draft,
  network,
  problems,
  go,
  id,
  adaUsd,
  onBuilt,
  saving,
}: {
  draft: Draft;
  network: Network;
  problems: Record<string, string | undefined>;
  go: (s: Step) => void;
  id: string | null;
  adaUsd: number | null;
  onBuilt: (o: OpeningView) => void;
  saving: boolean;
}) {
  const w = useWallet();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstProblem = Object.entries(problems).find(([, v]) => v);
  const stepOf = (k: string): Step => (k.startsWith("signers") || k.startsWith("overseers") || k === "threshold" || k === "overseerThreshold" ? "people" : k.startsWith("payees") ? "payees" : k.startsWith("limits") || k === "noticeDays" ? "limits" : k === "returnAddress" || k === "openingAda" ? "rest" : "name");

  const build = async () => {
    setError(null);
    if (!w.connected) return w.openConnect("Connect the wallet that pays for the opening. It signs six transactions, one at a time.");
    if (!id) return setError("Saving the draft first… try again in a moment.");
    setBusy(true);
    try {
      const r = await buildOpeningAction(id, await w.payer());
      if (r.ok) onBuilt(r.value);
      else setError(r.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  const low = error && /insufficient|not enough|balance|no utxo|holds nothing|UTxO Balance/i.test(error);

  return (
    <>
      <StepHead title={draft.name || "Your account"} line={`reads like this. Check every line; the chain will hold it to each one.`} />
      <ol className="divide-y divide-hairline rounded-[16px] bg-raised">
        {sentences(draft).map((s, i) => (
          <li key={i} className="flex items-start gap-3 px-5 py-4">
            <span className="mt-[7px] size-[7px] shrink-0 rounded-[2px] bg-ink" />
            <span className="min-w-0 flex-1 text-[15px] leading-[22px] text-ink">{s.text}</span>
            <button onClick={() => go(s.step)} className="shrink-0 text-[12.5px] text-blue hover:underline">
              Edit
            </button>
          </li>
        ))}
      </ol>
      <p className="mt-3 font-mono text-[11.5px] text-ink-3">
        /{draft.slug} · {NETWORK[network].label}
      </p>

      <div className="mt-10 rounded-[22px] bg-sheet p-5 shadow-[var(--shadow-float)] sm:p-6">
        {firstProblem ? (
          <Problem title="Not ready yet" fix={<Btn variant="quiet" onClick={() => go(stepOf(firstProblem[0]))}>Go to {STEP_TITLE[stepOf(firstProblem[0])]}</Btn>}>
            {firstProblem[1]}
          </Problem>
        ) : (
          <>
            <div className="t-title">Open it</div>
            <p className="mt-1 text-[13.5px] leading-5 text-ink-2">
              Next we build the six transactions and show what they cost before you sign anything. Your wallet then confirms them one at a time, about ten minutes in all on{" "}
              {NETWORK[network].label}.
            </p>
            {w.connected && (
              <p className="mt-3 flex items-center gap-2 text-[13px] text-ink-2">
                <Identicon seed={w.connected.address} size={14} you /> Paid from {w.connected.name} · <span className="font-mono text-[12px]">{shortAddress(w.connected.address)}</span>
              </p>
            )}
            {error && (
              <div className="mt-4">
                <Problem
                  title={low ? "Your wallet doesn't hold enough" : "Couldn't build the opening"}
                  fix={
                    low && NETWORK[network].test && network === "preprod" ? (
                      <a href={FAUCETS.ada} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] text-blue hover:underline">
                        Get test ada from the faucet <ExternalLink className="size-3" />
                      </a>
                    ) : null
                  }
                >
                  {low ? `Opening takes about ₳ 160 of ${NETWORK[network].test ? "test " : ""}ada: fees, the scripts' deposits and your opening deposit. ${error}` : error}
                </Problem>
              </div>
            )}
            <Btn className="mt-5" full busy={busy} disabled={saving} onClick={build}>
              {w.connected ? (busy ? "Building…" : "See the cost") : "Connect a wallet"}
            </Btn>
            {adaUsd !== null && <p className="mt-2 text-center text-[12px] text-ink-3">Nothing is signed or sent at this step.</p>}
          </>
        )}
      </div>
    </>
  );
}

// ---- 8 the opening ---------------------------------------------------------------------------------

function Opening({ network, opening, setOpening, adaUsd, onEdit }: { network: Network; opening: OpeningView; setOpening: (o: OpeningView) => void; adaUsd: number | null; onEdit: () => void }) {
  const w = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [copied, setCopied] = useState(false);
  const steps = opening.steps;
  const next = steps.find((s) => !s.landedAt);
  const nextIndex = next ? steps.indexOf(next) : steps.length;
  const waiting = next?.sentAt && !next.landedAt;
  const canSign = next && !next.sentAt && (nextIndex === 0 || !!steps[nextIndex - 1]!.landedAt);
  const done = opening.state === "done";
  const lapsed = opening.state === "lapsed";
  const sentAny = steps.some((s) => s.sentAt);
  const landedCount = steps.filter((s) => s.landedAt).length;
  const leadKey = opening.leadAddress ? decodeAddress(opening.leadAddress)?.paymentHash : null;
  const rightWallet = !w.connected || !leadKey || w.connected.keyHash === leadKey;

  // Follow the chain while a step is on its way.
  useEffect(() => {
    if (done || lapsed) return;
    const every = network === "devnet" ? 2_000 : 6_000;
    const t = setInterval(async () => {
      const r = await openingAction(opening.id);
      if (r.ok) setOpening(r.value);
    }, every);
    return () => clearInterval(t);
  }, [done, lapsed, network, opening.id, setOpening]);

  const sign = useCallback(async () => {
    if (!next) return;
    setError(null);
    if (!w.connected) return w.openConnect("Connect the wallet that started this opening.");
    setBusy(next.name);
    // A wallet may not have seen the step before land yet: give it a few tries before giving up.
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const witnesses = await w.signTx(next.tx);
        const r = await signOpeningStepAction(opening.id, next.name, witnesses);
        if (r.ok) {
          setOpening(r.value);
          setBusy(null);
          return;
        }
        setError(r.error);
        setAuto(false);
        break;
      } catch (e) {
        if (isRefusal(e)) {
          setError(`${w.connected.name} didn't sign. Nothing was sent; sign when you're ready.`);
          setAuto(false);
          break;
        }
        if (attempt === 3) {
          setError(e instanceof Error ? e.message : String(e));
          setAuto(false);
        } else await new Promise((r) => setTimeout(r, 4_000));
      }
    }
    setBusy(null);
  }, [next, opening.id, setOpening, w]);

  // Keep going on its own once the person has started, each step as soon as the one before lands.
  useEffect(() => {
    if (auto && canSign && !busy && rightWallet) void sign();
  }, [auto, canSign, busy, sign, rightWallet]);

  const cost = opening.cost;
  const origin = useOrigin();
  const url = origin ? `${origin}/${network}/${opening.slug}` : "";

  if (done) {
    return (
      <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-28 pt-12 sm:px-8 md:pt-20">
        <h1 className="t-display-md text-balance">
          {opening.draft.name} is open. <span className="text-ink-2">Every rule you read is now kept by the chain.</span>
        </h1>
        <div className="mt-10 rounded-[22px] bg-sheet p-5 shadow-[var(--shadow-float)] sm:p-6">
          <div className="text-[13px] text-ink-2">Public link</div>
          <div className="mt-1.5 flex items-center gap-2 rounded-[10px] bg-sunken px-3 py-2.5">
            <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink">{url}</span>
            <button
              onClick={async () => {
                await navigator.clipboard.writeText(url);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="grid size-8 place-items-center rounded-md text-ink-2 hover:bg-hairline"
              aria-label="Copy link"
            >
              {copied ? <Check className="size-4 text-kept-text" /> : <Copy className="size-4" />}
            </button>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href={`/${network}/${opening.slug}`} className="inline-flex h-10 items-center rounded-[10px] bg-ink px-4 text-[14px] text-on-primary hover:opacity-85">
              Go to the account
            </Link>
            <Link href={`/${network}/${opening.slug}/deposit`} className="inline-flex h-10 items-center rounded-[10px] border border-hairline bg-raised px-4 text-[14px] text-ink hover:bg-sheet">
              Add money
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-28 pt-8 sm:px-8 md:pt-12">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-16">
        <section>
          <h1 className="t-display-sm text-balance">
            Opening {opening.draft.name}.{" "}
            <span className="text-ink-2">
              {lapsed
                ? "The signing window closed before every step was sent."
                : sentAny
                  ? `Step ${Math.min(nextIndex + 1, steps.length)} of ${steps.length}. You can close this tab; it carries on from here.`
                  : `${steps.length} transactions, signed one at a time.`}
            </span>
          </h1>
          <ol className="mt-8 space-y-2">
            {steps.map((s, i) => {
              const words = OPENING_STEP[s.name] ?? { title: s.name, line: "" };
              const state = s.landedAt ? "done" : s.sentAt ? "sent" : i === nextIndex ? (busy === s.name ? "signing" : "next") : "later";
              return (
                <li key={s.name} className={cn("flex items-start gap-4 rounded-[14px] p-4", state === "next" || state === "signing" || state === "sent" ? "bg-sheet shadow-[var(--shadow-float)]" : "bg-raised")}>
                  <span
                    className={cn(
                      "mt-0.5 grid size-6 shrink-0 place-items-center rounded-[6px] font-mono text-[11px]",
                      state === "done" ? "bg-ink text-on-primary" : state === "later" ? "bg-dot-empty text-ink-3" : "border border-ink text-ink",
                    )}
                  >
                    {state === "done" ? <Check className="size-3.5" strokeWidth={2.5} /> : i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="text-[14.5px] text-ink">{words.title}</span>
                      <span className="font-mono text-[11.5px] text-ink-3">fee {money("lovelace", s.fee).text}</span>
                    </div>
                    <p className="mt-0.5 text-[13px] leading-5 text-ink-2">{words.line}</p>
                    <p className={cn("mt-1.5 text-[12.5px]", state === "done" ? "text-kept-text" : state === "later" ? "text-ink-3" : "text-blue")}>
                      {state === "done" && (
                        <>
                          On chain
                          {explorerTx(network, s.txHash) && (
                            <a href={explorerTx(network, s.txHash)!} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-ink-3 hover:text-ink">
                              view <ExternalLink className="size-3" />
                            </a>
                          )}
                        </>
                      )}
                      {state === "sent" && "Sent. Waiting for the network…"}
                      {state === "signing" && `Confirm in ${w.connected?.name ?? "your wallet"}…`}
                      {state === "next" && (canSign ? "Ready to sign" : "Waits for the step before")}
                      {state === "later" && "Later"}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-[22px] bg-sheet p-5 shadow-[var(--shadow-float)] sm:p-6">
            {cost && (
              <dl className="space-y-2 text-[13.5px]">
                <CostRow label="Network fees" value={cost.fees} adaUsd={adaUsd} />
                <CostRow label="Held with the account's records" value={cost.held} adaUsd={adaUsd} hint="Ledger deposits that stay with the scripts and records." />
                {BigInt(cost.deposits) > 0n && <CostRow label="Stake deposits" value={cost.deposits} adaUsd={adaUsd} />}
                <CostRow label="Your opening deposit" value={cost.opening} adaUsd={adaUsd} hint="Lands in the account's wallet." />
                <div className="border-t border-hairline pt-2">
                  <CostRow label="From your wallet in all" value={cost.total} adaUsd={adaUsd} strong />
                </div>
              </dl>
            )}
            {!rightWallet && (
              <div className="mt-4">
                <Problem title="Another wallet started this opening" tone="waiting">
                  Connect {shortAddress(opening.leadAddress ?? "")}: these transactions spend its ada and only it can sign them.
                </Problem>
              </div>
            )}
            {error && (
              <div className="mt-4">
                <Problem title={`Step ${nextIndex + 1} wasn't sent`}>{error} Nothing after it was sent.</Problem>
              </div>
            )}
            {lapsed ? (
              <div className="mt-5">
                {landedCount > 0 && (
                  <p className="mb-4 text-[13px] leading-5 text-ink-2">
                    {landedCount} of {steps.length} steps landed before the window closed and stay on chain. The rest is built again on the same seeds, so this is still the same
                    account; your wallet signs only what&apos;s left.
                  </p>
                )}
                <Btn
                  full
                  busy={busy === "build"}
                  onClick={async () => {
                    setError(null);
                    if (!w.connected) return w.openConnect("Connect the wallet that started this opening.");
                    setBusy("build");
                    const r = await buildOpeningAction(opening.id, await w.payer());
                    setBusy(null);
                    if (r.ok) setOpening(r.value);
                    else setError(r.error);
                  }}
                >
                  {landedCount > 0 ? `Build the last ${steps.length - landedCount} again` : "Build them again"}
                </Btn>
              </div>
            ) : (
              <>
                <Btn
                  className="mt-5"
                  full
                  busy={!!busy || !!waiting}
                  disabled={!canSign || !rightWallet}
                  onClick={() => {
                    setAuto(true);
                    void sign();
                  }}
                >
                  {busy
                    ? `Confirm in ${w.connected?.name ?? "your wallet"}`
                    : waiting
                      ? "Waiting for the network…"
                      : !w.connected
                        ? "Connect your wallet"
                        : sentAny
                          ? `Sign step ${nextIndex + 1} of ${steps.length}`
                          : `Sign and open (${steps.length} steps)`}
                </Btn>
                <p className="mt-2 text-center text-[12px] leading-[17px] text-ink-3">
                  {auto ? "Each next step asks your wallet as soon as the one before lands." : "Your wallet asks once per step."}
                  {opening.validUntil ? ` Signable until ${day(opening.validUntil)}, ${new Date(opening.validUntil).toISOString().slice(11, 16)} UTC.` : ""}
                </p>
              </>
            )}
            {!sentAny && !busy && (
              <div className="mt-4 flex justify-center gap-4 text-[12.5px]">
                <button className="text-ink-2 hover:text-ink" onClick={onEdit}>
                  Edit the draft
                </button>
                <DeleteDraft id={opening.id} network={network} />
              </div>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}

function CostRow({ label, value, adaUsd, hint, strong }: { label: string; value: string; adaUsd: number | null; hint?: string; strong?: boolean }) {
  const m = money("lovelace", value);
  const u = usd("lovelace", value, adaUsd);
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className={cn("min-w-0", strong ? "text-ink" : "text-ink-2")} title={hint}>
        {label}
      </dt>
      <dd className="text-right">
        <span className={cn("font-mono tabular-nums", strong ? "text-[15px] text-ink" : "text-[13px] text-ink")}>
          <span className="text-ink-3">₳</span> {m.value}
        </span>
        {u && <span className="ml-1.5 font-mono text-[11.5px] text-ink-3">{u}</span>}
      </dd>
    </div>
  );
}


/** Deleting a draft takes a second click, in place: nothing was sent, so nothing on chain is lost. */
function DeleteDraft({ id, network }: { id: string; network: Network }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking)
    return (
      <button className="text-ink-2 hover:text-ink" onClick={() => setAsking(true)}>
        Delete draft
      </button>
    );
  return (
    <span className="flex items-center gap-3 text-ink-2" role="group" aria-label="Delete this draft?">
      Delete it? Nothing was sent.
      <button className="text-ink-2 hover:text-ink" onClick={() => setAsking(false)} disabled={busy}>
        Keep
      </button>
      <button
        className="text-ink hover:underline disabled:opacity-50"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await abandonOpeningAction(id);
          window.location.href = `/${network}/home`;
        }}
      >
        {busy ? "Deleting…" : "Delete"}
      </button>
    </span>
  );
}
