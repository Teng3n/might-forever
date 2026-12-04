import type { ForeverCharacterItem, ForeverCharacterPayload } from "./forever-api";
import { estimateEquippedItemLevel, isCombatEquipmentSlot, nonCombatSlots, readReportedItemLevel, resolveForeverItemLevel } from "./forever-item-levels";

interface D1ResultMeta {
  last_row_id?: number;
  changes?: number;
}

interface D1Result<T = unknown> {
  success: boolean;
  results?: T[];
  meta?: D1ResultMeta;
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<Array<D1Result<T>>>;
}

export interface CharacterHistoryPayload {
  available: boolean;
  baselineAt: string | null;
  latestSnapshotAt: string | null;
  snapshotCount: number;
  lastReportedAverageItemLevel?: { value: number; capturedAt: string };
  snapshots: Array<{
    capturedAt: string;
    equippedItemLevel: number | null;
    averageItemLevel: number | null;
    honorableKills: number;
  }>;
  events: Array<{
    id: number;
    type: "GAINED";
    itemId: number;
    itemName: string;
    itemLevel: number | null;
    quality: string;
    slot: string;
    occurredAt: string;
  }>;
}

interface SnapshotRow {
  id: number;
  captured_at: string;
  gear_hash: string;
  equipped_item_level: number | null;
  average_item_level: number | null;
  honorable_kills: number;
  is_baseline: number;
}

interface EventRow {
  id: number;
  event_type: "GAINED";
  item_id: number;
  item_name: string;
  item_level: number | null;
  quality: string;
  slot_type: string;
  occurred_at: string;
}

type SnapshotItem = Pick<ForeverCharacterItem, "id" | "slot" | "name" | "itemLevel" | "quality"> & { inventoryType?: string | null };

// Tengen confirmed he already owned Adaptive Combat Assistant before the first tracked equip.
const confirmedExistingTrinket = { characterId: 313853, itemId: 272437 };
const gearEventFilter = `UPPER(REPLACE(REPLACE(TRIM(slot_type), ' ', '_'), '-', '_')) NOT IN (${nonCombatSlots.map(() => "?").join(", ")})
  AND NOT (character_id = ? AND item_id = ?)`;
const gearEventFilterValues = [...nonCombatSlots, confirmedExistingTrinket.characterId, confirmedExistingTrinket.itemId];

export interface CharacterSnapshotInput {
  syncedAt: string;
  character: Pick<ForeverCharacterPayload["character"], "id" | "slug" | "equippedItemLevel" | "averageItemLevel">;
  equipment: SnapshotItem[];
  pvp?: Pick<ForeverCharacterPayload["pvp"], "honorableKills">;
}

const buildGearHash = (items: SnapshotItem[]) =>
  items
    .filter((item) => isCombatEquipmentSlot(item.slot))
    .map((item) => `${item.slot}:${item.id}:${item.itemLevel ?? ""}`)
    .sort((left, right) => left.localeCompare(right))
    .join("|");

const readCombatGearHash = (hash: string) => hash.split("|")
  .filter((entry) => isCombatEquipmentSlot(entry.split(":", 1)[0] ?? ""))
  .join("|");

const prepareSnapshot = (
  db: D1Database,
  payload: CharacterSnapshotInput,
  gearHash: string,
  isBaseline: boolean,
  honorableKills: number,
) => db.prepare(
  `INSERT INTO character_snapshots (
    character_id, character_slug, captured_at, gear_hash, equipped_item_level,
    average_item_level, honorable_kills, is_baseline, gear_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
).bind(
  payload.character.id, payload.character.slug, payload.syncedAt, gearHash,
  payload.character.equippedItemLevel, payload.character.averageItemLevel, honorableKills,
  isBaseline ? 1 : 0, JSON.stringify(payload.equipment),
);

const prepareFirstSeenItems = (
  db: D1Database,
  payload: CharacterSnapshotInput,
  gearHash: string,
  items: SnapshotItem[],
  isBaseline: boolean,
) => {
  const statements: D1PreparedStatement[] = [];
  const snapshotId = `SELECT id FROM character_snapshots
    WHERE character_id = ? AND captured_at = ? AND gear_hash = ? ORDER BY id DESC LIMIT 1`;
  const snapshotKey = [payload.character.id, payload.syncedAt, gearHash];
  for (const item of items) {
    statements.push(db.prepare(
      `INSERT OR IGNORE INTO character_items (
        character_id, item_id, first_seen_at, first_snapshot_id, first_seen_as_baseline,
        item_name, item_level, quality, slot_type
      ) VALUES (?, ?, ?, (${snapshotId}), ?, ?, ?, ?, ?)`,
    ).bind(
      payload.character.id, item.id, payload.syncedAt, ...snapshotKey, isBaseline ? 1 : 0,
      item.name, item.itemLevel, item.quality, item.slot,
    ));
    if (!isBaseline) {
      statements.push(db.prepare(
        `INSERT OR IGNORE INTO character_gear_events (
          character_id, character_slug, event_type, item_id, item_name, item_level,
          quality, slot_type, occurred_at, snapshot_id
        ) SELECT ?, ?, 'GAINED', item_id, item_name, item_level, quality, slot_type, first_seen_at, first_snapshot_id
          FROM character_items WHERE character_id = ? AND item_id = ?
            AND first_snapshot_id = (${snapshotId}) AND first_seen_as_baseline = 0`,
      ).bind(payload.character.id, payload.character.slug, payload.character.id, item.id, ...snapshotKey));
    }
  }
  return statements;
};

const readHistory = async (db: D1Database, characterId: number): Promise<CharacterHistoryPayload> => {
  const [summary, snapshotResult, eventResult, lastAverage] = await Promise.all([
    db
      .prepare(
        `SELECT
          MIN(captured_at) AS baseline_at,
          MAX(captured_at) AS latest_snapshot_at,
          COUNT(*) AS snapshot_count
        FROM character_snapshots
        WHERE character_id = ?`,
      )
      .bind(characterId)
      .first<{ baseline_at: string | null; latest_snapshot_at: string | null; snapshot_count: number }>(),
    db
      .prepare(
        `SELECT
          captured_at,
          equipped_item_level,
          average_item_level,
          honorable_kills
        FROM character_snapshots
        WHERE character_id = ?
        ORDER BY captured_at ASC, id ASC
        LIMIT 60`,
      )
      .bind(characterId)
      .all<SnapshotRow>(),
    db
      .prepare(
        `SELECT
          id,
          event_type,
          item_id,
          item_name,
          item_level,
          quality,
          slot_type,
          occurred_at
        FROM character_gear_events
        WHERE character_id = ? AND ${gearEventFilter}
        ORDER BY occurred_at DESC, id DESC
        LIMIT 50`,
      )
      .bind(characterId, ...gearEventFilterValues)
      .all<EventRow>(),
    db.prepare(`SELECT average_item_level, captured_at FROM character_snapshots
      WHERE character_id = ? AND average_item_level > 0 ORDER BY captured_at DESC, id DESC LIMIT 1`)
      .bind(characterId).first<{ average_item_level: number; captured_at: string }>(),
  ]);

  return {
    available: true,
    baselineAt: summary?.baseline_at ?? null,
    latestSnapshotAt: summary?.latest_snapshot_at ?? null,
    snapshotCount: Number(summary?.snapshot_count ?? 0),
    lastReportedAverageItemLevel: lastAverage ? { value: lastAverage.average_item_level, capturedAt: lastAverage.captured_at } : undefined,
    snapshots: (snapshotResult.results ?? []).map((snapshot) => ({
      capturedAt: snapshot.captured_at,
      equippedItemLevel: snapshot.equipped_item_level,
      averageItemLevel: snapshot.average_item_level,
      honorableKills: snapshot.honorable_kills,
    })),
    events: (eventResult.results ?? []).map((event) => ({
      id: event.id,
      type: event.event_type,
      itemId: event.item_id,
      itemName: event.item_name,
      itemLevel: event.item_level,
      quality: event.quality,
      slot: event.slot_type,
      occurredAt: event.occurred_at,
    })),
  };
};

export const captureCharacterSnapshot = async (
  db: D1Database,
  payload: CharacterSnapshotInput,
) => {
  const latest = await db
    .prepare(
      `SELECT
        id,
        captured_at,
        gear_hash,
        equipped_item_level,
        average_item_level,
        honorable_kills,
        is_baseline
      FROM character_snapshots
      WHERE character_id = ?
      ORDER BY captured_at DESC, id DESC
      LIMIT 1`,
    )
    .bind(payload.character.id)
    .first<SnapshotRow>();
  const gearHash = buildGearHash(payload.equipment);
  const honorableKills = payload.pvp?.honorableKills ?? latest?.honorable_kills ?? 0;
  const snapshotChanged =
    !latest ||
    readCombatGearHash(latest.gear_hash) !== gearHash ||
    latest.equipped_item_level !== payload.character.equippedItemLevel ||
    latest.average_item_level !== payload.character.averageItemLevel ||
    latest.honorable_kills !== honorableKills;

  if (!snapshotChanged || (latest && latest.captured_at > payload.syncedAt)) return;
  const knownResult = latest ? await db.prepare("SELECT item_id FROM character_items WHERE character_id = ?")
    .bind(payload.character.id).all<{ item_id: number }>() : null;
  const knownIds = new Set((knownResult?.results ?? []).map((row) => row.item_id));
  const newItems = payload.equipment.filter((item) => isCombatEquipmentSlot(item.slot) && !knownIds.has(item.id));
  await db.batch([
    prepareSnapshot(db, payload, gearHash, !latest, honorableKills),
    ...prepareFirstSeenItems(db, payload, gearHash, newItems, !latest),
  ]);
};

export const recordCharacterSnapshot = async (db: D1Database, payload: ForeverCharacterPayload): Promise<CharacterHistoryPayload> => {
  await captureCharacterSnapshot(db, payload);
  return readHistory(db, payload.character.id);
};

export const readRosterEquippedLevels = async (db: D1Database, characterIds: readonly number[]) => {
  const result = await db.prepare(`
    SELECT character_id, gear_json, equipped_item_level FROM character_snapshots WHERE id IN (
      SELECT (SELECT id FROM character_snapshots WHERE character_id = roster.value ORDER BY captured_at DESC, id DESC LIMIT 1)
      FROM json_each(?) AS roster
    )`).bind(JSON.stringify(characterIds)).all<{ character_id: number; gear_json: string; equipped_item_level: number | null }>();
  const levels = new Map<number, number>();
  for (const { character_id: id, gear_json: gearJson, equipped_item_level: equipped } of result.results ?? []) {
    let estimate: number | null = null;
    try {
      const items = JSON.parse(gearJson) as SnapshotItem[];
      if (Array.isArray(items)) estimate = estimateEquippedItemLevel(items.map((item) => ({
        ...item,
        // Earlier snapshots can include Classic estimates superseded by the Forever hotfix catalog.
        itemLevel: resolveForeverItemLevel(item.id, null) ?? item.itemLevel,
      })));
    } catch {
      // A snapshot with an unreadable gear list can still have a valid summary.
    }
    const level = estimate ?? readReportedItemLevel(equipped);
    if (level !== null) levels.set(id, level);
  }
  return levels;
};

export const readRecentGuildGearEvents = async (db: D1Database, characterIds: readonly number[], limit = 20) => {
  const result = await db
    .prepare(
      `SELECT
        id,
        character_id,
        character_slug,
        item_id,
        item_name,
        item_level,
        quality,
        slot_type,
        occurred_at
      FROM character_gear_events
      WHERE character_id IN (SELECT value FROM json_each(?))
        AND ${gearEventFilter}
        AND UPPER(TRIM(quality)) NOT IN ('POOR', 'COMMON')
      ORDER BY occurred_at DESC, id DESC
      LIMIT ?`,
    )
    .bind(JSON.stringify(characterIds), ...gearEventFilterValues, Math.max(1, Math.min(limit, 50)))
    .all<{
      id: number;
      character_id: number;
      character_slug: string;
      item_id: number;
      item_name: string;
      item_level: number | null;
      quality: string;
      slot_type: string;
      occurred_at: string;
    }>();

  return (result.results ?? []).map((event) => ({
    id: event.id,
    characterId: event.character_id,
    characterSlug: event.character_slug,
    itemId: event.item_id,
    itemName: event.item_name,
    itemLevel: event.item_level,
    quality: event.quality,
    slot: event.slot_type,
    occurredAt: event.occurred_at,
  }));
};

export const unavailableCharacterHistory = (): CharacterHistoryPayload => ({
  available: false,
  baselineAt: null,
  latestSnapshotAt: null,
  snapshotCount: 0,
  snapshots: [],
  events: [],
});
