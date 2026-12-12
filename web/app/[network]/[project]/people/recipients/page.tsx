import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Art } from "@/components/app/art";
import { SignInButton } from "@/components/app/ctas";
import { Recipients } from "@/components/app/account/recipients";
import { ChangeSteps } from "@/components/app/change-steps";
import { changeView, openChange } from "@/lib/server/changes";
import { openingContacts } from "@/lib/server/opening";
import { projectContext } from "@/lib/server/project";
import { NETWORK, type Network } from "@/lib/networks";

export const metadata = { title: "Add recipients" };
export default async function RecipientPage({ params }: PageProps<"/[network]/[project]/people/recipients">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(n, project);
  const base = "/" + network + "/" + project;
  if (ctx.kind !== "open")
    return (
      <main className="product-page">
        <h1>Recipients unavailable</h1>
        <p>{ctx.kind === "error" ? ctx.message : "Open the account before changing who it can pay."}</p>
        <Link className="pill my-6" href={base}>
          Return to account
        </Link>
      </main>
    );
  const { view, viewer, role } = ctx;
  const allowed = role === "signer" && viewer && view.mode !== "community" && !view.paused && !view.closed;
  const [contacts, change] = await Promise.all([
    allowed ? openingContacts(viewer, network).catch(() => []) : [],
    openChange(network, project).then((c) => changeView(c, view)),
  ]);
  return (
    <main className="product-page transfer-page">
      <nav className="browse-line">
        <Link className="back-link" href={base + "/people#payees"}>
          <ArrowLeft size={16} />
          People
        </Link>
        <Link className="back-link" href={base}>
          {view.name}
        </Link>
      </nav>
      <header className="transfer-head">
        <div>
          <small>
            {NETWORK[network].label} · {view.name}
          </small>
          <h1>Add recipients</h1>
        </div>
        <Art name="wallet" />
      </header>
      {change && !["in-force", "lost"].includes(change.s) ? (
        <section className="ledger-box">
          <h2>Finish the pending change first</h2>
          <p className="my-4">{change.what}</p>
          <ChangeSteps network={network} slug={project} change={change} you={viewer?.keyHash ?? null} overseer={role === "overseer"} />
        </section>
      ) : allowed && viewer && !view.pending.terms ? (
        <Recipients key={viewer.keyHash + project} view={view} contacts={contacts} you={viewer.keyHash} />
      ) : (
        <section className="ledger-box">
          {view.mode === "community" ? (
            <>
              <h2>Members decide each payment</h2>
              <Link className="pill primary mt-4" href={base + "/govern"}>
                Open governance
              </Link>
            </>
          ) : view.closed || view.paused || view.pending.terms ? (
            <>
              <h2>Changes unavailable</h2>
              <Link className="underline" href={base + "/proof"}>
                Check account status
              </Link>
            </>
          ) : (
            <>
              <h2>Signer access needed</h2>
              <p className="my-3">Connect an account signer to propose new recipients.</p>
              <SignInButton />
            </>
          )}
        </section>
      )}
    </main>
  );
}
