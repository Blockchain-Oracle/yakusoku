import Link from "next/link";
import { TabHead } from "@/components/app/account/header";
import { InviteControl } from "@/components/app/account/invite";
import { CopyText } from "@/components/app/copy-text";
import { Chip, Identicon, Label } from "@/components/yk/bits";
import { shortAddress } from "@/lib/address";
import { money } from "@/lib/format";
import type { Network } from "@/lib/networks";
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
  const tier = view.limits.flatMap((l) => l.tiers.filter((t) => t.needs === "overseers").map((t) => money(l.unit, t.over).text))[0];

  const Person = ({ k, label, address, chips, r }: { k: string; label: string; address: string | null; chips: React.ReactNode; r: "signer" | "overseer" }) => {
    const inv = invites.find((i) => i.keyHash === k && !i.acceptedAt);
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
        <div className="shrink-0 text-right text-[13px]">
          {joined.has(k) ? (
            <span className="text-kept-text">Joined</span>
          ) : canInvite && !isYou ? (
            <InviteControl network={network} slug={project} name={view.name} person={{ key: k, label, role: r }} invite={inv ? { id: inv.id, email: inv.email, sentAt: inv.sentAt?.getTime() ?? null } : null} />
          ) : (
            <span className="text-ink-3">{inv ? "Invited" : "Not joined yet"}</span>
          )}
        </div>
      </li>
    );
  };

  return (
    <>
      <TabHead ctx={ctx} title="People." line={`${view.threshold} of ${view.members.length} sign every payment.`} />
      <main className="mx-auto grid w-full max-w-[1264px] flex-1 grid-cols-1 gap-12 px-4 pt-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:pt-10">
        <div className="min-w-0 space-y-12">
          <section aria-labelledby="signers">
            <Label>
              <span id="signers">
                Signers · {view.threshold} of {view.members.length}
              </span>
            </Label>
            <p className="mt-2 max-w-[40em] text-[14px] leading-5 text-ink-2">Any signer drafts a payment; {view.threshold} of them sign it before it can leave.</p>
            <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
              {view.members.map((m) => (
                <Person key={m.key} k={m.key} label={m.label} address={m.address} r="signer" chips={payeeKeys.has(m.key) ? <Chip tone="waiting">also a payee</Chip> : null} />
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
                    chips={!memberKeys.has(m.key) && !payeeKeys.has(m.key) ? <Chip tone="kept">independent</Chip> : <Chip tone="waiting">also on the account</Chip>}
                  />
                ))}
              </ul>
            </section>
          )}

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
                          {memberKeys.has(p.key) && <Chip tone="waiting">also a signer</Chip>}
                        </div>
                        <CopyText text={p.address} label={shortAddress(p.address)} className="font-mono text-[11.5px] text-ink-3" />
                      </div>
                      <div className="shrink-0 text-right font-mono text-[12.5px] text-ink-2">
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
        </div>

        <aside className="lg:sticky lg:top-[128px] lg:self-start">
          <div className="rounded-lg bg-raised p-5 sm:p-6">
            <Label>Changing who&apos;s on it</Label>
            <p className="mt-3 text-[14px] leading-5 text-ink-2">
              Adding or removing a signer, overseer or payee is a change: it waits {view.noticeMs < 86_400_000 ? `${Math.round(view.noticeMs / 60_000)} minutes` : `${Math.round(view.noticeMs / 86_400_000)} days`} in public before it applies, and
              {view.overseers.length ? " the overseers must approve it." : " the signers sign it like a payment."}
            </p>
            <Link href={`/${network}/${project}/proof#people`} className="mt-4 inline-flex text-[13.5px] text-blue hover:underline">
              See it in the proof
            </Link>
          </div>
        </aside>
      </main>
    </>
  );
}
