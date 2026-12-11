/** Who can resume a paused account: the overseers' threshold, or the signers' when it has none (ACC-11). */
export function resumersOf(v: { overseers: { label: string }[]; overseerThreshold: number; members: unknown[]; threshold: number }): string {
  if (v.overseers.length === 1) return `its overseer, ${v.overseers[0]!.label},`;
  if (v.overseers.length) return `${v.overseerThreshold} of its ${v.overseers.length} overseers`;
  return `${v.threshold} of its ${v.members.length} signers`;
}

/** A paused account, said on every tab: what stops, what doesn't, and who can resume it. */
export function PausedStrip({ name, resumers }: { name: string; resumers: string }) {
  return (
    <div role="status" className="border-b border-hairline bg-sunken">
      <div className="mx-auto flex w-full max-w-[1264px] items-start gap-2.5 px-4 py-3 sm:px-8">
        <span className="mt-[7px] size-2 shrink-0 rounded-[2px] bg-waiting" aria-hidden />
        <p className="text-[14px] leading-[21px] text-ink-2">
          <span className="text-waiting-text">Paused.</span> Nothing leaves {name} until {resumers} resume it. Deposits still land, and schedules already made
          keep paying the people they name.
        </p>
      </div>
    </div>
  );
}
