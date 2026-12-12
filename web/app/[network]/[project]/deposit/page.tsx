import { VerifyLink } from "@/components/yk/bits";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Art } from "@/components/app/art";
import { DepositBox } from "@/components/app/account/deposit-box";
import { Money } from "@/components/app/account/money";
import { Named, peopleOf } from "@/components/yk/named";
import { clean, tokenOf } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { rulesOf } from "@/lib/rules";
import { adaPrice } from "@/lib/server/prices";
import { projectContext } from "@/lib/server/project";

export const metadata = { title: "Add money" };

/** The deposit link's page (ACC-05, ACC-06): anyone adds money from any wallet, no sign-in. */
export default async function DepositPage({ params, searchParams }: PageProps<"/[network]/[project]/deposit">) {
  const { network: n, project } = await params;
  const sp = await searchParams;
  const asked = typeof sp.token === "string" ? sp.token.trim().slice(0, 130) : null;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") {
    return (
      <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-16 sm:px-8">
        <h1 className="t-display-sm text-balance">
          {ctx.kind === "missing" ? "No account here." : `${ctx.row.name} isn't taking money yet.`}{" "}
          <span className="text-ink-2">{ctx.kind === "opening" ? "It takes deposits once it is open." : "Try again in a moment."}</span>
        </h1>
      </main>
    );
  }
  const { view } = ctx;
  const price = await adaPrice(network).catch(() => null);
  const units = ["lovelace", ...view.deposits.flatMap((d) => d.names.map((nm) => d.policy + nm))];
  // A link may name its token, by ticker or by unit: a listed one is picked; any other is refused here, with why.
  let initialUnit: string | undefined;
  let refusedToken: string | null = null;
  if (asked) {
    const hit = units.find(
      (u) =>
        u === asked ||
        tokenOf(u).ticker.toLowerCase() === asked.toLowerCase() ||
        (u === "lovelace" && /^(ada|tada|lovelace)$/i.test(asked)),
    );
    if (hit) initialUnit = hit;
    else refusedToken = /^[0-9a-f]{56,}$/i.test(asked) ? tokenOf(asked).ticker : clean(asked, 24);
  }
  const base = `/${network}/${project}`;
  const people = peopleOf(view, base);
  const all = rulesOf(view);
  const rules = all.filter((r) => ["payees", "cap", "tier", "signers", "end"].includes(r.kind));
  return (
    <main className="desk account-body desk-pair deposit-page">
      <section className="panel deposit-form">
        <div className="focus-head">
          <div>
            <span className="network-tag">{NETWORK[network].label}</span>
            <h1>Deposit</h1>
          </div>
          <Art name="safe" />
        </div>
        <div className="p-6">
          <DepositBox
            network={network}
            slug={project}
            name={view.name}
            units={units}
            adaUsd={price?.adaUsd ?? null}
            balances={Object.fromEntries(view.balances.map((b) => [b.unit, b.quantity]))}
            heading="label"
            initialUnit={initialUnit}
            refusedToken={refusedToken}
          />
        </div>
      </section>
      <div className="stack">
        <section className="panel">
          <h2>How {view.name} can use these funds</h2>
          <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
            {rules.map((r) => (
              <li key={r.id} className="flex items-baseline justify-between gap-4 py-3.5 text-[15px] leading-[21px] text-ink">
                <span className="min-w-0">
                  <Named text={r.text} people={people} />
                </span>
                <VerifyLink href={`${base}/proof#${r.id}`} className="shrink-0" />
              </li>
            ))}
          </ul>
          {all.length > rules.length && (
            <Link href={`${base}/proof`} className="mt-3 inline-flex items-center gap-1 text-[13.5px] text-blue hover:underline">
              View {all.length - rules.length} more rules <ArrowRight className="size-3.5" />
            </Link>
          )}
        </section>
        <Money view={view} adaUsd={price?.adaUsd ?? null} base={base} />
      </div>
    </main>
  );
}
