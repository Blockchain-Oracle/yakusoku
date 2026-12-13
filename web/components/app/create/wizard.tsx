"use client";

// The create wizard (ACC-01, ACC-03, ACC-04, PPL-01, PPL-02, ACC-06, ACC-22): one job per step,
// saved as a draft as you type, read back in words before anything is signed, then opened in six
// transactions signed one at a time, each after the one before is on chain. Closing the tab and
// coming back carries on from the first step not on chain.

import { Art } from "../art";
import { PeopleImport } from "./people-import";
import { Start, kindOf, newDraft, sameAsPreset, selected, type StartChoice } from "./start";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Copy, ExternalLink, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { practiceSignerAction } from "@/lib/actions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  abandonOpeningAction,
  buildOpeningAction,
  devnetTopUpAction,
  linkFreeAction,
  openingAction,
  payerLovelaceAction,
  restartOpeningAction,
  saveDraftAction,
  signOpeningStepAction,
  type OpeningView,
} from "@/lib/actions";
import { CopyButton } from "@/components/app/copy-text";
import { decodeAddress, shortAddress } from "@/lib/address";
import { draftProblems, hasProblems, OPENING_ESTIMATE, PERIOD_WORD, slugify, STEP_TITLE, STEPS, type Draft, type Period, type Step } from "@/lib/draft";
import { day, duration, money, parseAmount, usd, possessive } from "@/lib/format";
import { explorerTx, NETWORK, type Network } from "@/lib/networks";
import { TestFunds } from "@/components/app/test-funds";
import { RetryNote } from "@/components/app/refusal";
import { cn } from "@/lib/utils";
import { isRefusal } from "@/lib/wallet/cip30";
import { Identicon, Tick } from "@/components/yk/bits";
import { Btn, Problem, Segmented, TextArea, TextField, Why } from "../form";
import { useWallet } from "../wallet";
import { useOrigin } from "@/lib/use-origin";
import { ProjectMark } from "@/components/app/shell";
import { ACCOUNT_COLOURS } from "@/lib/look/palette";
import { Select } from "@/components/app/select";

const OPENING_STEP: Record<string, { title: string; line: string }> = {
  seeds: { title: "Prepare", line: "Sets aside four small amounts in your wallet. They make this account's code its own." },
  refs: { title: "Put the account's code on chain", line: "Stored once, so every later transaction stays small and cheap." },
  control: { title: "Create the control record", line: "The key every rule checks." },
  records: { title: "Write who signs and the terms", line: "Both live on chain; a change to either waits the notice period." },
  store: { title: "Store the spending rules", line: "The checks every payment and deposit runs." },
  wallet: { title: "Open the account", line: "Your opening deposit goes in and every rule switches on." },
  abstain: { title: "Set the vote", line: "The account's stake abstains, as a treasury-funded account must." },
};

const COUNT_WORD: Record<number, string> = { 6: "Six", 7: "Seven" };

const NOTICE: { value: number; label: string; devOnly?: boolean }[] = [
  { value: 10 / 1440, label: "10 min", devOnly: false },
  { value: 1, label: "1 day" },
  { value: 2, label: "2 days" },
  { value: 7, label: "7 days" },
  { value: 14, label: "14 days" },
];

type Props = {
  proposal?: import("@/lib/server/cardano-actions").CardanoRow;
  contacts: Draft["signers"];
  network: Network;
  lead: { address: string; label: string };
  initial: OpeningView | null;
  adaUsd: number | null;
};

/** "≈ $2,100" for an amount of ada being typed, or nothing when there's no price or no number yet. */
const approxUsd = (whole: string, adaUsd: number | null) => {
  const q = parseAmount(whole, 6);
  return q !== null && q > 0n ? (usd("lovelace", q, adaUsd) ?? undefined) : undefined;
};

/** An address's identicon once it's a real address; an empty frame until then. */
function AddressMark({ address, you }: { address: string; you?: boolean }) {
  return decodeAddress(address) ? (
    <Identicon seed={address} size={22} you={you} />
  ) : (
    <span className="block size-[30px] rounded-[5px] border border-dashed border-ink-faint" aria-hidden />
  );
}

/** The name the draft gives an address (a signer, overseer or payee), matched by its wallet key. */
const whoIs = (d: Draft, address: string): string | null => {
  const key = decodeAddress(address)?.paymentHash;
  if (!key) return null;
  const hit = [...d.signers, ...d.overseers, ...d.payees].find((x) => x.label && decodeAddress(x.address)?.paymentHash === key);
  return hit?.label ?? null;
};

/** Where a resumed draft opens: its first step with something to fix, else the review. */
const resumeAt = (d: Draft, network: Network): Step =>
  STEPS.find((s) => s !== "start" && s !== "review" && hasProblems(draftProblems(d, network, s))) ?? "review";

export function CreateWizard({ network, lead, contacts, initial, adaUsd, proposal }: Props) {
  const search = useSearchParams();
  const start=search.get("start");
  function fresh(){
    const key:StartChoice=proposal?.kind==="Treasury withdrawal"?"treasury":start==="solo"?"token":
      start && ["token","treasury","company","community","blank"].includes(start) ? start as StartChoice : "team";
    const base=newDraft(key,network,lead);
    if(!proposal)return base;
    const name=proposal.title.slice(0,60).trim();
    return {...base,name,slug:slugify(name).replace(/-+$/,""),purpose:proposal.title.slice(0,160),proposal:proposal.id};
  }
  const [id, setId] = useState<string | null>(initial?.id ?? null);
  const [draft, setDraft] = useState<Draft>(initial?.draft ?? fresh());
  const [step, setStep] = useState<Step>(initial ? resumeAt(initial.draft, network) : "start");
  const [shown, setShown] = useState<Set<Step>>(new Set());
  // Steps opened on purpose (Change, or the progress bar): Continue no longer skips them.
  const [opened, setOpened] = useState<Set<Step>>(new Set());
  const [saved, setSaved] = useState<"saved" | "saving" | "error" | null>(initial ? "saved" : null);
  const [opening, setOpening] = useState<OpeningView | null>(initial && initial.state !== "draft" ? initial : null);
  const dirty = useRef(false);
  const generation = useRef(0),
    revision = useRef(0),
    draftId = useRef(id);

  // The page re-renders on every block (live refresh) and keeps this state. A real navigation, to a
  // fresh wizard or to another draft, starts over from what the server sent.
  const asked = search.get("d");
  useEffect(() => {
    if (asked === draftId.current) return;
    generation.current++;
    setShown(new Set());
    setOpened(new Set());
    draftId.current = asked;
    if (!asked) {
      setId(null);
      setDraft(fresh());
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

  // The link is checked against the network's accounts as it's typed.
  const [takenSlug, setTakenSlug] = useState<string | null>(null);
  // A taken link comes with the first free one beside it, one click away.
  const [freeSlug, setFreeSlug] = useState<{ for: string; slug: string } | null>(null);
  useEffect(() => {
    const slug = draft.slug;
    if (!slug || slug.length < 3) return;
    const t = setTimeout(async () => {
      const r = await linkFreeAction(network, slug, id);
      if (r.ok) setTakenSlug((was) => (r.value ? (was === slug ? null : was) : slug));
      if (r.ok && !r.value) {
        const base = slug.slice(0, 27).replace(/-+$/, "");
        const tries = [`${base}-2`, `${base}-3`, `${base}-${new Date().getUTCFullYear()}`];
        const answers = await Promise.all(tries.map((c) => linkFreeAction(network, c, id)));
        const i = answers.findIndex((q) => q.ok && q.value);
        if (i >= 0) setFreeSlug({ for: slug, slug: tries[i]! });
      }
    }, 400);
    return () => clearTimeout(t);
  }, [draft.slug, network, id]);
  const withTaken = useCallback(
    (x: Record<string, string | undefined>, s?: Step) =>
      takenSlug && takenSlug === draft.slug && (!s || s === "name") && !x.slug
        ? { ...x, slug: `"${takenSlug}" is taken on ${NETWORK[network].label}. Pick another link.` }
        : x,
    [takenSlug, draft.slug, network],
  );
  const problems = useMemo(
    () => withTaken(draftProblems(draft, network, step === "review" ? undefined : step), step === "review" ? undefined : step),
    [draft, network, step, withTaken],
  );
  const all = useMemo(() => withTaken(draftProblems(draft, network)), [draft, network, withTaken]);
  const show = shown.has(step) || step === "review";
  const p = (k: string) => (show || (k === "slug" && takenSlug === draft.slug) ? (problems[k] ?? null) : null);

  // Each kind decides only what it needs up front (W04): its other steps keep the preset, are skipped
  // by Continue and read "Using the default" until changed. Review still shows every setting.
  const choice = selected(draft);
  const kind = kindOf(choice);
  const preset = useMemo(() => newDraft(choice, network, { address: lead.address, label: lead.label }), [choice, network, lead.address, lead.label]);
  const usingDefault = (s: Step) =>
    kind.defaults.includes(s) && sameAsPreset(draft, preset, s) && !hasProblems(draftProblems(draft, network, s));
  const skipped = (s: Step) => usingDefault(s) && !opened.has(s);

  // Only one write per draft at a time. A late response must never move the
  // editor back a step or mark a newer edit as saved.
  const update = useCallback((f: (d: Draft) => Draft) => {
    revision.current++;
    dirty.current = true;
    setSaved("saving");
    setDraft((d) => f(d));
  }, []);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    if (!dirty.current || opening) return;
    const edit = revision.current,
      page = generation.current;
    const current = () => page === generation.current;
    const timer = setTimeout(() => {
      writes.current = writes.current.then(async () => {
        if (!current() || edit !== revision.current) return;
        try {
          const r = await saveDraftAction(network, draftId.current, draft);
          if (!current()) return;
          if (!r.ok) throw Error(r.error);
          if (!draftId.current) {
            draftId.current = r.value;
            setId(r.value);
            if (location.pathname === "/" + network + "/new") window.history.replaceState(null, "", "?d=" + r.value);
          }
          if (edit === revision.current) {
            dirty.current = false;
            setSaved("saved");
          }
        } catch {
          if (current() && edit === revision.current) setSaved("error");
        }
      });
    }, 450);
    return () => clearTimeout(timer);
  }, [draft, network, opening]);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  const index = STEPS.indexOf(step);
  const ahead = (from: number) => {
    let j = from + 1;
    while (j < STEPS.length - 1 && skipped(STEPS[j]!)) j++;
    return j;
  };
  const behind = (from: number) => {
    let j = from - 1;
    while (j > 0 && skipped(STEPS[j]!)) j--;
    return j;
  };
  const go = (s: Step) => {
    if (kind.defaults.includes(s)) setOpened((x) => (x.has(s) ? x : new Set(x).add(s)));
    setStep(s);
    window.scrollTo({ top: 0, behavior: "instant" });
    requestAnimationFrame(() => document.getElementById("step-title")?.focus({ preventScroll: true }));
  };
  const next = () => {
    if (hasProblems(problems)) {
      setShown((x) => new Set(x).add(step));
      requestAnimationFrame(() => {
        const first = document.querySelector<HTMLElement>('section [aria-invalid="true"], section [data-problem]');
        first?.scrollIntoView({ block: "center", behavior: "smooth" });
        first?.focus?.({ preventScroll: true });
      });
      return;
    }
    go(STEPS[ahead(index)]!);
  };
  // The steps Continue will pass over from here, each shown with its default and a way to change it.
  const passing = step === "start" || step === "review" ? [] : STEPS.slice(index + 1, ahead(index));

  // Reaching Review is a decision to open: a draft nobody edited (a proposal's name) is saved then.
  useEffect(() => {
    if (step === "review" && !draftId.current && !dirty.current && !opening) update((d) => ({ ...d }));
  }, [step, opening, update]);

  // The form sits on solid paper: the grain keeps to a band under the header while drafting.

  if (opening && opening.state !== "draft") {
    return <Opening network={network} opening={opening} setOpening={setOpening} adaUsd={adaUsd} onEdit={() => setOpening(null)} />;
  }

  const current = step === "start";
  function choose(key: StartChoice) {
    if (choice === key) return;
    const base = newDraft(key, network, lead);
    if (!id && !dirty.current && !draft.name) setDraft(base);
    else update((d) => ({ ...d, template: base.template, treasuryFunded: base.treasuryFunded, tokenProject: base.tokenProject }));
  }
  const art = { start: "safe", name: "safe", people: "vote", payees: "payroll", limits: "wallet", rest: "coin0", review: "proof" }[step];
  return (
    <main className={cn("desk desk-start create-desk", !current && "authoring")}>
      <div className="desk-row">
        <Link href={"/" + network + "/home"} className="back-link">
          <ArrowLeft size={16} />
          Your projects
        </Link>
        <div className="flex items-center gap-3 text-xs text-ink-2" aria-live="polite">
          {saved === "error" ? (
            <button onClick={() => update((d) => ({ ...d }))}>Save failed · Retry</button>
          ) : saved === "saving" ? (
            "Saving…"
          ) : saved === "saved" ? (
            "Draft saved"
          ) : (
            ""
          )}
          <span className="network-tag">{NETWORK[network].label}</span>
        </div>
      </div>
      {draft.proposal && <div className="panel stack">
        <div className="desk-row"><div><small>Related Cardano proposal{proposal ? " · "+proposal.state : ""}</small>
          <h2>{proposal?.title??"View proposal"}</h2></div>
          <Link className="back-link" href={"/"+network+"/explore/governance/"+draft.proposal}>Open proposal ↗</Link>
        </div>
        <small>This link gives context. Starting a project does not move or redirect Cardano treasury funds.</small>
        {!opening && <button className="back-link" type="button" onClick={()=>update(d=>({...d,proposal:undefined}))}>Remove link</button>}
      </div>}
      {current ? (
        <Start
          network={network}
          value={choice}
          choose={choose}
          existing={!!draft.name}
          onContinue={next}
        />
      ) : (
        <>
          <nav className="create-progress" aria-label="Project setup">
            {STEPS.map((key, i) => {
              const byDefault = key !== step && usingDefault(key);
              const ready = (i < index || byDefault) && !hasProblems(draftProblems(draft, network, key));
              return (
                <button
                  key={key}
                  aria-label={STEP_TITLE[key] + (byDefault ? ", using the default" : "")}
                  aria-current={key === step ? "step" : undefined}
                  data-default={byDefault || undefined}
                  onClick={() => go(key)}
                >
                  <i>{ready ? <Check size={14} /> : i + 1}</i>
                  <span>
                    {STEP_TITLE[key]}
                    {byDefault && <small>Default</small>}
                  </span>
                </button>
              );
            })}
          </nav>
          <section className="panel editor-card" aria-labelledby="step-title">
            <div className="open-hero">
              <div>
                <span className="network-tag">
                  Step {index + 1} of {STEPS.length} · {draft.name || "New project"}
                </span>
                <h1 id="step-title" tabIndex={-1}>
                  {STEP_TITLE[step]}
                </h1>
              </div>
              <Art name={art} />
            </div>
            <div className="editor-content">
              {step === "name" && (
                <NameStep
                  draft={draft}
                  update={update}
                  p={p}
                  network={network}
                  free={takenSlug === draft.slug && freeSlug?.for === draft.slug ? freeSlug.slug : null}
                  you={kind.defaults.includes("people") && !opened.has("people") ? lead.address : null}
                />
              )}
              {step === "people" && <PeopleStep network={network} contacts={contacts} draft={draft} update={update} p={p} lead={lead} />}
              {step === "payees" && (
                <PayeesStep contacts={contacts} draft={draft} update={update} p={p} network={network} adaUsd={adaUsd} />
              )}
              {step === "limits" && <LimitsStep draft={draft} update={update} p={p} network={network} adaUsd={adaUsd} />}
              {step === "rest" && <RestStep draft={draft} update={update} p={p} network={network} adaUsd={adaUsd} you={lead.address} />}
              {step === "review" && (
                <ReviewStep
                  draft={draft}
                  network={network}
                  problems={all}
                  go={go}
                  id={id}
                  adaUsd={adaUsd}
                  onBuilt={(o) => setOpening(o)}
                  saving={saved === "error" || saved === "saving" || dirty.current}
                  usingDefault={usingDefault}
                />
              )}

              {passing.length > 0 && (
                <div className="kind-defaults" role="group" aria-label="Steps using the default">
                  <p>
                    {passing.length === 1 ? "The next step uses" : "The next steps use"} the {kind.label} default. Continue skips{" "}
                    {passing.length === 1 ? "it" : "them"}; Review still shows every setting.
                  </p>
                  <ul>
                    {passing.map((s) => (
                      <li key={s}>
                        <Check size={15} aria-hidden />
                        <span>
                          <b>{STEP_TITLE[s]}</b> · Using the default ·{" "}
                          <button type="button" onClick={() => go(s)}>
                            Change<span className="sr-only"> {STEP_TITLE[s].toLowerCase()}</span>
                          </button>
                          <small>
                            {sentences(draft, network, adaUsd)
                              .filter((x) => x.step === s)
                              .map((x) => x.text)
                              .join(" ")}
                          </small>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {step !== "review" && (
                <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-5">
                  {index > 0 ? (
                    <Btn variant="quiet" onClick={() => go(STEPS[behind(index)]!)}>
                      Back
                    </Btn>
                  ) : (
                    <span />
                  )}
                  <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
                    {shown.has(step) && hasProblems(problems) && (
                      <span className="text-[13px] text-refused-text" role="status">
                        Fix what&apos;s marked to go on.
                      </span>
                    )}
                    <Btn onClick={next}>
                      {STEPS[ahead(index)] === "review" ? "Review" : "Continue"} <ChevronRight size={16} />
                    </Btn>
                  </div>
                </div>
              )}
            </div>
          </section>
          {step !== "review" && id && (
            <div className="mt-5">
              <DeleteDraft id={id} network={network} />
            </div>
          )}
        </>
      )}
    </main>
  );
}

function StepHead({ line }: { title: string; line: string }) {
  return <p className="editor-note">{line}</p>;
}

type StepProps = { draft: Draft; update: (f: (d: Draft) => Draft) => void; p: (k: string) => string | null };

function NameStep({ draft, update, p, network, free, you }: StepProps & { network: Network; free: string | null; you: string | null }) {
  const origin = useOrigin();
  // A kind that skips Approvals asks your signer name here, once, if you haven't one yet.
  const mine = you ? draft.signers.findIndex((x) => x.address === you) : -1;
  const [askName] = useState(() => mine >= 0 && !draft.signers[mine]!.label.trim());
  const host = origin.replace(/^https?:\/\//, "");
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
      <StepHead title="Name it." line="Choose the name, public link and look of your project." />
      <div className="space-y-6">
        <TextField
          label="Project name"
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
          hint={
            <>
              People open it at{" "}
              <span className="font-mono text-[12px] text-ink-2 [overflow-wrap:anywhere]">
                {host}/{network}/{draft.slug || "your-link"}
              </span>
              . Lowercase letters, digits and dashes; it can&apos;t change once the project opens.
            </>
          }
        />
        {free && (
          <button
            type="button"
            onClick={() => {
              setSlugTouched(true);
              update((d) => ({ ...d, slug: free }));
            }}
            className="-mt-4 inline-flex h-8 items-center rounded-md border border-hairline bg-raised px-3 text-[13px] text-ink hover:bg-sheet"
          >
            Use <span className="mx-1 font-mono text-[12.5px]">/{free}</span> instead: it&apos;s free
          </button>
        )}
        <TextArea
          label="What it's for (one sentence, public)"
          value={draft.purpose}
          rows={2}
          placeholder="Pays the core team's monthly contributors for the 2027 roadmap."
          onChange={(v) => update((d) => ({ ...d, purpose: v.slice(0, 200) }))}
        />
        {askName && mine >= 0 && (
          <TextField
            label="Your name, as the signer"
            value={draft.signers[mine]?.label ?? ""}
            maxLength={40}
            placeholder="Ama"
            onChange={(v) => update((d) => ({ ...d, signers: d.signers.map((x, j) => (j === mine ? { ...x, label: v } : x)) }))}
            hint="Shown beside your wallet wherever the project lists who signs."
          />
        )}
        <div>
          <div id="colour-label" className="mb-1.5 text-[13px] text-ink-2">
            Colour
          </div>
          <div role="radiogroup" aria-labelledby="colour-label" className="flex flex-wrap items-center gap-2">
            {ACCOUNT_COLOURS.map((c) => {
              const on = (draft.color ?? "cobalt") === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={c.name}
                  title={c.name}
                  onClick={() => update((d) => ({ ...d, color: c.id === "cobalt" ? undefined : c.id }))}
                  className={cn(
                    "grid size-10 place-items-center rounded-[10px] border transition-colors",
                    on ? "border-ink" : "border-hairline hover:border-ink-3",
                  )}
                >
                  <ProjectMark name={draft.name || "A"} color={c.id} size={26} />
                </button>
              );
            })}
            <span className="ml-1 text-[12.5px] text-ink-3">
              {ACCOUNT_COLOURS.find((c) => c.id === (draft.color ?? "cobalt"))?.name}: project mark.
            </span>
          </div>
        </div>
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
                <button
                  key={m}
                  onClick={() => preset(m)}
                  className="rounded-md border border-hairline px-2 py-1 text-[12px] text-ink-2 hover:bg-sunken hover:text-ink"
                >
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
        : {
            ...d,
            overseers: nextList,
            overseerThreshold: Math.min(d.overseerThreshold, Math.max(1, nextList.length)),
            limits: nextList.length ? d.limits : d.limits.map((l) => ({ ...l, overseersOver: "" })),
          };
    });
  return (
    <ul className="space-y-3">
      {list.map((s, i) => {
        const mine = you && s.address === you;
        return (
          <li key={i} className="rounded-[14px] bg-raised p-4">
            <div className="flex items-start gap-3">
              <span className="mt-[30px] hidden shrink-0 sm:block">
                <AddressMark address={s.address} you={!!mine} />
              </span>
              <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
                <TextField
                  label={mine ? "Name (you)" : "Name"}
                  value={s.label}
                  maxLength={40}
                  onChange={(v) => set(i, { label: v })}
                  error={p(`${kind}.${i}.label`)}
                />
                {mine ? (
                  <div>
                    <div className="mb-1.5 text-[13px] text-ink-2">Wallet address</div>
                    <div className="flex h-10 items-center gap-2 rounded-[10px] bg-sunken pl-3 pr-1">
                      <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink" title={s.address}>
                        {shortAddress(s.address)}
                      </span>
                      <CopyButton text={s.address} what="your address" />
                    </div>
                  </div>
                ) : (
                  <TextField
                    label="Wallet address"
                    value={s.address}
                    mono
                    placeholder="addr_test1…"
                    onChange={(v) => set(i, { address: v.trim() })}
                    error={p(`${kind}.${i}.address`)}
                  />
                )}
              </div>
              <button
                onClick={() => remove(i)}
                className="mt-7 grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
                aria-label={`Remove ${s.label || "this person"}`}
              >
                <Trash2 className="size-4" strokeWidth={1.6} />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function PeopleStep({ draft, update, p, lead, network, contacts }: StepProps & Pick<Props, "lead" | "network" | "contacts">) {
  const n = draft.signers.length;
  const [practice,setPractice]=useState("");
  async function addPractice(){
    setPractice("Preparing the second key…")
    const r=await practiceSignerAction()
    if(!r.ok){setPractice(r.error);return}
    update(d=>{
      const signers=d.signers.filter(x=>x.address!==r.value)
      const who={address:r.value,label:"Practice signer · server key"}
      const empty=signers.findIndex(s=>!s.address.trim()&&!s.label.trim())
      if(empty<0)signers.splice(1,0,who)
      else signers[empty]=who
      return {...d,signers,threshold:Math.max(2,d.threshold)}
    })
    setPractice("Practice signer added. Check the threshold below.")
  }
  return (
    <>
      <StepHead
        title={draft.template === "company" ? "Who approves." : draft.template === "community" ? "Who stewards it." : "Who signs."}
        line={
          draft.template === "company"
            ? "Choose who approves spending and how many approvals a payment needs. Card holders can join after opening."
            : draft.template === "community"
              ? "The stewards run the account until its holders' vote takes over; after that they carry out only what passed."
              : "Your wallet can sign alone. For shared approval, add more people and choose how many must sign each payment."
        }
      />
      <PersonRows list={draft.signers} kind="signers" update={update} p={p} you={lead.address} />
      {p("signers") && <p className="mt-2 text-[12.5px] text-refused-text">{p("signers")}</p>}
      <Btn variant="quiet" className="mt-3" onClick={() => update((d) => ({ ...d, signers: [...d.signers, { address: "", label: "" }] }))}>
        <Plus className="size-4" /> Add a signer
      </Btn>
      <PeopleImport draft={draft} network={network} update={update} kind="signers" contacts={contacts} />
      {network==="preprod"&&<div className="mt-5 rounded-xl border border-hairline bg-raised p-4 text-sm">
      <strong>Try a second signature on Preprod</strong>
      <p className="my-2 text-ink-2">This practice signer is a server key. It adds a real signature after you sign with your wallet, when both keys are selected. It cannot provide independent oversight. Keep at least two signatures required.</p>
      <Btn variant="quiet" disabled={practice.startsWith("Preparing")} onClick={addPractice}>Add practice signer</Btn>
      <p role="status">{practice}</p></div>}

      <div className="mt-8">
        <div className="mb-2 text-[13px] text-ink-2">Signatures each payment needs</div>
        <Segmented
          label="Threshold"
          value={draft.threshold}
          options={Array.from({ length: Math.max(1, n) }, (_, i) => ({ value: i + 1, label: `${i + 1} of ${Math.max(1, n)}` }))}
          onChange={(v) => update((d) => ({ ...d, threshold: v }))}
        />
        <p className={cn("mt-1.5 text-[12.5px]", p("threshold") ? "text-refused-text" : "text-ink-3")}>
          {p("threshold") ??
            (draft.threshold === 1 && n > 1
              ? "Any one signer can pay alone. Most teams pick 2."
              : `${draft.threshold} of ${Math.max(1, n)} sign every payment.`)}
        </p>
      </div>

      <div className="mt-12 border-t border-hairline pt-8">
        <h2 className="t-title">
          Overseers <span className="text-ink-3">optional</span>
        </h2>
        <p className="mt-1 max-w-[36em] text-[13.5px] leading-5 text-ink-2">
          An independent reviewer can pause the account and co-sign changes or large payments. They cannot pay anyone alone.
        </p>
        <div className="mt-4">
          <PersonRows list={draft.overseers} kind="overseers" update={update} p={p} />
        </div>
        <Btn
          variant="quiet"
          className="mt-3"
          onClick={() => update((d) => ({ ...d, overseers: [...d.overseers, { address: "", label: "" }] }))}
        >
          <Plus className="size-4" /> Add an overseer
        </Btn>
        <PeopleImport draft={draft} network={network} update={update} kind="overseers" contacts={contacts} />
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

function PayeesStep({
  draft,
  update,
  p,
  network,
  adaUsd,
  contacts,
}: StepProps & { contacts: Props["contacts"]; network: Network; adaUsd: number | null }) {
  const signerKeys = new Set(draft.signers.map((s) => decodeAddress(s.address)?.paymentHash).filter(Boolean));
  const set = (i: number, patch: Partial<Draft["payees"][number]>) =>
    update((d) => ({ ...d, payees: d.payees.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  return (
    <>
      <StepHead
        title="Who it pays."
        line="Choose who can receive payments and optional lifetime limits. Adding a recipient later takes a rule change."
      />
      <ul className="space-y-3">
        {draft.payees.map((s, i) => {
          const alsoSigner = signerKeys.has(decodeAddress(s.address)?.paymentHash);
          return (
            <li key={i} className="rounded-[14px] bg-raised p-4">
              <div className="flex items-start gap-3">
                <span className="mt-[30px] hidden shrink-0 sm:block">
                  <AddressMark address={s.address} />
                </span>
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-[150px_minmax(0,1fr)_130px]">
                  <TextField
                    label="Name"
                    value={s.label}
                    maxLength={40}
                    onChange={(v) => set(i, { label: v })}
                    error={p(`payees.${i}.label`)}
                  />
                  <TextField
                    label="Address"
                    value={s.address}
                    mono
                    placeholder="addr_test1…"
                    onChange={(v) => set(i, { address: v.trim() })}
                    error={p(`payees.${i}.address`)}
                  />
                  <TextField
                    label="Total, all time"
                    value={s.total}
                    mono
                    prefix="₳"
                    inputMode="decimal"
                    placeholder="no limit"
                    onChange={(v) => set(i, { total: v })}
                    error={p(`payees.${i}.total`)}
                    hint={approxUsd(s.total, adaUsd)}
                  />
                </div>
                <button
                  onClick={() => update((d) => ({ ...d, payees: d.payees.filter((_, j) => j !== i) }))}
                  className="mt-7 grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
                  aria-label={`Remove ${s.label || "this payee"}`}
                >
                  <Trash2 className="size-4" strokeWidth={1.6} />
                </button>
              </div>
              {alsoSigner && (
                <p className="mt-2 text-[12.5px] text-waiting-text">
                  {s.label || "This person"} signs and is paid. Everyone reading the account will see this.
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {p("payees") && <p className="mt-2 text-[12.5px] text-refused-text">{p("payees")}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Btn variant="quiet" onClick={() => update((d) => ({ ...d, payees: [...d.payees, { address: "", label: "", total: "" }] }))}>
          <Plus className="size-4" /> Add a payee
        </Btn>
      </div>
      <PeopleImport draft={draft} network={network} update={update} kind="payees" contacts={contacts} />
      <p className="mt-6 text-[12.5px] leading-[18px] text-ink-3">
        Addresses are checked for {NETWORK[network].label} as you type. A payee added later waits the notice period, in public.
      </p>
    </>
  );
}

// ---- 5 limits -------------------------------------------------------------------------------------

function LimitsStep({ draft, update, p, network, adaUsd }: StepProps & { network: Network; adaUsd: number | null }) {
  const stable = NETWORK[network].stable;
  const units = ["lovelace", ...(stable && draft.stable ? [stable.unit] : [])];
  const set = (i: number, patch: Partial<Draft["limits"][number]>) =>
    update((d) => ({ ...d, limits: d.limits.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const free = units.filter((u) => !draft.limits.some((l) => l.unit === u));
  return (
    <>
      <StepHead title="Limits." line="The most that can leave in a period. The chain refuses anything over it, whoever signs." />
      <ul className="space-y-3">
        {draft.limits.map((l, i) => {
          const ticker = money(l.unit, 0).unit;
          const name = l.unit === "lovelace" ? "ada" : (NETWORK[network].stable?.ticker ?? ticker);
          return (
            <li key={i} className="rounded-[14px] bg-raised p-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[14px] text-ink">
                  Limit on {name} {l.unit === "lovelace" && <span className="text-ink-3">(₳)</span>}
                </span>
                <Btn
                  variant="ghost"
                  onClick={() => update((d) => ({ ...d, limits: d.limits.filter((_, j) => j !== i) }))}
                  aria-label={`Remove the limit on ${name}`}
                >
                  Remove
                </Btn>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextField
                  label="At most"
                  value={l.cap}
                  mono
                  prefix={ticker}
                  inputMode="decimal"
                  placeholder="no limit"
                  onChange={(v) => set(i, { cap: v })}
                  error={p(`limits.${i}.cap`)}
                  hint={l.unit === "lovelace" ? approxUsd(l.cap, adaUsd) : undefined}
                />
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
              {draft.template==="company"&&(draft.signers.length>draft.threshold||l.membersOver)&&(
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                 <TextField label="More signers above" value={l.membersOver??""} mono prefix={ticker} inputMode="decimal" placeholder="No extra approvals"
                  hint={"Total spent per "+PERIOD_WORD[l.period]+(l.unit==="lovelace"?", including fees.":".")}
                  onChange={(v)=>set(i,{membersOver:v,requiredMembers:l.requiredMembers&&l.requiredMembers>draft.threshold&&l.requiredMembers<=draft.signers.length?l.requiredMembers:draft.threshold+1})}
                  error={p(`limits.${i}.membersOver`)}/>
                 <div className="text-[13px] text-ink-2">
                  <div className="mb-1.5">Required above this amount</div>
                  <Select
                   variant="field"
                   label="Required above this amount"
                   value={String(l.requiredMembers??draft.threshold+1)}
                   onChange={v=>set(i,{requiredMembers:Number(v)})}
                   options={draft.signers.map((_,idx)=>idx+1).filter(n=>n>draft.threshold).map(n=>({value:String(n),label:`${n} of ${draft.signers.length} signers`}))}
                  />
                 </div>
                </div>
              )}
              {draft.template==="company"&&draft.signers.length===draft.threshold&&!l.membersOver&&
                <p className="mt-4 text-sm text-ink-2">Everyone already signs each payment. For approval tiers, set a lower minimum under People.</p>}
              {draft.overseers.length > 0 && (
                <TextField
                  className="mt-4"
                  label="Overseers also sign above"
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
            <Btn
              key={u}
              variant="quiet"
              onClick={() => update((d) => ({ ...d, limits: [...d.limits, { unit: u, period: "month", cap: "", overseersOver: "" }] }))}
            >
              <Plus className="size-4" /> Add a limit on {u === "lovelace" ? "ada" : (NETWORK[network].stable?.ticker ?? money(u, 0).unit)}
            </Btn>
          ))}
        </div>
      )}
      {draft.limits.length === 0 && (
        <p className="mt-3 text-[13px] text-ink-3">No limits: signers can pay listed payees any amount the account holds.</p>
      )}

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

function RestStep({ draft, update, p, network, adaUsd, you }: StepProps & { network: Network; adaUsd: number | null; you?: string }) {
  const stable = NETWORK[network].stable;
  const opening = parseAmount(draft.openingAda, 6);
  const owner = whoIs(draft, draft.returnAddress);
  const yours = !!you && decodeAddress(you)?.paymentHash === decodeAddress(draft.returnAddress)?.paymentHash;
  const balance = useBalance(network);
  const needs = OPENING_ESTIMATE.lovelace + (opening ?? 0n);
  const w = useWallet();
  return (
    <>
      <StepHead title="Where the rest goes." line="Choose the opening deposit and where unused funds go when the account closes." />
      <div className="space-y-8">
        <label className="flex cursor-pointer items-start gap-3 rounded-[14px] border bg-raised p-4">
          <input
            type="checkbox"
            checked={draft.treasuryFunded === true}
            onChange={(e) => {
              const checked = e.target.checked;
              update((d) => ({ ...d, treasuryFunded: checked }));
            }}
            className="mt-1 size-4 shrink-0 accent-[var(--accent)]"
          />
          <span>
            <b className="block">Funded by the Cardano treasury</b>
            <span className="mt-1 block text-[13px] text-ink-2">
              This permanent rule adds a seventh transaction. The account abstains in Cardano votes and returns unused ada to the treasury
              when it closes. You still supply the opening deposit. Selecting this does not request a grant.
            </span>
          </span>
        </label>
        <TextField
          label={draft.treasuryFunded ? "Token return address" : "Return address"}
          value={draft.returnAddress}
          mono
          onChange={(v) => update((d) => ({ ...d, returnAddress: v.trim() }))}
          error={p("returnAddress")}
          hint={
            <>
              {owner && (
                <span className="mb-1 flex items-center gap-1.5 text-ink-2">
                  <Identicon seed={draft.returnAddress} size={14} you={yours} /> {possessive(owner)} wallet.
                </span>
              )}
              {draft.treasuryFunded
                ? "Remaining tokens and the minimum ada they need go here. Unused ada returns to Cardano’s treasury."
                : "Everything left goes here when the account closes."}
            </>
          }
        />
        {!stable && (
          <div className="rounded-[14px] bg-raised p-4">
            <span className="block text-[14px] text-ink">Takes ada</span>
            <span className="mt-0.5 block text-[13px] leading-5 text-ink-2">
              {NETWORK[network].label} has no dollar token, so deposits of any token besides ada are refused. On Preprod and Mainnet an
              account can take a stable dollar too.
            </span>
          </div>
        )}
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
          hint={
            <>
              {`From your wallet into the account as it opens${opening && adaUsd ? ` (${usd("lovelace", opening, adaUsd)})` : ""}. Anyone can add more later from its deposit link.`}
              {balance !== null && balance < needs && (
                <span className="mt-1 flex items-center gap-1.5 text-waiting-text">
                  <span className="size-[6px] shrink-0 rounded-[1.5px] bg-waiting" aria-hidden />
                  {w.connected?.name ?? "Your wallet"} holds {money("lovelace", balance).text}; opening takes about{" "}
                  {money("lovelace", needs).text}.
                </span>
              )}
            </>
          }
        />
      </div>
    </>
  );
}

// ---- 7 review -------------------------------------------------------------------------------------

/** The account in words (ACC-03): what a stranger reads before anything is signed. */
export function sentences(d: Draft, network: Network, adaUsd: number | null = null): { text: string; step: Step }[] {
  const out: { text: string; step: Step }[] = [];
  const amt = (unit: string, q: bigint) => {
    const u = unit === "lovelace" ? usd(unit, q, adaUsd) : null;
    return `${money(unit, q).text}${u ? ` (${u})` : ""}`;
  };
  const names = (l: { label: string }[]) =>
    l
      .map((x) => x.label || "someone")
      .join(", ")
      .replace(/, ([^,]*)$/, " and $1");
  const home = (a: string) => (whoIs(d, a) ? `${whoIs(d, a)} (${shortAddress(a)})` : shortAddress(a));
  out.push({ text: d.name + " · /" + d.slug, step: "name" });
  if (d.purpose.trim()) out.push({ text: `“${d.purpose.trim()}”`, step: "name" });
  if (d.payees.length)
    out.push({
      text: `Pays only ${d.payees.length === 1 ? "one person" : `these ${d.payees.length} people`}: ${names(d.payees)}.`,
      step: "payees",
    });
  else out.push({ text: "Has no payees yet: nothing can leave until the signers add some, after the notice.", step: "payees" });
  for (const l of d.limits) {
    const cap = parseAmount(l.cap, 6);
    if (cap !== null) out.push({ text: `At most ${amt(l.unit, cap)} every ${PERIOD_WORD[l.period]}.`, step: "limits" });
    const over = parseAmount(l.overseersOver, 6);
    const line=parseAmount(l.membersOver??"",6);
    if(line!==null){
      const higher=l.requiredMembers??d.threshold+1;
      out.push({text:`Every ${PERIOD_WORD[l.period]}, ${d.threshold} of ${d.signers.length} sign up to ${amt(l.unit,line)}, then ${higher} of ${d.signers.length}${over!==null?" with overseer approval above "+amt(l.unit,over):""}.`,step:"limits"});
    } else if (over !== null && d.overseers.length)
      out.push({ text: `Past ${amt(l.unit, over)} in a period, the overseers sign too.`, step: "limits" });
  }
  for (const p of d.payees) {
    const t = parseAmount(p.total, 6);
    if (t !== null) out.push({ text: `${p.label || "A payee"} is paid at most ${amt("lovelace", t)} in all.`, step: "payees" });
  }
  out.push({ text: `At least ${d.threshold} of ${d.signers.length} sign every payment: ${names(d.signers)}.`, step: "people" });
  if (d.overseers.length)
    out.push({
      text: `${names(d.overseers)} ${d.overseers.length === 1 ? "oversees" : "oversee"}: co-${d.overseers.length === 1 ? "signs" : "sign"} large payments, ${d.overseers.length === 1 ? "approves" : "approve"} changes and can pause the account.`,
      step: "people",
    });
  else out.push({ text: "No overseer: only the signers can pause it or approve a change.", step: "people" });
  out.push({
    text: `A change to signers, payees or limits waits ${d.noticeDays < 1 ? `${Math.round(d.noticeDays * 1440)} minutes` : duration(d.noticeDays * 86_400_000)}, in public.`,
    step: "limits",
  });
  const opening = parseAmount(d.openingAda, 6);
  if (opening !== null) out.push({ text: "Initial deposit of " + amt("lovelace", opening) + ".", step: "rest" });
  if (d.treasuryFunded) {
    out.push({
      text: `Cardano treasury funding is permanent. The seventh transaction sets the account to abstain. At closure unused ada returns to Cardano. Tokens and their minimum ada go to ${home(d.returnAddress)}.`,
      step: "rest",
    });
    if (d.endDate) out.push({ text: "Ends on " + day(Date.parse(d.endDate + "T00:00:00Z"), { year: true }) + ".", step: "name" });
  } else if (d.endDate) {
    const t = Date.parse(`${d.endDate}T00:00:00Z`);
    out.push({
      text: `Ends on ${day(t, { year: true })}. After that anyone can send what's left to ${home(d.returnAddress)}.`,
      step: "name",
    });
  } else out.push({ text: `No end date. When it closes, what's left goes to ${home(d.returnAddress)}.`, step: "rest" });
  out.push({
    text: d.stable && NETWORK[network].stable ? `Takes ada and ${NETWORK[network].stable?.ticker}. Any other token is refused.` : "Takes ada only. Any other token is refused.",
    step: "rest",
  });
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
  usingDefault,
}: {
  draft: Draft;
  network: Network;
  problems: Record<string, string | undefined>;
  go: (s: Step) => void;
  id: string | null;
  adaUsd: number | null;
  onBuilt: (o: OpeningView) => void;
  saving: boolean;
  usingDefault: (s: Step) => boolean;
}) {
  const w = useWallet();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [balanceKey, setBalanceKey] = useState(0);
  const balance = useBalance(network, balanceKey);
  const needs = OPENING_ESTIMATE.lovelace + (parseAmount(draft.openingAda, 6) ?? 0n);
  const short = balance !== null && balance < needs;
  const [funding, setFunding] = useState(false);
  const fund = async () => {
    if (!w.connected) return;
    setFunding(true);
    const r = await devnetTopUpAction(w.connected.address);
    setFunding(false);
    if (r.ok) setError(null);
    else setError(`The devnet's faucet didn't send: ${r.error}`);
    setBalanceKey((k) => k + 1);
  };
  const firstProblem = Object.entries(problems).find(([, v]) => v);
  const stepOf = (k: string): Step =>
    k.startsWith("signers") || k.startsWith("overseers") || k === "threshold" || k === "overseerThreshold"
      ? "people"
      : k.startsWith("payees")
        ? "payees"
        : k.startsWith("limits") || k === "noticeDays"
          ? "limits"
          : k === "treasuryFunded" || k === "returnAddress" || k === "openingAda"
            ? "rest"
            : "name";

  const build = async () => {
    setError(null);
    if (!w.connected) return w.openConnect("Connect the wallet that pays for the opening. Review and sign each transaction in order.");
    if (!id) return setError("Saving the draft first… try again in a moment.");
    setBusy(true);
    try {
      const r = await buildOpeningAction(id, await w.payer());
      if (r.ok) onBuilt(r.value);
      else {
        setError(r.error);
        setBalanceKey((k) => k + 1);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  const review = sentences(draft, network, adaUsd);
  const low = error && /insufficient|not enough|balance|no utxo|holds nothing|UTxO Balance/i.test(error);

  return (
    <>
      <StepHead title={draft.name || "Your project"} line="Review the treasury's rules below. You’ll see exact costs before signing." />
      <div className="review-groups">
        {STEPS.slice(1, -1).map((step) => {
          const facts = review.filter((row) => row.step === step);
          if (!facts.length) return null;
          return (
            <section key={step}>
              <div className="desk-row">
                <h2>
                  {STEP_TITLE[step]}
                  {usingDefault(step) && <small className="review-default">Using the default</small>}
                </h2>
                <button onClick={() => go(step)}>
                  {usingDefault(step) ? "Change" : "Edit"} {STEP_TITLE[step].toLowerCase()}
                </button>
              </div>
              {facts.map((fact, i) => (
                <p key={i}>{fact.text}</p>
              ))}
              {step === "people" && (
                <details>
                  <summary>Check signer and reviewer addresses</summary>
                  {[...draft.signers, ...draft.overseers].map((p, i) => (
                    <p key={i}>
                      {p.label}
                      <code className="block break-all text-xs">{p.address}</code>
                    </p>
                  ))}
                </details>
              )}
              {step === "payees" && !!draft.payees.length && (
                <details>
                  <summary>Check recipient addresses</summary>
                  {draft.payees.map((p, i) => (
                    <p key={i}>
                      {p.label}
                      <code className="block break-all text-xs">{p.address}</code>
                    </p>
                  ))}
                </details>
              )}
            </section>
          );
        })}
      </div>
      <p className="mt-3 font-mono text-[11.5px] text-ink-3">
        /{draft.slug} · {NETWORK[network].label}
      </p>

      <div className="mt-10 rounded-[22px] bg-sheet p-5 shadow-[var(--shadow-float)] sm:p-6">
        {firstProblem ? (
          <Problem
            title="Not ready yet"
            fix={
              <Btn variant="quiet" onClick={() => go(stepOf(firstProblem[0]))}>
                Go to {STEP_TITLE[stepOf(firstProblem[0])]}
              </Btn>
            }
          >
            {firstProblem[1]}
          </Problem>
        ) : (
          <>
            <div className="t-title">Open it</div>
            <dl className="mt-3 space-y-1.5 text-[13.5px]">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <dt className="text-ink-2">About, from your wallet</dt>
                <dd className="whitespace-nowrap font-mono text-ink">
                  {money("lovelace", OPENING_ESTIMATE.lovelace + (parseAmount(draft.openingAda, 6) ?? 0n)).text}
                  {usd("lovelace", OPENING_ESTIMATE.lovelace + (parseAmount(draft.openingAda, 6) ?? 0n), adaUsd) && (
                    <span className="ml-1.5 text-[11.5px] text-ink-3">
                      {usd("lovelace", OPENING_ESTIMATE.lovelace + (parseAmount(draft.openingAda, 6) ?? 0n), adaUsd)}
                    </span>
                  )}
                </dd>
              </div>
              <p className="text-[12.5px] leading-[18px] text-ink-3">
                {draft.treasuryFunded
                  ? "Base estimate only. The exact cost includes the seventh transaction. At closure the treasury receives unused ada."
                  : "About " + money("lovelace", OPENING_ESTIMATE.back).text + " of it comes back if the account ever closes."}
              </p>
            </dl>
            {w.connected && (
              <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <Identicon seed={w.connected.address} size={14} you /> Paid from {w.connected.name}
                </span>
                <span className="whitespace-nowrap font-mono text-[12px] text-ink-3">{shortAddress(w.connected.address)}</span>
              </p>
            )}
            {(short || error) && (
              <div className="mt-4">
                {short || low ? (
                  <Problem
                    title={
                      balance !== null
                        ? `${w.connected?.name ?? "Your wallet"} holds ${money("lovelace", balance).text} of about ${money("lovelace", needs).text}`
                        : `${w.connected?.name ?? "Your wallet"} doesn't hold enough`
                    }
                    fix={
                      network === "devnet" ? (
                        <Btn variant="quiet" busy={funding} onClick={fund}>
                          Add ₳&nbsp;200 from the devnet&apos;s faucet
                        </Btn>
                      ) : network === "preprod" ? (
                        <TestFunds network={network} compact />
                      ) : null
                    }
                  >
                    {NETWORK[network].test ? "Add test ada to it, then check again." : "Add ada to this wallet, then check again."}
                    <Why>
                      Opening pays the network&apos;s fees, the deposits the ledger holds with the account&apos;s code and records, and your
                      opening deposit.
                    </Why>
                  </Problem>
                ) : (
                  <Problem title="Couldn't build the opening" fix={<RetryNote />}>
                    {error}
                  </Problem>
                )}
              </div>
            )}
            <Btn className="mt-5" full busy={busy} disabled={saving} onClick={build}>
              {w.connected ? (busy ? "Building…" : short || low ? "Check again" : "See the cost") : "Connect a wallet"}
            </Btn>
            <p className="mt-2 text-center text-[12px] text-ink-3">Nothing is signed or sent yet.</p>
          </>
        )}
      </div>
    </>
  );
}

// ---- 8 the opening ---------------------------------------------------------------------------------

function Opening({
  network,
  opening,
  setOpening,
  adaUsd,
  onEdit,
}: {
  network: Network;
  opening: OpeningView;
  setOpening: (o: OpeningView) => void;
  adaUsd: number | null;
  onEdit: () => void;
}) {
  const w = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [declined, setDeclined] = useState(false);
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
  // Opened on a page where steps had landed already: it says it picked up there.
  const [resumedAt] = useState(() => (opening.state === "deploying" ? landedCount : 0));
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
    setDeclined(false);
    if (!w.connected) return w.openConnect("Connect the wallet that started this opening.");
    setBusy(next.name);
    // A wallet may not have seen the step before land yet: give it a few tries before giving up.
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const witnesses = await w.signTx(
          next.tx,
          `Step ${nextIndex + 1} of ${steps.length} · ${OPENING_STEP[next.name]?.title ?? next.name} · fee ₳ ${ada2(next.fee)}`,
        );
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
          setDeclined(true);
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

  // The network refused a step built on outputs that are gone: signing it again would be refused too.
  const mustRebuild = !!error && /spent first|signing window had closed/.test(error);
  const notSent = !!error && /No money moved|didn't sign|declined|expired/.test(error);
  // A seed coin was spent elsewhere: the account's scripts are fixed to it, so only a fresh start works.
  const seedGone = !!error && /seed this opening needs was spent/.test(error);
  const restart = async () => {
    setBusy("restart");
    const r = await restartOpeningAction(opening.id);
    setBusy(null);
    if (r.ok) {
      setError(null);
      setOpening(r.value);
    } else setError(r.error);
  };
  const rebuildLabel = landedCount > 0 ? `Build the last ${steps.length - landedCount} again` : "Build it again";
  const rebuild = async () => {
    setError(null);
    setDeclined(false);
    if (!w.connected) return w.openConnect("Connect the wallet that started this opening.");
    setBusy("build");
    const r = await buildOpeningAction(opening.id, await w.payer());
    setBusy(null);
    if (r.ok) setOpening(r.value);
    else setError(r.error);
  };
  const start = () => {
    setAuto(true);
    void sign();
  };
  const actionLabel = busy ? (
    `Confirm in ${w.walletName ?? "your wallet"}`
  ) : waiting ? (
    <>
      <span className="max-[379px]:hidden">Waiting for the network…</span>
      <span className="min-[380px]:hidden">Sending…</span>
    </>
  ) : !w.connected ? (
    "Connect your wallet"
  ) : sentAny ? (
    `Sign step ${nextIndex + 1} of ${steps.length}`
  ) : (
    `Sign and open (${steps.length} steps)`
  );

  const cost = opening.cost;
  const origin = useOrigin();
  const url = origin ? `${origin}/${network}/${opening.slug}` : "";

  if (done) {
    const d = opening.draft;
    const lead = decodeAddress(opening.leadAddress ?? "")?.paymentHash;
    const toTell = [...d.signers, ...d.overseers]
      .filter((x) => {
        const key = decodeAddress(x.address)?.paymentHash;
        return key && key !== lead && !opening.practiceKeys.includes(key);
      })
      .map((x) => x.label || shortAddress(x.address));
    const opened = parseAmount(d.openingAda, 6) ?? 0n;
    // Where this kind of project goes first (W04): payroll, the token launch, the vote, or its page.
    const kind = kindOf(selected(d));
    const home = `/${network}/${opening.slug}`;
    const nextHref = kind.nextPath ? `${home}/${kind.nextPath}` : home;
    return (
      <main className="desk desk-start">
        <Link href={`/${network}/home`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
          <ArrowLeft className="size-3.5" /> Home
        </Link>
        <div className="panel mt-6">
          <section className="min-w-0">
            <h1 className="t-display-md text-balance">
              {d.name} is open. <span className="text-ink-2">Every rule below is now kept by the chain.</span>
            </h1>

            <div className="kind-after kind-after-done">
              <small>Next, for a {kind.label.toLowerCase()}</small>
              <strong>{kind.next}</strong>
              <Link className="pill primary" href={nextHref}>
                {kind.cta} <ArrowRight size={16} />
              </Link>
            </div>

            <ol className="mt-8 divide-y divide-hairline rounded-[16px] bg-raised">
              {sentences(d, network, adaUsd).map((x, i) => (
                <li key={i} className="flex items-start gap-3 px-5 py-3.5">
                  <Tick className="mt-[3px] size-4 shrink-0" />
                  <span className="min-w-0 flex-1 text-[14.5px] leading-[21px] text-ink">{x.text}</span>
                </li>
              ))}
            </ol>
            <div className="mt-3 text-[13px] leading-5 text-ink-2">
              {opened > 0n
                ? `${money("lovelace", opened).text}${usd("lovelace", opened, adaUsd) ? ` (${usd("lovelace", opened, adaUsd)})` : ""} is in the treasury. `
                : ""}
              <Link href={`/${network}/${opening.slug}/proof`} className="text-blue hover:underline">
                Check each rule on chain
              </Link>
              .
              <details className="group mt-2">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
                  <ChevronRight className="size-3.5 transition-transform duration-200 group-open:rotate-90" aria-hidden /> {steps.length}{" "}
                  transactions on chain
                </summary>
                <ol className="mt-2 space-y-1 pl-[18px]">
                  {steps.map((s, i) => (
                    <li key={s.name} className="flex items-baseline gap-3">
                      <span className="w-3 font-mono text-[11.5px] text-ink-3">{i + 1}</span>
                      <span className="min-w-0 flex-1 text-ink">{OPENING_STEP[s.name]?.title ?? s.name}</span>
                      {explorerTx(network, s.txHash) ? (
                        <a
                          href={explorerTx(network, s.txHash)!}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11.5px] text-blue hover:underline"
                        >
                          {s.txHash.slice(0, 8)}…{s.txHash.slice(-6)} <ExternalLink className="size-3" />
                        </a>
                      ) : (
                        <span className="font-mono text-[11.5px] text-ink-3">
                          {s.txHash.slice(0, 8)}…{s.txHash.slice(-6)}
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </details>
            </div>

            <div className="mt-8 rounded-[22px] bg-sheet p-5 shadow-[var(--shadow-float)] sm:p-6">
              {toTell.length > 0 && (
                <>
                  <div className="t-title">Tell {toTell.join(", ").replace(/, ([^,]*)$/, " and $1")}</div>
                  <p className="mt-1 text-[13.5px] leading-5 text-ink-2">
                    {toTell.length === 1
                      ? `${toTell[0]} signs with you. Send the invite from People`
                      : "They sign with you. Send each their invite from People"}
                    : it opens the project and asks them to sign in with the wallet it names.
                  </p>
                  <Link
                    href={`/${network}/${opening.slug}/people`}
                    className="mt-4 inline-flex h-10 items-center rounded-[10px] border border-hairline bg-raised px-4 text-[14px] text-ink hover:bg-sheet"
                  >
                    Invite them
                  </Link>
                  <div className="my-6 border-t border-hairline" />
                </>
              )}
              <div className="text-[13px] text-ink-2">Public link</div>
              <div className="mt-1.5 flex items-center gap-2 rounded-[10px] bg-sunken px-3 py-2.5">
                <span className="min-w-0 flex-1 font-mono text-[13px] text-ink [overflow-wrap:anywhere]">
                  {url.replace(/^https?:\/\//, "")}
                </span>
                <button
                  onClick={async () => {
                    await navigator.clipboard.writeText(url);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="grid size-8 shrink-0 place-items-center rounded-md text-ink-2 hover:bg-hairline"
                  aria-label="Copy link"
                >
                  {copied ? <Check className="size-4 text-kept-text" /> : <Copy className="size-4" />}
                </button>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                {kind.nextPath && (
                  <Link
                    href={home}
                    className="inline-flex h-10 items-center rounded-[10px] border border-hairline bg-raised px-4 text-[14px] text-ink hover:bg-sheet"
                  >
                    Go to the project
                  </Link>
                )}
                <Link
                  href={`/${network}/${opening.slug}/deposit`}
                  className="inline-flex h-10 items-center rounded-[10px] border border-hairline bg-raised px-4 text-[14px] text-ink hover:bg-sheet"
                >
                  Add money
                </Link>
              </div>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="desk desk-start">
      <Link href={`/${network}/home`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Home
      </Link>
      <div className="opening-grid mt-6">
        <section className="min-w-0">
          <h1 className="t-display-sm text-balance">
            Opening {opening.draft.name}.{" "}
            <span className="text-ink-2">
              {lapsed
                ? "The signing window closed before every step was sent."
                : sentAny
                  ? `Step\u00a0${Math.min(nextIndex + 1, steps.length)} of\u00a0${steps.length}.`
                  : `${COUNT_WORD[steps.length] ?? steps.length} transactions, signed one at a time.`}
            </span>
          </h1>
          {resumedAt > 0 && !lapsed && (
            <p className="mt-3 text-[13.5px] text-ink-2">
              Picked up at step&nbsp;{resumedAt + 1}: {resumedAt === 1 ? "step 1" : `steps 1–${resumedAt}`} landed before.
            </p>
          )}
          <ol className="mt-8 space-y-2">
            {steps.map((s, i) => {
              const words = OPENING_STEP[s.name] ?? { title: s.name, line: "" };
              const state = s.landedAt
                ? "done"
                : s.sentAt
                  ? "sent"
                  : i === nextIndex
                    ? busy === s.name
                      ? "signing"
                      : mustRebuild || seedGone
                        ? "refused"
                        : "next"
                    : "later";
              return (
                <li
                  key={s.name}
                  className={cn(
                    "flex items-start gap-4 rounded-[14px] p-4",
                    state === "next" || state === "signing" || state === "sent" || state === "refused"
                      ? "bg-sheet shadow-[var(--shadow-float)]"
                      : "bg-raised",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 grid size-6 shrink-0 place-items-center rounded-[6px] font-mono text-[11px]",
                      state === "done"
                        ? "bg-ink text-on-primary"
                        : state === "later"
                          ? "bg-dot-empty text-ink-3"
                          : "border border-ink text-ink",
                    )}
                  >
                    {state === "done" ? <Check className="size-3.5" strokeWidth={2.5} /> : i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                      <span className="text-[14.5px] text-ink">{words.title}</span>
                      <span className="whitespace-nowrap font-mono text-[11.5px] text-ink-3" title={money("lovelace", s.fee).text}>
                        fee ₳&nbsp;{ada2(s.fee)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[13px] leading-5 text-ink-2">{words.line}</p>
                    <p
                      className={cn(
                        "mt-1.5 flex flex-wrap items-center gap-x-2 text-[12.5px]",
                        state === "done"
                          ? "text-kept-text"
                          : state === "later"
                            ? "text-ink-3"
                            : state === "refused"
                              ? "text-refused-text"
                              : "text-ink",
                      )}
                    >
                      {(state === "sent" || state === "signing" || state === "next") && (
                        <span className="size-[6px] shrink-0 rounded-[1.5px] bg-waiting" aria-hidden />
                      )}
                      {state === "refused" && <span className="size-[6px] shrink-0 rounded-[1.5px] bg-refused" aria-hidden />}
                      {state === "done" && (
                        <>
                          On chain
                          {s.txHash &&
                            (explorerTx(network, s.txHash) ? (
                              <a
                                href={explorerTx(network, s.txHash)!}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-mono text-[11.5px] text-blue hover:underline"
                              >
                                {s.txHash.slice(0, 8)}…{s.txHash.slice(-6)} <ExternalLink className="size-3" />
                              </a>
                            ) : (
                              <span className="font-mono text-[11.5px] text-ink-3">
                                {s.txHash.slice(0, 8)}…{s.txHash.slice(-6)}
                              </span>
                            ))}
                        </>
                      )}
                      {state === "sent" && "Sent. Waiting for the network…"}
                      {state === "signing" && `Confirm in ${w.walletName ?? "your wallet"}…`}
                      {state === "next" && (canSign ? "Ready to sign" : "Waits for the step before")}
                      {state === "refused" &&
                        (seedGone ? "Can't be sent: a coin it's built on was spent." : "Refused by the network. Nothing was sent.")}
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
                <CostRow label="Network fees" value={cost.fees} adaUsd={adaUsd} note="Spent." />
                <CostRow
                  label={opening.draft.treasuryFunded ? "Deposits released at closure" : "Deposits that come back"}
                  value={cost.back}
                  adaUsd={adaUsd}
                  note={opening.draft.treasuryFunded ? "Unused ada goes to the treasury." : "The ledger holds these until closure."}
                />
                <CostRow
                  label="Deposits kept for good"
                  value={cost.kept}
                  adaUsd={adaUsd}
                  note="Its records and the checks no one may switch off."
                />
                <CostRow
                  label="Your opening deposit"
                  value={cost.opening}
                  adaUsd={adaUsd}
                  note="Lands in the account: its money from then on."
                />
                <div className="border-t border-hairline pt-2">
                  <CostRow label="From your wallet in all" value={cost.total} adaUsd={adaUsd} strong />
                </div>
              </dl>
            )}
            {waiting && opening.error && (
              <p role="status" className="my-4 text-ink-2">
                {opening.error}
              </p>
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
                <Problem
                  title={
                    seedGone
                      ? "This opening can't be finished"
                      : notSent
                        ? `Step\u00a0${nextIndex + 1} wasn't sent. No money moved.`
                        : `Step\u00a0${nextIndex + 1} hit a problem`
                  }
                >
                  {seedGone ? (
                    <>
                      A coin it was built on was spent by another transaction from your wallet.
                      {landedCount > 0 ? ` Steps 1–${landedCount} stay on chain, unused.` : ""} Start again from the same draft, on new
                      coins.
                    </>
                  ) : notSent ? (
                    <>
                      {landedCount > 0 ? `Steps 1–${landedCount} stay on chain. ` : ""}
                      {mustRebuild
                        ? landedCount > 0
                          ? `Build the last ${steps.length - landedCount} again from your wallet as it is now.`
                          : "Build it again from your wallet as it is now; the cost is worked out again too."
                        : "Sign again when you're ready."}
                      <Why>{error}</Why>
                    </>
                  ) : (
                    error
                  )}
                </Problem>
              </div>
            )}
            {declined && (
              <div className="mt-4">
                <Problem title={`You declined step\u00a0${nextIndex + 1}. Nothing was signed.`} tone="waiting">
                  Sign when you&apos;re ready{nextIndex > 0 ? `; steps 1 to ${nextIndex} stay on chain` : ""}.
                </Problem>
              </div>
            )}
            {lapsed ? (
              <div className="mt-5">
                {landedCount > 0 && (
                  <p className="mb-4 text-[13px] leading-5 text-ink-2">
                    {landedCount} of {steps.length} steps landed before the window closed and stay on chain. The rest is built again on the
                    same seeds, so this is still the same account; your wallet signs only what&apos;s left.
                  </p>
                )}
                <Btn full busy={busy === "build"} onClick={rebuild}>
                  {landedCount > 0 ? `Build the last ${steps.length - landedCount} again` : "Build them again"}
                </Btn>
              </div>
            ) : (
              <>
                {seedGone ? (
                  <Btn className="mt-5 max-lg:hidden" full busy={busy === "restart"} onClick={restart}>
                    Start again from the draft
                  </Btn>
                ) : mustRebuild ? (
                  <Btn className="mt-5 max-lg:hidden" full busy={busy === "build"} onClick={rebuild}>
                    {rebuildLabel}
                  </Btn>
                ) : (
                  <Btn className="mt-5 max-lg:hidden" full busy={!!busy || !!waiting} disabled={!canSign || !rightWallet} onClick={start}>
                    {actionLabel}
                  </Btn>
                )}
                <p className="mt-2 text-center text-[12px] leading-[17px] text-ink-3">
                  {seedGone
                    ? "Your answers are kept; the new opening asks your wallet for each step again."
                    : sentAny
                      ? `Close this tab any time: it picks up at step ${Math.min(nextIndex + 1, steps.length)}.`
                      : auto
                        ? "Each next step asks your wallet as soon as the one before lands."
                        : "Your wallet asks once per step."}
                  {opening.validUntil && !seedGone
                    ? ` Signable until ${day(opening.validUntil).replace(" ", "\u00a0")}, ${new Date(opening.validUntil).toISOString().slice(11, 16)}\u00a0UTC${opening.validUntil > Date.now() ? ` (in ${duration(opening.validUntil - Date.now())})` : ""}.`
                    : ""}
                </p>
              </>
            )}
            {!sentAny && !busy && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Btn variant="quiet" onClick={onEdit}>
                  Edit the draft
                </Btn>
                <DeleteDraft id={opening.id} network={network} />
              </div>
            )}
          </div>
        </aside>
      </div>

      {!lapsed && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-paper/90 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md lg:hidden">
          <div className="mx-auto flex max-w-[640px] items-center gap-3">
            <div className="min-w-0 flex-1 text-[12.5px] leading-[17px] text-ink-2">
              {cost ? (
                <>
                  <span className="whitespace-nowrap font-mono text-ink" title={money("lovelace", cost.total).text}>
                    ₳&nbsp;{ada2(cost.total)}
                  </span>{" "}
                  in all
                </>
              ) : null}
              <span
                className={cn(
                  "block",
                  seedGone || (error && notSent) ? "text-refused-text" : declined ? "text-waiting-text" : "text-ink-3",
                )}
              >
                {seedGone ? (
                  <>This opening can&apos;t be finished</>
                ) : error && notSent ? (
                  <>Step&nbsp;{nextIndex + 1} wasn&apos;t sent · no money moved</>
                ) : declined ? (
                  <>You declined step&nbsp;{nextIndex + 1}</>
                ) : (
                  <>
                    Step&nbsp;{Math.min(nextIndex + 1, steps.length)} of&nbsp;{steps.length}
                  </>
                )}
              </span>
            </div>
            {seedGone ? (
              <Btn busy={busy === "restart"} onClick={restart}>
                Start again
              </Btn>
            ) : mustRebuild ? (
              <Btn busy={busy === "build"} onClick={rebuild}>
                {rebuildLabel}
              </Btn>
            ) : (
              <Btn busy={!!busy || !!waiting} disabled={!canSign || !rightWallet} onClick={start}>
                {actionLabel}
              </Btn>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

/** Ada to two decimals, for reading; the exact figure goes in a title beside it. */
function ada2(lovelace: string | bigint) {
  return (Number(BigInt(lovelace)) / 1e6).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** One line of the opening's cost: two decimals to read (the exact figure on hover), ≈ USD beside it. */
function CostRow({
  label,
  value,
  adaUsd,
  note,
  strong,
}: {
  label: string;
  value: string;
  adaUsd: number | null;
  note?: string;
  strong?: boolean;
}) {
  const exact = money("lovelace", value);
  const shown = ada2(value);
  const u = usd("lovelace", value, adaUsd);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <dt className={cn("min-w-0", strong ? "text-ink" : "text-ink-2")}>{label}</dt>
        <dd className="whitespace-nowrap text-right" title={exact.text}>
          <span className={cn("font-mono tabular-nums", strong ? "text-[15px] text-ink" : "text-[13px] text-ink")}>₳&nbsp;{shown}</span>
          {u && <span className="ml-1.5 font-mono text-[11.5px] text-ink-3">{u}</span>}
        </dd>
      </div>
      {note && <p className="mt-0.5 text-[12px] leading-[17px] text-ink-3">{note}</p>}
    </div>
  );
}

/** Deleting a draft takes a second click, in place: nothing was sent, so nothing on chain is lost. */
function DeleteDraft({ id, network }: { id: string; network: Network }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking)
    return (
      <Btn variant="quiet" onClick={() => setAsking(true)}>
        Delete the draft
      </Btn>
    );
  return (
    <div className="col-span-2 rounded-[12px] bg-sunken p-3" role="group" aria-label="Delete this draft?">
      <p className="text-[13px] leading-[18px] text-ink-2">Delete this draft? Nothing was sent, so nothing on chain is lost.</p>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <Btn variant="quiet" onClick={() => setAsking(false)} disabled={busy}>
          Keep it
        </Btn>
        <Btn
          busy={busy}
          onClick={async () => {
            setBusy(true);
            await abandonOpeningAction(id);
            window.location.href = `/${network}/home`;
          }}
        >
          Delete
        </Btn>
      </div>
    </div>
  );
}

/** What the connected wallet holds in ada, from the coins it would pay with; null until known. Asked again when `key` moves. */
function useBalance(network: Network, key = 0) {
  const w = useWallet();
  const [lovelace, setLovelace] = useState<bigint | null>(null);
  const address = w.connected?.address;
  const payer = w.payer;
  useEffect(() => {
    if (!address) return;
    let live = true;
    void (async () => {
      try {
        const r = await payerLovelaceAction(network, await payer());
        if (!live) return;
        if (r.ok) setLovelace(BigInt(r.value));
        else if (/holds nothing/.test(r.error)) setLovelace(0n);
      } catch {
        // A wallet that won't say: the build says it instead.
      }
    })();
    return () => {
      live = false;
    };
  }, [address, network, key, payer]);
  return address ? lovelace : null;
}
