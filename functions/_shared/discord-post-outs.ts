import { pacificToday, postOutRange, shiftDay } from "../../src/lib/raidPostOuts";

const pad = (n: number) => String(n).padStart(2, "0");
const fullYear = (year: string) => year.length === 2 ? "20" + year : year;

// Numeric dates are US month/day. Infer the year near the posting date,
// including January posts made in December. Never infer a date from an author.
export const discordPostDates = (content: string, timestamp: string): string[] => {
  const posted = pacificToday(new Date(timestamp));
  const normalized = content.toLowerCase().replace(/[–—]/g, "-")
    .replace(/\b(\d{1,2}\/\d{1,2})-(?=\d{1,2}\b)/g, "$1 - ")
    .replace(/(\d)(st|nd|rd|th)\b/g, "$1")
    .replace(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, "$2/$3/$1");
  if (/\b(?:can (?:actually )?(?:make it|attend)|no longer out|back in|disregard|nevermind|maybe|tentative|might|late)\b/.test(normalized)) return [];
  const days = new Set<string>();
  const pattern = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](20\d\d|\d\d))?\b(?:\s*(?:-|to|through|until|thru)\s*(?:(\d{1,2})[/-])?(\d{1,2})(?:[/-](20\d\d|\d\d))?\b)?/g;
  for (const match of normalized.matchAll(pattern)) {
    const [, month, day, year, endMonth, endDay, endYear] = match;
    const m = Number(month);
    const postedMonth = Number(posted.slice(5, 7));
    const y = year ? Number(fullYear(year)) : Number(posted.slice(0, 4)) +
      (postedMonth - m > 6 ? 1 : m - postedMonth > 6 ? -1 : 0);
    const start = y + "-" + pad(m) + "-" + pad(Number(day));
    const lastMonth = Number(endMonth ?? month);
    const lastYear = endYear ? Number(fullYear(endYear)) : y + Number(lastMonth < m);
    const end = endDay ? lastYear + "-" + pad(lastMonth) + "-" + pad(Number(endDay)) : start;
    const range = postOutRange("player", start, end);
    if (!range || range.length > 90) return [];
    for (const entry of range) days.add(entry.date);
  }
  if (!days.size) {
    if (/\btonight\b|\btoday\b/.test(normalized)) days.add(posted);
    if (/\btomorrow\b/.test(normalized)) days.add(shiftDay(posted, 1));
  }
  return [...days].sort();
};

// Officer-confirmed exceptions for the holiday reset. Only apply to the exact
// message revision that was reviewed, never to later edits or new posts.
const reviewedPosts = new Map<string, { revision: string | null; dates: string | null }>([
  ["1583587917048057907", { revision: null, dates: null }],
  ["1583587954323103889", { revision: null, dates: null }],
  ["1584000461361651813", { revision: "2026-12-20T00:38:36.951000+00:00", dates: "12/23/26 through 12/29/26" }],
  ["1584766278340583555", { revision: null, dates: "12/28/26 through 01/01/27" }],
]);

export const readDiscordPostDates = (id: string, timestamp: string, edited: string | null, content?: string) => {
  const reviewed = reviewedPosts.get(id);
  if (reviewed && edited === reviewed.revision) {
    if (!reviewed.dates) return null;
    if (!content) return discordPostDates(reviewed.dates, timestamp);
  }
  return discordPostDates(content ?? "", timestamp);
};
