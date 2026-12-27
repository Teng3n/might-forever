import { raidSchedules, shiftDay, teamsByNextRaid, type RaidNight, type RaidTeamId, type PostOut } from "./raidPostOuts";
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
export type RaidPlan = {
  teams: RaidTeam[];
  lockouts: Record<string, RaidTeam[]>;
  postOuts: PostOut[];
  ignoredPosts: string[];
};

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

// A display week starts with the next raid night. Its Tuesday reset can
// fall anywhere in the column, even between two dates on the same board.
export const raidColumns = (nights: RaidNight[]) => [nights.slice(0, 4), nights.slice(4, 8)];

export const rosterViews = (
  nights: RaidNight[], selected: ReadonlySet<string>, drafts: ReturnType<typeof rosterDrafts>,
) => raidColumns(nights).flatMap((column, index) => {
  const teams = teamsByNextRaid(column.map(night => ({ id: night.teamId })), column);
  return teams.map(({ id }) => {
    const dates = column.filter(night => night.teamId === id);
    const chosen = dates.find(night => selected.has(night.date)) ?? dates[0];
    return {
      column: index, dates, date: chosen.date, lockout: lockoutStart(chosen.date),
      team: drafts.at(chosen),
    };
  });
});

export type RosterView = ReturnType<typeof rosterViews>[number];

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
