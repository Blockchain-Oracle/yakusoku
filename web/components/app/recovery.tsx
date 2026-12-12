import type { ReactNode } from "react";
import Link from "next/link";
import { Art } from "./art";

export function Recovery({ title, label, children, actions }: { title: string; label: string; children: ReactNode; actions: ReactNode }) {
  return (
    <main className="product-page recovery">
      <section className="ledger-box">
        <div className="recovery-art">
          <Art name="proof" />
        </div>
        <div className="recovery-body">
          <small>{label}</small>
          <h1>{title}</h1>
          {children}
          <div className="mt-7 flex flex-wrap gap-2">
            {actions}
            <Link className="pill" href="/status">
              Network status
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
