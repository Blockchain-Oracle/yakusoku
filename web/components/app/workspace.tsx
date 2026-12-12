import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Art } from "./art";

export const areas = [
  ["pay", "Payments", "Send money and review approvals", "safe"],
  ["payroll","Payroll","Invite people and pay everyone due","payroll"],
  ["launch","Token","Issue, distribute and lock your supply","launch"],
  ["agents","Agents","Review delegated spending","agent"],
  ["cards", "Cards", "Spending limits, top-ups and controls", "wallet"],
  ["govern", "Governance", "Proposals, votes and execution", "vote"],
  ["vesting", "Vesting & locks", "Release dates, claims and recovery", "coin1"],
  ["campaigns", "Rewards", "Budgets, recipients and claims", "gift"],
  ["membership","Memberships","Seasons, refundable deposits and vouchers","medal"],
  ["people", "People", "Roles, invitations and permissions", "airdrop"],
  ["activity", "Activity", "Movements and statements", "proof"],
  ["proof", "Public proof", "Rules, evidence and receipts", "safe"],
  ["deposit", "Deposit", "Accepted assets and a shareable link", "coin0"],
] as const;

export function Areas({ base, close, dao }: { base: string; dao?:boolean; close?: () => void }) {
  return (
    <div className="area-list">
      {areas.filter(([key])=>key!=="govern"||dao).map(([key, title, info, art]) => (
        <Link key={key} onClick={close} href={base + "/" + key}>
          <Art name={art} />
          <span>
            {title}
            <small>{info}</small>
          </span>
          <ChevronRight size={16} />
        </Link>
      ))}
    </div>
  );
}
