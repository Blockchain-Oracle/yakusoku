import { YakusokuMark } from "@/components/mark";
import { ThemeToggle } from "@/components/theme-toggle";

/** The bar of the pages outside a network (Status, the component gallery): the same gutter as the app's, and a way in. */
export function PlainBar() {
  return (
    <header className="sticky top-0 z-10 border-b border-hairline bg-paper/80 backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-[1264px] items-center gap-1.5 px-4 sm:px-8">
        <YakusokuMark />
        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
          <a href="/preprod/home" className="ml-1 inline-flex h-9 items-center rounded-md border border-hairline bg-raised px-3.5 text-[13.5px] text-ink transition-colors hover:bg-sheet">
            Open the app
          </a>
        </div>
      </div>
    </header>
  );
}
