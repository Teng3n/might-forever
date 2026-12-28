import { matchDiscordRaidAssignment, type DiscordRaidNameAssignment } from "./discordRaidNames";

export type PostOut = { characterSlug: string; date: string };
export type RaidTeamId = "team-a" | "team-b";

export const raidSchedules = {
  "team-a": { label: "Sunday / Monday", weekdays: [0, 1] },
  "team-b": { label: "Wednesday / Thursday", weekdays: [3, 4] },
};

// Store Pacific calendar days as ISO date strings. Do calendar math in UTC
// so a daylight saving transition never moves a post-out to another night.
export const pacificToday = (now = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Los_Angeles" }).format(now);

export const shiftDay = (day: string, count: number) => {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
};

export type RaidNight = { teamId: RaidTeamId; date: string };

const pacificHour = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", hour: "2-digit", hourCycle: "h23",
});

// A raid remains useful to officers through its 11 PM Pacific finish.
// Seven consecutive calendar days contain exactly four scheduled nights.
export const upcomingRaids = (now = new Date(), weeks: 1 | 2 = 1): RaidNight[] => {
  const today = pacificToday(now);
  const start = Number(pacificHour.format(now)) >= 23 ? 1 : 0;
  const nights: RaidNight[] = [];
  for (let offset = start; offset < start + 7 * weeks; offset++) {
    const date = shiftDay(today, offset);
    const day = new Date(date).getUTCDay();
    for (const teamId of Object.keys(raidSchedules) as RaidTeamId[]) {
      if (raidSchedules[teamId].weekdays.includes(day)) nights.push({ teamId, date });
    }
  }
  return nights;
};

// Keep display order separate from the saved team and Discord publication order.
export const teamsByNextRaid = <T extends { id: RaidTeamId }>(teams: T[], nights: RaidNight[]) => {
  const byId = new Map(teams.map(team => [team.id, team]));
  return [...new Set(nights.map(night => night.teamId))].flatMap(id => byId.get(id) ?? []);
};

export const parsePostOuts = (value: unknown): PostOut[] | null => {
  if (!Array.isArray(value) || value.length > 5000) return null;
  const entries: PostOut[] = [];
  const seen = new Set<string>();
  for (const row of value) {
    if (!row || typeof row !== "object") return null;
    const { characterSlug, date } = row;
    if (typeof characterSlug !== "string" || characterSlug.length > 256 ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(characterSlug) ||
        typeof date !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || shiftDay(date, 0) !== date) return null;
    const key = characterSlug + ":" + date;
    if (!seen.has(key)) entries.push({ characterSlug, date });
    seen.add(key);
  }
  return entries;
};

export const postOutRange = (characterSlug: string, start: string, end: string) => {
  const endpoints = parsePostOuts([{ characterSlug, date: start }, { characterSlug, date: end }]);
  if (!endpoints || start > end || end > shiftDay(start, 365)) return null;
  const days: PostOut[] = [];
  for (let date = start; date <= end; date = shiftDay(date, 1)) days.push({ characterSlug, date });
  return days;
};

export const groupPostOuts = (entries: PostOut[]) => {
  const groups: { characterSlug: string; start: string; end: string }[] = [];
  const sorted = [...entries].sort((a, b) => a.characterSlug.localeCompare(b.characterSlug) || a.date.localeCompare(b.date));
  for (const { characterSlug, date } of sorted) {
    const last = groups.at(-1);
    if (last && last.characterSlug === characterSlug && shiftDay(last.end, 1) === date) last.end = date;
    else groups.push({ characterSlug, start: date, end: date });
  }
  return groups;
};

export const nightCoverage = <T extends { characterSlug: string; assignedRole: string }>(
  assignments: T[], postOuts: PostOut[], date: string,
) => {
  const absent = new Set(postOuts.filter(entry => entry.date === date).map(entry => entry.characterSlug));
  const out = assignments.filter(player => absent.has(player.characterSlug));
  const available = assignments.filter(player => !absent.has(player.characterSlug));
  const tanks = available.filter(player => player.assignedRole === "Tank").length;
  const healers = available.filter(player => player.assignedRole === "Healer").length;
  return { out, available, tanks, healers, dps: available.length - tanks - healers };
};

export type DiscordPost = {
  id: string;
  names: string[];
  timestamp: string;
  dates: string[];
  hidden: boolean;
  url: string;
};

export const resolvePostOuts = (
  assignments: DiscordRaidNameAssignment[], posts: DiscordPost[], manual: PostOut[],
  ignored: string[], today = pacificToday(), firstRaid = today,
) => {
  const exclusions = new Set(ignored);
  const entries = new Map(manual.map(entry => [entry.characterSlug + ":" + entry.date, entry]));
  const pending = new Set<string>();
  const reviewSince = shiftDay(today, -6);
  const matched = posts.flatMap(post => {
    // Never reclassify a finished post as undated, or let a new post by
    // the same person bring an old undated message back into review.
    const dates = post.dates.filter(date => date >= firstRaid);
    if (post.dates.length ? !dates.length : pacificToday(new Date(post.timestamp)) < reviewSince) return [];
    const slug = matchDiscordRaidAssignment(assignments, post.names, true)?.characterSlug;
    const dismissed = exclusions.has(post.id);
    if (slug && !dismissed) {
      if (!dates.length) pending.add(slug);
      for (const date of dates) {
        if (!exclusions.has(post.id + ":" + date)) entries.set(slug + ":" + date, { characterSlug: slug, date });
      }
    }
    return [{ ...post, dates, slug, dismissed }];
  });
  return { entries: [...entries.values()], pending, matched };
};
