import { Art } from "@/components/app/art";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { IssueCard } from "@/components/app/cards/issue-card";
import { SignInButton } from "@/components/app/ctas";
import type { Network } from "@/lib/networks";
import { loadProject, projectRow } from "@/lib/server/accounts";
import { projectContext } from "@/lib/server/project";
import { possessive } from "@/lib/format";
import { cardDraftFrom, endedCardAddresses } from "@/lib/server/cards";

export const metadata = { title: "Issue a card" };

export default async function IssueCardPage({ params, searchParams }: PageProps<"/[network]/[project]/cards/new">) {
  const { network: n, project } = await params;
  const {from:fromId,agent}=await searchParams;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const base = `/${network}/${project}`;
  const row = ctx.role === "signer" ? await projectRow(network, project) : null;
  const loaded = row ? (await loadProject(row)).loaded : null;
  const candidate=row&&typeof agent==="string"?await (await import("@/lib/server/agents")).byAgent(agent):null;
  const holder=candidate&&candidate.project===project&&candidate.network===n?{address:candidate.address,label:candidate.name}:undefined;
  const firstCard = loaded ? !loaded.stored.allowanceAdmin : false;
  const ended = loaded ? await endedCardAddresses(network, project, loaded) : [];
  const from = row && typeof fromId === "string" ? await cardDraftFrom(network, project, fromId) : null;
  return (
    <main className="desk account-body authoring">
      <Link href={`${base}/cards`} className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
        <ArrowLeft className="size-3.5" /> Cards
      </Link>
      <div className="panel editor-card mt-5">
        <div className="open-hero">
          <div>
            <span className="network-tag">{ctx.view.name}</span>
            <h1>Issue a card</h1>
          </div>
          <Art name="wallet" />
        </div>
        <div className="editor-content">
          <p className="editor-note">Choose who can spend, how much they can use each period and where they can send funds.</p>

          {from && (
            <p className="mt-3 text-pretty text-[14px] leading-5 text-ink-2">
              Filled in from{" "}
              <Link href={`${base}/cards/${fromId}`} className="text-blue underline-offset-[3px] hover:underline">
                card {from.source.number}
              </Link>
              {from.source.state === "planned" || from.source.state === "abandoned"
                ? ", which was never issued"
                : from.source.state === "revoked"
                  ? ", which was revoked"
                  : ""}
              . Change anything before you issue it.
            </p>
          )}
          <div className="mt-10">
            {ctx.role === "signer" && ctx.viewer ? (
              <IssueCard agent={holder} network={network} view={ctx.view} you={ctx.viewer.keyHash} firstCard={firstCard} from={from} ended={ended} />
            ) : ctx.viewer ? (
              <p className="text-[15px] leading-[22px] text-ink-2">Only {possessive(ctx.view.name)} signers issue cards.</p>
            ) : (
              <div className="space-y-4">
                <p className="text-[15px] leading-[22px] text-ink-2">Sign in with a signer&apos;s wallet to issue a card.</p>
                <SignInButton />
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
