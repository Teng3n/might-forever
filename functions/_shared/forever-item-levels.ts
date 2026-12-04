import itemCatalog from "../../src/data/foreverItemLevels.json";

const levels: Record<string, number> = itemCatalog.levels;
const classicEstimates: Record<string, number> = itemCatalog.classicEstimates;
const twoHandedItems = new Set(itemCatalog.twoHand);
export const nonCombatSlots = ["BODY", "SHIRT", "TABARD", "AMMO", "BAG", "BAG_1", "BAG_2", "BAG_3", "BAG_4", "QUIVER"];

export const readReportedItemLevel = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

export const resolveForeverItemLevel = (id: number, reported: unknown): number | null =>
  readReportedItemLevel(reported) ?? levels[id] ?? classicEstimates[id] ?? null;

type GearItem = { id: number; slot: string; inventoryType?: string | null; itemLevel: number | null };

const slotKey = (value: string) => value.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_");

export const isCombatEquipmentSlot = (slot: string) => Boolean(slot) && !nonCombatSlots.includes(slotKey(slot));

export const estimateEquippedItemLevel = (equipment: readonly GearItem[]): number | null => {
  const items = equipment.filter((item) => isCombatEquipmentSlot(item.slot));
  const hasOffHand = items.some((item) => slotKey(item.slot) === "OFF_HAND");
  let total = 0;
  let slots = 0;
  for (const item of items) {
    const level = resolveForeverItemLevel(item.id, item.itemLevel);
    if (level === null) return null;
    const twoHanded = twoHandedItems.has(item.id) || ["TWO_HAND", "TWO_HANDED", "2HWEAPON"].includes(slotKey(item.inventoryType ?? ""));
    const weight = !hasOffHand && slotKey(item.slot) === "MAIN_HAND" && twoHanded ? 2 : 1;
    total += level * weight;
    slots += weight;
  }
  return slots ? Math.round((total / slots) * 10) / 10 : null;
};
