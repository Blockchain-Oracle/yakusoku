import { PlainBar, PlainFooter } from "@/components/plain-bar";
import { ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import { examples, sources, positioning } from "@/lib/intro";
import { Walkthrough } from "./walkthrough";
import "./demo.css";

const description = "Watch Yakusoku’s mainnet treasury in action, then follow an invoice, a liquidity lock and a vote with test funds.";
const title = "From approval to receipt · Yakusoku";
const url = "https://yakusoku.ink/demo";
const cover = { url: url + "/cover.jpg", width: 1920, height: 1080, alt: "Abu with a confirmed 1.25 ADA treasury payment on Cardano mainnet" };

export const metadata: Metadata = {
  title: "Project walkthrough",
  description,
  alternates: { canonical: url },
  openGraph: { type: "website", title, description, url, images: [cover] },
  twitter: { card: "summary_large_image", title, description, images: [cover] },
};

export default async function Demo({ searchParams }: PageProps<"/demo">) {
  const { t } = await searchParams;
  const start = typeof t === "string" && /^\d{1,3}$/.test(t) && Number(t) < 173 ? Number(t) : null;
  return (
    <>
      <PlainBar />
      <main className="tour">
        <header>
          <span>Yakusoku · 2 min 53 sec · English captions</span>
          <h1>From approval to receipt<span>.</span></h1>
          <p>How does a team stay within budget on payday? See what Cardano checks before the payment and what the recipient can verify afterwards.</p>
        </header>
        <Walkthrough start={start} />
        <p className="tour-note">
          Abu presents the demo. An ElevenLabs voice explains the agent’s allowance and walks through Kojo’s receipt.
          English captions are included in the video. <a href="/demo/captions.vtt" download>Download captions</a>
        </p>
        <section className="tour-mainnet" aria-labelledby="demo-live">
          <h2 id="demo-live">On Cardano mainnet</h2>
          <p>We deposited real ADA into the Yakusoku treasury, paid our own project wallet, then locked and claimed 2 ADA. Open any receipt without connecting a wallet.</p>
          <div className="tour-records">
            <a href="/mainnet/explore/proof?receipt=e3d602e96216bd08b6bd0e5066fd9c60d41de669c85bfb35c12580e1a4b1e53a">Deposit · 3 ADA <ArrowUpRight /></a>
            <a href="/mainnet/explore/proof?receipt=bb90992c04e71708588ee5439fffdca2f5fe4916b09b46fc139e2836b3713d74">Payment · 1.25 ADA <ArrowUpRight /></a>
            <a href="/mainnet/explore/proof?receipt=997318c882d7f4383ace681848180def775eec1edd29af25b3529e16c59b9301">Timed lock · 2 ADA <ArrowUpRight /></a>
            <a href="/mainnet/explore/proof?receipt=8f7d3ec531d46420868280fd5e4e5a8e96f9282fd9f04ba8350ba7fb85706b82">Claim after unlocking <ArrowUpRight /></a>
          </div>
          <a className="pill primary" href="/mainnet/yakusoku">View the treasury <ArrowUpRight size={17} /></a>
          <p className="tour-risk">Mainnet beta is unaudited. Use small amounts.</p>
        </section>
        <section aria-labelledby="demo-follow">
          <h2 id="demo-follow">Explore with test funds</h2>
          <p>Keta Studio, Lumen Works and Canopy Commons run on Preprod. The payroll and assistant scenes use a local development network.</p>
          <div className="tour-records">
            <a href={examples.invoice}>Kojo’s invoice payment <ArrowUpRight /></a>
            <a href={examples.lock}>Lumen’s pool lock <ArrowUpRight /></a>
            <a href={examples.vote}>Canopy’s proposals <ArrowUpRight /></a>
          </div>
          <a className="pill primary" href="/preprod/try">Try a test wallet <ArrowUpRight size={17} /></a>
        </section>
        <section className="tour-background" aria-labelledby="background">
          <h2 id="background">Why we built Yakusoku</h2>
          <p>{positioning} These public records illustrate the decisions a project faces.</p>
          <dl>
            <div>
              <dt>Who sets the limits?</dt>
              <dd>Liqwid DAO, the community governing a Cardano lending protocol, proposed a <a href={sources.budget}>$1.61 million salary budget</a> with borrowing capped at $134,167 per month. In a separate <a href={sources.vesting}>token sale discussion</a>, the team set out a quarterly release schedule for investors.</dd>
            </div>
            <div>
              <dt>Who can move funds?</dt>
              <dd>In September 2026, housing finance company <a href={sources.empowa}>Empowa reported unauthorized transfers</a> from three project wallets involving roughly 143,700 ADA, 36,000 NIGHT and 4.24 million EMP.</dd>
            </div>
            <div>
              <dt>How can members check?</dt>
              <dd>The developers of Amaru, an open-source Cardano node, <a href={sources.amaru}>built treasury contracts</a> that restrict spending by budget and require a second approval. Members can follow the payments in a public transaction journal.</dd>
            </div>
          </dl>
          <p>We wanted a team to be able to set rules like these without writing its own contracts. The test projects are independent demonstrations. You can also <a href="/mainnet/explore/governance?view=daos">browse the mainnet DAO directory</a>.</p>
        </section>
      </main>
      <PlainFooter />
    </>
  );
}
