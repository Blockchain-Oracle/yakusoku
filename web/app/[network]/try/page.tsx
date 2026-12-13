import { redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Glyph } from "@/components/yk/bits";
import { TryStart } from "@/components/app/try-start";
import type { PlaceKey } from "@/lib/places";
import type { Network } from "@/lib/networks";

export const metadata = { title: "Try Yakusoku" };

// The judges' door (judge access): one card and one button to a funded Preprod wallet, then a first-visit
// tour in a modal (components/app/try-tour.tsx) and this short list to come back to.
const TRY: { href: string; place: PlaceKey; title: string; line: string }[] = [
  { href: "/preprod/new", place: "overview", title: "Start a project of your own", line: "Uses about ₳ 171 of test ada; most comes back" },
  { href: "/preprod/lumen-works/launch#trade", place: "token", title: "Buy a token on Minswap", line: "SPRK trades in a real Minswap V2 pool" },
  { href: "/preprod/explore/proof", place: "proof", title: "Follow a payment to its proof", line: "Who approved it and which rule allowed it" },
  { href: "/preprod/canopy-commons/govern", place: "govern", title: "Read a DAO's proposals", line: "Holders vote; the treasury pays what passes" },
  { href: "/preprod/lumen-works/campaigns", place: "campaigns", title: "Check a rewards list", line: "A campaign pays a published list of wallets" },
  { href: "/preprod/lumen-works/agents", place: "agents", title: "See how an AI agent pays", line: "Only inside its allowance card's limits" },
];

export default async function Try({ params }: PageProps<"/[network]/try">) {
  const network = (await params).network as Network;
  if (network !== "preprod") redirect("/preprod/try");
  return (
    <main className="desk desk-start try-page">
      <header className="try-head">
        <span className="network-tag">Preprod · test network</span>
        <h1>Try Yakusoku</h1>
      </header>
      <TryStart>
        <section className="try-list" aria-labelledby="try-what">
          <h2 id="try-what">What to try</h2>
          <ol>
            {TRY.map((t) => (
              <li key={t.href}>
                <a href={t.href}>
                  <Glyph place={t.place} size={18} />
                  <span>
                    <strong>{t.title}</strong>
                    <small>{t.line}</small>
                  </span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ol>
        </section>
      </TryStart>
    </main>
  );
}
