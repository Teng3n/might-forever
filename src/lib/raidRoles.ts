export const raidRoles = ["Tank", "Healer", "Melee DPS", "Ranged DPS"] as const;
export type RaidRole = (typeof raidRoles)[number];

export const parseRaidRole = (value: string | undefined): RaidRole | null => {
  const key = value?.trim().toLowerCase();
  return raidRoles.find((role) => role.toLowerCase() === key) ?? null;
};
