import { PlainBar, PlainFooter } from "@/components/plain-bar";
import { ArrowUpRight } from "lucide-react";
import { examples, sources, positioning } from "@/lib/intro";
import { Walkthrough } from "./walkthrough";
import "./demo.css";

export const metadata = {
  title: "Project walkthrough",
  description: "Follow Keta Studio’s invoice from two approvals to a public receipt. Inspect Lumen’s liquidity lock and a community vote at Canopy Commons.",
};

export default function Demo() {
  return (
    <>
      <PlainBar />
      <main className="tour">
        <header>
          <span>Yakusoku · Product walkthrough</span>
          <h1>From approval to receipt<span>.</span></h1>
          <p>Once a team agrees on a budget, what keeps payments within it? Follow Kojo’s invoice and see what he can check for himself.</p>
        </header>
        <Walkthrough />
        <p className="tour-note">
          Silent screen recording with English captions and test funds. The payroll and AI examples are captures from local Devnet.
          The three public projects run on Cardano Preprod.
        </p>
        <section aria-labelledby="demo-follow">
          <h2 id="demo-follow">Check the records yourself</h2>
          <p>Open any of these examples without signing in.</p>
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
              <dd>Liqwid DAO proposed a <a href={sources.budget}>$1.61 million salary budget</a> with borrowing capped at $134,167 per month. In a separate <a href={sources.vesting}>token sale discussion</a>, the team set out a quarterly release schedule for investors.</dd>
            </div>
            <div>
              <dt>Who can move funds?</dt>
              <dd>In September 2026, <a href={sources.empowa}>Empowa reported unauthorized transfers</a> from three project wallets involving roughly 143,700 ADA, 36,000 NIGHT and 4.24 million EMP.</dd>
            </div>
            <div>
              <dt>How can members check?</dt>
              <dd><a href={sources.amaru}>Amaru built treasury contracts</a> that restrict spending by budget and require a second approval. Members can follow the payments in a public transaction journal.</dd>
            </div>
          </dl>
          <p>We wanted a team to be able to set rules like these without writing its own contracts. The walkthrough uses independent test projects so you can inspect the rules and the results yourself.</p>
        </section>
      </main>
      <PlainFooter />
    </>
  );
}
