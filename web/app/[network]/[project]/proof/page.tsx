import Link from "next/link";
import { ArrowUpRight, Download } from "lucide-react";
import { ShareButton } from "@/components/app/account/share";
import { VerifyAll, VerifyScript } from "@/components/app/account/verify";
import { CopyText } from "@/components/app/copy-text";
import { Amount, Chip, Identicon, Label, Tick } from "@/components/yk/bits";
import { PromiseRow } from "@/components/yk/promise-row";
import { Named, peopleOf } from "@/components/yk/named";
import { shortAddress } from "@/lib/address";
import { money, relative, shortHash, usd } from "@/lib/format";
import { explorerAddress, explorerTx, NETWORK, type Network } from "@/lib/networks";
import { rulesOf } from "@/lib/rules";
import { checksOf } from "@/lib/server/checks";
import { adaPrice } from "@/lib/server/prices";
import { projectContext, projectHistory, refusalsOf, slotsFor } from "@/lib/server/project";

export const metadata = { title: "Proof" };

const SCRIPT_WORDS: Record<string, string> = {
  accountRules: "caps, tiers, totals, signers, end date",
  allowList: "the payee list",
  feeCap: "the fee cap",
  depositList: "what it takes",
  applyNoClose: "the notice and the overseers",
  teamAuth: "who may propose a change",
  account: "the account's identity",
  accountAdmin: "swapping rules",
  wallet: "the wallet itself",
  signers: "the signers record",
  terms: "the terms record",
  store: "the reference scripts",
};

/** The account's proof (PROOF-01): every rule in words, each checked against the chain and verifiable here. */
export default async function ProofPage({ params }: PageProps<"/[network]/[project]/proof">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view } = ctx;
  const people = peopleOf(view, `/${network}/${project}`);
  const [history, refusals, price] = await Promise.all([projectHistory(view), refusalsOf(network, project), adaPrice(network).catch(() => null)]);
  const checks = await checksOf(network, view, history);
  const rules = rulesOf(view);
  const opened = ctx.row.openedAt?.getTime() ?? ctx.row.createdAt.getTime();
  const hashOf = (name: string) => view.scripts.find((s) => s.name === name)?.hash ?? null;
  const paidCount = history.filter((h) => h.kind === "payment").length;
  const lastRefused = refusals.sort((a, b) => b.at - a.at)[0];
  const ADDR: Record<string, string> = { wallet: "The money", signers: "Signers record", terms: "Terms record", control: "Control", store: "Reference scripts" };

  return (
    <main className="mx-auto w-full max-w-[830px] flex-1 px-4 pt-10 sm:px-8 sm:pt-14">
      <Label>Proof · {view.name}</Label>
      <h1 className="t-display-sm mt-3 text-balance">
        {rules.length} promises. <span className="text-ink-2">{refusals.length ? `All held; ${refusals.length === 1 ? "one attempt" : `${refusals.length} attempts`} to break one refused.` : "All kept."}</span>
      </h1>

      <div
        role="status"
        className={`mt-8 flex items-start gap-3 rounded-lg p-4 sm:items-center sm:p-5 ${lastRefused ? "bg-[color-mix(in_oklab,var(--refused)_12%,var(--raised))]" : "bg-[color-mix(in_oklab,var(--kept)_14%,var(--raised))]"}`}
      >
        <Tick tone={lastRefused ? "refused" : "kept"} className="mt-0.5 sm:mt-0" />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-[21px] text-ink">
            {lastRefused
              ? `${relative(lastRefused.at).replace(/^in /, "")}: an attempt was refused before anyone signed (${lastRefused.label}). Nothing left.`
              : paidCount
                ? paidCount === 1 ? "Its one payment matched every rule." : `All ${paidCount} of its payments matched every rule.`
                : "Nothing has left yet. Every payment will be checked against these rules by the chain itself."}
          </p>
          <p className="mt-0.5 font-mono text-[11.5px] text-ink-3">Read from {NETWORK[network].label} for this page · verify any rule below in your own browser</p>
        </div>
      </div>

      <section className="mt-12" aria-labelledby="rules">
        <div className="flex items-end justify-between gap-4 border-b border-hairline pb-3">
          <h2 id="rules" className="text-[21px] tracking-[-0.02em]">
            The promises
          </h2>
          <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">Last 90 days</span>
        </div>
        <div className="divide-y divide-hairline">
          {rules.map((r) => {
            const h = hashOf(r.script);
            return (
              <div key={r.id}>
                <PromiseRow
                  id={r.id}
                  text={<Named text={r.text} people={people} />}
                  now={r.now}
                  slots={slotsFor(r.kind, opened, history, refusals)}
                  verify={h ? <VerifyScript network={network} slug={project} hash={h} /> : undefined}
                />
                {h && (
                  <p className="-mt-3 pb-4 pl-[30px] font-mono text-[11px] text-ink-3">
                    Enforced by {r.script} · <CopyText text={h} label={shortHash(h)} />
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="mt-14 grid gap-10 sm:grid-cols-2" aria-label="Who and where">
        <div id="people" className="scroll-mt-32">
          <h2 className="border-b border-hairline pb-3 text-[21px] tracking-[-0.02em]">Who can move it</h2>
          <p className="mt-4 text-[14.5px] leading-[21px] text-ink-2">
            Any {view.threshold} of these {view.members.length} signers, together, and only to the payees.
          </p>
          <ul className="mt-4 space-y-2.5">
            {view.members.map((m) => (
              <li key={m.key} className="flex items-center gap-2.5 text-[14px] text-ink">
                <Identicon seed={m.address ?? m.key} size={16} /> {m.label}
                {m.address && <span className="font-mono text-[11px] text-ink-3">{shortAddress(m.address)}</span>}
              </li>
            ))}
            {view.overseers.map((m) => (
              <li key={m.key} className="flex items-center gap-2.5 text-[14px] text-ink">
                <Identicon seed={m.address ?? m.key} size={16} /> {m.label} <Chip>overseer</Chip>
              </li>
            ))}
          </ul>
          <p className="mt-5 text-[14.5px] leading-[21px] text-ink-2">Nobody can pay anyone outside the list, or change a rule without the public notice. Not even the signers.</p>
        </div>
        <div id="addresses" className="scroll-mt-32">
          <div className="flex items-baseline justify-between gap-3 border-b border-hairline pb-3">
            <h2 className="text-[21px] tracking-[-0.02em]">Where the money is</h2>
            {!view.closed && (
              <Link href={`/${network}/${project}/deposit`} className="shrink-0 text-[13px] text-blue hover:underline">
                Add money
              </Link>
            )}
          </div>
          <ul className="mt-2 divide-y divide-hairline">
            {view.balances.map((b) => {
              const m = money(b.unit, b.quantity);
              return (
                <li key={b.unit} className="flex items-baseline justify-between gap-3 py-3">
                  <Amount unit={m.unit} value={m.value} />
                  <span className="t-amount text-[12px] text-ink-3">{usd(b.unit, b.quantity, price?.adaUsd ?? null) ?? ""}</span>
                </li>
              );
            })}
            {view.setAside
              .filter((s) => s.count > 0)
              .map((s) => (
                <li key={s.kind} className="flex items-baseline justify-between gap-3 py-3 text-[13px] text-ink-2">
                  Set aside · {s.kind}
                  <span className="t-amount text-ink">{s.quantity.map((q) => money(q.unit, q.quantity).text).join(" + ")}</span>
                </li>
              ))}
          </ul>
          <ul className="mt-3 space-y-1.5">
            {Object.entries(view.addresses)
              .filter(([k]) => ADDR[k])
              .map(([k, a]) => {
                const href = explorerAddress(network, a);
                return (
                  <li key={k} className="flex items-center justify-between gap-3 text-[12.5px]">
                    <span className="text-ink-2">{ADDR[k]}</span>
                    {href ? (
                      <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-[11.5px] text-blue hover:underline">
                        {shortAddress(a)} <ArrowUpRight className="size-3" />
                      </a>
                    ) : (
                      <CopyText text={a} label={shortAddress(a)} className="font-mono text-[11.5px] text-ink-3" />
                    )}
                  </li>
                );
              })}
          </ul>
          <p className="mt-4 text-[12.5px] leading-[18px] text-ink-3">
            These addresses are for checking on an explorer, not for sending: money sent straight to a script doesn&apos;t join the account&apos;s balance. Add money through the account.
          </p>
        </div>
      </section>

      <section className="mt-14" aria-labelledby="checked" id="payments">
        <div className="flex items-end justify-between gap-4 border-b border-hairline pb-3">
          <h2 id="checked" className="text-[21px] tracking-[-0.02em]">
            Every movement, checked
          </h2>
          <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">{checks.length}</span>
        </div>
        {checks.length === 0 ? (
          <p className="py-6 text-[14px] text-ink-3">Nothing has moved yet.</p>
        ) : (
          <ol className="divide-y divide-hairline">
            {checks.map((c, i) => {
              const href = c.hash ? explorerTx(network, c.hash) : null;
              return (
                <li key={(c.hash ?? "r") + i} className="flex items-start gap-3 py-3.5">
                  <Tick tone={c.result === "kept" ? "kept" : "refused"} className="mt-[1px] size-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className={c.result === "refused" ? "text-[14px] leading-5 text-refused-text" : "text-[14px] leading-5 text-ink"}>{c.text}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-ink-3">
                      {c.result === "kept" ? `passed: ${c.rules}` : `held by: ${c.rules}`}
                      {c.hash && (
                        <>
                          {" · "}
                          {href ? (
                            <a href={href} target="_blank" rel="noreferrer" className="text-blue hover:underline">
                              {shortHash(c.hash)}
                            </a>
                          ) : (
                            shortHash(c.hash)
                          )}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    {c.amount && <div className="t-amount text-[13.5px] text-ink">{c.amount}</div>}
                    <div className="text-[12px] text-ink-3">{relative(c.at)}</div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="mt-14" aria-labelledby="scripts" id="scripts">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-3">
          <h2 id="scripts" className="text-[21px] tracking-[-0.02em]">
            The scripts
          </h2>
          <VerifyAll network={network} slug={project} hashes={view.scripts.map((s) => s.hash)} />
        </div>
        <p className="mt-3 max-w-[40em] text-[13.5px] leading-5 text-ink-2">
          Each rule is a script; the chain runs it on every transaction that touches the account. Verify fetches a script&apos;s code and hashes it in your browser: if the hash matches,
          that code is what the account runs.
        </p>
        <ul className="mt-3 divide-y divide-hairline">
          {view.scripts.map((s) => (
            <li key={s.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2.5">
              <span className="min-w-0">
                <span className="text-[13.5px] text-ink">{s.name}</span>
                {SCRIPT_WORDS[s.name] && <span className="text-[12.5px] text-ink-3"> · {SCRIPT_WORDS[s.name]}</span>}
                <span className="block">
                  <CopyText text={s.hash} label={s.hash} className="font-mono text-[11px] text-ink-3" />
                </span>
              </span>
              <VerifyScript network={network} slug={project} hash={s.hash} />
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-14 flex flex-wrap gap-2 border-t border-hairline pt-6">
        <a href={`/${network}/${project}/proof/csv`} className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet">
          <Download className="size-4" strokeWidth={1.7} /> Every check as CSV
        </a>
        <ShareButton title={`${view.name}: proof`} />
      </div>
    </main>
  );
}
