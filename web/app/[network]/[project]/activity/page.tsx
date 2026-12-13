import { accessFor } from "@/lib/server/access";
import Link from "next/link";
import { FileText, Download } from "lucide-react";
import { TabHead } from "@/components/app/account/header";
import { ActivityList } from "@/components/app/account/activity-list";
import { NETWORK, type Network } from "@/lib/networks";
import { projectContext, projectHistoryRead } from "@/lib/server/project";

export const metadata = { title: "Activity" };

/** Everything that happened to the account, read from the chain, newest first; CSV. */
export default async function ActivityPage({ params }: PageProps<"/[network]/[project]/activity">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { items: history, failed } = await projectHistoryRead(ctx.view);
  return (
    <>
      <TabHead
        ctx={ctx}
        title="Activity."
        shellTitled
        line="Follow the money in and out of this account. Open a statement to reconcile a period."
        action={
          <div className="flex flex-wrap gap-2">
            {(ctx.role === "signer" || ctx.role === "overseer" || (await accessFor(network,project,ctx.viewer?.keyHash))?.role==="bookkeeper") && (
              <Link className="pill primary inline-flex items-center gap-2" href={`/${network}/${project}/activity/statement`}>
                <FileText size={16} /> Account statement
              </Link>
            )}
            {history.length > 0 && !failed && (
              <a
                href={`/${network}/${project}/activity/csv`}
                className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet"
              >
                <Download className="size-4" strokeWidth={1.7} /> Recent CSV
              </a>
            )}
          </div>
        }
      />
      <main className="desk flex-1 px-4 pt-8 sm:px-8 lg:pt-10">
        {failed ? (
          <div role="status" className="border-y border-hairline py-6">
            <p className="text-[14px] leading-5 text-ink">
              The history couldn&apos;t be read from {NETWORK[network].label} just now.{" "}
              <span className="text-ink-2">Nothing about the account changed; only this page&apos;s read failed.</span>
            </p>
            <a
              href={`/${network}/${project}/activity`}
              className="mt-3 inline-flex h-10 items-center rounded-[10px] border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet"
            >
              Read it again
            </a>
          </div>
        ) : (
          <ActivityList items={history} network={network} view={ctx.view} hint />
        )}
        {history.length >= 50 && (
          <p className="mt-4 text-[12.5px] text-ink-3">Recent activity and its CSV show the latest 50 transactions.</p>
        )}
      </main>
    </>
  );
}
