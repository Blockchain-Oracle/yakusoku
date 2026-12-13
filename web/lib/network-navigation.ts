import { isNetwork, type Network } from "./networks";
import { sections } from "./product-nav";

export const networkPreference = "yk-network";
export function landingNetwork(saved: string | undefined, open: Network[]): Network {
  return isNetwork(saved) && open.includes(saved) ? saved : open[0] ?? "preprod";
}

// Only portable views travel. A slug on another chain may be a completely different team.
export function networkDestination(to: Network, path: string, view?: string | null, connect = false) {
  const [source, first, second] = path.split(/[?#]/, 1)[0].split("/").filter(Boolean);
  const root = "/" + to;
  let next = "";
  const params = new URLSearchParams();
  if (isNetwork(source) && first) {
    if (["home", "projects", "settings", "map", "new"].includes(first)) next = "/" + first;
    else if (first === "try") next = "/home";
    else if (first === "sign") next = "/explore/proof";
    else if (first === "join") next = "/projects";
    else if (first === "explore") {
      next = "/explore";
      if (second === "transaction") next += "/proof";
      else if (sections.some(s => s.key === second)) {
        next += "/" + second;
        if (second === "governance" && (view === "projects" || view === "daos")) params.set("view", "projects");
        if (second === "launch" && view && ["issued", "pools", "locks", "projects"].includes(view)) params.set("view", view);
      }
    } else if (second === "govern") next = "/explore/governance?view=projects";
    else if (second === "proof" || second === "activity") next = "/explore/proof";
    else if (second === "launch" || second === "vesting") next = "/explore/launch";
    else if (second === "campaigns" || second === "membership") next = "/explore/rewards";
    else next = "/projects";
  }
  if (connect) params.set("connect", "1");
  return root + next + (params.size ? (next.includes("?") ? "&" : "?") + params : "");
}
