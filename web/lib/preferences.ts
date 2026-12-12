export const groups = ["Approvals", "Payments", "Invitations", "Other activity"] as const;
export function category(kind: string) {
  if (/invite|invitation/i.test(kind)) return groups[2];
  if (/proposal|sign|decision|approval|change|review/i.test(kind)) return groups[0];
  if (/paid|pay|invoice|grant|claim|reward|release|schedule|payslip/i.test(kind)) return groups[1];
  return groups[3];
}
export const avatars = ["wallet", "safe", "gift", "medal", "vote", "launch"];
