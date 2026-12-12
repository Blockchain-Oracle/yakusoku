import Link from "next/link";
import { ContactLabel, contactLabels } from "./contacts";
import { TabHead } from "@/components/app/account/header";
import { InviteControl } from "@/components/app/account/invite";
import { Art } from "@/components/app/art";
import { Plus, ArrowUpRight } from "lucide-react";
import { eq, and, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { departures } from "@/lib/db/schema";
import { SignerChange } from "@/components/app/account/signer-change";
import { ChangeSteps } from "@/components/app/change-steps";
import { changeView, openChange } from "@/lib/server/changes";
import { CopyText } from "@/components/app/copy-text";
import { AddressDialog } from "@/components/app/address-check";
import { Chip, Identicon } from "@/components/yk/bits";
import { decodeAddress, shortAddress } from "@/lib/address";
import { money, tokenAmount, duration, moment } from "@/lib/format";
import type { Network } from "@/lib/networks";
import { loadProject } from "@/lib/server/accounts";
import { governView } from "@/lib/server/govern";
import { listPayments } from "@/lib/server/payments";
import { itemTitle } from "@/lib/item-words";
import { approvalsByKey, invitesOf, joinedKeys } from "@/lib/server/people";
import { emailFrom } from "@/lib/server/email";
import { projectContext, projectHistoryRead } from "@/lib/server/project";

export const metadata = { title: "People" };

/** Who is on the account and what each can do (PPL-01, PPL-02, PPL-04). */
export default async function PeoplePage({ params }: PageProps<"/[network]/[project]/people">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, role, viewer } = ctx;
  const leaving =
    role === "signer"
      ? (
          await (
            await getDb()
          ).db
            .select({ key: departures.keyHash })
            .from(departures)
            .where(and(eq(departures.network, network), eq(departures.project, project), isNull(departures.endedAt)))
        ).map((m) => m.key)
      : [];
  const keys = [...view.members, ...view.overseers].map((m) => m.key);
  const [joined, invites, history, change, signatures] = await Promise.all([
    joinedKeys(network, keys),
    invitesOf(network, project),
    projectHistoryRead(view),
    openChange(network, project).then((c) => changeView(c, view)),
    approvalsByKey(network, project).catch(() => null),
  ]);
  const base = "/" + network + "/" + project;
  const pending = change && !["in-force", "lost"].includes(change.s) ? change : null;
  const canAdd = role === "signer" && !view.closed && !view.paused && view.mode !== "community" && !pending && !view.pending.terms;
  const amount = (unit: string, q: string | bigint) =>
    money(
      unit,
      q,
      view.tokens.find((t) => t.unit === unit),
    ).text;
  const payeeKeys = new Set(view.payees.map((p) => p.key));
  const memberKeys = new Set(view.members.map((m) => m.key));
  const paid = new Map<string, Map<string, bigint>>();
  for (const h of history.items)
    for (const x of h.paid) {
      const m = paid.get(x.address) ?? new Map<string, bigint>();
      m.set(x.unit, (m.get(x.unit) ?? 0n) + BigInt(x.quantity));
      paid.set(x.address, m);
    }
  const canInvite = role === "signer";
  const labels = canInvite && !view.closed ? await contactLabels(network, project) : null;
  const practice =
    network === "preprod"
      ? await (await import("@/lib/server/practice")).practiceKeys(view.members.map((m) => m.key))
      : new Set<string>();
  // On the holders' vote there is no payee list: a passed vote names every payment. Its people are the
  // stewards who carry out what passed, and the holders: what each was given and has staked.
  const community = view.mode === "community";
  const g = community
    ? await governView(network, ctx.row, (await loadProject(ctx.row)).loaded, view, await listPayments(network, project))
    : null;
  const tok = g?.token?.unit ? { unit: g.token.unit, ticker: g.token.ticker, decimals: g.token.decimals } : null;
  const holders = new Map<string, { key: string; label: string; address: string | null; given: string | null; staked: bigint }>();
  for (const h of g?.token?.holders ?? []) {
    const k = decodeAddress(h.address)?.paymentHash;
    if (k) holders.set(k, { key: k, label: h.label || shortAddress(h.address), address: h.address, given: h.amount, staked: 0n });
  }
  for (const s of g?.stakes ?? []) {
    const r = holders.get(s.owner) ?? { key: s.owner, label: s.ownerLabel, address: null, given: null, staked: 0n };
    holders.set(s.owner, { ...r, staked: r.staked + BigInt(s.amount) });
  }
  const tier = view.limits.flatMap((l) => l.tiers.filter((t) => t.needs === "overseers").map((t) => money(l.unit, t.over).text))[0];

  // A row's end (joined, invite, paid): beside the name on wide screens; under 400 px on its own
  // line under the address, so the short address is never cut a second time.
  const end = "shrink-0 text-right text-[13px] max-[399px]:basis-full max-[399px]:pl-[42px] max-[399px]:text-left";
  const inviteOf = (k: string) => {
    const inv = invites.find((i) => i.keyHash === k && !i.acceptedAt);
    return inv
      ? {
          id: inv.id,
          email: inv.email,
          sentAt: inv.sentAt?.getTime() ?? null,
          emailedAt: inv.emailedAt?.getTime() ?? null,
          emailError: inv.emailError,
        }
      : null;
  };
  // For a signer, the one thing left here: getting everyone in.
  const notJoined = canInvite
    ? [...view.members, ...view.overseers].filter(
        (m, i, all) =>
          !practice.has(m.key) && !joined.has(m.key) && m.key !== viewer?.keyHash && all.findIndex((x) => x.key === m.key) === i,
      )
    : [];

  const Person = ({
    k,
    label,
    address,
    chips,
    r,
  }: {
    k: string;
    label: string;
    address: string | null;
    chips: React.ReactNode;
    r: "signer" | "overseer";
  }) => {
    const inv = inviteOf(k);
    const isYou = viewer?.keyHash === k;
    const signed = signatures?.get(k) ?? [];
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3.5">
        <Identicon seed={address ?? k} size={30} you={isYou} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={isYou ? "text-[15px] text-blue" : "text-[15px] text-ink"}>
              {label}
              {isYou && " (you)"}
            </span>
            {chips}
          </div>
          {address ? (
            <CopyText text={address} label={shortAddress(address)} className="font-mono text-[11.5px] text-ink-3" />
          ) : (
            <span className="font-mono text-[11.5px] text-ink-3">key {k.slice(0, 10)}…</span>
          )}
        </div>
        {practice.has(k) ? (
          <div className={end}>Preprod only</div>
        ) : joined.has(k) ? (
          <div className={end}>
            <span className="text-kept-text">Joined</span>
          </div>
        ) : canInvite && !isYou ? (
          <InviteControl
            network={network}
            slug={project}
            name={view.name}
            person={{ key: k, label, role: r }}
            invite={inv}
            emailFrom={emailFrom()}
            endClassName={end}
          />
        ) : (
          <div className={end}>
            <span className="text-ink-3">{inv ? "Invited" : "Not joined yet"}</span>
          </div>
        )}
        <details className="signer-records">
          <summary>
            {signatures
              ? signed.length + " confirmed " + (signed.length === 1 ? "approval" : "approvals")
              : "Approval history unavailable"}
          </summary>
          {signatures && !signed.length && <p>No confirmed signatures recorded here for {label}.</p>}
          {signed.map((entry) => (
            <Link key={entry.id} href={"/" + network + "/sign/" + entry.id}>
              <div>
                <strong>{itemTitle(entry.kind, entry.number)}</strong>
                <small>{entry.reason}</small>
                {entry.confirmedAt && <small>{moment(entry.confirmedAt.getTime())}</small>}
              </div>
              <ArrowUpRight size={16} />
            </Link>
          ))}
        </details>
      </li>
    );
  };

  return (
    <>
      <TabHead
        ctx={ctx}
        title="People"
        line={community ? "Members vote. Stewards carry out decisions." : "Signing authority and approved recipients"}
        action={
          canAdd ? (
            <Link className="pill primary" href={base + "/people/recipients"}>
              <Plus size={16} />
              Add recipients
            </Link>
          ) : undefined
        }
      />
      <main className="desk people-grid">
        <div className="people-roles">
          {!community && (
            <section className="ledger-box">
              <h2>Who can do what</h2>
              <dl className="mt-3 divide-y divide-hairline text-sm">
                {[
                  ["Propose", "In the app", "A proposer suggests a payment to a listed recipient. A signer reviews it."],
                  [
                    "Approve",
                    "On chain",
                    "Each payment needs " +
                      view.threshold +
                      " of " +
                      view.members.length +
                      " signers." +
                      (tier ? " Above " + tier + ", the overseers must also approve." : ""),
                  ],
                  ["Execute", "On chain", "Anyone can submit the fully signed transaction. Changing it requires new signatures."],
                  ["Bookkeeper", "In the app", "Read and export account statements."],
                  ["Viewer", "In the app", "Follow the treasury and public activity."],
                ].map(([label, place, detail]) => (
                  <div className="py-2.5" key={label}>
                    <dt className="flex flex-wrap items-center justify-between gap-2 font-medium">
                      {label}
                      <Chip>{place}</Chip>
                    </dt>
                    <dd className="mt-1 text-ink-2">{detail}</dd>
                  </div>
                ))}
              </dl>
              <Link href={base + "/members"} className="back-link">
                App members <ArrowUpRight size={16} />
              </Link>
            </section>
          )}
          {community && (
            <Link className="work-row" href={base + "/members"}>
              App members
            </Link>
          )}
          {viewer && role === "signer" && !community && !view.closed && (
            <SignerChange
              view={view}
              you={viewer.keyHash}
              leaving={leaving}
              waiting={!!pending || !!view.pending.signers || view.pending.terms || view.paused}
            />
          )}
          <section className="ledger-box people-authority">
            <Art name={community ? "vote" : "safe"} />
            <div>
              <small>Approval threshold</small>
              <h2>
                {view.members.length === 1
                  ? community
                    ? "One steward"
                    : "One signer"
                  : view.threshold + " of " + view.members.length + (community ? " stewards" : " signers")}
              </h2>
              <p>
                {community
                  ? "They can only execute what voters approve."
                  : view.members.length === 1
                    ? "One signature approves a payment."
                    : "Each payment needs this many signatures."}
              </p>
            </div>
          </section>
          <section aria-labelledby="signers" className="ledger-box">
            <h2 id="signers">{community ? "Stewards" : "Signers"}</h2>
            {notJoined.length > 0 && <p>{notJoined.length} waiting to join. Invite them with a link for their wallet.</p>}
            <ul className="divide-y divide-hairline">
              {view.members.map((m) => (
                <Person
                  key={m.key}
                  k={m.key}
                  label={m.label}
                  address={m.address}
                  r="signer"
                  chips={
                    payeeKeys.has(m.key) ? (
                      <Chip>also a payee</Chip>
                    ) : community && holders.has(m.key) ? (
                      <Chip>also a holder</Chip>
                    ) : null
                  }
                />
              ))}
            </ul>
          </section>

          {view.overseers.length > 0 && (
            <section aria-labelledby="overseers" className="ledger-box">
              <h2 id="overseers">Overseers · {view.overseers.length}</h2>
              <p className="mt-2 max-w-[40em] text-[14px] leading-5 text-ink-2">
                They can pause the account. Changes need {view.overseerThreshold} of their signatures
                {tier ? `. They also approve spending past ${tier}` : ""}.
              </p>
              <ul className="mt-2 divide-y divide-hairline">
                {view.overseers.map((m) => (
                  <Person
                    key={m.key}
                    k={m.key}
                    label={m.label}
                    address={m.address}
                    r="overseer"
                    chips={
                      !memberKeys.has(m.key) && !payeeKeys.has(m.key) ? <Chip>independent</Chip> : <Chip>also on the account</Chip>
                    }
                  />
                ))}
              </ul>
            </section>
          )}
        </div>
        <div className="people-roles" id="payees">
          {pending && (
            <section className="ledger-box">
              <h2>Pending change</h2>
              <p className="mb-4">{pending.what}</p>
              <ChangeSteps
                network={network}
                slug={project}
                change={pending}
                you={viewer?.keyHash ?? null}
                overseer={role === "overseer"}
              />
            </section>
          )}
          {community ? (
            <section aria-labelledby="holders" className="ledger-box">
              <div className="browse-line">
                <h2 id="holders">Holders · {holders.size}</h2>
                <Link href={base + "/govern"} className="back-link">
                  Stake and vote <ArrowUpRight size={15} />
                </Link>
              </div>
              <p>Initial allocations and voting stake recorded by this project.</p>
              {holders.size === 0 ? (
                <p className="mt-3 border-y border-hairline py-6 text-[14px] text-ink-3">No holders yet.</p>
              ) : (
                <ul className="mt-2 divide-y divide-hairline">
                  {[...holders.values()].map((h) => (
                    <li key={h.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3.5">
                      <Identicon seed={h.address ?? h.key} size={30} you={viewer?.keyHash === h.key} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={viewer?.keyHash === h.key ? "text-[15px] text-blue" : "text-[15px] text-ink"}>
                            {h.label}
                            {viewer?.keyHash === h.key && " (you)"}
                          </span>
                          {memberKeys.has(h.key) && <Chip>also a steward</Chip>}
                        </div>
                        {h.address ? (
                          <CopyText text={h.address} label={shortAddress(h.address)} className="font-mono text-[11.5px] text-ink-3" />
                        ) : (
                          <span className="font-mono text-[11.5px] text-ink-3">key {h.key.slice(0, 10)}…</span>
                        )}
                      </div>
                      {tok && (
                        <div className={`${end} font-mono text-[12.5px] text-ink-2`}>
                          <div>
                            <span className="text-ink">{tokenAmount(tok, h.staked.toString())}</span> staked
                          </div>
                          {h.given && <div className="text-ink-3">given {tokenAmount(tok, h.given)}</div>}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <section aria-labelledby="approved-list" className="ledger-box">
              <div className="browse-line">
                <h2 id="approved-list">Approved recipients · {view.payees.length}</h2>
                {canInvite && !!view.payees.length && !view.paused && !view.closed && (
                  <Link className="back-link" href={base + "/pay/new"}>
                    Pay <ArrowUpRight size={15} />
                  </Link>
                )}
              </div>
              <p>Only these addresses can receive direct payments. Being listed here gives no signing rights.</p>
              {history.failed && <p role="status">Payment history unavailable. Only on-chain limits are shown.</p>}
              {view.payees.length === 0 ? (
                <p className="mt-3 border-y border-hairline py-6 text-[14px] text-ink-3">
                  No approved recipients yet. A signer can add several in one proposal.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-hairline">
                  {view.payees.map((p) => {
                    const got = paid.get(p.address) ?? new Map<string, bigint>();
                    const units = new Set([...got.keys(), ...p.totals.map((t) => t.unit)]);
                    return (
                      <li key={p.key + p.address} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3.5">
                        <Identicon seed={p.address} size={30} you={viewer?.keyHash === p.key} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[15px] text-ink">{p.label}</span>
                            {memberKeys.has(p.key) && <Chip>also a signer</Chip>}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3">
                            <CopyText text={p.address} label={shortAddress(p.address)} className="font-mono text-[11.5px] text-ink-3" />
                            <AddressDialog network={network} address={p.address} name={p.label} mode="recipient" />
                          </div>
                        </div>
                        <div className={`${end} font-mono text-[12.5px] text-ink-2`}>
                          {units.size === 0 && <span>{history.failed ? "History unavailable" : "No payments yet"}</span>}
                          {[...units].map((u) => {
                            const t = p.totals.find((x) => x.unit === u);
                            return (
                              <div key={u}>
                                <span className="text-ink">{amount(u, t?.paid ?? got.get(u) ?? 0n)}</span>{" "}
                                {t ? `of ${amount(u, t.total)} used` : "paid"}
                              </div>
                            );
                          })}
                        </div>
                        {labels && <ContactLabel network={network} project={project} name={p.label} address={p.address} card={labels.get(p.address)}/>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          <section className="ledger-box people-notice">
            <small>Changing the rules</small>
            <h2>{view.noticeMs ? duration(view.noticeMs) + " of public notice" : "No public notice period"}</h2>
            <p>
              After approval, {view.overseers.length ? "the overseers apply" : "any wallet can apply"} the change once notice ends. The
              updated rules take effect after the final transaction.
            </p>
            <Link href={base + "/proof#people"} className="back-link">
              View rules <ArrowUpRight size={16} />
            </Link>
          </section>
        </div>
      </main>
    </>
  );
}
