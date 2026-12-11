import { Download } from "lucide-react";
import { TabHead } from "@/components/app/account/header";
import { ActivityList } from "@/components/app/account/activity-list";
import type { Network } from "@/lib/networks";
import { projectContext, projectHistory } from "@/lib/server/project";

export const metadata = { title: "Activity" };

/** Everything that happened to the account, read from the chain, newest first; CSV. */
export default async function ActivityPage({ params }: PageProps<"/[network]/[project]/activity">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const history = await projectHistory(ctx.view);
  return (
    <>
      <TabHead
        ctx={ctx}
        title="Activity."
        line="Read from the chain, not from us."
        action={
          history.length ? (
            <a href={`/${network}/${project}/activity/csv`} className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet">
              <Download className="size-4" strokeWidth={1.7} /> CSV
            </a>
          ) : undefined
        }
      />
      <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pt-8 sm:px-8 lg:pt-10">
        <div className="max-w-[830px]">
          <ActivityList items={history} network={network} view={ctx.view} />
          {history.length >= 50 && <p className="mt-4 text-[12.5px] text-ink-3">The latest 50 transactions. The CSV has the same; the explorer has everything.</p>}
        </div>
      </main>
    </>
  );
}
