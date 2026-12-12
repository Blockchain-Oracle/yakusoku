import Link from "next/link";
import { projectContext } from "@/lib/server/project";
import { Art } from "@/components/app/art";
export const metadata = { title: "Agents" };
export default async function Agents({ params }: PageProps<"/[network]/[project]/agents">) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return <main className="desk">Open this account to review spending controls.</main>;
  return (
    <main className="desk stack account-body">
      <section className="panel">
        <div className="desk-row">
          <h2>Agent allowances</h2>
          <Art name="agent" className="w-16" />
        </div>
        <p>
          Agent connections aren’t available yet. You can review existing card limits and approved recipients before delegating any
          spending.
        </p>
        <Link className="pill mt-5" href={`/${network}/${project}/cards`}>
          View spending cards
        </Link>
      </section>
    </main>
  );
}
