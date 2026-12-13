import { SignInButton } from "@/components/app/ctas";
import { CreateWizard } from "@/components/app/create/wizard";
import { openingAction } from "@/lib/actions";
import type { Network } from "@/lib/networks";
import { chosenName, viewer } from "@/lib/server/auth";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Art } from "@/components/app/art";
import { getOpening, openingContacts } from "@/lib/server/opening";
import { adaPrice } from "@/lib/server/prices";

export const metadata = { title: "New project" };

export default async function NewProject({ params, searchParams }: PageProps<"/[network]/new">) {
  const network = (await params).network as Network;
  const { d, proposal } = await searchParams;
  const v = await viewer();
  if (v?.network !== network) {
    return (
      <main className="desk desk-start stack authoring">
        <Link href={"/" + network + "/home"} className="back-link">
          <ArrowLeft size={16} />
          Your projects
        </Link>
        <section className="panel editor-card">
          <div className="open-hero">
            <h1>Start a project</h1>
            <Art name="safe" />
          </div>
          <div className="editor-content">
            <p className="editor-note">
              A project is your team on Yakusoku. Its treasury is the shared account your rules protect: payroll, the token, votes and
              rewards all pay from it.
            </p>
            <p className="editor-note">
              Connect the wallet that will open the project. Sign a message to save drafts and resume them on any device. No funds move
              during sign-in.
            </p>
            <SignInButton label="Connect and sign in" />
          </div>
        </section>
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
  if (d !== undefined && !initial)
    return (
      <main className="desk desk-start stack">
        <h1>Draft unavailable</h1>
        <p>Check the wallet and network that started this project.</p>
        <Link href={"/" + network + "/home#drafts"}>View your drafts →</Link>
      </main>
    );
  const reference = initial?.draft.proposal ?? proposal;
  const related =
    typeof reference === "string" && (network === "mainnet" || network === "preprod")
      ? await (await import("@/lib/server/cardano-actions")).actionInfo(network, reference).catch(() => null)
      : null;
  if (!initial && proposal && !related)
    return (
      <main className="desk desk-start stack">
        <h1>Proposal unavailable</h1>
        <p>Check the proposal and network before starting a project.</p>
        <Link className="pill" href={"/" + network + "/explore/governance"}>
          Find a proposal
        </Link>
      </main>
    );
  const [adaUsd, contacts] = await Promise.all([adaPrice(network).catch(() => null), openingContacts(v, network).catch(() => [])]);
  return (
    <CreateWizard
      key={network + v.keyHash}
      proposal={related?.row}
      contacts={contacts}
      network={network}
      lead={{ address: v.address, label: chosenName(v) ?? (network === "devnet" ? v.wallet : null) ?? "" }}
      initial={initial}
      adaUsd={adaUsd?.adaUsd ?? null}
    />
  );
}
