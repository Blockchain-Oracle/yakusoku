import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isNetwork, NETWORK } from "@/lib/networks";
import { viewer } from "@/lib/server/auth";
import { switcherProjects } from "@/lib/server/home";
import { availability } from "@/lib/server/chain";
import { Art } from "@/components/app/art";
import { ProjectMark } from "@/components/app/shell";
import { Select } from "@/components/app/select";
export const metadata = { title: "Product map" };
export default async function MapPage({ params, searchParams }: PageProps<"/[network]/map">) {
  const { network: n } = await params;
  if (!isNetwork(n) || !availability(n).open) notFound();
  const session = await viewer(),
    me = session?.network === n ? session : null;
  const choices = (await switcherProjects(n, me?.keyHash ?? null))
    .filter((p) => p.state === "open")
    .sort((x, y) => Number(!!y.role) - Number(!!x.role));
  const which = (await searchParams).project;
  const selected = choices.find((p) => p.slug === which) ?? choices[0];
  const root = "/" + n,
    base = root + "/" + selected?.slug;
  const signer = selected?.role === "signer";
  const links = (entries: string[][]) =>
    entries.map(([href, title, description, art]) => (
      <Link className="money-line" href={href!} key={href}>
        <Art name={art!} className="size-10" />
        <span className="flex-1">
          <strong>{title}</strong>
          <small>{description}</small>
        </span>
        <ArrowUpRight size={17} />
      </Link>
    ));
  return (
    <main className="product-page benefits">
      <section className="reward-stage">
        <div>
          <small>{NETWORK[n].label}</small>
          <h1>Product map</h1>
          <p>Find your payments, work on a project or check a public record.</p>
        </div>
        <Art name="proof" />
      </section>
      <div className="benefit-grid">
        <div className="inbox-stack">
          <section className="ledger-box">
            <h2>Your wallet</h2>
            {links([
              [root + "/explore/wallet", "My wallet", "Collect rewards and track upcoming releases.", "wallet"],
              [root + "/explore/wallet/pay", "My pay", "Read your agreements and download payslips.", "payroll"],
              [root + "/home", "Needs you", "Review proposals and requests for signatures.", "safe"],
              [root + "/settings", "Settings", "Manage your profile, notifications and connected apps.", "agent"],
            ])}
          </section>
          <section className="ledger-box">
            <h2>Explore without a wallet</h2>
            {links([
              [root + "/explore/proof", "Explorer", "Check receipts, account rules or up to ten wallets.", "proof"],
              [root + "/explore/rewards", "Rewards", "See current campaigns and membership terms.", "gift"],
              [root + "/explore/governance", "Community votes", "Check proposals and decisions.", "vote"],
              [root + "/explore/launch", "Tokens", "Browse project tokens and their supply.", "launch"],
            ])}
          </section>
        </div>
        <section className="ledger-box">
          <h2>Project tools</h2>
          {selected ? (
            <>
              <form action={root + "/map"} className="campaign-form my-4">
                <label>
                  Project
                  <Select
                    label="Project"
                    variant="field"
                    name="project"
                    defaultValue={selected.slug}
                    options={choices.map((p) => ({ value: p.slug, label: p.name }))}
                  />
                </label>
                <button className="pill">Show tools</button>
              </form>
              <div className="flex items-center gap-3 my-4">
                <ProjectMark slug={selected.slug} logo={selected.logo} name={selected.name} color={selected.color} size={36} />
                <strong>
                  {selected.name} · {selected.role ?? "Public"}
                </strong>
              </div>
              {links([
                [base, "Treasury", "See funds, spending rules and activity.", "safe"],
                [base + "/proof", "Public proof", "Check balances, approvals and transfer history.", "proof"],
                ...(signer
                  ? [
                      [base + "/payroll", "Payroll", "Invite people and pay signed agreements.", "payroll"],
                      [base + "/people", "People", "Check roles and approved recipients.", "wallet"],
                      [base + "/cards", "Spending cards", "Set a budget, payees and end date.", "safe"],
                    ]
                  : []),
                ...(signer || selected.token ? [[base + "/launch", "Token", "Review supply, allocations and locks.", "launch"]] : []),
                ...(selected.dao ? [[base + "/govern", "Governance", "Follow proposals and voting power.", "vote"]] : []),
                [base + "/campaigns", "Campaigns", "Check eligibility and claim rewards.", "gift"],
                [base + "/membership", "Memberships", "Compare deposits and rewards.", "medal"],
                ...(signer && !selected.dao && n !== "mainnet"
                  ? [[base + "/agents", "Agents", "Set allowances and review requests.", "agent"]]
                  : []),
              ])}
            </>
          ) : (
            <p>No open projects on this network.</p>
          )}
          <Link className="pill mt-5" href={root + "/new"}>
            New project
          </Link>
        </section>
      </div>
    </main>
  );
}
