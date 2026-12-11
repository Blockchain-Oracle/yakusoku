import { notFound } from "next/navigation";
import { PausedStrip, resumersOf } from "@/components/app/account/paused-strip";
import { ProjectColour, ProjectTabs } from "@/components/app/shell";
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
  const open = ctx.kind === "open" ? ctx.openPayments : 0;
  return (
    <ProjectColour color={ctx.row.color}>
      <ProjectTabs
        operator={false}
        settingsHref={`${base}/settings`}
        tabs={[
          { key: "overview", label: "Overview", href: base },
          { key: "pay", label: "Pay", href: `${base}/pay`, place: "pay", count: open },
          { key: "people", label: "People", href: `${base}/people` },
          { key: "proof", label: "Proof", href: `${base}/proof`, place: "proof" },
          { key: "activity", label: "Activity", href: `${base}/activity` },
        ]}
      />
      {ctx.kind === "open" && ctx.view.paused && <PausedStrip name={ctx.view.name} resumers={resumersOf(ctx.view)} />}
      <div className="flex flex-1 flex-col">{children}</div>
    </ProjectColour>
  );
}
