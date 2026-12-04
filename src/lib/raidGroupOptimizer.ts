import {
  getForeverRaidBuffStates,
  type ForeverRaidBuffPlayer,
  type ForeverRaidGroup,
} from "./foreverRaidBuffs";

export type RaidOptimizerRole = "Tank" | "Healer" | "Melee DPS" | "Ranged DPS";

export type RaidOptimizerCandidate = {
  id: string;
  name: string;
  className: string;
  spec: string;
  assignedRole: RaidOptimizerRole;
  tankReady: boolean;
  healerReady: boolean;
};

export type RaidGroupOptimization = {
  groups: Map<string, ForeverRaidGroup>;
};

export type RaidSlotCandidate = Pick<RaidOptimizerCandidate, "id" | "assignedRole" | "tankReady" | "healerReady">;

type Split = readonly RaidOptimizerCandidate[];

const normalize = (value: string) => value.trim().toLowerCase();
const knownSpec = (spec: string) => !["", "unknown", "unconfirmed"].includes(normalize(spec));

const duplicateCount = (values: readonly string[]) => {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.values()].reduce((total, count) => total + Math.max(0, count - 1), 0);
};

const coveragePenalty = (
  candidates: Split,
  group: ForeverRaidGroup,
  scopes: readonly ("raid" | "party" | "debuff" | "utility")[],
) => {
  const players: ForeverRaidBuffPlayer[] = candidates.map((candidate) => ({
    name: candidate.name,
    className: candidate.className,
    spec: candidate.spec,
    group,
  }));
  const weights = {
    raid: { missing: 260, partial: 85 },
    party: { missing: 120, partial: 100 },
    debuff: { missing: 220, partial: 60 },
    utility: { missing: 90, partial: 30 },
  } as const;

  return getForeverRaidBuffStates(players, [group])
    .filter((entry) => scopes.includes(entry.scope))
    .reduce((total, entry) => total + (entry.state === "covered" ? 0 : weights[entry.scope][entry.state]), 0);
};

const diversityPenalty = (candidates: Split, party = false) => {
  const duplicateClasses = duplicateCount(candidates.map((candidate) => normalize(candidate.className)));
  const duplicateSpecs = duplicateCount(candidates
    .filter((candidate) => knownSpec(candidate.spec))
    .map((candidate) => `${normalize(candidate.className)}:${normalize(candidate.spec)}`));
  const healers = candidates.filter((candidate) => candidate.assignedRole === "Healer");
  const healerClassCounts = new Map<string, number>();
  for (const healer of healers) {
    const className = normalize(healer.className);
    healerClassCounts.set(className, (healerClassCounts.get(className) ?? 0) + 1);
  }

  let healerPenalty = 0;
  for (const [className, count] of healerClassCounts) {
    const duplicates = Math.max(0, count - 1);
    if (!duplicates) continue;
    healerPenalty += duplicates * (className === "priest" || className === "druid" ? 900 : 600);
  }

  return duplicateClasses * (party ? 18 : 110)
    + duplicateSpecs * (party ? 45 : 260)
    + (party ? healerPenalty * 0.2 : healerPenalty);
};

const balancedCountPenalty = (count: number, total: number, weight: number) => {
  const low = Math.floor(total / 2);
  const high = Math.ceil(total / 2);
  return Math.min(Math.abs(count - low), Math.abs(count - high)) * weight;
};

const rolePenalty = (left: Split, right: Split, all: Split) => {
  const count = (candidates: Split, predicate: (candidate: RaidOptimizerCandidate) => boolean) =>
    candidates.filter(predicate).length;
  const mainTanks = (candidate: RaidOptimizerCandidate) => candidate.assignedRole === "Tank";
  const mainHealers = (candidate: RaidOptimizerCandidate) => candidate.assignedRole === "Healer";
  const tankReady = (candidate: RaidOptimizerCandidate) => candidate.tankReady;
  const healerReady = (candidate: RaidOptimizerCandidate) => candidate.healerReady;
  const totalMainTanks = count(all, mainTanks);
  const totalMainHealers = count(all, mainHealers);
  const totalTankReady = count(all, tankReady);
  const totalHealerReady = count(all, healerReady);

  let penalty = 0;
  for (const split of [left, right]) {
    const splitMainTanks = count(split, mainTanks);
    const splitMainHealers = count(split, mainHealers);
    const splitTankReady = count(split, tankReady);
    const splitHealerReady = count(split, healerReady);
    penalty += balancedCountPenalty(splitMainTanks, totalMainTanks, 900);
    penalty += balancedCountPenalty(splitMainHealers, totalMainHealers, 800);
    penalty += balancedCountPenalty(splitTankReady, totalTankReady, 280);
    penalty += balancedCountPenalty(splitHealerReady, totalHealerReady, 220);
    if (totalTankReady >= 2 && splitTankReady === 0) penalty += 1_500;
    if (totalTankReady >= 4 && splitTankReady < 2) penalty += (2 - splitTankReady) * 700;
    if (totalHealerReady >= 2 && splitHealerReady === 0) penalty += 1_000;
    if (totalHealerReady >= 4 && splitHealerReady < 2) penalty += (2 - splitHealerReady) * 600;
  }
  return penalty;
};

const scoreSplitPair = (left: Split, right: Split, all: Split) =>
  diversityPenalty(left)
  + diversityPenalty(right)
  + coveragePenalty(left, 1, ["raid", "debuff", "utility"])
  + coveragePenalty(right, 3, ["raid", "debuff", "utility"])
  + rolePenalty(left, right, all);

const forEachCombination = (
  length: number,
  size: number,
  visit: (indices: readonly number[]) => void,
  requiredIndex?: number,
) => {
  const selected: number[] = [];
  const walk = (start: number) => {
    if (selected.length === size) {
      if (requiredIndex === undefined || selected.includes(requiredIndex)) visit(selected);
      return;
    }
    const remaining = size - selected.length;
    for (let index = start; index <= length - remaining; index += 1) {
      selected.push(index);
      walk(index + 1);
      selected.pop();
    }
  };
  walk(0);
};

const chooseBestSplit = (candidates: Split) => {
  if (candidates.length <= 1) return [candidates, []] as const;
  const leftSize = Math.ceil(candidates.length / 2);
  const requireFirst = candidates.length % 2 === 0 ? 0 : undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestLeft = new Set<number>();

  forEachCombination(candidates.length, leftSize, (indices) => {
    const selected = new Set(indices);
    const left = candidates.filter((_, index) => selected.has(index));
    const right = candidates.filter((_, index) => !selected.has(index));
    const score = scoreSplitPair(left, right, candidates);
    if (score < bestScore) {
      bestScore = score;
      bestLeft = selected;
    }
  }, requireFirst);

  return [
    candidates.filter((_, index) => bestLeft.has(index)),
    candidates.filter((_, index) => !bestLeft.has(index)),
  ] as const;
};

const scorePartyPair = (
  left: Split,
  right: Split,
  leftGroup: ForeverRaidGroup,
  rightGroup: ForeverRaidGroup,
) => {
  const count = (candidates: Split, predicate: (candidate: RaidOptimizerCandidate) => boolean) =>
    candidates.filter(predicate).length;
  const totalTanks = count([...left, ...right], (candidate) => candidate.tankReady);
  const totalHealers = count([...left, ...right], (candidate) => candidate.healerReady);
  const roleBalance = [left, right].reduce((penalty, party) => penalty
    + balancedCountPenalty(count(party, (candidate) => candidate.tankReady), totalTanks, 70)
    + balancedCountPenalty(count(party, (candidate) => candidate.healerReady), totalHealers, 55), 0);
  const players: ForeverRaidBuffPlayer[] = [
    ...left.map((candidate) => ({ name: candidate.name, className: candidate.className, spec: candidate.spec, group: leftGroup })),
    ...right.map((candidate) => ({ name: candidate.name, className: candidate.className, spec: candidate.spec, group: rightGroup })),
  ];
  const partyCoverage = getForeverRaidBuffStates(players, [leftGroup, rightGroup])
    .filter((entry) => entry.scope === "party")
    .reduce((penalty, entry) => penalty + (entry.state === "covered" ? 0 : entry.state === "partial" ? 100 : 120), 0);

  return diversityPenalty(left, true) + diversityPenalty(right, true) + roleBalance + partyCoverage;
};

const chooseBestParties = (
  candidates: Split,
  leftGroup: ForeverRaidGroup,
  rightGroup: ForeverRaidGroup,
) => {
  if (candidates.length <= 1) return [candidates, []] as const;
  const leftSize = Math.ceil(candidates.length / 2);
  const requireFirst = candidates.length % 2 === 0 ? 0 : undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestLeft = new Set<number>();

  forEachCombination(candidates.length, leftSize, (indices) => {
    const selected = new Set(indices);
    const left = candidates.filter((_, index) => selected.has(index));
    const right = candidates.filter((_, index) => !selected.has(index));
    const score = scorePartyPair(left, right, leftGroup, rightGroup);
    if (score < bestScore) {
      bestScore = score;
      bestLeft = selected;
    }
  }, requireFirst);

  return [
    candidates.filter((_, index) => bestLeft.has(index)),
    candidates.filter((_, index) => !bestLeft.has(index)),
  ] as const;
};

export const optimizeRaidGroups = (input: readonly RaidOptimizerCandidate[]): RaidGroupOptimization => {
  const candidates = [...input].sort((left, right) => left.id.localeCompare(right.id));
  const groups = new Map<string, ForeverRaidGroup>();
  if (!candidates.length) return { groups };

  const [splitA, splitB] = chooseBestSplit(candidates);
  const [group1, group2] = chooseBestParties(splitA, 1, 2);
  const [group3, group4] = chooseBestParties(splitB, 3, 4);
  for (const candidate of group1) groups.set(candidate.id, 1);
  for (const candidate of group2) groups.set(candidate.id, 2);
  for (const candidate of group3) groups.set(candidate.id, 3);
  for (const candidate of group4) groups.set(candidate.id, 4);
  return { groups };
};

export const orderRaidGroupSlots = <T extends RaidSlotCandidate>(input: readonly T[]) => {
  const remaining = [...input].sort((left, right) => left.id.localeCompare(right.id));
  const ordered: T[] = [];
  const take = (predicate: (candidate: T) => boolean) => {
    const index = remaining.findIndex(predicate);
    return index < 0 ? undefined : remaining.splice(index, 1)[0];
  };

  const tank = take((candidate) => candidate.assignedRole === "Tank")
    ?? take((candidate) => candidate.tankReady);
  if (tank) ordered.push(tank);

  for (let slot = 0; slot < 2; slot += 1) {
    const healer = take((candidate) => candidate.assignedRole === "Healer")
      ?? take((candidate) => candidate.healerReady);
    if (healer) ordered.push(healer);
  }

  remaining.sort((left, right) => {
    const priority = (candidate: T) => candidate.assignedRole === "Tank" ? 0
      : candidate.assignedRole === "Healer" ? 1
        : candidate.tankReady ? 2
          : candidate.healerReady ? 3
            : 4;
    return priority(left) - priority(right) || left.id.localeCompare(right.id);
  });
  return [...ordered, ...remaining];
};
