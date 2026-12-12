import Link from "next/link";
import { CopyTransaction, ProofCode } from "../pay/proof-actions";
import { proofPath } from "@/lib/wallet-report";
import { explorerTx, type Network } from "@/lib/networks";

export function PublicProof({ network, hash, index }: { network: Network; hash: string; index?: number }) {
  const path = proofPath(network, hash, index);
  const explorer = explorerTx(network, hash, index);
  return (
    <div className="work-proof">
      <div>
        <small>Public payment reference</small>
        <CopyTransaction hash={hash + (index === undefined ? "" : "#" + index)} />
        <div className="work-links">
          <Link href={path} prefetch={false}>
            Verify {index === undefined ? "transaction" : "output #" + index}
          </Link>
          {explorer && (
            <a href={explorer} target="_blank" rel="noreferrer">
              Open explorer ↗
            </a>
          )}
        </div>
      </div>
      <ProofCode path={path} />
    </div>
  );
}
