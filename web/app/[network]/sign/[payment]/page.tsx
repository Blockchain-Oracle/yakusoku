import Link from "next/link";
import { notFound } from "next/navigation";
import { ProjectMark } from "@/components/app/shell";
import { ReadBack } from "@/components/app/pay/read-back";
import { Receipt } from "@/components/app/pay/receipt";
import { SignPanel } from "@/components/app/pay/sign-panel";
import { ActionBox } from "@/components/yk/action";
import { ChevronDown } from "lucide-react";
import { Chip, Label } from "@/components/yk/bits";
import { SignInButton } from "@/components/app/ctas";
import type { Network } from "@/lib/networks";
import { paymentView, refreshPayment } from "@/lib/server/payments";
import { adaPrice } from "@/lib/server/prices";
import { projectContext } from "@/lib/server/project";

export const metadata = { title: "Sign a payment" };

/** Where a co-signer lands from the bell or a shared link (PAY-02). */
export default async function SignPage({ params }: PageProps<"/[network]/sign/[payment]">) {
  const { network: n, payment } = await params;
  const network = n as Network;
  if (!/^[0-9a-f]{12}$/.test(payment)) notFound();
  const row = await refreshPayment(network, payment).catch(() => null);
  if (!row) notFound();
  const ctx = await projectContext(network, row.project);
  if (ctx.kind !== "open") notFound();
  const { view, role, viewer } = ctx;
  const p = paymentView(row);
  const onAccount = role === "signer" || role === "overseer";
  const price = await adaPrice(network).catch(() => null);
  const base = `/${network}/${row.project}`;

  return (
    <main className="mx-auto w-full max-w-[1100px] flex-1 px-4 pb-24 pt-8 sm:px-8 md:pt-12">
      <Link href={`${base}/pay`} className="inline-flex items-center gap-2.5 text-[13px] text-ink-2 hover:text-ink">
        <ProjectMark name={view.name} color={view.color} size={18} /> {view.name} · Pay
      </Link>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Label>Payment {p.number}</Label>
        <Chip tone={p.state === "confirmed" ? "kept" : ["collecting", "ready", "sending"].includes(p.state) ? "waiting" : "refused"}>
          {p.state === "collecting" ? `signing · ${p.signed.length} of ${p.signers.length}` : p.state}
        </Chip>
      </div>
      {!onAccount && p.state === "confirmed" ? (
        <div className="mt-6 max-w-[560px]">
          <h1 className="t-display-sm text-balance">
            {view.name} paid this. <span className="text-ink-2">The chain checked it against every rule on the account&apos;s Proof page.</span>
          </h1>
          <div className="mt-8">
            <Receipt p={p} view={view} network={network} />
          </div>
        </div>
      ) : !onAccount ? (
        <div className="mt-6 max-w-[560px]">
          <h1 className="t-display-sm text-balance">
            A payment from {view.name}. <span className="text-ink-2">Its signers read it back and sign here; who and how much show on the account once it is sent.</span>
          </h1>
          {!viewer && <SignInButton className="mt-6" label="Sign in to sign it" />}
          {viewer && <p className="mt-6 text-[14px] text-ink-2">The wallet you signed in with isn&apos;t one of {view.name}&apos;s signers or overseers.</p>}
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12">
          {p.state === "confirmed" ? (
            // Landed: the receipt first; what everyone read back and signed stays one click away.
            <div className="min-w-0 space-y-6">
              <div className="rounded-[22px] bg-raised px-4 pb-6 pt-7 sm:px-7">
                <Receipt p={p} view={view} network={network} />
              </div>
              <details className="group rounded-[22px] bg-raised p-5 sm:p-7">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[14px] text-ink">
                  What everyone read back and signed
                  <ChevronDown className="size-4 text-ink-3 transition-transform group-open:rotate-180" />
                </summary>
                <div className="mt-5">
                  <ReadBack p={p} view={view} adaUsd={price?.adaUsd ?? null} you={viewer?.keyHash ?? null} />
                </div>
              </details>
            </div>
          ) : (
            <div className="min-w-0 rounded-[22px] bg-raised p-5 sm:p-7">
              <ReadBack p={p} view={view} adaUsd={price?.adaUsd ?? null} you={viewer?.keyHash ?? null} />
            </div>
          )}
          <div className="lg:sticky lg:top-[88px] lg:self-start">
            <ActionBox>
              <SignPanel p={p} view={view} network={network} you={viewer?.keyHash ?? null} />
            </ActionBox>
          </div>
        </div>
      )}
    </main>
  );
}
