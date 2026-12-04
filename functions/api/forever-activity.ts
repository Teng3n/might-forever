import { captureCharacterSnapshot, readRecentGuildGearEvents, type D1Database } from "../_shared/character-history";
import { ForeverApiError, getForeverActivityRoster, getForeverGuildActivity, type ForeverApiEnv, type ForeverGuildActivityEvent } from "../_shared/forever-api";

interface PagesContext {
  request: Request;
  env: ForeverApiEnv & { HISTORY_DB?: D1Database };
}

type ActivityRoster = Awaited<ReturnType<typeof getForeverActivityRoster>>;
type ScanRow = { character_id: number; next_scan_at: string; events_json: string; scanned_at: string | null };

const batchSize = 10;
const refreshInterval = 4 * 60 * 60_000;
const retryInterval = 30 * 60_000;
const leaseInterval = 3 * 60_000;
const retention = 30 * 24 * 60 * 60_000;
const isoTime = (timestamp: number) => new Date(timestamp).toISOString();

const json = (value: object, status = 200, cache = "no-store") => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache },
});

const readScans = async (db: D1Database) => (await db.prepare(
  "SELECT character_id, next_scan_at, events_json, scanned_at FROM forever_activity_scans",
).all<ScanRow>()).results ?? [];

const refreshActivity = async (db: D1Database, roster: ActivityRoster) => {
  await db.prepare(`CREATE TABLE IF NOT EXISTS forever_activity_scans (
    character_id INTEGER PRIMARY KEY, next_scan_at TEXT NOT NULL, events_json TEXT NOT NULL DEFAULT '[]', scanned_at TEXT
  )`).run();
  const existing = new Map((await readScans(db)).map((row) => [row.character_id, row]));
  const now = isoTime(Date.now());
  const due = roster.members.filter((member) => member.level >= 10 && (existing.get(member.id)?.next_scan_at ?? "") <= now)
    .sort((left, right) => (existing.get(left.id)?.next_scan_at ?? "").localeCompare(existing.get(right.id)?.next_scan_at ?? ""));
  const candidates = due.slice(0, batchSize);
  if (!candidates.length) return { scanned: 0, remaining: 0 };

  const expires = isoTime(Date.now() + leaseInterval);
  const claims = await db.batch(candidates.map((member) => db.prepare(`
    INSERT INTO forever_activity_scans (character_id, next_scan_at) VALUES (?, ?)
    ON CONFLICT (character_id) DO UPDATE SET next_scan_at = excluded.next_scan_at
    WHERE forever_activity_scans.next_scan_at <= ?
  `).bind(member.id, expires, now)));
  const claimed = candidates.filter((_, index) => (claims[index]?.meta?.changes ?? 0) > 0);

  const scanMember = async (member: ActivityRoster["members"][number]) => {
    const { events, snapshot } = await roster.readMember(member);
    let gearSaved = false;
    if (snapshot) {
      try {
        await captureCharacterSnapshot(db, snapshot);
        gearSaved = true;
      } catch (error) {
        console.warn("[forever-activity] Gear snapshot failed", member.slug, error);
      }
    }
    const nextCheck = isoTime(Date.now() + (gearSaved && events !== null ? refreshInterval : retryInterval));
    return db.prepare(`UPDATE forever_activity_scans SET next_scan_at = ?,
      events_json = COALESCE(?, events_json), scanned_at = COALESCE(?, scanned_at)
      WHERE character_id = ? AND next_scan_at = ?`).bind(
      nextCheck, events === null ? null : JSON.stringify(events), events === null ? null : isoTime(Date.now()), member.id, expires,
    );
  };
  // Each member uses three upstream calls. Two at a time keeps the request within the Workers connection limit.
  const updates = [];
  for (let index = 0; index < claimed.length; index += 2) {
    updates.push(...await Promise.all(claimed.slice(index, index + 2).map(scanMember)));
  }
  if (updates.length) await db.batch(updates);
  return { scanned: claimed.length, remaining: Math.max(0, due.length - candidates.length) };
};

const readActivity = async (env: PagesContext["env"], roster: ActivityRoster) => {
  const db = env.HISTORY_DB;
  const members = new Map(roster.members.map((member) => [member.id, member]));
  const [blizzard, scanned, gear] = await Promise.all([
    getForeverGuildActivity(env),
    db ? readScans(db).catch(() => []) : [],
    db ? readRecentGuildGearEvents(db, [...members.keys()], 50).catch(() => []) : [],
  ]);
  const groups = new Map<string, Array<(typeof gear)[number]>>();
  for (const item of gear) {
    const key = `${item.characterId}:${item.occurredAt}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)?.push(item);
  }
  const gearActivity = [...groups.values()].flatMap((items): ForeverGuildActivityEvent[] => {
    const first = items[0];
    const member = members.get(first.characterId);
    if (!member) return [];
    const names = items.slice(0, 3).map((item) => item.itemName).join(", ");
    return [{
      id: `gear-${first.id}`, type: "gear", characterName: member.name, characterSlug: member.slug,
      title: `Equipped ${names}${items.length > 3 ? ` and ${items.length - 3} more` : ""}`,
      detail: items.length === 1
        ? ["First seen equipped", first.itemLevel === null ? "" : `Item level ${first.itemLevel}`, first.slot.replaceAll("_", " ").toLowerCase()].filter(Boolean).join(" · ")
        : `${items.length} items first seen equipped`,
      occurredAt: first.occurredAt,
    }];
  });
  const since = isoTime(Date.now() - retention);
  const achievements = scanned.flatMap((row): ForeverGuildActivityEvent[] => {
    const member = members.get(row.character_id);
    if (!member || !row.scanned_at || row.scanned_at < since) return [];
    try {
      const events = JSON.parse(row.events_json) as ForeverGuildActivityEvent[];
      return events.map((event) => ({ ...event, characterName: member.name, characterSlug: member.slug, detail: `${member.name} earned an achievement.` }));
    } catch {
      return [];
    }
  });
  const guildSlugs = new Set(roster.members.map((member) => member.slug));
  const unique = new Map<string, ForeverGuildActivityEvent>();
  for (const event of [...blizzard.events, ...achievements, ...gearActivity]) {
    if (event.occurredAt < since || (event.characterSlug && !guildSlugs.has(event.characterSlug))) continue;
    unique.set(JSON.stringify([event.type, event.characterSlug, event.title, event.occurredAt]), event);
  }
  return [...unique.values()].sort((left, right) => right.occurredAt.localeCompare(left.occurredAt)).slice(0, 24);
};

export const onRequest = async ({ request, env }: PagesContext) => {
  if (request.method !== "GET") {
    const response = json({ ok: false, message: "Method not allowed." }, 405);
    response.headers.set("Allow", "GET");
    return response;
  }
  const refresh = new URL(request.url).searchParams.get("refresh") === "1";
  try {
    const roster = await getForeverActivityRoster(env);
    if (refresh) {
      if (!env.HISTORY_DB) return json({ ok: false, message: "Activity storage is not configured." }, 503);
      return json({ ok: true, ...await refreshActivity(env.HISTORY_DB, roster) });
    }
    return json({ ok: true, syncedAt: new Date().toISOString(), events: await readActivity(env, roster) }, 200,
      "public, max-age=120, stale-while-revalidate=300");
  } catch (error) {
    const status = error instanceof ForeverApiError ? error.status : 502;
    console.error("[forever-activity] Unable to load activity.", error);
    return json({ ok: false, message: "Guild activity is temporarily unavailable." }, status);
  }
};
