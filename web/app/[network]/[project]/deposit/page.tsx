import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { BackdropCover } from "@/components/backdrop";
import { DepositBox } from "@/components/app/account/deposit-box";
import { Money } from "@/components/app/account/money";
import { ActionBox } from "@/components/yk/action";
import { ProjectMark } from "@/components/app/shell";
import { Chip, Label, VerifyLink } from "@/components/yk/bits";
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
    const hit = units.find((u) => u === asked || tokenOf(u).ticker.toLowerCase() === asked.toLowerCase() || (u === "lovelace" && /^(ada|tada|lovelace)$/i.test(asked)));
    if (hit) initialUnit = hit;
    else refusedToken = /^[0-9a-f]{56,}$/i.test(asked) ? tokenOf(asked).ticker : clean(asked, 24);
  }
  const base = `/${network}/${project}`;
  const people = peopleOf(view, base);
  const all = rulesOf(view);
  const rules = all.filter((r) => ["payees", "cap", "tier", "signers", "end"].includes(r.kind));
  return (
    <>
      {/* Whose account it is, first: strangers arrive here from a shared link or a QR. */}
      <BackdropCover className="border-b border-hairline bg-project-tint">
        <div className="mx-auto w-full max-w-[1264px] px-4 pb-9 pt-9 sm:px-8 sm:pt-12 lg:pb-12">
          <div className="flex flex-wrap items-center gap-3">
            <ProjectMark name={view.name} color={view.color} size={40} />
            <div className="min-w-0 text-[18px] leading-6 tracking-[-0.02em] text-ink">{view.name}</div>
            <Chip pill className="sm:ml-3">
              {NETWORK[network].label}
            </Chip>
          </div>
          <h1 className="t-display-md mt-7 max-w-[15em] text-balance sm:mt-9">
            Add money to {view.name}. <span className="text-ink-2">Once it&apos;s in, it leaves only under its rules.</span>
          </h1>
        </div>
      </BackdropCover>
      <main className="mx-auto grid w-full max-w-[1264px] flex-1 grid-cols-1 gap-10 px-4 pb-10 pt-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_440px] lg:gap-14 lg:pt-12">
        {/* The page's one action: first on narrow screens, the right column on wide ones. */}
        <div className="lg:sticky lg:top-[128px] lg:order-last lg:self-start">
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
        <div className="min-w-0 space-y-10">
          <section aria-labelledby="rules">
            <Label>
              <span id="rules">Its rules</span>
            </Label>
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
                And {all.length - rules.length} more on Proof <ArrowRight className="size-3.5" />
              </Link>
            )}
          </section>
          <Money view={view} adaUsd={price?.adaUsd ?? null} base={base} />
        </div>
      </main>
    </>
  );
}
