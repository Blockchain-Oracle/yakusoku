"use client";

// The wallet and the session, for every screen under a network (SHELL-01, SHELL-16, NET-02).
// Connecting reads the wallet's network first and refuses to sign on the wrong one, naming the
// network to switch to. Signing in is one signature over a short message; signing a transaction
// never needs it. On the devnet three test wallets sign on the server and appear beside any real
// wallet. The last wallet reconnects on refresh, without a prompt when the wallet allows it.

import * as MenuList from "@radix-ui/react-dropdown-menu";
import Link from "next/link";
import { Settings, Layers3, Plus, ChevronDown } from "lucide-react";
import { Art } from "./art";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, ChevronRight, Copy, ExternalLink, LogOut, Loader2, ShieldCheck, Wallet, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { shortAddress } from "@/lib/address";
import { devnetSignDataAction, devnetSignTxAction, devnetWalletsAction } from "@/lib/actions";
import { moneyShort, possessive } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { useOnline } from "@/lib/use-online";
import { cn } from "@/lib/utils";
import {
  type Cip30Api,
  enableWallet,
  checkWallet,
  consumeConnectFlag,
  injectedWallets,
  isRefusal,
  KNOWN_WALLETS,
  type NetworkRead,
  unidentifiedTestnet,
  utf8ToHex,
  walletAllowed,
  walletNetwork,
  type InjectedWallet,
} from "@/lib/wallet/cip30";
import { Identicon } from "@/components/yk/bits";
import { CopyButton } from "@/components/app/copy-text";
import { Btn } from "./form";
import { NetworkSelector, SwitchNetworkLink } from "./network-switch";

export type Session = { keyHash: string; address: string; name: string; wallet: string | null } | null;

type Connected =
  | { kind: "cip30"; id: string; name: string; icon: string; api: Cip30Api; confirmedPreprod: boolean; address: string; addressHex: string; keyHash: string }
  | { kind: "devnet"; id: string; name: string; icon: ""; address: string; addressHex: string; keyHash: string; lovelace: string };

type Status =
  | { s: "idle" }
  | { s: "enabling"; name: string }
  | { s: "refused"; name: string }
  | { s: "wrong-network"; id: string; name: string; on: string; target: Network | null; unidentifiedTestnet: boolean }
  | { s: "error"; message: string };

export type PayerInput = { kind: "browser"; address: string; utxos: string[]; collateral?: string[] } | { kind: "devnet"; name: string };

type Ctx = {
  network: Network;
  session: Session;
  connected: Connected | null;
  status: Status;
  /** The connected wallet is the one signed in. */
  signedIn: boolean;
  connectOpen: boolean;
  openConnect(reason?: string): void;
  closeConnect(): void;
  reason: string | null;
  connect(id: string): Promise<boolean>;
  confirmPreprod(): Promise<boolean>;
  disconnect(): void;
  signIn(): Promise<{ ok: boolean; error?: string }>;
  signOut(): Promise<void>;
  /** `what` names the transaction in a devnet test wallet's ask ("Step 1 of 6 · Prepare · fee ₳ 0.18"). */
  signTx(tx: string, what?: string): Promise<string>;
  /** What to call the connected wallet in "Confirm in …": its name, or "Kofi's test wallet". */
  walletName: string | null;
  payer(): Promise<PayerInput>;
};

const WalletCtx = createContext<Ctx | null>(null);

export function useWallet(): Ctx {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}

const STORE = (n: Network) => `yk.wallet.${n}`;

function wrongNetwork(wallet: { id: string; name: string }, read: NetworkRead): Status {
  return {
    s: "wrong-network", id: wallet.id, name: wallet.name, on: read.label,
    target: walletNetwork(read), unidentifiedTestnet: unidentifiedTestnet(read),
  };
}

type ProviderProps = {
  network: Network;
  session: Session;
  devnet: boolean;
  children: React.ReactNode;
};

export function WalletProvider(props: ProviderProps) {
  // A route change drops the API, pending prompts and any manual testnet confirmation together.
  return <WalletState key={props.network} {...props} />;
}

function WalletState({ network, session, devnet, children }: ProviderProps) {
  const router = useRouter();
  const [connected, setConnected] = useState<Connected | null>(null);
  const [status, setStatus] = useState<Status>({ s: "idle" });
  const [connectOpen, setConnectOpen] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const explicitConnect = useRef(false);
  const generation = useRef(0);
  const current = useRef<Connected | null>(null);
  const refreshedApi = useRef<Cip30Api | null>(null);
  const active = useCallback((wallet: Connected) => {
    if (current.current !== wallet) throw new Error("Your wallet connection changed. Reconnect and try again.");
  }, []);
  const reset = useCallback((next: Status) => {
    generation.current++;
    current.current = null;
    setConnected(null);
    setStatus(next);
  }, []);
  useEffect(() => () => {
    generation.current++;
    current.current = null;
  }, []);

  const connect = useCallback(
    async (id: string, quiet = false, confirmedPreprod = false): Promise<boolean> => {
      if (!walletAllowed(id, network) || (id.startsWith("devnet:") && !devnet)) return false;
      const request = ++generation.current;
      refreshedApi.current = null;
      const stale = () => generation.current !== request;
      const save = (wallet: Connected) => {
        current.current = wallet;
        setConnected(wallet);
        setStatus({ s: "idle" });
        localStorage.setItem(STORE(network), id);
        return true;
      };
      current.current = null;
      setConnected(null);
      if (id.startsWith("devnet:")) {
        const name = id.slice(7);
        setStatus({ s: "enabling", name: `${name} (test wallet)` });
        const r = await devnetWalletsAction(name).catch(()=>({ok:false as const,error:"Couldn’t load this test wallet. Reconnect to try again."}));
        if (stale()) return false;
        const w = r.ok ? r.value.find((x) => x.name === name) : undefined;
        if (!w) {
          setStatus({ s: "error", message: r.ok ? "No such test wallet." : r.error });
          return false;
        }
        return save({
          kind: "devnet",
          id,
          name: w.name,
          icon: "",
          address: w.address,
          addressHex: "",
          keyHash: w.keyHash,
          lovelace: w.lovelace,
        });
      }
      const w = injectedWallets(network).find((x) => x.id === id);
      if (!w) {
        setStatus({ s: "error", message: "That wallet isn't in this browser any more." });
        return false;
      }
      setStatus({ s: "enabling", name: w.name });
      try {
        const api = await enableWallet(w);
        if (stale()) return false;
        const checked = await checkWallet(api, network, confirmedPreprod);
        if (stale()) return false;
        if (!checked.ok) {
          setStatus(wrongNetwork(w, checked.read));
          return false;
        }
        return save({
          kind: "cip30", id: w.id, name: w.name, icon: w.icon, api,
          address: checked.address, addressHex: checked.addressHex, keyHash: checked.keyHash,
          confirmedPreprod: checked.confirmedPreprod,
        });
      } catch (e) {
        if (stale()) return false;
        if (quiet) setStatus({ s: "idle" });
        else setStatus(isRefusal(e) ? { s: "refused", name: w.name } : { s: "error", message: e instanceof Error ? e.message : String(e) });
        return false;
      }
    },
    [devnet, network],
  );

  // Explicit selection means "show the wallet picker", including on a browser that
  // remembers a different account for the destination network. Consume it once.
  useEffect(() => {
    const clean = consumeConnectFlag(new URL(window.location.href));
    if (clean !== null) {
      explicitConnect.current = true;
      window.history.replaceState(window.history.state, "", clean);
      setConnectOpen(true);
    }
    if (explicitConnect.current) return;
    const last = localStorage.getItem(STORE(network));
    if (!last || !walletAllowed(last, network)) return;
    let live = true;
    const initial = generation.current;
    const cancelled = () => !live || generation.current !== initial || !!current.current;
    let t: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const attempt = async () => {
      if (cancelled()) return;
      if (last.startsWith("devnet:")) {
        if (devnet) void connect(last, true);
        return;
      }
      const w = injectedWallets(network).find((x) => x.id === last);
      if (!w) {
        if (Date.now() - started < 6_000) t = setTimeout(attempt, 250);
        return;
      }
      const allowed = await Promise.race([
        w.isEnabled().catch(() => false),
        new Promise<boolean>((r) => setTimeout(() => r(false), 4_000)),
      ]);
      if (!allowed || cancelled()) return;
      const restoring = connect(last, true);
      const request = generation.current;
      const giveUp = setTimeout(() => {
        if (request === generation.current) reset({ s: "idle" });
      }, 12_000);
      void restoring.finally(() => clearTimeout(giveUp));
    };
    t = setTimeout(attempt, 120);
    return () => {
      live = false;
      if (t) clearTimeout(t);
    };
  }, [connect, devnet, network, reset]);

  // Re-check the network and account on return, before collecting inputs, and
  // on both sides of wallet prompts. Old requests must never replace a newer connection.
  const verifyWallet = useCallback(async (wallet: Extract<Connected, { kind: "cip30" }>, api = refreshedApi.current ?? wallet.api) => {
    active(wallet);
    try {
      const checked = await checkWallet(api, network, wallet.confirmedPreprod, wallet.address);
      active(wallet);
      if (!checked.ok) {
        reset(wrongNetwork(wallet, checked.read));
        throw new Error(`${wallet.name} is on ${checked.read.label}. Check your network and reconnect.`);
      }
      return api;
    } catch (e) {
      if (current.current === wallet) {
        reset({ s: "error", message: e instanceof Error ? e.message : "The wallet changed. Reconnect and try again." });
      }
      throw e;
    }
  }, [active, network, reset]);

  useEffect(() => {
    if (connected?.kind !== "cip30") return;
    const onFocus = () => {
      if (document.visibilityState === "visible") void verifyWallet(connected).catch(() => {});
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [connected, verifyWallet]);

  const disconnect = useCallback(() => {
    // A caller may be handling an old payer() failure after a mismatch or a new connection.
    if (connected !== current.current) return;
    localStorage.removeItem(STORE(network));
    reset({ s: "idle" });
  }, [connected, network, reset]);

  const signIn = useCallback(async () => {
    if (!connected) return { ok: false, error: "Connect a wallet first." };
    try {
      active(connected);
      const nonceRes = await fetch("/api/auth/cardano/nonce", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: connected.address, network }),
      });
      const nonce = (await nonceRes.json()) as { nonce?: string; message?: string };
      if (!nonceRes.ok || !nonce.nonce || !nonce.message)
        return { ok: false, error: nonce.message ?? "The server didn't start a sign-in." };
      const payload = utf8ToHex(nonce.message);
      let signed: { key: string; signature: string };
      if (connected.kind === "devnet") {
        active(connected);
        const r = await devnetSignDataAction(connected.name, payload);
        if (!r.ok) return { ok: false, error: r.error };
        signed = r.value;
      } else {
        const api = await verifyWallet(connected);
        signed = await api.signData(connected.addressHex || connected.address, payload);
        await verifyWallet(connected, api);
      }
      active(connected);
      const verify = await fetch("/api/auth/cardano/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          nonce: nonce.nonce,
          key: signed.key,
          signature: signed.signature,
          wallet: connected.kind === "devnet" ? `${connected.name} (test)` : connected.name,
        }),
      });
      if (!verify.ok) {
        const j = (await verify.json().catch(() => ({}))) as { message?: string };
        return { ok: false, error: j.message ?? "The signature didn't check out." };
      }
      router.refresh();
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: isRefusal(e) ? `You declined in ${connected.name}. Nothing was signed.` : e instanceof Error ? e.message : String(e),
      };
    }
  }, [active, connected, network, router, verifyWallet]);

  const signOut = useCallback(async () => {
    await fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
    router.refresh();
  }, [router]);

  // A devnet test wallet can ask first, the way a browser wallet always does, so declining can be walked too.
  const [asking, setAsking] = useState<{ name: string; what?: string; answer: (ok: boolean) => void } | null>(null);
  const signTx = useCallback(
    async (tx: string, what?: string) => {
      if (!connected) throw new Error("Connect a wallet first.");
      active(connected);
      if (connected.kind === "devnet") {
        if (localStorage.getItem(DEVNET_ASK) === "1") {
          const ok = await new Promise<boolean>((answer) => setAsking({ name: connected.name, what, answer }));
          setAsking(null);
          if (!ok) throw Object.assign(new Error(`${connected.name} declined in the test wallet.`), { code: 2 });
        }
        active(connected);
        const r = await devnetSignTxAction(connected.name, tx);
        active(connected);
        if (!r.ok) throw new Error(r.error);
        return r.value;
      }
      const api = await verifyWallet(connected);
      const signature = await api.signTx(tx, true);
      await verifyWallet(connected, api);
      return signature;
    },
    [active, connected, verifyWallet],
  );

  const payer = useCallback(async (): Promise<PayerInput> => {
    if (!connected) throw new Error("Connect a wallet first.");
    active(connected);
    if (connected.kind === "devnet") return { kind: "devnet", name: connected.name };
    let api = await verifyWallet(connected);
    let utxos: string[] = [];
    let failure: unknown = null;
    try {
      utxos = (await api.getUtxos()) ?? [];
    } catch (e) {
      failure = e;
    }
    // No coins, or no answer: the wallet's API may have gone stale (the extension restarted or relocked
    // since this page connected). Ask the wallet again once, silently, before saying it holds nothing.
    if (!utxos.length) {
      active(connected);
      const w = injectedWallets(network).find((x) => x.id === connected.id);
      const allowed = w ? await Promise.race([w.isEnabled().catch(() => false), new Promise<boolean>((r) => setTimeout(() => r(false), 3_000))]) : false;
      if (w && allowed) {
        active(connected);
        try {
          const fresh = await Promise.race([enableWallet(w), new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), 6_000))]);
          await verifyWallet(connected, fresh);
          const again = (await fresh.getUtxos()) ?? [];
          active(connected);
          api = fresh;
          utxos = again;
          failure = null;
          refreshedApi.current = fresh;
        } catch (e) {
          if (current.current !== connected) throw e;
        }
      }
    }
    if (failure) throw failure;
    // The coin the wallet keeps aside for collateral (Eternl, Lace), when it says; never a prompt.
    const collateral = await Promise.race([
      api.experimental?.getCollateral?.().catch(() => null) ?? Promise.resolve(null),
      new Promise<null>((r) => setTimeout(() => r(null), 1500)),
    ]);
    await verifyWallet(connected, api);
    return { kind: "browser", address: connected.address, utxos, ...(collateral?.length ? { collateral } : {}) };
  }, [active, connected, network, verifyWallet]);

  const value = useMemo<Ctx>(
    () => ({
      network,
      session,
      connected,
      status,
      signedIn: !!session && !!connected && session.keyHash === connected.keyHash && session.address === connected.address,
      connectOpen,
      openConnect: (r?: string) => {
        setReason(r ?? null);
        setConnectOpen(true);
      },
      closeConnect: () => setConnectOpen(false),
      reason,
      connect: (id: string) => connect(id),
      confirmPreprod: () => network === "preprod" && status.s === "wrong-network" && status.unidentifiedTestnet
        ? connect(status.id, false, true)
        : Promise.resolve(false),
      disconnect,
      signIn,
      signOut,
      signTx,
      payer,
      walletName: connected ? (connected.kind === "devnet" ? `${possessive(connected.name)} test wallet` : connected.name) : null,
    }),
    [network, session, connected, status, connectOpen, reason, connect, disconnect, signIn, signOut, signTx, payer],
  );

  return (
    <WalletCtx.Provider value={value}>
      {children}
      <ConnectSheet devnet={devnet} />
      {asking && <DevnetAsk name={asking.name} what={asking.what} answer={asking.answer} />}
    </WalletCtx.Provider>
  );
}

// ---- devnet test wallets: asking before signing ----------------------------------------------

const DEVNET_ASK = "yk-devnet-ask";

function AskToggle() {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(localStorage.getItem(DEVNET_ASK) === "1"), []);
  return (
    <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-[13px] leading-[18px] text-ink-2">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          setOn(e.target.checked);
          localStorage.setItem(DEVNET_ASK, e.target.checked ? "1" : "0");
        }}
        className="mt-0.5 size-4 accent-[var(--accent)]"
      />
      Ask before each signature, the way a browser wallet does
    </label>
  );
}

/**
 * The test wallet's own prompt: what a browser wallet's window asks, with the same two answers.
 * Its own dialog layer, opened last, so it sits over whatever asked for the signature (the payment
 * sheet included): it takes the pointer and the focus, and Escape declines it without closing the
 * sheet beneath. Centred on wider screens, a bottom sheet on phones.
 */
function DevnetAsk({ name, what, answer }: { name: string; what?: string; answer: (ok: boolean) => void }) {
  return (
    <Dialog.Root open onOpenChange={(o) => !o && answer(false)}>
      <Dialog.Portal>
        <Dialog.Overlay className="focus-shade" />
        <Dialog.Content aria-describedby={undefined} onPointerDownOutside={(e) => e.preventDefault()} className="focus-box sign-box">
          <div className="t-label">{name} · devnet test wallet</div>
          <Dialog.Title className="mt-2 text-[17px] tracking-[-0.015em] text-ink">Sign this transaction?</Dialog.Title>
          {what && (
            <p className="mt-3 rounded-[10px] bg-sunken px-3 py-2.5 text-pretty font-mono text-[12.5px] leading-[18px] text-ink">{what}</p>
          )}
          <p className="mt-2.5 text-pretty text-[13px] leading-[19px] text-ink-2">
            The page asks {name} to sign. Nothing is sent until you&nbsp;do.
          </p>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <Btn variant="quiet" onClick={() => answer(false)}>
              Decline
            </Btn>
            <Btn onClick={() => answer(true)}>Sign</Btn>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ---- the connect sheet ------------------------------------------------------------------------

function ConnectSheet({ devnet }: { devnet: boolean }) {
  const w = useWallet();
  const [found, setFound] = useState<InjectedWallet[] | null>(null);
  const [tests, setTests] = useState<{ name: string; address: string; lovelace: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!w.connectOpen) return;
    setError(null);
    const t = setTimeout(() => setFound(injectedWallets(w.network)), 150);
    if (devnet) void devnetWalletsAction().then((r) => setTests(r.ok ? r.value : []));
    return () => clearTimeout(t);
  }, [w.connectOpen, devnet, w.network]);

  const needsSignIn = !!w.connected && !w.signedIn;
  const signIn = async () => {
    setBusy(true);
    setError(null);
    const r = await w.signIn();
    setBusy(false);
    if (r.ok) w.closeConnect();
    else setError(r.error ?? "Sign-in failed.");
  };

  return (
    <Dialog.Root open={w.connectOpen} onOpenChange={(o) => (o ? w.openConnect() : w.closeConnect())}>
      <Dialog.Portal>
        <Dialog.Overlay className="focus-shade" />
        <Dialog.Content className="focus-box connect-box" aria-describedby={undefined}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <Art name="wallet" />
              <Dialog.Title className="t-title">{needsSignIn ? "Sign in" : w.connected ? "Your wallet" : "Connect a wallet"}</Dialog.Title>
              <p className="mt-1 text-[13.5px] leading-5 text-ink-2">
                {needsSignIn
                  ? "Sign a short message to show this wallet is yours. It costs nothing and moves no money."
                  : (w.reason ??
                    (devnet
                      ? "On Devnet, the test wallets below sign on this machine."
                      : "Choose a network, then connect a wallet set to the same network."))}
              </p>
            </div>
            <Dialog.Close
              className="grid size-8 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
              aria-label="Close"
            >
              <X className="size-4" />
            </Dialog.Close>
          </div>

          <NetworkSelector variant="connect" />

          {w.connected && (
            <div className="mt-5 flex items-center gap-3 rounded-lg bg-raised p-3">
              <WalletIcon icon={w.connected.icon} name={w.connected.name} seed={w.connected.address} you />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] text-ink">{w.connected.name}</div>
                <div className="whitespace-nowrap font-mono text-[12px] text-ink-3">{shortAddress(w.connected.address)}</div>
              </div>
              <button onClick={w.disconnect} className="rounded-md px-2 py-1 text-[12.5px] text-ink-2 hover:bg-sunken hover:text-ink">
                Change
              </button>
            </div>
          )}

          {needsSignIn ? (
            <div className="mt-5">
              {w.session && (
                <p className="mb-3 rounded-md bg-sunken px-3 py-2 text-[13px] leading-5 text-ink-2">
                  You're signed in with another wallet ({shortAddress(w.session.address)}). Signing in switches to this one.
                </p>
              )}
              <button
                onClick={signIn}
                disabled={busy}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-ink text-[14px] text-on-primary transition-opacity hover:opacity-85 disabled:opacity-60"
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" strokeWidth={1.7} />}
                {busy ? `Confirm in ${w.walletName}` : "Sign in"}
              </button>
              <p className="mt-3 text-center text-[12.5px] text-ink-3">Adding money to an account doesn't need this.</p>
            </div>
          ) : !w.connected ? (
            <div className="mt-5 space-y-2">
              <StatusLine />
              {found === null ? (
                <div className="flex items-center gap-2 py-4 text-[13.5px] text-ink-3">
                  <Loader2 className="size-4 animate-spin" /> Looking for wallets…
                </div>
              ) : found.length === 0 && !tests?.length ? (
                <NoWallets network={w.network} />
              ) : (
                found.map((x) => (
                  <WalletRow
                    key={x.id}
                    name={x.name}
                    icon={x.icon}
                    busy={w.status.s === "enabling" && w.status.name === x.name}
                    onClick={() => void w.connect(x.id)}
                  />
                ))
              )}
              {devnet && tests && tests.length > 0 && (
                <div className="space-y-2 pt-3">
                  <div className="t-label mb-2">Devnet test wallets</div>
                  {tests.map((t) => (
                    <WalletRow
                      key={t.name}
                      name={t.name}
                      icon=""
                      seed={t.address}
                      sub={shortAddress(t.address)}
                      amount={moneyShort("lovelace", t.lovelace).text}
                      busy={w.status.s === "enabling" && w.status.name.startsWith(t.name)}
                      onClick={() => void w.connect(`devnet:${t.name}`)}
                    />
                  ))}
                  <p className="mt-2 text-[12px] leading-[17px] text-ink-3">
                    Test wallets on this machine only, never on Preprod or Mainnet. Kojo and Yaa start empty, like new wallets.
                  </p>
                  <AskToggle />
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4 flex items-center gap-2 text-[13.5px] text-kept-text">
              <Check className="size-4" /> Signed in
            </div>
          )}
          {error && w.connected && <p role="alert" className="mt-3 rounded-md bg-sunken px-3 py-2 text-[13px] leading-5 text-refused-text">{error}</p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function StatusLine() {
  const { status, network, connect, confirmPreprod } = useWallet();
  if (status.s === "idle" || status.s === "enabling") return null;
  if (status.s === "wrong-network") {
    const expected = network === "mainnet" ? "Mainnet" : NETWORK[network].label;
    const confirm = network === "preprod" && status.unidentifiedTestnet;
    return (
      <div className="rounded-xl border border-hairline bg-sunken p-3.5 text-[13px] leading-5">
        <div role="alert">
          <strong className="font-semibold text-ink">
            {confirm ? "Check your test network" : `${status.name} is on ${status.on}`}
          </strong>
          <p className="mt-1 text-ink-2">
            {confirm
              ? `${status.name} reports only “testnet”. Open its network settings and check that Preprod is selected. Preview won’t work here.`
              : `This page is on ${expected}. Open ${possessive(status.name)} network settings, select ${expected}, then retry.`}
          </p>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {status.target && (
            <SwitchNetworkLink to={status.target} connect className="inline-flex min-h-10 items-center rounded-lg bg-ink px-3 font-medium text-on-primary">
              Browse {status.on} <ChevronRight size={15} aria-hidden />
            </SwitchNetworkLink>
          )}
          {confirm ? (
            <button className="min-h-10 rounded-lg bg-ink px-3 font-medium text-on-primary" onClick={() => void confirmPreprod()}>
              I checked Preprod
            </button>
          ) : (
            <button className="min-h-10 rounded-lg border border-hairline bg-sheet px-3 font-medium text-ink" onClick={() => void connect(status.id)}>
              Retry {status.name}
            </button>
          )}
        </div>
      </div>
    );
  }
  return (
    <p role="alert" className="mb-2 rounded-md bg-sunken px-3 py-2 text-[13px] leading-5 text-refused-text">
      {status.s === "refused" ? `You declined in ${status.name}. Try again when you’re ready.` : status.message}
    </p>
  );
}

function WalletRow({
  name,
  icon,
  seed,
  sub,
  amount,
  busy,
  onClick,
}: {
  name: string;
  icon: string;
  seed?: string;
  sub?: string;
  amount?: string;
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={busy}
      className="flex w-full items-center gap-3 rounded-lg border border-hairline bg-raised px-3 py-2.5 text-left transition-colors duration-200 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-blue disabled:cursor-progress"
    >
      <WalletIcon icon={icon} name={name} seed={seed} />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] text-ink">{name}</span>
        {sub && <span className="block whitespace-nowrap font-mono text-[11.5px] text-ink-3">{sub}</span>}
        {busy && (
          <span className="block text-[12.5px] leading-[18px] text-ink-2">
            Approve in {name}… <span className="text-ink-3">Nothing showing? Open {name} from the browser&apos;s toolbar.</span>
          </span>
        )}
      </span>
      {amount && !busy && <span className="t-amount shrink-0 whitespace-nowrap text-[12.5px] text-ink-2">{amount}</span>}
      {busy ? <Loader2 className="size-4 shrink-0 animate-spin text-ink-3" /> : <ChevronRight className="size-4 shrink-0 text-ink-3" />}
    </button>
  );
}

/** A browser wallet's own icon; a test wallet (no icon) shows its address's identicon. */
export function WalletIcon({
  icon,
  name,
  seed,
  size = 28,
  you,
}: {
  icon: string;
  name: string;
  seed?: string;
  size?: number;
  you?: boolean;
}) {
  if (icon) return <img src={icon} alt="" width={size} height={size} className="shrink-0 rounded-[6px]" />;
  if (seed) return <Identicon seed={seed} size={size} you={you} />;
  return (
    <span className="grid shrink-0 place-items-center rounded-[6px] bg-sunken text-ink-2" style={{ width: size, height: size }} aria-hidden>
      <Wallet className="size-[15px]" strokeWidth={1.6} />
    </span>
  );
}

function NoWallets({ network }: { network: Network }) {
  return (
    <div className="rounded-lg bg-raised p-4">
      <p className="text-[13.5px] leading-5 text-ink-2">
        No Cardano wallet in this browser. Add one and set it to {network === "mainnet" ? "Mainnet" : NETWORK[network].label}, then connect again.
      </p>
      <div className="mt-3 grid grid-cols-1 gap-2 min-[430px]:grid-cols-3">
        {KNOWN_WALLETS.slice(0, 3).map((k) => (
          <a
            key={k.id}
            href={k.url}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-3 rounded-md border border-hairline bg-sheet px-3 py-2 text-[13px] text-ink hover:bg-paper min-[430px]:flex-col min-[430px]:gap-1.5 min-[430px]:px-2 min-[430px]:py-3"
          >
            <img src={`/wallets/${k.id}.png`} alt="" width={28} height={28} className="rounded-[7px]" />
            <span className="flex flex-1 items-center justify-between gap-1 whitespace-nowrap">
              {k.name} <ExternalLink className="size-3 shrink-0 text-ink-3" aria-hidden />
            </span>
          </a>
        ))}
      </div>
      <div className="mt-3 flex flex-col items-start gap-2 min-[430px]:flex-row min-[430px]:items-center min-[430px]:justify-between min-[430px]:gap-3">
        <p className="text-[12px] leading-[17px] text-ink-3">On a phone, open this page in your wallet app&apos;s browser.</p>
        <CopyButton text={typeof window === "undefined" ? "" : window.location.href} what="this page's link" label="Copy link" />
      </div>
    </div>
  );
}

// ---- the wallet button in the top bar ---------------------------------------------------------

export function WalletButton() {
  const w = useWallet();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  if (!w.connected) {
    // On the wrong network the wallet is let go, but the bar still says whose it is and why it's blocked.
    const wrong = w.status.s === "wrong-network" ? w.status : null;
    return (
      <button
        onClick={() => w.openConnect()}
        disabled={!online}
        title={online ? undefined : "You're offline. Connect when you're back."}
        aria-label={wrong ? `${wrong.name} is on the wrong network` : w.session ? "Wallet · " + w.session.name : "Connect wallet"}
        className={cn(
          "connect-wallet relative disabled:cursor-not-allowed disabled:opacity-50",
          // A phone has room for one square here, as a connected wallet's mark takes: the words go, a waiting dot says something needs you.
          (wrong || w.session) && "max-[399px]:w-9 max-[399px]:justify-center max-[399px]:px-0",
        )}
      >
        {(wrong || w.session) && (
          <>
            <Wallet className="size-4 min-[400px]:hidden" strokeWidth={1.7} aria-hidden />
            <span className="absolute -right-1 -top-1 size-2 rounded-[2px] border border-paper bg-waiting min-[400px]:hidden" aria-hidden />
          </>
        )}
        {wrong ? (
          <span className="flex items-center gap-2 max-[399px]:hidden">
            <span className="size-[6px] rounded-[1.5px] bg-waiting" aria-hidden />
            <span className="hidden sm:inline">{wrong.name} ·</span> Wrong network
          </span>
        ) : w.session ? (
          <span className="max-[399px]:hidden">{w.session.name}</span>
        ) : (
          <>
            <Wallet size={17} aria-hidden />{" "}
            <span>
              Connect<span className="hidden sm:inline"> wallet</span>
            </span>
          </>
        )}
      </button>
    );
  }
  const c = w.connected;
  // Who it is before what it is: the name they chose, a test wallet's own name, else the short address.
  const chosen = w.session && w.session.name !== `${w.session.address.slice(0, 12)}…${w.session.address.slice(-6)}` ? w.session.name : null;
  const label = (w.signedIn ? chosen : null) ?? (c.kind === "devnet" ? c.name : null);
  if (!w.signedIn)
    return (
      <button className="connect-wallet" aria-label="Sign in" onClick={() => w.openConnect()}>
        <Wallet size={16} aria-hidden />
        <span>Sign in</span>
      </button>
    );
  const base = "/" + w.network;
  return (
    <MenuList.Root open={open} onOpenChange={setOpen}>
      <MenuList.Trigger aria-label="Wallet menu" className="connect-wallet signed-wallet">
        <Identicon seed={c.address} size={26} you />
        <span>{label ?? shortAddress(c.address)}</span>
        <ChevronDown size={15} />
      </MenuList.Trigger>
      <MenuList.Portal>
        <MenuList.Content className="float-menu profile-menu" sideOffset={12} collisionPadding={12} align="end">
          <div className="profile-id">
            <span className="network-tag">
              {NETWORK[w.network].label} · {c.kind === "devnet" ? "Test wallet" : c.name}
            </span>
            <strong>{label ?? "My wallet"}</strong>
            <MenuList.Item
              aria-label="Copy wallet address"
              onSelect={async (e) => {
                e.preventDefault();
                try {
                  await navigator.clipboard.writeText(c.address);
                  setCopied("yes");
                } catch {
                  setCopied("no");
                }
                setTimeout(() => setCopied(null), 2600);
              }}
              title={c.address}
            >
              {copied === "no" ? (
                <span className="select-all break-all">{c.address}</span>
              ) : copied === "yes" ? (
                <>
                  Address copied <Check size={14} />
                </>
              ) : (
                <>
                  {shortAddress(c.address)} <Copy size={14} />
                </>
              )}
            </MenuList.Item>
          </div>
          <MenuList.Item asChild>
            <Link href={base + "/explore/wallet"}>
              <Wallet size={17} />
              My wallet
            </Link>
          </MenuList.Item>
          <MenuList.Item asChild>
            <Link href={base + "/home"}>
              <Layers3 size={17} />
              Your projects
            </Link>
          </MenuList.Item>
          <MenuList.Item asChild>
            <Link href={base + "/new"}>
              <Plus size={17} />
              New project
            </Link>
          </MenuList.Item>
          <MenuList.Separator />
          <MenuList.Item asChild>
            <Link href={base + "/settings"}>
              <Settings size={17} />
              Profile and settings
            </Link>
          </MenuList.Item>
          <MenuList.Item
            onSelect={() => {
              w.disconnect();
              void w.signOut();
            }}
          >
            <LogOut size={17} />
            Sign out
          </MenuList.Item>
        </MenuList.Content>
      </MenuList.Portal>
    </MenuList.Root>
  );
}
