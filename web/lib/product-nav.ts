export const sections = [
  { key: 'treasury', name: 'Treasury', art: 'safe', description: 'Project treasuries, approvals & spending rules' },
  { key: 'governance', name: 'Governance', art: 'vote', description: 'Proposals, votes & decisions' },
  { key: 'launch', name: 'Launchpad', art: 'launch', description: 'Token supply, allocation & locks' },
  { key: 'wallet', name: 'My wallet', art: 'wallet', description: 'Claims, unlocks, voting & documents' },
  { key: 'rewards', name: 'Rewards', art: 'gift', description: 'Airdrops, loyalty & revenue' },
  { key: 'proof', name: 'Explorer', art: 'proof', description: 'Records, receipts & verification' },
]

export type Place = (typeof sections)[number]
export function placePath(network: string, key: string) {
  return key === "treasury" ? "/" + network + "/home" : "/" + network + "/explore/" + key
}
