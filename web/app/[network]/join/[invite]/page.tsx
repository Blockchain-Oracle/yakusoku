import Link from "next/link";
import { notFound } from "next/navigation";
import { JoinPanel } from "@/components/app/account/invite";
import { ProjectColour, ProjectMark } from "@/components/app/shell";
import { ActionBox } from "@/components/yk/action";
import { Label, Tick } from "@/components/yk/bits";
import { day } from "@/lib/format";
import type { Network } from "@/lib/networks";
import { rulesOf } from "@/lib/rules";
import { getInvite, wasReplaced } from "@/lib/server/people";
import { projectContext } from "@/lib/server/project";

export const metadata = { title: "You're invited", robots: { index: false } };

/** An invite's landing page (PPL-04): what the account is and what joining means, then the wallet. */
export default async function JoinPage({ params }: PageProps<"/[network]/join/[invite]">) {
  const { network: n, invite } = await params;
  const network = n as Network;
  if (!/^[A-Za-z0-9_-]{8,20}$/.test(invite)) notFound();
  const i = await getInvite(network, invite);
  if (!i) notFound();
  const ctx = await projectContext(network, i.project);
  if (ctx.kind !== "open") notFound();
  const { view, viewer, role } = ctx;
  const base = `/${network}/${i.project}`;
  const rules = rulesOf(view).filter((r) => ["payees", "cap", "signers", "overseers", "notice"].includes(r.kind));
  const person = (k: string) => view.members.find((m) => m.key === k) ?? view.overseers.find((m) => m.key === k);
  const sender = person(i.createdBy)?.label ?? "A signer";
  const invited = person(i.keyHash);
  const r = i.role === "signer" ? "signer" : "overseer";
  const onAccount = role === "signer" || role === "overseer";
  // A dead link: replaced by a newer one (the invite stands), or the invite itself was cancelled.
  const replaced = !!i.cancelledAt && (await wasReplaced(i));

  return (
    <ProjectColour color={view.color}>
      <main className="mx-auto grid w-full max-w-[1264px] flex-1 grid-cols-1 gap-10 px-4 pb-28 pt-10 sm:px-8 md:pt-14 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-14">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-ink-2">
            <Link href={base} className="group inline-flex items-center gap-2.5 text-ink">
              <ProjectMark name={view.name} color={view.color} size={18} />
              <span className="underline decoration-ink-3/50 underline-offset-[3px] group-hover:decoration-ink">{view.name}</span>
            </Link>
            <span className="text-ink-3" suppressHydrationWarning>
              · {sender} invited you · {day(i.createdAt.getTime())}
            </span>
          </div>
          <h1 className="t-display-sm mt-4 max-w-[18em] text-balance">
            {replaced ? "This link was replaced by a newer one." : i.cancelledAt ? "This invite was cancelled." : `${i.label}, you're ${r === "signer" ? "a signer" : "an overseer"} on ${view.name}.`}
          </h1>
          <p className="mt-2 max-w-[36em] text-[15px] leading-[22px] text-ink-2">
            {replaced
              ? `Your invite still stands: ask ${sender} for the latest link. This one no longer opens anything.`
              : i.cancelledAt
              ? `Ask ${sender} for a new one. Its link no longer opens anything.`
              : r === "signer"
                ? "You draft and sign its payments, under the rules below."
                : "You can pause it, approve its changes, and sign large payments."}
          </p>
          {i.cancelledAt && (
            <Link href={base} className="mt-5 inline-flex h-10 items-center rounded-[10px] border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet">
              See {view.name}
            </Link>
          )}
          <Label className="mt-10 block">What it promises</Label>
          <ul className="mt-3 max-w-[36em] space-y-2.5">
            {rules.map((x) => (
              <li key={x.id} className="flex items-start gap-2.5 text-[15px] leading-[21px] text-ink">
                <Tick className="mt-[2px] size-4 shrink-0" />
                {x.text}
              </li>
            ))}
          </ul>
          <Link href={`${base}/proof`} className="mt-5 inline-flex text-[13.5px] text-blue underline-offset-[3px] hover:underline">
            See how the chain enforces each one →
          </Link>
        </div>
        {!i.cancelledAt && (
          <div className="lg:pt-10">
            <ActionBox>
              <Label>Join as {r === "signer" ? "a signer" : "an overseer"}</Label>
              <div className="mt-4">
                <JoinPanel
                  network={network}
                  id={i.id}
                  project={i.project}
                  name={view.name}
                  keyHash={i.keyHash}
                  label={i.label}
                  role={r}
                  address={invited?.address ?? null}
                  accepted={!!i.acceptedAt}
                  viewer={viewer ? { label: person(viewer.keyHash)?.label ?? null, address: viewer.address ?? null, onAccount } : null}
                />
              </div>
            </ActionBox>
          </div>
        )}
      </main>
    </ProjectColour>
  );
}
