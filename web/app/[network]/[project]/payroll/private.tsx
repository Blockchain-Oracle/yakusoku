import Link from "next/link";
import { ArrowLeft, LockKeyhole } from "lucide-react";
import { SignInButton } from "@/components/app/ctas";
import { possessive } from "@/lib/format";

/** What a visitor gets at a project's payroll URL (W13): who it pays stays with its team. */
export function PayrollPrivate({ name, base, signedIn }: { name: string; base: string; signedIn: boolean }) {
  return (
    <main className="desk stack account-body">
      <section className="panel private-panel">
        <LockKeyhole size={22} aria-hidden />
        <div>
          <h2>Payroll is private to {possessive(name)} team</h2>
          <p>Who {name} pays, how much and when stays with its signers. Its treasury, rules and payments are public.</p>
          <div className="private-actions">
            <Link className="pill primary" href={base}>
              <ArrowLeft size={16} /> Back to {name}
            </Link>
            {!signedIn && <SignInButton label="Connect wallet" />}
          </div>
        </div>
      </section>
    </main>
  );
}
