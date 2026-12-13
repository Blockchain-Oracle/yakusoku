"use client";

// One click to a funded Preprod wallet: makes the guest wallet (components/app/guest-wallet.tsx),
// connects it and signs in, then walks a first-time visitor through the places (try-tour.tsx).
// Before the wallet exists the page shows one card and one button; after, a compact wallet row.
import { useEffect, useState } from "react";
import { Compass } from "lucide-react";
import { Art } from "@/components/app/art";
import { CopyButton } from "@/components/app/copy-text";
import { TOUR_SEEN, TryTour } from "@/components/app/try-tour";
import { useWallet } from "@/components/app/wallet";
import { shortAddress } from "@/lib/address";
import { guestFundingAction, guestOpenAction } from "@/lib/guest-actions";
import { explorerTx } from "@/lib/networks";

type Step = { s: "idle" } | { s: "working" } | { s: "error"; message: string };
type Funding = { address: string; tx: string | null; failed: string | null };

const FAUCET = "https://docs.cardano.org/cardano-testnets/tools/faucet";

/** `children`: the "what to try" list, shown once a wallet is ready (before, the tour carries it). */
export function TryStart({ children }: { children?: React.ReactNode }) {
  const w = useWallet();
  const [step, setStep] = useState<Step>({ s: "idle" });
  const [funding, setFunding] = useState<Funding | null>(null);
  const [tour, setTour] = useState(false);
  const guest = w.connected?.id === "yakusoku";
  const ready = !!w.connected && w.signedIn;
  // A returning visitor's wallet reconnects a moment after load (wallet.tsx tries for 6 s): show that,
  // not the "make a wallet" card, meanwhile.
  const [returning, setReturning] = useState(false);
  useEffect(() => {
    if (!localStorage.getItem("yk.wallet.preprod")) return;
    setReturning(true);
    const t = setTimeout(() => setReturning(false), 6500);
    return () => clearTimeout(t);
  }, []);

  // Sign in once the guest wallet is connected (connect sets state; signIn reads it on the next render).
  useEffect(() => {
    if (step.s !== "working" || !guest || w.signedIn) return;
    void w.signIn().then((r) => (r.ok ? setStep({ s: "idle" }) : setStep({ s: "error", message: r.error ?? "Couldn't sign in." })));
  }, [step.s, guest, w]);
  useEffect(() => {
    if (step.s === "working" && w.signedIn) setStep({ s: "idle" });
  }, [step.s, w.signedIn]);

  // The first time a wallet is ready in this browser, the tour opens by itself.
  useEffect(() => {
    if (ready && !localStorage.getItem(TOUR_SEEN)) setTour(true);
  }, [ready]);

  // Show the funding transaction once the drip has sent it.
  useEffect(() => {
    if (!guest) return;
    let stop = false;
    const read = () =>
      guestFundingAction().then((r) => {
        if (!stop && r) setFunding(r);
        return r;
      });
    void read();
    const id = setInterval(() => void read().then((r) => (r?.tx || r?.failed) && clearInterval(id)), 4000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [guest]);

  const start = async () => {
    setStep({ s: "working" });
    if (!(window as unknown as { cardano?: Record<string, unknown> }).cardano?.yakusoku) {
      return setStep({ s: "error", message: "The test wallet isn't ready yet. Reload the page and try again." });
    }
    // Make it first, so a refusal (an empty drip, a busy network) reaches the visitor word for word.
    const made = await guestOpenAction();
    if (!made.ok) return setStep({ s: "error", message: made.error });
    const ok = await w.connect("yakusoku");
    if (!ok) setStep({ s: "error", message: "Couldn't make the test wallet. Try again in a moment, or connect your own Preprod wallet." });
  };

  const address = w.connected?.address ?? "";
  const tx = funding?.tx ? explorerTx("preprod", funding.tx) : null;
  const fundsLine = !guest ? (
    "Your own wallet signs here. It needs test ada on Preprod."
  ) : funding?.tx ? (
    <>
      Your test funds arrived.{" "}
      {tx && (
        <a href={tx} target="_blank" rel="noreferrer" className="underline">
          See the transaction
        </a>
      )}
    </>
  ) : funding?.failed ? (
    <span role="alert">
      The test funds couldn&apos;t be sent: {funding.failed} Use the{" "}
      <a href={FAUCET} target="_blank" rel="noreferrer" className="underline">
        public faucet
      </a>{" "}
      for this address.
    </span>
  ) : (
    "Sending your test funds: ada, plus tUSDM and LEAF while the drip holds them (about 20 seconds)."
  );

  const chip = (
    <div className="tour-chip">
      <span className="mono">{shortAddress(address)}</span>
      <CopyButton text={address} what="the wallet address" />
    </div>
  );

  // The tour's first step: the wallet as it stands.
  const walletStep = ready ? (
    <div className="tour-wallet">
      <p>
        {guest
          ? "This browser keeps a Preprod wallet for you. It signs here, without an extension, and only on the test network."
          : "You're signed in with your own wallet."}
      </p>
      {chip}
      <p className="tour-funds">{fundsLine}</p>
    </div>
  ) : (
    <div className="tour-wallet">
      <p>
        Everything here runs on Cardano&apos;s Preprod test network. Make a test wallet on this page when you want to sign something; you can look
        around without one.
      </p>
    </div>
  );

  return (
    <>
      {!ready && returning && step.s === "idle" ? (
        <div className="panel try-ready" aria-busy="true">
          <Art name="wallet" />
          <div className="try-ready-text">
            <h2>Reconnecting your wallet…</h2>
            <p>This browser has used Yakusoku before.</p>
          </div>
        </div>
      ) : ready ? (
        <div className="panel try-ready">
          <Art name="wallet" />
          <div className="try-ready-text">
            <h2>{guest ? "Your test wallet is ready" : "Your wallet is connected"}</h2>
            {chip}
            <p>{fundsLine}</p>
          </div>
          <button type="button" className="pill" onClick={() => setTour(true)}>
            <Compass className="size-4" /> Take the tour
          </button>
        </div>
      ) : (
        <div className="panel try-start">
          <Art name="wallet" />
          <h2>Try it in one click</h2>
          <p>We make a Preprod wallet for this browser, fund it with test ada and sign you in. No extension, no seed words, no cash value.</p>
          <div className="try-actions">
            <button type="button" className="pill primary" onClick={start} disabled={step.s === "working"}>
              {step.s === "working" ? "Making your wallet…" : "Make my test wallet"}
            </button>
            <button type="button" className="pill" onClick={() => w.openConnect()}>
              Use my own wallet
            </button>
          </div>
          {step.s === "error" && (
            <p role="alert" className="try-error">
              {step.message}
            </p>
          )}
          <button type="button" className="try-look" onClick={() => setTour(true)}>
            Or take the tour first
          </button>
        </div>
      )}
      {ready && children}
      <TryTour
        open={tour}
        onOpenChange={setTour}
        wallet={{ title: ready ? (guest ? "Your test wallet is ready" : "Your wallet is connected") : "Start with a test wallet", node: walletStep }}
      />
    </>
  );
}
