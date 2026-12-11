import { notFound } from "next/navigation";
import { ProjectTabs } from "@/components/app/shell";
import { Kept } from "@/components/yk/bits";
import { NETWORK, type Network } from "@/lib/networks";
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
    <>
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
      <div className="flex flex-1 flex-col">{children}</div>
      <Kept network={NETWORK[network as Network].label} />
    </>
  );
}
