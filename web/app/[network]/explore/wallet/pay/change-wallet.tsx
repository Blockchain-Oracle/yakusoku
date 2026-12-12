"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Network } from "@/lib/networks";
import { useWallet } from "@/components/app/wallet";
import { devnetSignDataAction } from "@/lib/actions";
import { utf8ToHex } from "@/lib/wallet/cip30";
import { openChange, authorizeChange } from "./wallet-actions";

export function ChangeAddress({
  network,
  project,
  agreement,
  locked,
}: {
  network: Network;
  project: string;
  agreement: string;
  locked: boolean;
}) {
  const { connected, signedIn } = useWallet();
  const router = useRouter();
  const [error, report] = useState("");
  const [busy, working] = useState(false);
  return (
    <details>
      <summary>Change payout wallet</summary>
      {locked ? (
        <p>Wallet changes are locked while pay is due or a payment is awaiting confirmation.</p>
      ) : (
        <form
          className="pay-fields mt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || !connected || !signedIn) return;
            const address = String(new FormData(e.currentTarget).get("address") ?? "").trim();
            working(true);
            report("");
            try {
              const result = await openChange(network, project, agreement, address);
              if (!result.ok) return report(result.error);
              const payload = utf8ToHex(result.message);
              const proof =
                connected.kind === "devnet"
                  ? await devnetSignDataAction(connected.name, payload).then((r) => {
                      if (!r.ok) throw Error(r.error);
                      return r.value;
                    })
                  : await connected.api.signData(connected.addressHex || connected.address, payload);
              const done = await authorizeChange(network, project, agreement, address, {
                key: proof.key,
                signature: proof.signature,
              });
              if (!done.ok) return report(done.error);
              router.refresh();
            } catch {
              report("The change wasn’t confirmed. Check My pay before retrying.");
            } finally {
              working(false);
            }
          }}
        >
          <label>
            New payout address
            <textarea
              name="address"
              required
              maxLength={200}
              rows={4}
              placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"}
            />
          </label>
          <small>
            Sign this request with your current wallet. Payroll waits while the new wallet accepts the terms and your team approves.
            Existing schedules and previous payments stay with this address.
          </small>
          <button className="pill" disabled={busy || !signedIn}>
            {busy ? "Checking…" : "Sign request"}
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </details>
  );
}
