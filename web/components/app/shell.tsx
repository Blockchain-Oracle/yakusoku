"use client";

// Network activity, wallet, project switcher and product navigation.
import * as Popover from "@radix-ui/react-popover";
import * as MenuList from "@radix-ui/react-dropdown-menu";
import * as Dialog from "@radix-ui/react-dialog";
import { Areas } from "./workspace";
import { available, isMember, roleWithArticle, sectionFor, type ProjectFeatures } from "@/lib/project-nav";
import { ProjectSwitcher } from "./project-switcher";
import { Art } from "./art";
import { Bell, Check, ChevronDown, ArrowUpRight, Eye, FilePenLine, Globe2, Layers3, Menu, X, Settings, UserRoundCheck } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { bellAction, markReadAction } from "@/lib/actions";
import { NETWORK, type Network } from "@/lib/networks";
import { relative, possessive } from "@/lib/format";
import { cn } from "@/lib/utils";
import { projectVars } from "@/lib/look/palette";
import { setPageProject } from "@/lib/look/theme";
import { setPageAccount, usePageAccount } from "@/lib/page-account";
import { type Glyph } from "@/components/yk/bits";
import { YakusokuMark } from "@/components/mark";
import { Navigator } from "./navigator";
import { sections, placePath } from "@/lib/product-nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { useOnline } from "@/lib/use-online";
import { useWallet, WalletButton } from "./wallet";

export type SwitcherProject = ProjectFeatures & { logo?: string | null; slug: string; name: string; color: string | null; role: string | null };
export type NetworkChoice = { network: Network; open: boolean; reason: string | null };

/** An account's pages in its own colour: the cover band, the tabs and the grain behind them. */
export function ProjectColour({ color, slug, product, children }: { color: string | null; slug?: string; product?:Parameters<typeof setPageAccount>[1]; children: React.ReactNode }) {
  useLayoutEffect(() => {
    setPageProject(color);
    return () => setPageProject(null);
  }, [color]);
  // A page whose route doesn't name its account (a payment's signing page) names it here, for the top bar.
  useLayoutEffect(() => {
    if (!slug) return;
    setPageAccount(slug,product);
    return () => setPageAccount(null);
  }, [slug,product]);
  return (
    <div data-project style={projectVars(color)} className="flex flex-1 flex-col">
      {children}
    </div>
  );
}

export function ProjectMark({ name, color, slug, logo, size = 28 }: { name:string; color?:string|null; slug?:string; logo?:string|null; size?:number }) {
  const projects = useContext(Directory);
  const image = logo ?? (slug && projects.find(p=>p.slug===slug)?.logo);
  const seed=Array.from(slug||name).reduce((v,c)=>Math.imul(v^c.charCodeAt(0),16777619),2166136261);
  return <span className="project-mark" style={{...projectVars(color),width:size,height:size,borderRadius:size*.28}} aria-hidden>
    {image ? <img alt="" src={image} referrerPolicy="no-referrer"/> :
      <svg viewBox="0 0 40 40" fill="currentColor">
        {Array.from({length:9},(_,i)=> (i===4 || (seed>>i)&1) && <g key={i}>
          <circle cx={8+i%3*6} cy={10+Math.floor(i/3)*10} r="3.1"/>
          {i%3!==2 && <circle cx={32-i%3*6} cy={10+Math.floor(i/3)*10} r="3.1"/>}
        </g>)}
      </svg>}
  </span>
}

/** How long the follower needs for `blocks`: it reads about 60 headers a second at Demeter's free rate. */
const catchUp = (blocks: number) => {
  const min = Math.ceil(blocks / 60 / 60);
  return min <= 1 ? "a minute" : `${min} minutes`;
};

const Directory = createContext<SwitcherProject[]>([]);
export function AccountDirectory({ projects, children }: { projects: SwitcherProject[]; children: React.ReactNode }) {
  return <Directory.Provider value={projects}>{children}</Directory.Provider>;
}

export function TopBar({
  projects,
  networks,
  closed = false,
}: {
  projects: SwitcherProject[];
  networks: NetworkChoice[];
  closed?: boolean;
}) {
  const w = useWallet(),
    pathname = usePathname();
  const route = useParams<{ project?: string }>();
  const pageAccount = usePageAccount();
  const current = route.project ?? pageAccount?.slug;
  const [mobile, setMobile] = useState(false);
  const project=projects.find(p=>p.slug===current);
  const root="/"+w.network;
  const active = pageAccount?.product ?? (project ? sectionFor(pathname,project).key : null);
  const top = project ? available(project, project.role).map(s=>({key:s.key,name:s.label,art:s.art,href:root+"/"+project.slug+(s.path?"/"+s.path:"")})) :
    sections.filter(s=>!["wallet","proof"].includes(s.key)).map(s=>({...s,href:placePath(w.network,s.key)}));
  const personal = sections.filter(s=>["wallet","proof"].includes(s.key)).map(s=>({...s,href:placePath(w.network,s.key)}));
  const links = [...top,...personal].map((p,i)=>
    <Link key={p.key} className={i===top.length?"personal-start":undefined} onClick={()=>setMobile(false)}
      href={p.href} aria-current={active===p.key || (!project && pathname===p.href)?"page":undefined}>
      <Art name={p.art}/>{p.name}
    </Link>);
  const landing = pathname === "/" || pathname === root;
  return (
    <header className="product-bar">
      <div className="product-nav">
        <YakusokuMark href={root} />
        {!closed && <ProjectSwitcher projects={projects} current={project} root={root}/>}
        {!closed && (
          <nav className="product-links" aria-label="Products">
            {links}
            {landing && <a href="/demo">Demo</a>}
          </nav>
        )}
        <div className="product-tools">
          {closed ? (
            <NetworkPill networks={networks} />
          ) : (
            <>
              <Navigator projects={projects} current={current} />
              <BellButton key={w.network + ":" + w.session?.keyHash} />
              <Link
                className="tool-button drafts-tool"
                aria-label="Project drafts"
                title="Project drafts"
                href={"/" + w.network + "/home#drafts"}
              >
                <FilePenLine size={17} />
              </Link>
              <WalletButton />
              <Popover.Root open={mobile} onOpenChange={setMobile}>
                <Popover.Trigger className="tool-button menu-tool" aria-label="Open navigation">
                  <Menu size={18} />
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    align="end"
                    sideOffset={12}
                    collisionPadding={12}
                    className="float-menu product-menu"
                    aria-label="Navigation"
                  >
                    {links}
                    {landing && <a href="/demo">Demo</a>}
                    <Link onClick={() => setMobile(false)} href={"/" + w.network + "/home#drafts"}>
                      <FilePenLine size={22} />
                      Project drafts
                    </Link>
                    <Link onClick={() => setMobile(false)} href={"/" + w.network + "/settings"}>
                      <Settings size={22} />
                      Settings
                    </Link>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

export function Footer({ networks }: { networks: NetworkChoice[] }) {
  const { network } = useWallet(),
    base = "/" + network;
  return (
    <footer className="site-foot">
      <YakusokuMark href={base} />
      <nav aria-label="More">
        <Link href={base + "/home"}>Treasury</Link>
        <Link href={base + "/projects"}>Projects</Link>
        <Link href={base + "/explore"}>Explore</Link>
        <Link href={base + "/map"}>Product map</Link>
        <Link href={base + "/settings"}>Settings</Link>
        <a href="/demo">Demo</a>
        <a href="/docs">Docs</a>
        <Link href="/status">Status</Link>
        <NetworkPill networks={networks} />
        <ThemeToggle />
      </nav>
      <Link href={base + "/explore/proof"}>
        <Globe2 size={15} /> Explorer
      </Link>
    </footer>
  );
}

function NetworkPill({ networks }: { networks: NetworkChoice[] }) {
  const { network } = useWallet();
  return (
    <MenuList.Root>
      <MenuList.Trigger className="inline-flex items-center gap-1" aria-label={"Change network · " + NETWORK[network].label}>
        {NETWORK[network].label}
        <ChevronDown size={13} />
      </MenuList.Trigger>
      <MenuList.Portal>
        <MenuList.Content className="float-menu" collisionPadding={12} sideOffset={10}>
          <MenuList.Label>Choose a network</MenuList.Label>
          {networks.map((n) =>
            n.open ? (
              <MenuList.Item asChild key={n.network}>
                <Link href={"/" + n.network + "/home"}>
                  <span>
                    {NETWORK[n.network].label}
                    <small>
                      {n.network === "devnet" ? "Local test assets" : NETWORK[n.network].test ? "Public test assets" : "Real funds"}
                    </small>
                  </span>
                  {n.network === network && <Check size={16} />}
                </Link>
              </MenuList.Item>
            ) : (
              <MenuList.Item disabled key={n.network}>
                <span>
                  {NETWORK[n.network].label}
                  <small>{n.reason}</small>
                </span>
              </MenuList.Item>
            ),
          )}
        </MenuList.Content>
      </MenuList.Portal>
    </MenuList.Root>
  );
}

type BellItem = { id: number; title: string; body: string | null; href: string | null; createdAt: string; read: boolean };
function BellButton() {
  const w = useWallet();
  const [open, setOpen] = useState(false),
    [items, setItems] = useState<BellItem[] | null>(null),
    [error, setError] = useState(false);
  const load = useCallback(async () => {
    if (!w.session) return;
    try {
      const result = await bellAction();
      if (!result.ok) throw Error();
      setItems(result.value);
      setError(false);
    } catch {
      setError(true);
    }
  }, [w.session?.keyHash]);
  useEffect(() => {
    void load();
    window.addEventListener("yk:notification", load);
    return () => window.removeEventListener("yk:notification", load);
  }, [load]);
  async function read(id?: number) {
    try {
      const r = await markReadAction(id);
      if (!r.ok) throw Error();
      await load();
    } catch {
      setError(true);
    }
  }
  const unread = items?.filter((i) => !i.read).length ?? 0;
  return (
    <Popover.Root
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) void load();
      }}
    >
      <Popover.Trigger aria-label={unread ? "Notifications, " + unread + " unread" : "Notifications"} className="tool-button relative">
        <Bell size={17} />
        {unread > 0 && <b className="unread">{unread}</b>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={12} collisionPadding={12} className="float-menu notices" aria-label="Notifications">
          <div className="flex items-center justify-between p-3">
            <h2>Notifications</h2>
            {unread > 0 && (
              <button className="text-xs" onClick={() => read()}>
                Mark all read
              </button>
            )}
          </div>
          {!w.session ? (
            <button
              onClick={() => {
                setOpen(false);
                w.openConnect();
              }}
            >
              Connect to see your updates <ArrowUpRight size={16} />
            </button>
          ) : error ? (
            <button onClick={load}>Updates unavailable · Try again</button>
          ) : !items ? (
            <p role="status">Checking for updates…</p>
          ) : !items.length ? (
            <p>No notifications yet.</p>
          ) : (
            items.map((i) => {
              const label = (
                <span>
                  {!i.read && <i className="live-dot" />}
                  {i.title}
                  <small>
                    {i.body ? i.body + " · " : ""}{relative(Date.parse(i.createdAt))}
                  </small>
                </span>
              );
              return i.href ? (
                <Link
                  key={i.id}
                  href={i.href}
                  onClick={() => {
                    setOpen(false);
                    void read(i.id);
                  }}
                >
                  {label}
                </Link>
              ) : (
                <button key={i.id} onClick={() => read(i.id)}>
                  {label}
                </button>
              );
            })
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export type TabDef = { key: string; label: string; href: string; place?: Parameters<typeof Glyph>[0]["place"]; count?: number };
export function ProjectTabs({
  tabs,
  active: forced,
  name,
  color,
  ready = true,
  community = false,
  role: chainRole = null,
}: {
  tabs: TabDef[];
  active?: string;
  name: string;
  color: string | null;
  ready?: boolean;
  community?: boolean;
  /** The viewer's role as the chain says it; the directory's (app member, card holder) fills in when it has none. */
  role?: string | null;
}) {
  const { network } = useWallet(),
    pathname = usePathname();
  const base = tabs[0].href,
    accounts = useContext(Directory),
    current = accounts.find((p) => "/" + network + "/" + p.slug === base);
  const role = chainRole ?? current?.role ?? null,
    member = isMember(role),
    hasOwn = accounts.some((p) => p.role);
  const [open, setOpen] = useState(false);
  const active =
    forced ??
    tabs.slice(1).find((t) => t.href === pathname || pathname.startsWith(t.href + "/"))?.key ??
    (pathname === base ? "overview" : undefined);
  if (pathname===base+"/agents"||pathname.startsWith(base+"/agents/")||pathname===base+"/campaigns"||pathname===base+"/membership"||pathname===base+"/launch"||pathname.startsWith(base+"/vesting/")||pathname===base+"/people/recipients"||pathname===base+"/pay/new"||pathname.startsWith(base+"/govern/")) return null;
  const section=sectionFor(forced ? base+"/"+forced : pathname,current??{});
  const isTreasury=section.key==="treasury";
  const visible=tabs.filter(t=>t.key==="activity" || (isTreasury && !["govern","campaigns"].includes(t.key)) || (section.key==="launch" && t.key==="vesting"));
  const title=active==="activity"?"Activity":section.label;
  // A visitor at a private place (Payroll) sees who they are here and the page's own note, not its tools.
  const closedToYou = !member && (section.key === "payroll" || section.key === "agents");
  return (
    <div className="desk desk-head">
      <div className="desk-row">
        <p className="viewer-strip" data-member={member ? "" : undefined}>
          {member ? <UserRoundCheck size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          <span>
            {member ? <>You’re {roleWithArticle(role!)} of <b>{name}</b></> : <>You’re viewing <b>{name}</b> as a visitor</>}
          </span>
          <small>{NETWORK[network].label}</small>
        </p>
        <Link href={"/" + network + (hasOwn ? "/home" : "/projects")} className="back-link">
          {hasOwn ? "Your projects" : "All projects"} <ArrowUpRight size={14}/>
        </Link>
      </div>
      {!closedToYou && <>
      <div className="desk-row title-row">
        <div>
          <h1>{title}</h1>
          <p className="mt-2 text-ink-2">{active==="activity"?"Everything that happened in this project, newest first, with its receipts.":section.purpose}</p>
        </div>
        {ready && isTreasury && <div className="desk-actions">
          {pathname!==base+"/deposit" && <Link className="pill" href={base+"/deposit"}>Add money</Link>}
          {community ? <Link className="pill primary" href={base+"/govern"}>Proposals <ArrowUpRight size={16}/></Link> :
            current?.role==="signer" && <Link className="pill primary" href={base+"/pay/new"}>Send <ArrowUpRight size={16}/></Link>}
        </div>}
      </div>
      {ready && (
        <div className="local-links">
          <nav aria-label="Account">
            {section.key==="payroll" && member && [["payroll","People"],["payroll/run","Pay run"],["pay/invoices","Invoices"],["pay/milestones","Milestones"],["vesting","Schedules"]].map(([url,label])=>
              <Link key={url} href={base+"/"+url} aria-current={pathname===base+"/"+url?"page":undefined}>{label}</Link>)}
            {section.key==="launch" && <Link href={base+"/launch"}>Token overview</Link>}
            {visible.map((t) => (
              <Link key={t.key} data-area={t.key} href={t.href} aria-current={active === t.key ? "page" : undefined}>
                {t.label}
                {!!t.count && <b>{t.count}</b>}
              </Link>
            ))}
          </nav>
          <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Trigger>
              All areas <Layers3 size={15} />
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="focus-shade" />
              <Dialog.Content aria-describedby={undefined} className="focus-box areas-box">
                <div className="focus-head">
                  <Dialog.Title>{member ? "Manage " : "Inside "}{name}</Dialog.Title>
                  <Dialog.Close className="tool-button" aria-label="Close">
                    <X size={17} />
                  </Dialog.Close>
                </div>
                <Areas dao={current?.dao} member={member} base={base} close={() => setOpen(false)} />
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      )}
      </>}
    </div>
  );
}

export function LiveRefresh({ network }: { network: Network }) {
  const router = useRouter();
  const w = useWallet();
  const [conn, setConn] = useState<"open" | "lost" | "connecting">("connecting");
  const [behind, setBehind] = useState<number | null>(null);
  const last = useRef(0);
  // A slow server read may span many blocks. Keep one outstanding refresh
  // and collapse all later arrivals into a single trailing read.
  const [pending, startTransition] = useTransition();
  const refreshing = useRef(false);
  useEffect(() => {
    refreshing.current = pending;
  }, [pending]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // A refresh whose fetch fails makes Next load the whole page again, which offline (or with the server
    // unreachable) replaces this page with the browser's error page. So refresh only while both are up;
    // a refresh that came due meanwhile runs once they're back (the stream's snapshot asks for one).
    let live = false;
    let firstSnapshot = true;
    const refresh = (wait: number) => {
      if (timer.current && wait >= 1000) return;
      if (timer.current) clearTimeout(timer.current);
      const since = Date.now() - last.current;
      timer.current = setTimeout(
        () => {
          timer.current = null;
          if (
            location.pathname.endsWith("/new") ||
            (wait >= 1000 && document.querySelector('[role="dialog"], [role="menu"]')) ||
            !live ||
            !navigator.onLine ||
            document.visibilityState === "hidden"
          )
            return;
          if (refreshing.current) return refresh(1_000);
          last.current = Date.now();
          refreshing.current = true;
          startTransition(() => router.refresh());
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
        refresh(network === "devnet" ? (location.pathname.endsWith("/home") ? 25_000 : 9_000) : 300);
      });
      es.addEventListener("app", (m) => {
        const e = JSON.parse((m as MessageEvent).data) as { network: string; kind: string };
        if (e.network !== network) return;
        if (e.kind === "notification") window.dispatchEvent(new Event("yk:notification"));
        refresh(250);
      });
      es.addEventListener("snapshot", () => {
        // The initial route just read the chain. Reconcile subsequent reconnects.
        if (!firstSnapshot) refresh(0);
        firstSnapshot = false;
      });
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
      if (es && live) refresh(0);
      start();
    };
    if (document.visibilityState !== "hidden") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (sleep) clearTimeout(sleep);
      stop();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [network, router]);

  const online = useOnline();

  if (!online || conn === "lost")
    return (
      <Banner tone="waiting">
        {online
          ? "Reconnecting to live updates… what you see may be a block or two old."
          : "You're offline. What you see is as it was; signing waits until you're back."}
      </Banner>
    );
  if (w.status.s === "wrong-network" && !w.connectOpen)
    return (
      <Banner tone="waiting">
        <span className="min-w-0 flex-1">
          {w.status.name} is on {w.status.on}. Switch it to {NETWORK[network].label} in {possessive(w.status.name)} settings; this page
          reconnects when you do.
        </span>
        <button onClick={() => w.openConnect()} className="shrink-0 whitespace-nowrap text-[13px] text-blue hover:underline">
          Use another wallet
        </button>
      </Banner>
    );
  if (behind)
    return (
      <Banner tone="waiting">
        Yakusoku is catching up with {NETWORK[network].label}: {behind.toLocaleString("en")} blocks behind, about {catchUp(behind)} to go.
        Balances and history may be out of date until then.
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
