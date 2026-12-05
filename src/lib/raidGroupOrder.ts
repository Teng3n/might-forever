export type RaidGroupOrderRole = "Tank" | "Healer" | "Melee DPS" | "Ranged DPS";

export type RaidSlotCandidate = {
  id: string;
  assignedRole: RaidGroupOrderRole;
  tankReady: boolean;
  healerReady: boolean;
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
