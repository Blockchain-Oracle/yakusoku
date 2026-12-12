import { addressProblem, decodeAddress } from "./address";
import type { DraftPayee } from "./draft";
import { clean, parseAmount } from "./format";
import type { Network } from "./networks";

// A lifetime total follows the payment credential, even across different stake addresses.
export function recipientIssues(rows: DraftPayee[], existingKeys: string[], network: Network, overseers: string[] = []) {
  const known = new Set(existingKeys);
  const adding = new Set<string>();
  return rows.map((row) => {
    const label = clean(row.label, 41);
    const wallet = decodeAddress(row.address);
    let address = addressProblem(row.address, network, { who: "A recipient" });
    if (!address && wallet) {
      if (overseers.includes(wallet.paymentHash)) address = "An overseer can’t be a recipient. Use another wallet.";
      else if (known.has(wallet.paymentHash)) address = "This wallet is already approved.";
      else if (adding.has(wallet.paymentHash)) address = "This wallet appears twice in your list.";
      adding.add(wallet.paymentHash);
    }
    const amount = row.total.trim();
    return {
      label: !label || label.length > 40 || label !== row.label.trim() ? "Use a name of up to 40 visible characters." : null,
      address,
      total:
        amount && (!/^\d{1,20}(\.\d{1,6})?$/.test(amount) || !parseAmount(amount, 6))
          ? "Enter a positive ADA amount with up to six decimal places."
          : null,
    };
  });
}
