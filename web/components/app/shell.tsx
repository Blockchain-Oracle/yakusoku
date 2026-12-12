"use client";

// The shell (SHELL-06, SHELL-08, SHELL-14, NET-01, NET-11): a 56 px top bar on every page under a
// network (mark, project switcher, network pill, theme, bell, wallet), the project's tab row, the
// banners that say when the chain or the connection is behind, and the live refresher: every open
// screen re-reads the server when a block lands or something of ours changes.

import { Bell, Check, ChevronDown, ChevronLeft, ChevronRight, Plus, Settings } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { bellAction, markReadAction } from "@/lib/actions";
import { NETWORK, type Network } from "@/lib/networks";
import { relative, possessive } from "@/lib/format";
import { cn } from "@/lib/utils";
import { projectVars } from "@/lib/look/palette";
import { setPageProject } from "@/lib/look/theme";
import { setPageAccount, usePageAccount } from "@/lib/page-account";
import { Chip, Glyph } from "@/components/yk/bits";
import { YakusokuMark } from "@/components/mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { useOnline } from "@/lib/use-online";
import { useWallet, WalletButton } from "./wallet";

export type SwitcherProject = { slug: string; name: string; color: string | null; role: string | null };
export type NetworkChoice = { network: Network; open: boolean; reason: string | null };

/** An account's pages in its own colour: the cover band, the tabs and the grain behind them. */
export function ProjectColour({ color, slug, children }: { color: string | null; slug?: string; children: React.ReactNode }) {
  useLayoutEffect(() => {
    setPageProject(color);
    return () => setPageProject(null);
  }, [color]);
  // A page whose route doesn't name its account (a payment's signing page) names it here, for the top bar.
  useLayoutEffect(() => {
    if (!slug) return;
    setPageAccount(slug);
    return () => setPageAccount(null);
  }, [slug]);
  return (
    <div data-project style={projectVars(color)} className="flex flex-1 flex-col">
      {children}
    </div>
  );
}

/** An account's mark: its initial in a tile of its own colour (Cardano blue when it set none). */
export function ProjectMark({ name, color, size = 28 }: { name: string; color?: string | null; size?: number }) {
  return (
    <span
      data-project
      className="inline-grid shrink-0 place-items-center font-medium text-white"
      style={{ ...projectVars(color), width: size, height: size, borderRadius: Math.round(size * 0.24), background: "var(--project)", fontSize: size * 0.46, letterSpacing: "-0.04em" }}
      aria-hidden
    >
      {(name.trim()[0] ?? "·").toUpperCase()}
    </span>
  );
}

/** How long the follower needs for `blocks`: it reads about 60 headers a second at Demeter's free rate. */
const catchUp = (blocks: number) => {
  const min = Math.ceil(blocks / 60 / 60);
  return min <= 1 ? "a minute" : `${min} minutes`;
};

export function TopBar({ projects, networks, closed = false }: { projects: SwitcherProject[]; networks: NetworkChoice[]; closed?: boolean }) {
  const w = useWallet();
  const params = useParams<{ project?: string }>();
  const pathname = usePathname();
  const pageAccount = usePageAccount();
  const slug = params.project ?? pageAccount ?? undefined;
  const current = slug ? projects.find((p) => p.slug === slug) : undefined;
  const homeHref = `/${w.network}/home`;
  return (
    <header className="sticky top-0 z-40 border-b border-hairline bg-paper/72 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-[1264px] items-center gap-1.5 px-4 sm:px-8">
        <YakusokuMark compact={!!current} />
        {current ? (
          <>
            <span className="mx-1 text-ink-faint" aria-hidden>
              /
            </span>
            <ProjectSwitcher current={current} projects={projects} />
          </>
        ) : closed ? null : (
          <nav className="ml-3 hidden items-center gap-1 md:flex" aria-label="Your places">
            <Link
              href={homeHref}
              className={cn("rounded-md px-2.5 py-1.5 text-[13.5px] text-ink-2 transition-colors duration-200 hover:bg-sunken hover:text-ink", pathname === homeHref && "text-ink")}
              aria-current={pathname === homeHref ? "page" : undefined}
            >
              Home
            </Link>
            <Link
              href={`/${w.network}/new`}
              className={cn("rounded-md px-2.5 py-1.5 text-[13.5px] text-ink-2 transition-colors duration-200 hover:bg-sunken hover:text-ink", pathname.startsWith(`/${w.network}/new`) && "text-ink")}
            >
              New account
            </Link>
          </nav>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <NetworkPill networks={networks} />
          <ThemeToggle />
          {!closed && w.session && <BellButton />}
          {!closed && <WalletButton />}
        </div>
      </div>
    </header>
  );
}

function ProjectSwitcher({ current, projects }: { current: SwitcherProject; projects: SwitcherProject[] }) {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const mine = projects.filter((p) => p.role);
  return (
    <div className="relative min-w-0">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex min-w-0 max-w-full items-center gap-2 rounded-md px-1.5 py-1 transition-colors duration-200 hover:bg-sunken"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <ProjectMark name={current.name} color={current.color} size={22} />
        <span className="min-w-0 max-w-[16ch] truncate text-[14px] text-ink max-[479px]:sr-only sm:max-w-[28ch]">{current.name}</span>
        {current.role && <Chip className="hidden h-[18px] px-1.5 text-[10px] sm:inline-flex">{current.role}</Chip>}
        <ChevronDown className="size-3.5 shrink-0 text-ink-3" strokeWidth={1.8} />
      </button>
      {open && (
        <>
          <button className="fixed inset-0 z-40 cursor-default" aria-hidden tabIndex={-1} onClick={() => setOpen(false)} />
          <div role="menu" className="rise absolute left-0 top-10 z-50 w-[280px] rounded-xl bg-sheet p-2 shadow-[var(--shadow-float)]">
            <div className="t-label px-2.5 pb-1 pt-1.5">{mine.length ? "Your accounts" : "Accounts"}</div>
            {(mine.length ? mine : projects).map((p) => (
              <Link
                key={p.slug}
                role="menuitem"
                href={`/${w.network}/${p.slug}`}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-md px-2.5 py-2 hover:bg-sunken"
              >
                <ProjectMark name={p.name} color={p.color} size={20} />
                <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink">{p.name}</span>
                {p.role && <span className="text-[12px] text-ink-3">{p.role}</span>}
                {p.slug === current.slug && <Check className="size-3.5 text-blue" />}
              </Link>
            ))}
            <div className="my-1 h-px bg-hairline" />
            <Link href={`/${w.network}/new`} role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-md px-2.5 py-2 text-[13.5px] text-ink hover:bg-sunken">
              <Plus className="size-3.5 text-ink-3" /> New account
            </Link>
            <Link href={`/${w.network}/home`} role="menuitem" onClick={() => setOpen(false)} className="block rounded-md px-2.5 py-2 text-[13.5px] text-ink hover:bg-sunken">
              Home
            </Link>
          </div>
        </>
      )}
    </div>
  );
}

function NetworkPill({ networks }: { networks: NetworkChoice[] }) {
  const w = useWallet();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const meta = NETWORK[w.network];
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="mr-1 rounded-full" aria-label={`Network: ${meta.label}. Change`} aria-expanded={open}>
        <Chip pill className="cursor-pointer bg-sheet text-ink-2 ring-1 ring-inset ring-hairline hover:bg-sunken">
          {meta.label}
          <ChevronDown className="-mr-0.5 size-3" aria-hidden />
        </Chip>
      </button>
      {open && (
        <>
          <button className="fixed inset-0 z-40 cursor-default" aria-hidden tabIndex={-1} onClick={() => setOpen(false)} />
          <div role="menu" className="rise fixed inset-x-3 top-16 z-50 rounded-xl bg-sheet p-2 shadow-[var(--shadow-float)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-10 sm:w-[300px]">
            <div className="t-label px-2.5 pb-1 pt-1.5">Network</div>
            {networks.map((n) => (
              <button
                key={n.network}
                role="menuitem"
                disabled={!n.open}
                onClick={() => {
                  setOpen(false);
                  if (n.network !== w.network) router.push(`/${n.network}/home`);
                }}
                className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-sunken disabled:cursor-not-allowed disabled:hover:bg-transparent"
              >
                <span className="mt-[3px] size-3.5 shrink-0">{n.network === w.network && <Check className="size-3.5 text-blue" />}</span>
                <span className="min-w-0">
                  <span className={cn("block text-[13.5px]", n.open ? "text-ink" : "text-ink-3")}>{NETWORK[n.network].label}</span>
                  <span className="block text-[12px] leading-[17px] text-ink-3">
                    {n.open ? (n.network === "devnet" ? "This machine only: a restart starts a new chain." : NETWORK[n.network].test ? "Test money, real rules." : "Real money.") : n.reason}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

type BellItem = { id: number; title: string; body: string | null; href: string | null; createdAt: string; read: boolean };

function BellButton() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<BellItem[] | null>(null);
  const load = () => void bellAction().then((r) => setItems(r.ok ? r.value : []));
  useEffect(load, []);
  useEffect(() => {
    const on = () => load();
    window.addEventListener("yk:notification", on);
    return () => window.removeEventListener("yk:notification", on);
  }, []);
  const unread = items?.filter((i) => !i.read).length ?? 0;
  return (
    <div className="relative">
      <button
        onClick={() => {
          setOpen((o) => !o);
          load();
        }}
        className="relative grid size-9 place-items-center rounded-md text-ink-2 transition-colors duration-200 hover:bg-sunken hover:text-ink"
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
      >
        <Bell className="size-[17px]" strokeWidth={1.6} />
        {unread > 0 && (
          <span className="absolute right-1 top-1 grid h-[15px] min-w-[15px] place-items-center rounded-[4px] bg-blue px-1 font-mono text-[9.5px] leading-none text-white dark:text-[#0b1020]">
            {unread}
          </span>
        )}
      </button>
      {open && (
        <>
          <button className="fixed inset-0 z-40 cursor-default" aria-hidden tabIndex={-1} onClick={() => setOpen(false)} />
          <div className="rise fixed inset-x-3 top-16 z-50 rounded-xl bg-sheet p-2 shadow-[var(--shadow-float)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[360px]">
            <div className="flex items-center justify-between px-2.5 pb-1 pt-1.5">
              <span className="t-label">Notifications</span>
              {unread > 0 && (
                <button onClick={() => void markReadAction().then(load)} className="text-[12.5px] text-blue hover:underline">
                  Mark all read
                </button>
              )}
            </div>
            {items === null ? (
              <div className="px-2.5 py-6 text-center text-[13px] text-ink-3">Loading…</div>
            ) : items.length === 0 ? (
              <div className="px-2.5 py-6 text-center text-[13px] leading-5 text-ink-3">Nothing yet. Requests to sign and payments that land show here.</div>
            ) : (
              <ul className="max-h-[60dvh] overflow-y-auto">
                {items.map((i) => (
                  <li key={i.id}>
                    <a
                      href={i.href ?? "#"}
                      onClick={() => void markReadAction(i.id)}
                      className="flex gap-2.5 rounded-md px-2.5 py-2.5 hover:bg-sunken"
                    >
                      <span className={cn("mt-[6px] size-[7px] shrink-0 rounded-[2px]", i.read ? "bg-transparent" : "bg-blue")} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] leading-[18px] text-ink">{i.title}</span>
                        {i.body && <span className="mt-0.5 block truncate text-[12.5px] text-ink-2">{i.body}</span>}
                        <span className="mt-0.5 block text-[11.5px] text-ink-3">{relative(Date.parse(i.createdAt))}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export type TabDef = { key: string; label: string; href: string; place?: Parameters<typeof Glyph>[0]["place"]; count?: number };

export function ProjectTabs({ tabs, operator, settingsHref, active: forced }: { tabs: TabDef[]; operator: boolean; settingsHref: string; active?: string }) {
  const pathname = usePathname();
  const active = forced ?? [...tabs].sort((a, b) => b.href.length - a.href.length).find((t) => pathname === t.href || pathname.startsWith(`${t.href}/`))?.key;
  const row = useRef<HTMLElement>(null);
  const [more, setMore] = useState<"left" | "right" | "both" | undefined>();
  const measure = () => {
    const n = row.current;
    if (!n) return;
    const left = n.scrollLeft > 2;
    const right = n.scrollLeft + n.clientWidth < n.scrollWidth - 2;
    setMore(left && right ? "both" : left ? "left" : right ? "right" : undefined);
  };
  useEffect(() => {
    const n = row.current;
    if (!n) return;
    // On a phone the selected tab may sit past the edge: bring it in, then measure. Again on every resize
    // (a phone turned, a window narrowed): where it sat at one width says nothing about the next.
    const center = () => {
      const on = n.querySelector<HTMLElement>("[aria-current=page]");
      // The row's edges fade over 32 px: a tab under the fade counts as cut, and comes to the middle.
      if (on && (on.offsetLeft + on.offsetWidth > n.scrollLeft + n.clientWidth - 32 || on.offsetLeft < n.scrollLeft + 32))
        n.scrollTo({ left: Math.max(0, on.offsetLeft - (n.clientWidth - on.offsetWidth) / 2), behavior: "instant" });
      measure();
    };
    center();
    window.addEventListener("resize", center);
    return () => window.removeEventListener("resize", center);
  }, [active]);
  return (
    <div className="sticky top-14 z-30 border-b border-hairline bg-paper/72 backdrop-blur-md">
      <div className="relative mx-auto w-full max-w-[1264px]">
      <nav
        ref={row}
        onScroll={measure}
        data-more={more}
        className="tab-scroll flex h-11 w-full items-stretch gap-1 overflow-x-auto scroll-smooth px-4 sm:px-8"
        aria-label="Account"
      >
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <Link
              key={t.key}
              href={t.href}
              aria-current={on ? "page" : undefined}
              className={cn("relative flex shrink-0 items-center gap-1.5 px-2.5 text-[13.5px] text-ink-2 transition-colors duration-200 hover:text-ink", on && "text-ink")}
            >
              {t.place && <Glyph place={t.place} size={12} mono={!on} className={on ? "" : "opacity-60"} />}
              {t.label}
              {t.count !== undefined && t.count > 0 && (
                <span className="rounded-[4px] bg-blue px-1.5 font-mono text-[10.5px] leading-[16px] text-white dark:text-[#0b1020]" aria-label={`${t.count} waiting for you`}>
                  {t.count}
                </span>
              )}
              {on && <span className="absolute inset-x-2 bottom-0 h-[2px] bg-blue" />}
            </Link>
          );
        })}
        {operator && (
          <>
            <span className="mx-1 my-3 w-px shrink-0 bg-hairline" aria-hidden />
            <Link
              href={settingsHref}
              className={cn("flex shrink-0 items-center gap-1.5 px-2.5 text-[13.5px] text-ink-2 hover:text-ink", pathname === settingsHref && "text-ink")}
            >
              <Settings className="size-3.5" strokeWidth={1.7} /> Settings
            </Link>
          </>
        )}
      </nav>
      {(more === "left" || more === "both") && (
        <button
          type="button"
          aria-label="Earlier tabs"
          onClick={() => row.current?.scrollBy({ left: -160 })}
          className="absolute inset-y-0 left-0 flex w-8 items-center justify-center text-ink-2 hover:text-ink"
        >
          <ChevronLeft className="size-4" strokeWidth={1.8} />
        </button>
      )}
      {(more === "right" || more === "both") && (
        <button
          type="button"
          aria-label="More tabs"
          onClick={() => row.current?.scrollBy({ left: 160 })}
          className="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-ink-2 hover:text-ink"
        >
          <ChevronRight className="size-4" strokeWidth={1.8} />
        </button>
      )}
      </div>
    </div>
  );
}

/**
 * Re-reads the page when the chain moves or something of ours changes (SHELL-14), and says so when
 * the connection or the chain is behind (NET-11). Client state (a half-typed payment) survives:
 * only server components re-render.
 */
export function LiveRefresh({ network }: { network: Network }) {
  const router = useRouter();
  const w = useWallet();
  const [conn, setConn] = useState<"open" | "lost" | "connecting">("connecting");
  const [behind, setBehind] = useState<number | null>(null);
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // A refresh whose fetch fails makes Next load the whole page again, which offline (or with the server
    // unreachable) replaces this page with the browser's error page. So refresh only while both are up;
    // a refresh that came due meanwhile runs once they're back (the stream's snapshot asks for one).
    let live = false;
    const refresh = (wait: number) => {
      if (timer.current) return;
      const since = Date.now() - last.current;
      timer.current = setTimeout(
        () => {
          timer.current = null;
          if (!live || !navigator.onLine) return;
          last.current = Date.now();
          router.refresh();
        },
        Math.max(wait, 4_000 - since, 0),
      );
    };
    // Over HTTP/1.1 a browser opens at most six connections to one host, and each tab's stream holds one
    // for good: a seventh tab's requests (its wallet reconnecting, say) would wait forever. So a tab
    // that stays hidden lets its stream go, and opens it again when it's shown; the stream's first
    // message (a snapshot) then reads the page again, so nothing is missed.
    let es: EventSource | null = null;
    let sleep: ReturnType<typeof setTimeout> | null = null;
    const start = () => {
      if (es) return;
      es = new EventSource("/api/events");
      es.onopen = () => {
        live = true;
        setConn("open");
      };
      es.onerror = () => {
        live = false;
        setConn("lost");
      };
      es.addEventListener("tip", (m) => {
        const e = JSON.parse((m as MessageEvent).data) as { network: string; status: string; behind: number | null };
        if (e.network !== network) return;
        setBehind(e.status === "catching_up" && e.behind ? e.behind : null);
        refresh(network === "devnet" ? 6_000 : 300);
      });
      es.addEventListener("app", (m) => {
        const e = JSON.parse((m as MessageEvent).data) as { network: string; kind: string };
        if (e.network !== network) return;
        if (e.kind === "notification") window.dispatchEvent(new Event("yk:notification"));
        refresh(250);
      });
      es.addEventListener("snapshot", () => refresh(0));
    };
    const stop = () => {
      es?.close();
      es = null;
      live = false;
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        sleep ??= setTimeout(() => {
          sleep = null;
          stop();
        }, 15_000);
        return;
      }
      if (sleep) clearTimeout(sleep);
      sleep = null;
      start();
    };
    if (document.visibilityState !== "hidden") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (sleep) clearTimeout(sleep);
      stop();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [network, router]);

  const online = useOnline();

  if (!online || conn === "lost")
    return (
      <Banner tone="waiting">
        {online ? "Reconnecting to live updates… what you see may be a block or two old." : "You're offline. What you see is as it was; signing waits until you're back."}
      </Banner>
    );
  if (w.status.s === "wrong-network" && !w.connectOpen)
    return (
      <Banner tone="waiting">
        <span className="min-w-0 flex-1">
          {w.status.name} is on {w.status.on}. Switch it to {NETWORK[network].label} in {possessive(w.status.name)} settings; this page reconnects when you do.
        </span>
        <button onClick={() => w.openConnect()} className="shrink-0 whitespace-nowrap text-[13px] text-blue hover:underline">
          Use another wallet
        </button>
      </Banner>
    );
  if (behind)
    return (
      <Banner tone="waiting">
        Yakusoku is catching up with {NETWORK[network].label}: {behind.toLocaleString("en")} blocks behind, about {catchUp(behind)} to go. Balances and history may be out of date until then.
      </Banner>
    );
  return null;
}

export function Banner({ tone = "waiting", children }: { tone?: "waiting" | "refused"; children: React.ReactNode }) {
  return (
    <div role="status" className="border-b border-hairline bg-sunken">
      <div className="mx-auto flex w-full max-w-[1264px] items-center gap-2.5 px-4 py-2 text-[13px] leading-5 text-ink-2 sm:px-8">
        <span className={cn("size-1.5 shrink-0 rounded-[1px]", tone === "refused" ? "bg-refused" : "bg-waiting")} />
        {children}
      </div>
    </div>
  );
}
