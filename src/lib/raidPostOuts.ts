import { matchDiscordRaidAssignment, type DiscordRaidNameAssignment } from "./discordRaidNames";

export type PostOut = { characterSlug: string; date: string };
export type RaidTeamId = "team-a" | "team-b";

export const raidSchedules = {
  "team-a": { label: "Sun / Mon", offsets: [5, 6] },
  "team-b": { label: "Wed / Thu", offsets: [1, 2] },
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

export const raidReset = (day: string) => shiftDay(day, -((new Date(day).getUTCDay() + 5) % 7));

export const raidDates = (team: RaidTeamId, reset: string) =>
  raidSchedules[team].offsets.map(offset => shiftDay(reset, offset));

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
  ignored: string[], today = pacificToday(),
) => {
  const exclusions = new Set(ignored);
  const entries = new Map(manual.map(entry => [entry.characterSlug + ":" + entry.date, entry]));
  const pending = new Set<string>();
  const matched = posts.map(post => {
    const slug = matchDiscordRaidAssignment(assignments, post.names, true)?.characterSlug;
    const dismissed = exclusions.has(post.id);
    if (slug && !dismissed) {
      if (!post.dates.length && pacificToday(new Date(post.timestamp)) >= shiftDay(today, -6)) pending.add(slug);
      for (const date of post.dates) {
        if (!exclusions.has(post.id + ":" + date)) entries.set(slug + ":" + date, { characterSlug: slug, date });
      }
    }
    return { ...post, slug, dismissed };
  });
  return { entries: [...entries.values()], pending, matched };
};
