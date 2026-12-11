import { DepositBox } from "@/components/app/account/deposit-box";
import { Money } from "@/components/app/account/money";
import { ActionBox } from "@/components/yk/action";
import { Label } from "@/components/yk/bits";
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
    const hit = units.find((u) => u === asked || tokenOf(u).ticker.toLowerCase() === asked.toLowerCase() || (u === "lovelace" && /^(ada|tada|lovelace)$/i.test(asked)));
    if (hit) initialUnit = hit;
    else refusedToken = /^[0-9a-f]{56,}$/i.test(asked) ? tokenOf(asked).ticker : clean(asked, 24);
  }
  const rules = rulesOf(view).filter((r) => ["payees", "cap", "signers", "end"].includes(r.kind));
  return (
    <main className="mx-auto grid w-full max-w-[1264px] flex-1 grid-cols-1 gap-10 px-4 pb-10 pt-10 sm:px-8 md:pt-14 lg:grid-cols-[minmax(0,1fr)_440px] lg:gap-14">
      <div className="min-w-0">
        <Label>Add money · {NETWORK[network].label}</Label>
        <h1 className="t-display-md mt-3 max-w-[14em] text-balance">
          Add money to {view.name}. <span className="text-ink-2">Once it&apos;s in, it leaves only under these rules.</span>
        </h1>
        <ul className="mt-8 max-w-[34em] divide-y divide-hairline border-y border-hairline">
          {rules.map((r) => (
            <li key={r.id} className="py-3.5 text-[15px] leading-[21px] text-ink">
              {r.text}
            </li>
          ))}
        </ul>
        <div className="mt-8 max-w-[440px]">
          <Money view={view} adaUsd={price?.adaUsd ?? null} base={`/${network}/${project}`} />
        </div>
      </div>
      <div className="lg:pt-2">
        <ActionBox>
          <DepositBox
            network={network}
            slug={project}
            name={view.name}
            units={units}
            adaUsd={price?.adaUsd ?? null}
            heading={false}
            initialUnit={initialUnit}
            refusedToken={refusedToken}
          />
        </ActionBox>
      </div>
    </main>
  );
}
