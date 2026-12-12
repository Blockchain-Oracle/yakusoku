import Link from "next/link";
import { TabHead } from "@/components/app/account/header";
import { InviteControl, JoinNudge } from "@/components/app/account/invite";
import { ActionBox } from "@/components/yk/action";
import { CopyText } from "@/components/app/copy-text";
import { Chip, Identicon, Label } from "@/components/yk/bits";
import { decodeAddress, shortAddress } from "@/lib/address";
import { money, tokenAmount } from "@/lib/format";
import type { Network } from "@/lib/networks";
import { loadProject } from "@/lib/server/accounts";
import { governView } from "@/lib/server/govern";
import { listPayments } from "@/lib/server/payments";
import { invitesOf, joinedKeys } from "@/lib/server/people";
import { projectContext, projectHistory } from "@/lib/server/project";

export const metadata = { title: "People" };

/** Who is on the account and what each can do (PPL-01, PPL-02, PPL-04). */
export default async function PeoplePage({ params }: PageProps<"/[network]/[project]/people">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, role, viewer } = ctx;
  const keys = [...view.members, ...view.overseers].map((m) => m.key);
  const [joined, invites, history] = await Promise.all([joinedKeys(network, keys), invitesOf(network, project), projectHistory(view)]);
  const payeeKeys = new Set(view.payees.map((p) => p.key));
  const memberKeys = new Set(view.members.map((m) => m.key));
  const paid = new Map<string, Map<string, bigint>>();
  for (const h of history)
    for (const x of h.paid) {
      const m = paid.get(x.address) ?? new Map<string, bigint>();
      m.set(x.unit, (m.get(x.unit) ?? 0n) + BigInt(x.quantity));
      paid.set(x.address, m);
    }
  const canInvite = role === "signer";
  // On the holders' vote there is no payee list: a passed vote names every payment. Its people are the
  // stewards who carry out what passed, and the holders: what each was given and has staked.
  const community = view.mode === "community";
  const g = community ? await governView(network, ctx.row, (await loadProject(ctx.row)).loaded, view, await listPayments(network, project)) : null;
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
    return inv ? { id: inv.id, email: inv.email, sentAt: inv.sentAt?.getTime() ?? null } : null;
  };
  // For a signer, the one thing left here: getting everyone in.
  const notJoined = canInvite ? [...view.members, ...view.overseers].filter((m, i, all) => !joined.has(m.key) && m.key !== viewer?.keyHash && all.findIndex((x) => x.key === m.key) === i) : [];

  const Person = ({ k, label, address, chips, r }: { k: string; label: string; address: string | null; chips: React.ReactNode; r: "signer" | "overseer" }) => {
    const inv = inviteOf(k);
    const isYou = viewer?.keyHash === k;
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3.5">
        <Identicon seed={address ?? k} size={22} you={isYou} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={isYou ? "text-[15px] text-blue" : "text-[15px] text-ink"}>
              {label}
              {isYou && " (you)"}
            </span>
            {chips}
          </div>
          {address ? <CopyText text={address} label={shortAddress(address)} className="font-mono text-[11.5px] text-ink-3" /> : <span className="font-mono text-[11.5px] text-ink-3">key {k.slice(0, 10)}…</span>}
        </div>
        {joined.has(k) ? (
          <div className={end}>
            <span className="text-kept-text">Joined</span>
          </div>
        ) : canInvite && !isYou ? (
          <InviteControl network={network} slug={project} name={view.name} person={{ key: k, label, role: r }} invite={inv} endClassName={end} />
        ) : (
          <div className={end}>
            <span className="text-ink-3">{inv ? "Invited" : "Not joined yet"}</span>
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      <TabHead
        ctx={ctx}
        title="People."
        line={community ? `The holders vote; ${view.threshold} of ${view.members.length} stewards carry out what passed.` : `${view.threshold} of ${view.members.length} sign every payment.`}
      />
      <main className="mx-auto grid w-full max-w-[1264px] flex-1 grid-cols-1 gap-12 px-4 pt-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:pt-10">
        <div className="min-w-0 space-y-12">
          <section aria-labelledby="signers">
            <Label>
              <span id="signers">
                {community ? "Stewards" : "Signers"} · {view.members.length}
              </span>
            </Label>
            <p className="mt-2 max-w-[40em] text-[14px] leading-5 text-ink-2">
              {community
                ? "They carry out what a vote passed, exactly as it passed: no payment of their own leaves the account."
                : "Any signer drafts a payment; it leaves once enough of them have signed."}
            </p>
            <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
              {view.members.map((m) => (
                <Person
                  key={m.key}
                  k={m.key}
                  label={m.label}
                  address={m.address}
                  r="signer"
                  chips={payeeKeys.has(m.key) ? <Chip>also a payee</Chip> : community && holders.has(m.key) ? <Chip>also a holder</Chip> : null}
                />
              ))}
            </ul>
          </section>

          {view.overseers.length > 0 && (
            <section aria-labelledby="overseers">
              <Label>
                <span id="overseers">Overseers · {view.overseers.length}</span>
              </Label>
              <p className="mt-2 max-w-[40em] text-[14px] leading-5 text-ink-2">
                Can pause the account and must approve any change to it{tier ? `; sign payments too once a period passes ${tier}` : ""}. They can&apos;t draft or send payments.
              </p>
              <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
                {view.overseers.map((m) => (
                  <Person
                    key={m.key}
                    k={m.key}
                    label={m.label}
                    address={m.address}
                    r="overseer"
                    chips={!memberKeys.has(m.key) && !payeeKeys.has(m.key) ? <Chip>independent</Chip> : <Chip>also on the account</Chip>}
                  />
                ))}
              </ul>
            </section>
          )}

          {community ? (
            <section aria-labelledby="holders">
              {/* Links to the payees land here on the holders' vote. */}
              <div id="payees" aria-hidden />
              <Label>
                <span id="holders">Holders · {holders.size}</span>
              </Label>
              <p className="mt-2 max-w-[40em] text-[14px] leading-5 text-ink-2">
                Staked {tok?.ticker ?? "tokens"} proposes and votes. Money leaves only as a passed vote says, and the chain checks every payment against it.{" "}
                <Link href={`/${network}/${project}/govern`} className="whitespace-nowrap text-blue underline-offset-[3px] hover:underline">
                  Stake and vote on Govern
                </Link>
              </p>
              {holders.size === 0 ? (
                <p className="mt-3 border-y border-hairline py-6 text-[14px] text-ink-3">No holders yet.</p>
              ) : (
                <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
                  {[...holders.values()].map((h) => (
                    <li key={h.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3.5">
                      <Identicon seed={h.address ?? h.key} size={22} you={viewer?.keyHash === h.key} />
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
          <section aria-labelledby="payees">
            <Label>
              <span id="payees">Payees · {view.payees.length}</span>
            </Label>
            <p className="mt-2 max-w-[40em] text-[14px] leading-5 text-ink-2">The only people money can go to. Anyone else is refused by the chain.</p>
            {view.payees.length === 0 ? (
              <p className="mt-3 border-y border-hairline py-6 text-[14px] text-ink-3">No payees yet.</p>
            ) : (
              <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
                {view.payees.map((p) => {
                  const got = paid.get(p.address) ?? new Map<string, bigint>();
                  const units = new Set([...got.keys(), ...p.totals.map((t) => t.unit)]);
                  return (
                    <li key={p.key + p.address} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3.5">
                      <Identicon seed={p.address} size={22} you={viewer?.keyHash === p.key} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[15px] text-ink">{p.label}</span>
                          {memberKeys.has(p.key) && <Chip>also a signer</Chip>}
                        </div>
                        <CopyText text={p.address} label={shortAddress(p.address)} className="font-mono text-[11.5px] text-ink-3" />
                      </div>
                      <div className={`${end} font-mono text-[12.5px] text-ink-2`}>
                        {units.size === 0 && <span>{money("lovelace", 0).text} paid</span>}
                        {[...units].map((u) => {
                          const t = p.totals.find((x) => x.unit === u);
                          return (
                            <div key={u}>
                              <span className="text-ink">{money(u, got.get(u) ?? 0n).text}</span> paid{t ? ` of ${money(u, t.total).text}` : ""}
                            </div>
                          );
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          )}

          <p className="max-w-[40em] text-[13.5px] leading-5 text-ink-2">
            {community ? "Changing the stewards or the rules waits" : "Adding or removing anyone waits"} {view.noticeMs < 86_400_000 ? `${Math.round(view.noticeMs / 60_000)} minutes` : `${Math.round(view.noticeMs / 86_400_000)} days`} in public{view.overseers.length ? ", and the overseers approve it" : ""}.{" "}
            <Link href={`/${network}/${project}/proof#people`} className="whitespace-nowrap text-blue underline-offset-[3px] hover:underline">
              See it in the proof
            </Link>
          </p>
        </div>

        {notJoined.length > 0 && (
          <aside className="order-first lg:order-none lg:sticky lg:top-[128px] lg:self-start">
            <ActionBox>
              <Label>{notJoined.length === 1 ? `${notJoined[0]!.label} hasn't joined yet` : `${notJoined.length} haven't joined yet`}</Label>
              <p className="mt-2 text-[13.5px] leading-5 text-ink-2">
                {notJoined.length === 1 ? `${notJoined[0]!.label} joins by opening the invite link` : "Each joins by opening their invite link"} and connecting the wallet {view.name}{" "}
                names.
              </p>
              <ul className="mt-2 divide-y divide-hairline">
                {notJoined.map((m) => (
                  <JoinNudge key={m.key} network={network} person={{ key: m.key, label: m.label, address: m.address }} invite={inviteOf(m.key)} />
                ))}
              </ul>
            </ActionBox>
          </aside>
        )}
      </main>
    </>
  );
}
