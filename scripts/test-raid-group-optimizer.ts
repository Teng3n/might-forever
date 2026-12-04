import assert from "node:assert/strict";
import { getForeverRaidBuffCoverage, getForeverRaidBuffStates } from "../src/lib/foreverRaidBuffs";
import { optimizeRaidGroups, orderRaidGroupSlots, type RaidOptimizerCandidate } from "../src/lib/raidGroupOptimizer";

const candidate = (
  id: string,
  className: string,
  spec: string,
  assignedRole: RaidOptimizerCandidate["assignedRole"] = "Ranged DPS",
  readiness: Partial<Pick<RaidOptimizerCandidate, "tankReady" | "healerReady">> = {},
): RaidOptimizerCandidate => ({
  id,
  name: id,
  className,
  spec,
  assignedRole,
  tankReady: assignedRole === "Tank" || Boolean(readiness.tankReady),
  healerReady: assignedRole === "Healer" || Boolean(readiness.healerReady),
});

const roster: RaidOptimizerCandidate[] = [
  candidate("tank-paladin", "Paladin", "Protection", "Tank"),
  candidate("tank-warrior", "Warrior", "Protection", "Tank"),
  candidate("offtank-druid", "Druid", "Feral Combat", "Melee DPS", { tankReady: true }),
  candidate("offtank-paladin", "Paladin", "Retribution", "Melee DPS", { tankReady: true }),
  candidate("healer-priest-a", "Priest", "Discipline", "Healer"),
  candidate("healer-priest-b", "Priest", "Holy", "Healer"),
  candidate("healer-druid-a", "Druid", "Restoration", "Healer"),
  candidate("healer-druid-b", "Druid", "Restoration", "Healer"),
  candidate("mage-a", "Mage", "Fire"),
  candidate("mage-b", "Mage", "Fire"),
  candidate("hunter-a", "Hunter", "Marksmanship"),
  candidate("hunter-b", "Hunter", "Survival"),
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
const countClass = (players: readonly RaidOptimizerCandidate[], className: string, role?: RaidOptimizerCandidate["assignedRole"]) =>
  players.filter((player) => player.className === className && (!role || player.assignedRole === role)).length;

for (const group of [1, 2, 3, 4] as const) {
  assert.equal(membersIn([group]).length, 5, `Group ${group} should contain five players`);
}

for (const split of [[1, 2], [3, 4]] as const) {
  const players = membersIn(split);
  assert.equal(players.length, 10, `Split ${split.join("+")} should contain ten players`);
  assert.equal(countClass(players, "Priest", "Healer"), 1, "Each 10-man should have one healing Priest");
  assert.equal(countClass(players, "Druid", "Healer"), 1, "Each 10-man should have one healing Druid");
  assert.equal(countClass(players, "Mage"), 1, "Duplicate Fire Mages should be split between 10-mans");
  assert.equal(countClass(players, "Shaman"), 1, "Shamans should be split for raid buff coverage");
  assert.equal(countClass(players, "Warlock"), 1, "Warlocks should be split for debuff and Healthstone coverage");
  assert.equal(countClass(players, "Hunter"), 1, "Hunters should be split for utility coverage");
  assert.equal(players.filter((player) => player.assignedRole === "Tank").length, 1, "Main tanks should be balanced");
  assert.equal(players.filter((player) => player.tankReady).length, 2, "Each 10-man should have two tank-ready players");
  assert.equal(players.filter((player) => player.assignedRole === "Healer").length, 2, "Each 10-man should have two healers");
}

assert.equal(result.groups.size, roster.length, "Every player should receive a group");

const arrangedPlayers = roster.map((player) => ({
  name: player.name,
  className: player.className,
  spec: player.spec,
  group: result.groups.get(player.id)!,
}));
assert.deepEqual(
  getForeverRaidBuffStates(arrangedPlayers, [1, 2]).map(({ scope, state }) => ({ scope, state })),
  getForeverRaidBuffCoverage(arrangedPlayers, [1, 2]).map(({ scope, state }) => ({ scope, state })),
  "The optimizer's lightweight buff states should match the planner's detailed coverage states",
);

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
