import { BackdropCover } from "@/components/backdrop";
import { cn } from "@/lib/utils";

/**
 * An account's page that opens on its cover (DESIGN: the cover band; the action box).
 * The heading sits on the account's tinted band; the page's action box is in the right column.
 * A box shorter than the heading sits inside the band, level with the heading's foot. A taller one
 * (`hang`: the empty account's deposit box, the deposit page) starts level with the heading's top and
 * hangs over the band's bottom edge, so the band still ends just under the heading.
 * Below 1024 px: heading, lead, box, aside, body.
 */
export function CoverLayout({
  head,
  lead,
  box,
  aside,
  children,
  hang = false,
  wide = false,
}: {
  head: React.ReactNode;
  /** A line about the account, on paper right under the band (the purpose). */
  lead?: React.ReactNode;
  box: React.ReactNode;
  /** The right column under the box (the money), kept in view while the body scrolls. */
  aside?: React.ReactNode;
  children: React.ReactNode;
  hang?: boolean;
  /** A 440 px right column, for a box with a form in it. */
  wide?: boolean;
}) {
  const sticky = aside ? <div className="lg:sticky lg:top-[128px]">{aside}</div> : null;
  return (
    <main className="relative isolate flex-1 overflow-x-clip">
      <div
        className={cn(
          "mx-auto grid w-full max-w-[1264px] grid-cols-1 px-4 sm:px-8 lg:grid-rows-[auto_auto_1fr]",
          wide ? "lg:grid-cols-[minmax(0,1fr)_440px] lg:gap-x-14" : "lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-x-12",
        )}
      >
        <div className="relative min-w-0 pb-10 pt-10 sm:pt-14 lg:col-start-1 lg:row-start-1 lg:pb-14">
          <BackdropCover className="absolute inset-y-0 -left-[100vw] -right-[100vw] -z-10 border-b border-hairline bg-project-tint">
            {null}
          </BackdropCover>
          {head}
        </div>
        {lead && <div className="min-w-0 pt-8 lg:col-start-1 lg:row-start-2 lg:pt-14">{lead}</div>}
        {hang ? (
          <div className="flex flex-col gap-8 pt-8 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:pt-14">
            {box}
            {sticky}
          </div>
        ) : (
          <>
            <div className="pt-8 lg:col-start-2 lg:row-start-1 lg:self-end lg:py-14">{box}</div>
            {sticky && <div className="pt-8 lg:col-start-2 lg:row-span-2 lg:row-start-2 lg:pt-14">{sticky}</div>}
          </>
        )}
        <div className={cn("min-w-0 pb-10 pt-10 lg:col-start-1 lg:row-start-3", lead ? "lg:pt-12" : "lg:pt-14")}>{children}</div>
      </div>
    </main>
  );
}
