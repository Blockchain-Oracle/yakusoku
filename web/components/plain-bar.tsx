import { YakusokuMark } from "@/components/mark";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";

// A network-independent shell for recovery and live infrastructure information.
export function PlainBar() {
  return (
    <header className="product-bar">
      <div className="product-nav">
        <YakusokuMark />
        <Link className="pill primary ml-auto" href="/preprod/home">
          Open app <ArrowUpRight size={16} />
        </Link>
      </div>
    </header>
  );
}

export function PlainFooter({ status = false }: { status?: boolean }) {
  return (
    <footer className="site-foot">
      <YakusokuMark />
      <nav aria-label="More">
        <Link href="/preprod/home">Accounts</Link>
        <Link href="/preprod/explore">Explore</Link>
        <a href="/docs">Docs</a>
        {status ? (
          <a href="https://demeter.run" target="_blank" rel="noreferrer">
            Public network data by Demeter
          </a>
        ) : (
          <Link href="/status">Status</Link>
        )}
      </nav>
      {status ? (
        <a href="/api/health">
          Health <ArrowUpRight size={15} />
        </a>
      ) : (
        <Link href="/preprod/explore/proof">Public proof</Link>
      )}
    </footer>
  );
}
