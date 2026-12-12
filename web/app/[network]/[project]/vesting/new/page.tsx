import {governOf} from "@/lib/server/govern";
import {quantity} from "@/lib/format";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Art } from "@/components/app/art";
import { SignInButton } from "@/components/app/ctas";
import { NewVesting } from "@/components/app/vesting/new-vesting";
import { projectContext } from "@/lib/server/project";
import { NETWORK, type Network } from "@/lib/networks";

export const metadata = { title: "New schedule" };
export default async function SchedulePage({ params, searchParams }: PageProps<"/[network]/[project]/vesting/new">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(n, project);
  const base = "/" + network + "/" + project;
  if (ctx.kind !== "open")
    return (
      <main className="product-page">
        <h1>Schedules unavailable</h1>
        <p>{ctx.kind === "error" ? ctx.message : "Open an account before creating a schedule."}</p>
        <Link className="pill my-6" href={base}>
          Return to account
        </Link>
      </main>
    );
  const { mode, asset,allocation } = await searchParams;
  const door = mode === "stream" || mode === "lock" ? mode : "vest";
  const { view, viewer, role } = ctx;
  const units = [
    ...new Set(["lovelace", ...view.balances.map((b) => b.unit), ...view.deposits.flatMap((d) => d.names.map((name) => d.policy + name))]),
  ];
  const unit = typeof asset === "string" ? asset : "lovelace";
  const token=governOf(ctx.row).token;
  const plan=token?.unit===unit&&door==="vest"&&(allocation==="team"||allocation==="investor")?token.budgets?.find(b=>b.category===allocation):null;
  const preset=plan&&token&&plan.cliff&&plan.end&&plan.share?{amount:quantity(plan.amount,token.terms.decimals).replace(/,/g,""),cliff:Date.parse(plan.cliff+"T00:00:00Z"),end:Date.parse(plan.end+"T00:00:00Z"),share:plan.share}:undefined;
  const available = view.balances.some((b) => b.unit === unit && BigInt(b.quantity) > 0n);
  return (
    <main className="product-page transfer-page">
      <nav className="browse-line">
        <Link className="back-link" href={base + "/vesting"}>
          <ArrowLeft size={16} />
          Vesting & locks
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
          <h1>New schedule</h1>
        </div>
        <Art name="coin1" />
      </header>
      {view.mode === "community" ? (
        <section className="ledger-box">
          <h2>Community approval required</h2>
          <p>Stewards can only carry out an approved proposal. Schedule proposals are unavailable on this account.</p>
          <Link className="pill mt-4" href={base + "/govern"}>
            Open governance
          </Link>
        </section>
      ) : view.paused || view.closed ? (
        <section className="ledger-box">
          <h2>Account {view.closed ? "closed" : "paused"}</h2>
          <Link className="underline" href={base + "/proof"}>
            Check account status
          </Link>
        </section>
      ) : !viewer || role !== "signer" ? (
        <section className="ledger-box">
          <h2>Signer access needed</h2>
          <p className="my-3">Connect an account signer to create a schedule.</p>
          <SignInButton />
        </section>
      ) : asset !== undefined && (typeof asset !== "string" || !available) ? (
        <section className="ledger-box">
          <h2>Asset unavailable</h2>
          <p>The selected asset has no available balance.</p>
          <Link className="pill mt-4" href={base + "/vesting/new"}>
            Choose another asset
          </Link>
        </section>
      ) : (
        <NewVesting
          key={viewer.keyHash + project + door + unit+String(allocation)} preset={preset}
          network={network}
          view={view}
          you={viewer.keyHash}
          door={door}
          units={units}
          initialUnit={unit}
        />
      )}
    </main>
  );
}
