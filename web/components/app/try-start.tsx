"use client";

// One click to a funded Preprod wallet: makes the guest wallet (components/app/guest-wallet.tsx),
// connects it and signs in, then shows its address and the test funds on their way.
import { useEffect, useState } from "react";
import { Check, Wallet } from "lucide-react";
import { useWallet } from "@/components/app/wallet";
import { guestFundingAction, guestOpenAction } from "@/lib/guest-actions";
import { explorerTx } from "@/lib/networks";

type Step = { s: "idle" } | { s: "working" } | { s: "error"; message: string };

export function TryStart() {
  const w = useWallet();
  const [step, setStep] = useState<Step>({ s: "idle" });
  const [funding, setFunding] = useState<{ address: string; tx: string | null; failed: string | null } | null>(null);
  const guest = w.connected?.id === "yakusoku";

  // Sign in once the guest wallet is connected (connect sets state; signIn reads it on the next render).
  useEffect(() => {
    if (step.s !== "working" || !guest || w.signedIn) return;
    void w.signIn().then((r) => (r.ok ? setStep({ s: "idle" }) : setStep({ s: "error", message: r.error ?? "Couldn't sign in." })));
  }, [step.s, guest, w]);
  useEffect(() => {
    if (step.s === "working" && w.signedIn) setStep({ s: "idle" });
  }, [step.s, w.signedIn]);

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

  if (guest && w.signedIn)
    return (
      <div className="panel try-start">
        <span className="try-done" aria-hidden="true">
          <Check size={16} />
        </span>
        <div>
          <h2>Your test wallet is ready</h2>
          <p className="mono">{w.connected?.address}</p>
          <p>
            {funding?.tx ? (
              <>
                250 test ada, 100 tUSDM and LEAF tokens were sent to it.{" "}
                {explorerTx("preprod", funding.tx) && (
                  <a href={explorerTx("preprod", funding.tx)!} target="_blank" rel="noreferrer" className="underline">
                    See the transaction
                  </a>
                )}
              </>
            ) : funding?.failed ? (
              <span role="alert">
                The test funds couldn&apos;t be sent: {funding.failed} Get test ada from the{" "}
                <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer" className="underline">
                  public faucet
                </a>{" "}
                for the address above.
              </span>
            ) : (
              "250 test ada, 100 tUSDM and LEAF tokens are on their way. They arrive with the next block, in about 20 seconds."
            )}
          </p>
          <p className="text-ink-2">This browser keeps the wallet. It signs for you here, and only on Preprod.</p>
        </div>
      </div>
    );

  return (
    <div className="panel try-start">
      <span className="try-icon" aria-hidden="true">
        <Wallet size={18} />
      </span>
      <div>
        <h2>Get a test wallet</h2>
        <p>One click makes a Preprod wallet for this browser, funds it with test ada and signs you in. No extension, no seed words.</p>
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
      </div>
    </div>
  );
}
