import Link from "next/link";
import { TabHead } from "@/components/app/account/header";
import { NewVestingButton } from "@/components/app/vesting/new-vesting";
import { Left } from "@/components/app/live-time";
import { Chip, Glyph, Label } from "@/components/yk/bits";
import { DotMeter } from "@/components/yk/dots";
import { itemTitle } from "@/lib/item-words";
import { day, money } from "@/lib/format";
import type { Network } from "@/lib/networks";
import { listPayments } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";
import { type ScheduleView, schedulesOf } from "@/lib/server/vesting";

export const metadata = { title: "Vesting" };

const STATE: Record<ScheduleView["state"], { text: string; tone: "waiting" | "accent" | "kept" | "ink" }> = {
  scheduled: { text: "scheduled", tone: "waiting" },
  cliff: { text: "before the cliff", tone: "waiting" },
  releasing: { text: "unlocking", tone: "accent" },
  released: { text: "all unlocked", tone: "kept" },
  recoverable: { text: "recoverable", tone: "ink" },
};

export default async function VestingPage({ params }: PageProps<"/[network]/[project]/vesting">) {
  const { network: n, project } = await params;
  const network = n as Network;
  await freshPayments(network, project);
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, role, viewer } = ctx;
  const base = `/${network}/${project}`;
  const [{ found }, rows] = await Promise.all([schedulesOf(ctx.row), listPayments(network, project)]);
  const schedules = found.map((f) => f.view).sort((a, b) => a.start - b.start);
  const waiting = rows.filter((p) => (p.kind === "vesting" || p.kind === "stop") && ["collecting", "ready", "sending"].includes(p.state));
  const units = ["lovelace", ...view.deposits.flatMap((d) => d.names.map((nm) => d.policy + nm))];
  const signer = role === "signer" && viewer;
  const now = Date.now();

  return (
    <>
      <TabHead
        ctx={ctx}
        title="Vesting."
        line="Money promised over time, unlocking on dates the chain keeps."
        action={signer ? <NewVestingButton network={network} view={view} you={viewer.keyHash} units={units} /> : undefined}
      />
      <main className="mx-auto w-full max-w-[1264px] flex-1 space-y-12 px-4 pb-24 pt-8 sm:px-8 lg:pt-10">
        {waiting.length > 0 && (
          <section aria-labelledby="waiting">
            <Label>
              <span id="waiting">Waiting for signatures · {waiting.length}</span>
            </Label>
            <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
              {waiting.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0 text-[14px] leading-5">
                    <span className="mr-2 font-mono text-[11.5px] text-ink-3">{itemTitle(p.kind, p.number)}</span>
                    <span className="text-ink">{p.reason}</span>
                  </div>
                  <Link href={`/${network}/sign/${p.id}`} className="text-[13.5px] text-blue hover:underline">
                    {(p.signed as string[]).length} of {(p.signers as string[]).length} signed · open
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="schedules">
          <Label>
            <span id="schedules">Schedules · {schedules.length}</span>
          </Label>
          {schedules.length === 0 ? (
            <div className="mt-3 rounded-[18px] bg-raised p-6">
              <Glyph place="vesting" size={22} />
              <p className="mt-3 max-w-[560px] text-pretty text-[15px] leading-[22px] text-ink">
                Nothing vesting yet. <span className="text-ink-2">A vesting locks money for one payee with a start, an optional cliff and an end; they claim it as it unlocks, from a page anyone can check.</span>
              </p>
              {!signer && <p className="mt-3 text-[13px] text-ink-3">The account&apos;s signers create vestings.</p>}
            </div>
          ) : (
            <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              {schedules.map((s) => {
                const total = BigInt(s.total);
                const vested = BigInt(s.vested);
                const pct = total > 0n ? Number((vested * 1000n) / total) / 10 : 0;
                const st = STATE[s.state];
                return (
                  <li key={s.id}>
                    <Link href={`${base}/vesting/${s.id}`} className="block rounded-[18px] bg-raised p-5 transition-colors duration-200 hover:bg-sheet">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate text-[15px] text-ink">{s.recipient.label}</div>
                          <div className="mt-0.5 font-mono text-[13px] text-ink-2">{money(s.unit, s.total).text}</div>
                        </div>
                        <Chip tone={st.tone}>{st.text}</Chip>
                      </div>
                      <div className="mt-4">
                        <DotMeter value={pct} total={100} segments={40} label={`${pct}% unlocked`} />
                        <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 font-mono text-[11px] text-ink-3">
                          <span>
                            <span className="text-ink">{money(s.unit, s.vested).text}</span> unlocked
                          </span>
                          <span>
                            {s.next && s.next > now && s.state !== "releasing" ? (
                              <>
                                next in <Left to={s.next} refresh={false} />
                              </>
                            ) : (
                              `ends ${day(s.end)}`
                            )}
                          </span>
                        </div>
                      </div>
                      <div className="mt-3 text-[12.5px] text-ink-2">{s.stoppable ? "The account can stop it" : "Nobody can stop it"}</div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
