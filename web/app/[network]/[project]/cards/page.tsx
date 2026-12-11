import Link from "next/link";
import { TabHead } from "@/components/app/account/header";
import { CardFace } from "@/components/app/cards/card-face";
import { LinkButton } from "@/components/app/ctas";
import { Glyph, Label } from "@/components/yk/bits";
import type { Network } from "@/lib/networks";
import { cardRows, cardView } from "@/lib/server/cards";
import { loadProject } from "@/lib/server/accounts";
import { listPayments } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";

export const metadata = { title: "Cards" };

export default async function CardsPage({ params }: PageProps<"/[network]/[project]/cards">) {
  const { network: n, project } = await params;
  const network = n as Network;
  await freshPayments(network, project);
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, role, viewer } = ctx;
  const base = `/${network}/${project}`;
  const [rows, items, { loaded }] = await Promise.all([cardRows(network, project), listPayments(network, project), loadProject(ctx.row)]);
  const all = await Promise.all(rows.map((c) => cardView(network, ctx.row, c, loaded, view, items)));
  const live = all.filter((c) => c.state !== "abandoned" && c.state !== "revoked" && c.state !== "expired");
  const gone = all.filter((c) => !live.includes(c));
  const mine = viewer ? all.filter((c) => c.holder.key === viewer.keyHash && !gone.includes(c)) : [];
  const signer = role === "signer" && !!viewer;

  return (
    <>
      <TabHead
        ctx={ctx}
        title="Cards."
        line="Each person spends on their own card, within its limit, without asking."
        action={signer ? <LinkButton href={`${base}/cards/new`}>Issue a card</LinkButton> : undefined}
      />
      <main className="mx-auto w-full max-w-[1264px] flex-1 space-y-12 px-4 pb-24 pt-8 sm:px-8 lg:pt-10">
        {mine.length > 0 && (
          <section aria-labelledby="yours">
            <Label>
              <span id="yours">Yours</span>
            </Label>
            <ul className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {mine.map((c) => (
                <li key={c.id}>
                  <Link href={`${base}/cards/${c.id}`} className="block rounded-[14px] transition-transform duration-200 hover:-translate-y-0.5">
                    <CardFace c={c} account={view.name} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="cards">
          <Label>
            <span id="cards">{mine.length ? "All cards" : "Cards"} · {live.length}</span>
          </Label>
          {live.length === 0 ? (
            <div className="mt-3 rounded-[18px] bg-raised p-6">
              <Glyph place="cards" size={22} />
              <p className="mt-3 max-w-[600px] text-pretty text-[15px] leading-[22px] text-ink">
                No cards yet.{" "}
                <span className="text-ink-2">
                  A card is a small wallet of its own for one person or agent: a limit each period, the payees it may pay and an end date. They pay alone with one signature; any one signer can revoke it at once and everything comes home.
                </span>
              </p>
              {!signer && <p className="mt-3 text-[13px] text-ink-3">The account&apos;s signers issue cards.</p>}
            </div>
          ) : (
            <ul className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {live.map((c) => (
                <li key={c.id}>
                  <Link href={`${base}/cards/${c.id}`} className="block rounded-[14px] transition-transform duration-200 hover:-translate-y-0.5">
                    <CardFace c={c} account={view.name} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {gone.length > 0 && (
          <section aria-labelledby="gone">
            <Label>
              <span id="gone">Revoked, expired or not issued · {gone.length}</span>
            </Label>
            <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
              {gone.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[14px]">
                  <Link href={`${base}/cards/${c.id}`} className="text-ink hover:text-blue">
                    Card {c.number} · {c.label}
                  </Link>
                  <span className="text-ink-3">{c.state === "revoked" ? "revoked, everything came home" : c.state === "expired" ? "expired" : "not issued, nothing moved"}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
