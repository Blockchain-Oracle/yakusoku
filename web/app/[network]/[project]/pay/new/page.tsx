import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { projectContext } from "@/lib/server/project";
import { recentRuns } from "@/lib/server/payroll";
import { adaPrice } from "@/lib/server/prices";
import { SignInButton } from "@/components/app/ctas";
import { NewPayment } from "@/components/app/pay/new-payment";
import { Art } from "@/components/app/art";
import { NETWORK, type Network } from "@/lib/networks";

export const metadata = { title: "New payment" };
export default async function NewPaymentPage({ params, searchParams }: PageProps<"/[network]/[project]/pay/new">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(n, project);
  const base = "/" + network + "/" + project;
  const { asset, payroll, repeat } = await searchParams;
  const requested = typeof repeat === "string" ? repeat : undefined;
  if (ctx.kind !== "open")
    return (
      <main className="product-page">
        <h1>Payments unavailable</h1>
        <p>{ctx.kind === "error" ? ctx.message : "Open the project account before preparing payments."}</p>
        <Link className="pill mt-5" href={base}>
          Return to account
        </Link>
      </main>
    );
  const { view, viewer, role } = ctx;
  const community = view.mode === "community";
  const canDraft = viewer && role === "signer" && !community && !view.paused && !view.closed;
  const [rate, recent] = canDraft
    ? await Promise.all([adaPrice(network).catch(() => null), recentRuns(network, project, requested).catch(() => null)])
    : [null, null];
  return (
    <main className="product-page transfer-page">
      <nav className="browse-line">
        <Link className="back-link" href={base + "/pay"}>
          <ArrowLeft size={15} />
          Payments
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
          <h1>{payroll === "1" ? "Payroll run" : "New payment"}</h1>
        </div>
        <Art name="payroll" />
      </header>
      {canDraft && viewer ? (
        <NewPayment
          network={network}
          view={view}
          you={viewer.keyHash}
          adaUsd={rate?.adaUsd ?? null}
          initialAsset={typeof asset === "string" ? asset : undefined}
          recent={recent}
          payroll={payroll === "1"}
          repeat={requested}
          key={[network, view.marker, viewer.keyHash, asset, payroll, requested].join(":")}
        />
      ) : (
        <section className="ledger-box">
          <h2>{view.paused ? "Account paused" : community ? "Propose a payment" : "Signer access needed"}</h2>
          <p>
            {view.paused
              ? "Payments can resume when the account is active again."
              : community
                ? "Token holders decide how this account spends. Start a proposal for the payment."
                : "Connect a signer’s wallet to pay from this account."}
          </p>
          {view.paused || community ? (
            <Link className="pill primary mt-5" href={community && !view.paused ? base + "/govern" : base}>
              {community && !view.paused ? "Governance" : "View account"}
            </Link>
          ) : (
            <SignInButton className="mt-5" />
          )}
        </section>
      )}
    </main>
  );
}
