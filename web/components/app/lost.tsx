import Link from "next/link";
import { Recovery } from "./recovery";

export function Lost({ network }: { network?: string }) {
  return (
    <Recovery
      label="404 · Yakusoku"
      title="We couldn’t find this page"
      actions={
        <>
          <Link href={network ? "/" + network + "/home" : "/"} className="pill primary">
            {network ? "Your projects" : "Go home"}
          </Link>
          {network && network !== "preprod" && (
            <Link href="/preprod/home" className="pill">
              Try Preprod
            </Link>
          )}
        </>
      }
    >
      <p>The link may have changed. Check the address and the network where the account was opened.</p>
    </Recovery>
  );
}
