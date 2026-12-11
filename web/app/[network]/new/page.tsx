import { SignInButton } from "@/components/app/ctas";
import { CreateWizard } from "@/components/app/create/wizard";
import { openingAction } from "@/lib/actions";
import type { Network } from "@/lib/networks";
import { chosenName, viewer } from "@/lib/server/auth";
import { getOpening } from "@/lib/server/opening";
import { adaPrice } from "@/lib/server/prices";

export const metadata = { title: "New account" };

export default async function NewAccount({ params, searchParams }: PageProps<"/[network]/new">) {
  const network = (await params).network as Network;
  const d = (await searchParams).d;
  const v = await viewer();
  if (!v) {
    return (
      <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-16 sm:px-8 md:pt-24">
        <h1 className="t-display-md text-balance">
          Open an account. <span className="text-ink-2">Sign in with your wallet first: your draft is saved to it, and you can come back to it from any device.</span>
        </h1>
        <SignInButton className="mt-10" />
      </main>
    );
  }
  let initial = null;
  if (typeof d === "string" && /^[A-Za-z0-9_-]{6,40}$/.test(d)) {
    const row = await getOpening(d);
    if (row && row.userId === v.userId && row.network === network && row.state !== "abandoned") {
      const r = await openingAction(d);
      if (r.ok) initial = r.value;
    }
  }
  const adaUsd = await adaPrice(network).catch(() => null);
  return <CreateWizard network={network} lead={{ address: v.address, label: chosenName(v) ?? "" }} initial={initial} adaUsd={adaUsd?.adaUsd ?? null} />;
}
