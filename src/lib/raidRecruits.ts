import type { RaidPlan } from "./raidLockouts";
import type { RaidRole } from "./raidRoles";

export const recruitRoles: Record<string, RaidRole[]> = {
  Druid: ["Tank", "Healer", "Melee DPS", "Ranged DPS"],
  Hunter: ["Ranged DPS"],
  Mage: ["Ranged DPS"],
  Paladin: ["Tank", "Healer", "Melee DPS"],
  Priest: ["Healer", "Ranged DPS"],
  Rogue: ["Melee DPS"],
  Shaman: ["Healer", "Melee DPS", "Ranged DPS"],
  Warlock: ["Ranged DPS"],
  Warrior: ["Tank", "Melee DPS"],
};

export type RaidRecruit = { slug: string; name: string; className: string; role: RaidRole };
type GuildCharacter = { slug: string; name: string; className: string; level: number };

export const recruitNameKey = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
export const recruitSlug = /^recruit-[a-f0-9]{32}$/;
export const maxRecruits = 100;

export const parseRecruits = (value: unknown): RaidRecruit[] | null => {
  if (!Array.isArray(value) || value.length > maxRecruits) return null;
  const recruits: RaidRecruit[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") return null;
    const { slug, className, role } = row;
    const name = typeof row.name === "string" ? row.name.trim().replace(/ +/g, " ") : "";
    if (typeof slug !== "string" || !recruitSlug.test(slug) ||
        !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} '’.-]*$/u.test(name) || name.length > 64 ||
        typeof className !== "string" || !Object.hasOwn(recruitRoles, className) ||
        !recruitRoles[className].includes(role) ||
        recruits.some(r => r.slug === slug || recruitNameKey(r.name) === recruitNameKey(name))) return null;
    recruits.push({ slug, name, className, role });
  }
  return recruits;
};

// Check all snapshots before changing any of them. Replacing the identity in
// place preserves the assigned group, role, off-specs and inheritance boundaries.
export const linkRecruit = (plan: RaidPlan, slug: string, character: GuildCharacter) => {
  if (!plan.recruits.some(r => r.slug === slug) || character.level !== 60 || recruitSlug.test(character.slug)) return false;
  const snapshots = [plan.teams, ...Object.values(plan.lockouts)];
  for (const teams of snapshots) {
    const players = teams.flatMap(team => team.assignments);
    if (players.some(p => p.characterSlug === slug) && players.some(p => p.characterSlug === character.slug)) return false;
  }
  for (const teams of snapshots) {
    for (const team of teams) {
      for (const player of team.assignments) if (player.characterSlug === slug) player.characterSlug = character.slug;
    }
  }
  if (plan.playerCategories[slug]) plan.playerCategories[character.slug] = plan.playerCategories[slug];
  delete plan.playerCategories[slug];
  const existing = new Set(plan.postOuts.filter(p => p.characterSlug === character.slug).map(p => p.date));
  plan.postOuts = plan.postOuts.filter(p => p.characterSlug !== slug || !existing.has(p.date))
    .map(p => p.characterSlug === slug ? { ...p, characterSlug: character.slug } : p);
  plan.recruits = plan.recruits.filter(r => r.slug !== slug);
  return true;
};

export const matchRecruits = (plan: RaidPlan, guild: GuildCharacter[]) => {
  const linked: string[] = [];
  for (const recruit of plan.recruits) {
    const matches = guild.filter(member => member.level === 60 && member.className === recruit.className &&
      recruitNameKey(member.name) === recruitNameKey(recruit.name));
    if (matches.length === 1 && linkRecruit(plan, recruit.slug, matches[0])) linked.push(recruit.name);
  }
  return linked;
};
