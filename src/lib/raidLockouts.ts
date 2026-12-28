import { raidSchedules, shiftDay, type RaidNight, type RaidTeamId, type PostOut } from "./raidPostOuts";
import type { RaidRecruit } from "./raidRecruits";
import type { RaidRole } from "./raidRoles";

export type RaidGroup = 1 | 2 | 3 | 4;
export type RaidAssignment = {
  characterSlug: string;
  assignedRole: RaidRole;
  assignedSpec: string;
  offspecTank: boolean;
  offspecHealer: boolean;
  raidGroup: RaidGroup;
};
export type RaidTeam = {
  id: RaidTeamId;
  name: string;
  locked: boolean;
  assignments: RaidAssignment[];
};
export const raiderCategories = [
  { id: "main", label: "Main raider", heading: "Main raiders" },
  { id: "backup", label: "Backup raider", heading: "Backup raiders" },
  { id: "unknown", label: "Unknown / Misc", heading: "Unknown / Misc" },
] as const;
export type RaiderCategory = typeof raiderCategories[number]["id"];

export type RaidPlan = {
  recruits: RaidRecruit[];
  // Categories follow the character across resets. Missing entries are unclassified.
  playerCategories: Record<string, Exclude<RaiderCategory, "unknown">>;
  teams: RaidTeam[];
  lockouts: Record<string, RaidTeam[]>;
  postOuts: PostOut[];
  ignoredPosts: string[];
};

export const categoryFor = (plan: RaidPlan, slug: string): RaiderCategory =>
  Object.hasOwn(plan.playerCategories, slug) ? plan.playerCategories[slug] : "unknown";

export const groupAvailableRaiders = <T extends { slug: string }>(plan: RaidPlan, members: T[]) =>
  raiderCategories.map(category => ({
    ...category, members: members.filter(member => categoryFor(plan, member.slug) === category.id),
  })).filter(group => group.members.length);

// Dates already represent the Pacific raid night. The preceding Tuesday
// identifies its reset, including Sunday and Monday after a year boundary.
export const lockoutStart = (date: string) => shiftDay(date, -((new Date(date).getUTCDay() + 5) % 7));
export const lockoutLabel = (start: string) => {
  const short = (date: string) => new Date(date).toLocaleDateString("en-US", {
    month: "short", day: "numeric", timeZone: "UTC",
  });
  return short(start) + " – " + short(shiftDay(start, 6));
};

export const teamDates = (start: string, id: RaidTeamId) =>
  raidSchedules[id].weekdays.map(day => shiftDay(start, (day + 5) % 7));

// Discord publishes one post per team for a rolling set of four nights.
export const raidColumns = (nights: RaidNight[]) => [nights.slice(0, 4), nights.slice(4, 8)];

// A complete visible lockout can straddle the two rolling Discord windows.
export const publicationWindows = (nights: RaidNight[]) => {
  const weeks = [...new Set(nights.map(n => lockoutStart(n.date)))].map(start =>
    nights.filter(n => lockoutStart(n.date) === start));
  return [...weeks.filter(week => new Set(week.map(n => n.teamId)).size === 2), ...raidColumns(nights)];
};

export const publicationNights = (nights: RaidNight[], active: string, selected: ReadonlySet<string>) => {
  const column = publicationWindows(nights).find(days => days.some(night => night.date === active))!;
  return [...new Set(column.map(n => n.teamId))].map(id => {
    const dates = column.filter(n => n.teamId === id);
    return dates.find(n => n.date === active) ?? dates.find(n => selected.has(n.date)) ?? dates[0];
  });
};

// A rolling fortnight can start or end halfway through a team's raid days.
// Never put nights from different resets on the same roster.
export const rosterGroups = (
  nights: RaidNight[], selected: ReadonlySet<string>, drafts: ReturnType<typeof rosterDrafts>,
) => {
  const weeks = new Map<string, Map<RaidTeamId, RaidNight[]>>();
  for (const night of nights) {
    const start = lockoutStart(night.date);
    const week = weeks.get(start) ?? new Map<RaidTeamId, RaidNight[]>();
    if (!week.has(night.teamId)) week.set(night.teamId, []);
    week.get(night.teamId)!.push(night);
    weeks.set(start, week);
  }
  return Array.from(weeks, ([lockout, week]) => ({
    lockout,
    views: Array.from(week.values(), dates => {
      const chosen = dates.find(night => selected.has(night.date)) ?? dates[0];
      return { lockout, dates, date: chosen.date, team: drafts.at(chosen) };
    }),
  }));
};

export type RosterView = ReturnType<typeof rosterGroups>[number]["views"][number];

export const missedNights = (slug: string, dates: RaidNight[], entries: PostOut[]) =>
  dates.filter(night => entries.some(entry => entry.characterSlug === slug && entry.date === night.date));

export const availableRaiders = <T extends { slug: string; level: number | null; recruit?: boolean }>(
  roster: T[], teams: RaidTeam[], entries: PostOut[], dates: RaidNight[], levelCap: number,
) => {
  const assigned = new Set(teams.flatMap(team => team.assignments.map(player => player.characterSlug)));
  return roster.flatMap(member => {
    if ((!member.recruit && member.level !== levelCap) || assigned.has(member.slug)) return [];
    const missed = missedNights(member.slug, dates, entries);
    return missed.length < dates.length ? [{ ...member, missed }] : [];
  });
};

export const publicationWeeks = (nights: RaidNight[], dates?: unknown) => {
  const result = {} as Record<RaidTeamId, string>;
  for (const id of ["team-a", "team-b"] as const) {
    const night = nights.find(n => n.teamId === id && (dates === undefined ||
      (dates && typeof dates === "object" && (dates as Record<string, unknown>)[id] === n.date)));
    if (!night) return null;
    result[id] = lockoutStart(night.date);
  }
  return result;
};

// The original plan is the baseline. Only weeks that an officer edits
// become snapshots. Merely previewing later nights never freezes a roster.
export const inheritedTeams = (plan: RaidPlan, start: string) => {
  const key = Object.keys(plan.lockouts ?? {}).filter(key => key <= start).sort().at(-1);
  return key ? plan.lockouts[key] : plan.teams;
};

export const rosterDrafts = (plan: RaidPlan) => {
  const drafts = new Map<string, RaidTeam[]>();
  const week = (start: string) => {
    if (!drafts.has(start)) drafts.set(start, structuredClone(inheritedTeams(plan, start)));
    return drafts.get(start)!;
  };
  const commit = (start: string) => {
    plan.lockouts[start] = week(start);
    drafts.clear();
  };
  const at = (night: RaidNight) => week(lockoutStart(night.date)).find(team => team.id === night.teamId)!;
  return { week, at, commit };
};

export const teamWithPlayer = (teams: RaidTeam[], slug: string) =>
  teams.find(team => team.assignments.some(player => player.characterSlug === slug));

// Resolve the player's *destination-week* assignment, even if the other
// visible board is from an earlier week. Never move an object between weeks.
export const placeRaider = (
  teams: RaidTeam[], targetId: RaidTeamId, player: RaidAssignment, group: RaidGroup,
  options: { replace?: string; swap?: boolean } = {},
) => {
  const slug = player.characterSlug;
  const target = teams.find(team => team.id === targetId);
  const source = teamWithPlayer(teams, slug);
  const current = source?.assignments.find(entry => entry.characterSlug === slug);
  const replaced = target?.assignments.find(entry => entry.characterSlug === options.replace);
  if (!target || target.locked || source?.locked) return "Unlock the destination lockout’s roster before moving this player.";
  if (options.replace && (!replaced || replaced.raidGroup !== group || replaced === current)) return "Select another slot.";
  const swap = options.swap && current && source;
  const retained = target.assignments.filter(entry => entry !== current && entry !== replaced);
  if (retained.length >= 20 || retained.filter(entry => entry.raidGroup === group).length >= 5) return "This group is full.";
  if (source && current) {
    source.assignments = source.assignments.filter(entry => entry !== current);
    if (swap && replaced) replaced.raidGroup = current.raidGroup;
  }
  if (replaced) {
    target.assignments = target.assignments.filter(entry => entry !== replaced);
    if (swap) swap.assignments.push(replaced);
  }
  target.assignments.push({ ...(current ?? player), raidGroup: group });
  return null;
};
