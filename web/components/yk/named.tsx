import Link from "next/link";
import { Fragment } from "react";
import type { AccountView } from "@/lib/server/accounts";

export type NamedPerson = { label: string; href: string };

/** The people an account names (signers, overseers, payees), each linking to its group on People. */
export function peopleOf(view: Pick<AccountView, "members" | "overseers" | "payees">, base: string): NamedPerson[] {
  const out = new Map<string, NamedPerson>();
  for (const m of view.members) out.set(m.label, { label: m.label, href: `${base}/people#signers` });
  for (const o of view.overseers) out.set(o.label, { label: o.label, href: `${base}/people#overseers` });
  for (const p of view.payees) if (!out.has(p.label)) out.set(p.label, { label: p.label, href: `${base}/people#payees` });
  // Longest first, so "Kwame Asante" wins over "Kwame".
  return [...out.values()].filter((p) => p.label.trim().length > 1).sort((a, b) => b.label.length - a.label.length);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A sentence with every person it names linked to People, with a link's look (every mention of a
 * thing leads to it). Words that only contain a name ("Leading") are left alone.
 */
export function Named({ text, people }: { text: string; people: NamedPerson[] }) {
  if (!people.length) return <>{text}</>;
  const by = new Map(people.map((p) => [p.label, p]));
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${people.map((p) => escape(p.label)).join("|")})(?![\\p{L}\\p{N}])`, "gu");
  const parts = text.split(re);
  return (
    <>
      {parts.map((part, i) => {
        const p = i % 2 === 1 ? by.get(part) : undefined;
        return p ? (
          <Link
            key={i}
            href={p.href}
            className="underline decoration-ink-3/45 decoration-dotted underline-offset-[3px] transition-colors hover:text-blue hover:decoration-solid"
          >
            {part}
          </Link>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        );
      })}
    </>
  );
}
