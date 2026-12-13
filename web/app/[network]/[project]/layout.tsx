import { notFound } from "next/navigation";
import { PausedStrip, resumersOf } from "@/components/app/account/paused-strip";
import { NameTokens } from "@/components/app/name-tokens";
import { ProjectColour, ProjectTabs } from "@/components/app/shell";
import { accountTabs } from "@/lib/account-tabs";
import { projectContext } from "@/lib/server/project";

export async function generateMetadata({ params }: LayoutProps<"/[network]/[project]">) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  return ctx.kind === "missing" ? { title: "Not found" } : { title: { default: ctx.row.name, template: `%s · ${ctx.row.name} · Yakusoku` } };
}

export default async function ProjectLayout({ children, params }: LayoutProps<"/[network]/[project]">) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  if (ctx.kind === "missing") notFound();
  const base = `/${network}/${project}`;
  // The Pay tab's badge counts only what waits on you; the queue's own heading keeps the full count.
  const needsMe = ctx.kind === "open" ? ctx.needsMe : 0;
  return (
    <ProjectColour color={ctx.row.color}>
      {ctx.kind === "open" && <NameTokens tokens={ctx.view.tokens} />}
      <ProjectTabs
        name={ctx.row.name} color={ctx.row.color} community={ctx.kind==="open"&&ctx.view.mode==="community"} ready={ctx.kind==="open"} role={ctx.role}
        tabs={accountTabs(base, needsMe, ctx.row.template, ctx.kind === "open" ? ctx.needsByPlace : {})}
      />
      {ctx.kind === "open" && ctx.view.paused && <PausedStrip name={ctx.view.name} resumers={resumersOf(ctx.view)} />}
      <div className="flex flex-1 flex-col">{children}</div>
    </ProjectColour>
  );
}
