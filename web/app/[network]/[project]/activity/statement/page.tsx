import { accessFor } from "@/lib/server/access";
import Link from "next/link";
import { ArrowLeft, LockKeyhole } from "lucide-react";
import { projectContext } from "@/lib/server/project";
import { SignInButton } from "@/components/app/ctas";
import { StatementDesk } from "@/components/app/account/statement-desk";
import { presets } from "@/lib/statement";
export const metadata = { title: "Account statement" };
export default async function StatementPage({ params, searchParams }: PageProps<"/[network]/[project]/activity/statement">) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const base = "/" + network + "/" + project + "/activity";
  const options = presets(Date.now());
  const { from, through } = await searchParams;
  const initial = {
    from: typeof from === "string" ? from : options[0].from,
    through: typeof through === "string" ? through : options[0].through,
  };
  return (
    <main className="work-page">
      <nav>
        <Link href={base}>
          <ArrowLeft size={16} /> Activity
        </Link>
        <span>
          <LockKeyhole size={15} /> Private · {ctx.view.name}
        </span>
      </nav>
      <header>
        <h1>Account statement</h1>
      </header>
      {ctx.role === "signer" || ctx.role === "overseer" || (await accessFor(network,project,ctx.viewer?.keyHash))?.role==="bookkeeper" ? (
        <StatementDesk
          key={ctx.viewer?.keyHash + ":" + initial.from + ":" + initial.through}
          initial={initial}
          options={options}
          path={base + "/statement"}
        />
      ) : (
        <section className="ledger-box">
          <h2>Private account documents</h2>
          <p className="mb-4">Open this page with a current signer, overseer or bookkeeper wallet. A payee can find their own receipts in My wallet.</p>
          {ctx.viewer ? (
            <Link className="pill" href={"/" + network + "/explore/wallet?view=documents"}>
              My documents
            </Link>
          ) : (
            <SignInButton />
          )}
        </section>
      )}
    </main>
  );
}
