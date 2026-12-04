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
  offspecTank: boolean;
  currentGroup: ForeverRaidGroup;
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

type OptimizationScore = readonly number[];

const compareScores = (left: OptimizationScore, right: OptimizationScore) => {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
};

const countWhere = (candidates: Split, predicate: (candidate: RaidOptimizerCandidate) => boolean) =>
  candidates.filter(predicate).length;

const roleImbalance = (left: Split, right: Split, predicate: (candidate: RaidOptimizerCandidate) => boolean) =>
  Math.abs(countWhere(left, predicate) - countWhere(right, predicate));

const separationScore = (
  left: Split,
  right: Split,
  getValue: (candidate: RaidOptimizerCandidate) => string,
) => {
  const leftValues = left.map(getValue).filter(Boolean);
  const rightValues = right.map(getValue).filter(Boolean);
  const totals = new Map<string, number>();
  const leftCounts = new Map<string, number>();
  const rightCounts = new Map<string, number>();
  for (const value of leftValues) {
    totals.set(value, (totals.get(value) ?? 0) + 1);
    leftCounts.set(value, (leftCounts.get(value) ?? 0) + 1);
  }
  for (const value of rightValues) {
    totals.set(value, (totals.get(value) ?? 0) + 1);
    rightCounts.set(value, (rightCounts.get(value) ?? 0) + 1);
  }

  let stranded = 0;
  let imbalance = 0;
  for (const [value, total] of totals) {
    if (total < 2) continue;
    const leftCount = leftCounts.get(value) ?? 0;
    const rightCount = rightCounts.get(value) ?? 0;
    if (!leftCount || !rightCount) stranded += 1;
    imbalance += Math.abs(leftCount - rightCount);
  }
  return [stranded, imbalance, duplicateCount(leftValues) + duplicateCount(rightValues)] as const;
};

const healerDiversityScore = (left: Split, right: Split) => {
  const healerClasses = (candidates: Split) => candidates
    .filter((candidate) => candidate.assignedRole === "Healer")
    .map((candidate) => normalize(candidate.className));
  const healerSpecs = (candidates: Split) => candidates
    .filter((candidate) => candidate.assignedRole === "Healer" && knownSpec(candidate.spec))
    .map((candidate) => `${normalize(candidate.className)}:${normalize(candidate.spec)}`);
  const leftClasses = healerClasses(left);
  const rightClasses = healerClasses(right);
  const explicitDuplicates = [...leftClasses, ...rightClasses]
    .filter((className) => className === "priest" || className === "druid")
    .length
    - new Set(leftClasses.filter((className) => className === "priest" || className === "druid")).size
    - new Set(rightClasses.filter((className) => className === "priest" || className === "druid")).size;
  return [
    Math.max(0, explicitDuplicates),
    duplicateCount(leftClasses) + duplicateCount(rightClasses),
    duplicateCount(healerSpecs(left)) + duplicateCount(healerSpecs(right)),
  ] as const;
};

const coverageDeficitScore = (left: Split, right: Split) => {
  const statesFor = (candidates: Split, group: ForeverRaidGroup) => getForeverRaidBuffStates(
    candidates.map((candidate) => ({
      name: candidate.name,
      className: candidate.className,
      spec: candidate.spec,
      group,
    })),
    [group],
  ).filter((entry) => entry.scope !== "party");
  const states = [...statesFor(left, 1), ...statesFor(right, 3)];
  const count = (scope: "raid" | "debuff" | "utility", state: "missing" | "partial") =>
    states.filter((entry) => entry.scope === scope && entry.state === state).length;
  return [
    count("raid", "missing"),
    count("debuff", "missing"),
    count("utility", "missing"),
    count("raid", "partial"),
    count("debuff", "partial"),
    count("utility", "partial"),
  ] as const;
};

const splitMovement = (left: Split, right: Split) =>
  countWhere(left, (candidate) => candidate.currentGroup >= 3)
  + countWhere(right, (candidate) => candidate.currentGroup <= 2);

const scoreSplitPair = (left: Split, right: Split): OptimizationScore => {
  const mainTank = (candidate: RaidOptimizerCandidate) => candidate.assignedRole === "Tank";
  const offTank = (candidate: RaidOptimizerCandidate) => candidate.assignedRole !== "Tank" && candidate.offspecTank;
  const mainHealer = (candidate: RaidOptimizerCandidate) => candidate.assignedRole === "Healer";
  const tankReady = (candidate: RaidOptimizerCandidate) => candidate.tankReady;
  const healerReady = (candidate: RaidOptimizerCandidate) => candidate.healerReady;
  const classScore = separationScore(left, right, (candidate) => normalize(candidate.className));
  const specScore = separationScore(left, right, (candidate) => knownSpec(candidate.spec)
    ? `${normalize(candidate.className)}:${normalize(candidate.spec)}`
    : "");

  return [
    roleImbalance(left, right, mainTank),
    roleImbalance(left, right, offTank),
    roleImbalance(left, right, mainHealer),
    roleImbalance(left, right, tankReady),
    roleImbalance(left, right, healerReady),
    ...healerDiversityScore(left, right),
    classScore[0],
    specScore[0],
    classScore[1],
    specScore[1],
    classScore[2],
    specScore[2],
    ...coverageDeficitScore(left, right),
    splitMovement(left, right),
  ];
};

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
  let bestScore: OptimizationScore | undefined;
  let bestLeft = new Set<number>();

  forEachCombination(candidates.length, leftSize, (indices) => {
    const selected = new Set(indices);
    const initialLeft = candidates.filter((_, index) => selected.has(index));
    const initialRight = candidates.filter((_, index) => !selected.has(index));
    let left = initialLeft;
    let score: OptimizationScore = scoreSplitPair(initialLeft, initialRight);
    if (candidates.length % 2 === 0) {
      const reversed = [...score.slice(0, -1), splitMovement(initialRight, initialLeft)];
      if (compareScores(reversed, score) < 0) {
        left = initialRight;
        score = reversed;
      }
    }
    if (!bestScore || compareScores(score, bestScore) < 0) {
      bestScore = score;
      bestLeft = new Set(left.map((candidate) => candidates.indexOf(candidate)));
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
  const classScore = separationScore(left, right, (candidate) => normalize(candidate.className));
  const specScore = separationScore(left, right, (candidate) => knownSpec(candidate.spec)
    ? `${normalize(candidate.className)}:${normalize(candidate.spec)}`
    : "");
  const players: ForeverRaidBuffPlayer[] = [
    ...left.map((candidate) => ({ name: candidate.name, className: candidate.className, spec: candidate.spec, group: leftGroup })),
    ...right.map((candidate) => ({ name: candidate.name, className: candidate.className, spec: candidate.spec, group: rightGroup })),
  ];
  const partyCoverage = getForeverRaidBuffStates(players, [leftGroup, rightGroup]).filter((entry) => entry.scope === "party");
  return [
    roleImbalance(left, right, (candidate) => candidate.tankReady),
    roleImbalance(left, right, (candidate) => candidate.assignedRole === "Healer"),
    roleImbalance(left, right, (candidate) => candidate.healerReady),
    classScore[0],
    specScore[0],
    classScore[1],
    specScore[1],
    classScore[2],
    specScore[2],
    partyCoverage.filter((entry) => entry.state === "missing").length,
    partyCoverage.filter((entry) => entry.state === "partial").length,
    countWhere(left, (candidate) => candidate.currentGroup !== leftGroup)
      + countWhere(right, (candidate) => candidate.currentGroup !== rightGroup),
  ] as const;
};

const chooseBestParties = (
  candidates: Split,
  leftGroup: ForeverRaidGroup,
  rightGroup: ForeverRaidGroup,
) => {
  if (candidates.length <= 1) return [candidates, []] as const;
  const leftSize = Math.ceil(candidates.length / 2);
  const requireFirst = candidates.length % 2 === 0 ? 0 : undefined;
  let bestScore: OptimizationScore | undefined;
  let bestLeft = new Set<number>();

  forEachCombination(candidates.length, leftSize, (indices) => {
    const selected = new Set(indices);
    const initialLeft = candidates.filter((_, index) => selected.has(index));
    const initialRight = candidates.filter((_, index) => !selected.has(index));
    let left = initialLeft;
    let score: OptimizationScore = scorePartyPair(initialLeft, initialRight, leftGroup, rightGroup);
    if (candidates.length % 2 === 0) {
      const reversedMovement = countWhere(initialRight, (candidate) => candidate.currentGroup !== leftGroup)
        + countWhere(initialLeft, (candidate) => candidate.currentGroup !== rightGroup);
      const reversed = [...score.slice(0, -1), reversedMovement];
      if (compareScores(reversed, score) < 0) {
        left = initialRight;
        score = reversed;
      }
    }
    if (!bestScore || compareScores(score, bestScore) < 0) {
      bestScore = score;
      bestLeft = new Set(left.map((candidate) => candidates.indexOf(candidate)));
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
