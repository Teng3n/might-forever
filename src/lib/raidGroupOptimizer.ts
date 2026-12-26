import type { ForeverRaidGroup } from "./foreverRaidBuffs";
export { orderRaidGroupSlots, type RaidSlotCandidate } from "./raidGroupOrder";

export type RaidOptimizerRole = "Tank" | "Healer" | "Melee DPS" | "Ranged DPS";

export type RaidOptimizerCandidate = {
  id: string;
  name: string;
  className: string;
  spec: string;
  assignedRole: RaidOptimizerRole;
  tankReady: boolean;
  healerReady: boolean;
  offspecTank: boolean;
  currentGroup: ForeverRaidGroup;
};

export type RaidGroupOptimization = {
  groups: Map<string, ForeverRaidGroup>;
};

// Distribute one raid across four parties. Fill scarce roles first, then
// spread duplicate classes and specs, preferring a player's saved group on ties.
export const optimizeRaidGroups = (input: readonly RaidOptimizerCandidate[]): RaidGroupOptimization => {
  if (input.length > 20) throw new RangeError("A raid has at most 20 players.");
  const groups = new Map<string, ForeverRaidGroup>();
  const parties = ([1, 2, 3, 4] as const).map(id => ({ id, members: [] as RaidOptimizerCandidate[] }));
  const priority = (player: RaidOptimizerCandidate) => player.assignedRole === "Healer" ? 0
    : player.assignedRole === "Tank" ? 1 : player.tankReady ? 2 : player.healerReady ? 3 : 4;
  const candidates = [...input].sort((a, b) => priority(a) - priority(b)
    || a.className.localeCompare(b.className) || a.spec.localeCompare(b.spec) || a.id.localeCompare(b.id));
  for (const player of candidates) {
    const score = ({ id, members }: typeof parties[number]) => {
      const duplicates = members.filter(other => other.className === player.className);
      return members.length * 1000
        + members.filter(other => other.assignedRole === player.assignedRole).length * 100
        + duplicates.length * 10
        + duplicates.filter(other => other.spec === player.spec).length * 2
        + Number(id !== player.currentGroup);
    };
    const party = parties.reduce((best, next) => score(next) < score(best) ? next : best);
    party.members.push(player);
    groups.set(player.id, party.id);
  }
  return { groups };
};
