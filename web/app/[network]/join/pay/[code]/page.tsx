import { isNetwork } from "@/lib/networks";
import { pendingInvite } from "@/lib/server/pay-agreements";
import { projectRow } from "@/lib/server/accounts";
import { adaPrice } from "@/lib/server/prices";
import { Terms } from "@/components/app/payroll/terms";
import { ProjectMark } from "@/components/app/shell";
import { Accept } from "./accept";
import Link from "next/link";
export const metadata = { title: "Private invitation", robots: { index: false, follow: false }, referrer: "no-referrer" as const };
export default async function Invite({ params }: PageProps<"/[network]/join/pay/[code]">) {
  const { network, code } = await params;
  const unavailable = (
    <main className="pay-invite">
      <h1>This invite is closed</h1>
      <p>It may have been accepted, replaced, cancelled or expired. Ask the project for a new link if you still need to sign.</p>
      <Link className="pill" href={`/${network}/explore/wallet/pay`}>
        My pay
      </Link>
    </main>
  );
  if (!isNetwork(network)) return unavailable;
  const row = await pendingInvite(network, code);
  if (!row) return unavailable;
  const project = await projectRow(network, row.project);
  if (!project) return unavailable;
  return (
    <main className="pay-invite">
      <div className="person-id">
        <ProjectMark name={project.name} slug={project.slug} color={project.color} size={42} />
        <span>
          {project.name}
          <small>Private invitation · {network}</small>
        </span>
      </div>
      <h1>{row.payee ? "Confirm your new payout wallet" : project.name + " wants to pay you"}</h1>
      <p>
        {row.payee
          ? "Review the remaining terms with " + project.name + ". Sign with the new wallet, then your team must approve before future pay moves here. Existing schedules stay with your previous address."
          : row.lead + " invited you to join as " + row.terms.role + ". Check your terms and connect the wallet where you want to receive payments."}
      </p>
      <Terms terms={row.terms} price={await adaPrice(network)} test={network !== "mainnet"} />
      <Accept network={network} code={code} email={!!row.email} />
      <small>
        This link expires {row.expiresAt.toISOString().slice(0, 16).replace("T", " ")} UTC. Contact {row.lead} for changes before
        signing.
      </small>
    </main>
  );
}
