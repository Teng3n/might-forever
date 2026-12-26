import assert from "node:assert/strict";
import { optimizeRaidGroups, orderRaidGroupSlots, type RaidOptimizerCandidate } from "../src/lib/raidGroupOptimizer";

const candidate = (
  id: string,
  className: string,
  spec: string,
  assignedRole: RaidOptimizerCandidate["assignedRole"] = "Ranged DPS",
  readiness: Partial<Pick<RaidOptimizerCandidate, "tankReady" | "healerReady" | "offspecTank" | "currentGroup">> = {},
): RaidOptimizerCandidate => ({
  id,
  name: id,
  className,
  spec,
  assignedRole,
  tankReady: assignedRole === "Tank" || Boolean(readiness.tankReady),
  healerReady: assignedRole === "Healer" || Boolean(readiness.healerReady),
  offspecTank: Boolean(readiness.offspecTank ?? (assignedRole !== "Tank" && readiness.tankReady)),
  currentGroup: readiness.currentGroup ?? 1,
});

const roster: RaidOptimizerCandidate[] = [
  candidate("tank-paladin", "Paladin", "Protection", "Tank", { currentGroup: 1 }),
  candidate("tank-warrior", "Warrior", "Protection", "Tank", { currentGroup: 3 }),
  candidate("offtank-druid", "Druid", "Feral Combat", "Melee DPS", { tankReady: true, currentGroup: 1 }),
  candidate("offtank-paladin", "Paladin", "Retribution", "Melee DPS", { tankReady: true, currentGroup: 3 }),
  candidate("healer-priest-a", "Priest", "Discipline", "Healer", { currentGroup: 1 }),
  candidate("healer-priest-b", "Priest", "Holy", "Healer", { currentGroup: 3 }),
  candidate("healer-druid-a", "Druid", "Restoration", "Healer", { currentGroup: 1 }),
  candidate("healer-druid-b", "Druid", "Restoration", "Healer", { currentGroup: 3 }),
  candidate("mage-a", "Mage", "Fire"),
  candidate("mage-b", "Mage", "Fire"),
  candidate("hunter-a", "Hunter", "Marksmanship"),
  candidate("warrior-dps", "Warrior", "Arms", "Melee DPS"),
  candidate("shaman-a", "Shaman", "Elemental Combat"),
  candidate("shaman-b", "Shaman", "Enhancement", "Melee DPS"),
  candidate("warlock-a", "Warlock", "Affliction"),
  candidate("warlock-b", "Warlock", "Demonology"),
  candidate("rogue-a", "Rogue", "Combat", "Melee DPS"),
  candidate("rogue-b", "Rogue", "Assassination", "Melee DPS"),
  candidate("druid-balance-a", "Druid", "Balance"),
  candidate("druid-balance-b", "Druid", "Balance"),
];

const result = optimizeRaidGroups(roster);
const membersIn = (groups: readonly number[]) => roster.filter((player) => groups.includes(result.groups.get(player.id) ?? 0));
assert.equal(result.groups.size, roster.length);
for (const group of [1, 2, 3, 4]) {
  const party = membersIn([group]);
  assert.equal(party.length, 5);
  assert.equal(party.filter(player => player.assignedRole === "Healer").length, 1);
}
for (let size = 0; size <= 20; size++) {
  const partial = optimizeRaidGroups(roster.slice(0, size));
  const sizes = [1, 2, 3, 4].map(group => [...partial.groups.values()].filter(id => id === group).length);
  assert.ok(Math.max(...sizes) <= 5 && Math.max(...sizes) - Math.min(...sizes) <= 1);
  assert.equal(partial.groups.size, size);
}
assert.deepEqual(optimizeRaidGroups([...roster].reverse()), result);
assert.throws(() => optimizeRaidGroups([...roster, candidate("extra", "Mage", "Fire")]), RangeError);

const orderedSlots = orderRaidGroupSlots([
  candidate("dps", "Mage", "Fire"),
  candidate("healer-b", "Druid", "Restoration", "Healer"),
  candidate("tank", "Warrior", "Protection", "Tank"),
  candidate("healer-a", "Priest", "Discipline", "Healer"),
  candidate("offtank", "Paladin", "Retribution", "Melee DPS", { tankReady: true }),
]);
assert.deepEqual(
  orderedSlots.map((player) => player.id),
  ["tank", "healer-a", "healer-b", "offtank", "dps"],
  "Raid groups should show one tank first, two healers next, then the remaining players",
);
console.log("raid group optimizer tests passed");
