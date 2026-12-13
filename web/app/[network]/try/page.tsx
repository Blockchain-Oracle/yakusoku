import { redirect } from "next/navigation";
import { NETWORK, type Network } from "@/lib/networks";
import { TryStart } from "@/components/app/try-start";

export const metadata = { title: "Try Yakusoku" };

// The judges' door (judge access): a funded Preprod wallet in one click, then a short list of what to try.
const TRY = [
  {
    href: "/preprod/new",
    title: "Start a project of your own",
    body: "Pick a kind, name who signs and set the spending rules. Your wallet signs it; Cardano holds the rules. Opening uses about ₳ 171 of the test ada, most of it returned if the project closes. Choose Token project to issue your own token in the same sitting.",
  },
  {
    href: "/preprod/lumen-works/launch#trade",
    title: "Buy a launched token on Minswap",
    body: "Lumen Spark (SPRK) trades in a real Minswap V2 pool. Place an order with live pricing, watch it, or cancel it and get your ada back.",
  },
  {
    href: "/preprod/explore/proof",
    title: "Follow a payment to its proof",
    body: "Every payment has a public receipt: who approved it, which rule allowed it, and the transaction on Cardano.",
  },
  {
    href: "/preprod/canopy-commons/govern",
    title: "Read a DAO's proposals",
    body: "Canopy Commons' token holders vote, and its treasury pays only what passes.",
  },
  {
    href: "/preprod/lumen-works/campaigns",
    title: "Check a rewards list",
    body: "A campaign pays a published list of wallets. Anyone can open the list and see who gets what.",
  },
  {
    href: "/preprod/lumen-works/agents",
    title: "See how an AI agent pays",
    body: "An agent gets an allowance card from the treasury and can only spend inside its limits.",
  },
];

export default async function Try({ params }: PageProps<"/[network]/try">) {
  const network = (await params).network as Network;
  if (network !== "preprod") redirect("/preprod/try");
  return (
    <main className="desk desk-start stack">
      <div className="desk-row">
        <div>
          <span className="network-tag">{NETWORK[network].label}</span>
          <h1>Try Yakusoku</h1>
          <p className="mt-2 max-w-[60ch] text-ink-2">
            Everything here runs on Cardano&apos;s Preprod test network, with real transactions and test ada that has no cash value. You don&apos;t
            need a wallet extension or an account.
          </p>
        </div>
      </div>
      <TryStart />
      <section className="try-list" aria-label="What to try">
        <h2>What to try</h2>
        <ol>
          {TRY.map((t) => (
            <li key={t.href}>
              <a href={t.href}>
                <strong>{t.title}</strong>
                <span>{t.body}</span>
              </a>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
