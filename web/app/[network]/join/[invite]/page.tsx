import { notFound } from "next/navigation";
import { JoinPanel } from "@/components/app/account/invite";
import { ProjectMark } from "@/components/app/shell";
import { ActionBox } from "@/components/yk/action";
import { Label, Tick } from "@/components/yk/bits";
import type { Network } from "@/lib/networks";
import { rulesOf } from "@/lib/rules";
import { getInvite } from "@/lib/server/people";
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
  const { view } = ctx;
  const rules = rulesOf(view).filter((r) => ["payees", "cap", "signers", "overseers", "notice"].includes(r.kind));

  return (
    <main className="mx-auto grid w-full max-w-[1100px] flex-1 grid-cols-1 gap-10 px-4 pb-24 pt-10 sm:px-8 md:pt-16 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-14">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5 text-[13px] text-ink-2">
          <ProjectMark name={view.name} color={view.color} size={18} /> {view.name}
        </div>
        <h1 className="t-display-md mt-4 max-w-[14em] text-balance">
          {i.cancelledAt ? "This invite was cancelled." : `${i.label}, you're ${i.role === "signer" ? "a signer" : "an overseer"} on ${view.name}.`}{" "}
          <span className="text-ink-2">
            {i.cancelledAt
              ? "Ask whoever sent it for a new one."
              : i.role === "signer"
                ? "You draft and sign its payments, under the rules below."
                : "You can pause it, approve its changes, and sign large payments."}
          </span>
        </h1>
        <Label className="mt-10 block">What it promises</Label>
        <ul className="mt-3 max-w-[36em] space-y-2.5">
          {rules.map((r) => (
            <li key={r.id} className="flex items-start gap-2.5 text-[15px] leading-[21px] text-ink">
              <Tick className="mt-[2px] size-4 shrink-0" />
              {r.text}
            </li>
          ))}
        </ul>
      </div>
      {!i.cancelledAt && (
        <div className="lg:pt-10">
          <ActionBox>
            <Label>Join</Label>
            <p className="mt-2 text-[14px] leading-5 text-ink-2">The account already names your wallet. Connect it and sign a short message to show it&apos;s yours; that costs nothing and moves no money.</p>
            <div className="mt-5">
              <JoinPanel network={network} id={i.id} project={i.project} keyHash={i.keyHash} label={i.label} accepted={!!i.acceptedAt} />
            </div>
          </ActionBox>
        </div>
      )}
    </main>
  );
}
