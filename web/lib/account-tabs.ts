import type { TabDef } from "@/components/app/shell";

/** An account's tabs, the same on its own pages and on a payment's signing page. The Pay badge counts what waits on you. */
export function accountTabs(base: string, needsMe: number): TabDef[] {
  return [
    { key: "overview", label: "Overview", href: base },
    { key: "pay", label: "Pay", href: `${base}/pay`, place: "pay", count: needsMe },
    { key: "people", label: "People", href: `${base}/people` },
    { key: "proof", label: "Proof", href: `${base}/proof`, place: "proof" },
    { key: "activity", label: "Activity", href: `${base}/activity` },
  ];
}
