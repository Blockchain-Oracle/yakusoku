import { notFound } from "next/navigation";
import Link from "next/link";
import { projectContext } from "@/lib/server/project";
import { identity } from "@/lib/server/identity";
import { switcherProjects } from "@/lib/server/home";
import { AccountForm } from "./form";

export const metadata = { title: "Account settings" };

export default async function Page({ params }: PageProps<"/[network]/[project]/profile">) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open" || !ctx.viewer || ctx.role !== "signer") notFound();
  const { row, view } = ctx;
  const [profile, mine] = await Promise.all([identity(row), switcherProjects(view.network, ctx.viewer.keyHash)]);
  const choices =
    profile.root === project && profile.group.length > 1
      ? []
      : mine
          .filter((r) => r.role === "signer" && r.slug !== project && r.brandOf === r.slug && r.state === "open")
          .map((r) => ({ slug: r.slug, name: r.brandName || r.name }));
  if (row.brandOf && !choices.some((c) => c.slug === row.brandOf)) choices.push({ slug: row.brandOf, name: profile.name });
  return (
    <main className="mx-auto w-full max-w-[740px] px-4 py-8 sm:px-8 stack">
      <Link className="back-link" href={"/" + network + "/" + project}>
        ← {row.name}
      </Link>
      <h1 className="t-display-sm">Account settings</h1>
      <AccountForm
        network={network}
        slug={project}
        name={row.name}
        label={row.accountLabel ?? ""}
        source={profile.root}
        choices={choices}
        brand={row.brand}
        hasLogo={!!row.logo}
        closed={view.closed}
        archived={row.archived}
      />
    </main>
  );
}
