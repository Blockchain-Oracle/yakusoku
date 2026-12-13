"use client";

import { createContext, useContext, type ReactNode, type MouseEvent } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ArrowRight, Check, ChevronDown, FlaskConical, Radio } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { NETWORK, type Network } from "@/lib/networks";
import { networkDestination, networkPreference } from "@/lib/network-navigation";
import { useWallet } from "./wallet";

export type NetworkChoice = { network: Network; open: boolean; reason: string | null };
const Options = createContext<NetworkChoice[]>([]);
export function NetworkOptionsProvider({ networks, children }: { networks: NetworkChoice[]; children: ReactNode }) {
  return <Options.Provider value={networks}>{children}</Options.Provider>;
}
const name = (n: Network) => n === "mainnet" ? "Mainnet" : NETWORK[n].label;
const description = { mainnet: "Real ADA · Beta", preprod: "Test ADA only", devnet: "Local test assets" };

function useDestination() {
  const path = usePathname();
  const view = useSearchParams().get("view");
  return (to: Network, connect = false) => networkDestination(to, path, view, connect);
}

// The preference is used only on /. Pasted links always open the named network.
// A full navigation clears in-memory wallet APIs and transaction forms together.
function remember(e: MouseEvent, to: Network) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
  document.cookie = networkPreference + "=" + to + "; Path=/; Max-Age=2592000; SameSite=Lax";
}
export function SwitchNetworkLink({ to, children, className, connect = false }: {
  to: Network | null; children: ReactNode; className?: string; connect?: boolean;
}) {
  const { network } = useWallet();
  const choices = useContext(Options);
  const destination = useDestination();
  if (!to || to === network || !choices.some(n => n.network === to && n.open)) return null;
  return <a className={className} href={destination(to,connect)} onClick={e => remember(e,to)}>{children}</a>;
}

export function NetworkSelector({ variant = "header" }: { variant?: "header" | "footer" | "connect" }) {
  const { network } = useWallet();
  const choices = useContext(Options);
  const destination = useDestination();
  const rows = choices.map(({ network: n, open, reason }) => {
    const current = n === network;
    const details = <>
      <span className="net-light" data-chain={n} aria-hidden />
      <span>{name(n)}<small>{open ? description[n] : reason || "Unavailable"}</small></span>
      {current && <Check size={16} aria-hidden />}
    </>;
    if (variant === "connect") return current || !open
      ? <span key={n} aria-current={current ? "true" : undefined} aria-disabled={!open || undefined}>{details}</span>
      : <SwitchNetworkLink key={n} to={n} connect>{details}</SwitchNetworkLink>;
    return current || !open
      ? <Menu.Item key={n} disabled={!open} aria-current={current ? "true" : undefined}>{details}</Menu.Item>
      : <Menu.Item asChild key={n}><a href={destination(n)} onClick={e => remember(e,n)}>{details}</a></Menu.Item>;
  });
  if (variant === "connect") return <nav aria-label="Choose a network" data-network-picker="connect">{rows}</nav>;
  return <Menu.Root>
    <Menu.Trigger className="network-choice" data-network-picker={variant} aria-label={"Change network · " + NETWORK[network].label}>
      <span className="net-light" data-chain={network} aria-hidden />
      {name(network)}<ChevronDown size={14} aria-hidden />
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Content className="float-menu network-menu" align="end" collisionPadding={10} sideOffset={10}>
        <Menu.Label>Browse Cardano</Menu.Label>
        {rows}
        <p>Your wallet has its own network setting.</p>
      </Menu.Content>
    </Menu.Portal>
  </Menu.Root>;
}

export function NetworkNotice() {
  const { network } = useWallet();
  const real = network === "mainnet";
  const target = real ? "preprod" : "mainnet";
  return <aside role="status" className="network-notice" data-chain={network} id={real ? "mainnet-risk" : undefined}>
    <span>{real ? <Radio size={16} aria-hidden /> : <FlaskConical size={15} aria-hidden />}
      <strong>{real ? "Mainnet beta · Real ADA" : name(network) + " · Test funds"}</strong>
    </span>
    {real && <span className="net-caution">Unaudited contracts. Use small amounts. <a href="/docs/wallet#mainnet-beta">Wallet guide</a></span>}
    <SwitchNetworkLink to={target}>Switch to {name(target)} <ArrowRight size={14} aria-hidden /></SwitchNetworkLink>
  </aside>;
}
