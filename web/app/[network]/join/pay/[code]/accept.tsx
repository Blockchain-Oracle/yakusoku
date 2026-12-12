"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useWallet } from "@/components/app/wallet";
import { SignInButton } from "@/components/app/ctas";
import { utf8ToHex } from "@/lib/wallet/cip30";
import type { Network } from "@/lib/networks";
import { devnetSignDataAction } from "@/lib/actions";
import { signText, acceptTerms, askForEdits } from "@/app/[network]/[project]/payroll/actions";

export function Accept({ network, code, email }: { network: Network; code: string; email: boolean }) {
  const w = useWallet(),
    router = useRouter();
  const [name, set] = useState(""),
    [address, enter] = useState(""),
    [busy, setBusy] = useState(false),
    [error, report] = useState("");
  const [changes, ask] = useState(false),
    [reason, edit] = useState("");
  if (!w.connected || !w.signedIn)
    return (
      <div className="mb-5">
        <SignInButton label="Connect payout wallet" />
        <small className="mt-3">Sign a message to prove you own the address. There’s no fee.</small>
      </div>
    );
  return (
    <form
      className="pay-fields"
      onSubmit={async (e) => {
        e.preventDefault();
        const c = w.connected;
        if (!c || !w.signedIn || busy) return;
        setBusy(true);
        report("");
        try {
          if (changes) {
            const result = await askForEdits(network, code, address, reason);
            if (!result.ok) return report(result.error);
            router.replace("/" + network + "/explore/wallet/pay");
            return;
          }
          const text = await signText(network, code, name);
          if (!text.ok) return report(text.error);
          const payload = utf8ToHex(text.value);
          let signed: { key: string; signature: string };
          if (c.kind === "devnet") {
            const result = await devnetSignDataAction(c.name, payload);
            if (!result.ok) return report(result.error);
            signed = result.value;
          } else signed = await c.api.signData(c.addressHex || c.address, payload);
          const result = await acceptTerms(network, code, name, address, { key: signed.key, signature: signed.signature });
          if (!result.ok) return report(result.error);
          router.replace("/" + network + "/explore/wallet/pay");
        } catch {
          report("Couldn’t confirm acceptance. Check My pay before signing again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div>
        <b>Verified payout wallet</b>
        <small className="break-all font-mono mt-1">{w.connected.address}</small>
      </div>
      {email && (
        <label>
          Invited email
          <input type="email" required autoComplete="email" value={address} onChange={(e) => enter(e.target.value)} />
        </label>
      )}
      {changes ? (
        <label>
          What needs to change?
          <textarea required maxLength={280} value={reason} onChange={(e) => edit(e.target.value)} />
        </label>
      ) : (
        <>
          <label>
            Type your full name
            <input autoComplete="name" maxLength={80} required value={name} onChange={(e) => set(e.target.value)} />
          </label>
          <p>Signing accepts these terms and sends your address to the project’s signers. No money moves.</p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="pill primary" disabled={busy || !(changes ? reason : name).trim()}>
        {busy ? "Please wait…" : changes ? "Request revised terms" : "Accept and sign"}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          ask(!changes);
          report("");
        }}
      >
        {changes ? "Back to signing" : "Ask for changes"}
      </button>
      {changes && <small>This closes the current invitation. The project can send a new version.</small>}
    </form>
  );
}
