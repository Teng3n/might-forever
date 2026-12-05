import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDiscordRaidTeamPost,
  normalizeDiscordRaidName,
  type DiscordRaidAssignmentSnapshot,
} from "../functions/_shared/discord-raid";

const assignments: DiscordRaidAssignmentSnapshot[] = [
  {
    teamId: "team-a",
    characterSlug: "tengen",
    characterName: "Tengen",
    assignedRole: "Tank",
    assignedSpec: "Protection",
    offspecTank: false,
    offspecHealer: false,
    raidGroup: 1,
  },
  {
    teamId: "team-a",
    characterSlug: "anduin",
    characterName: "Andúin",
    assignedRole: "Healer",
    assignedSpec: "Holy",
    offspecTank: false,
    offspecHealer: false,
    raidGroup: 1,
  },
  {
    teamId: "team-a",
    characterSlug: "bravo",
    characterName: "Bravo",
    assignedRole: "Melee DPS",
    assignedSpec: "Enhancement",
    offspecTank: true,
    offspecHealer: false,
    raidGroup: 2,
  },
  {
    teamId: "team-a",
    characterSlug: "charlie",
    characterName: "Charlie",
    assignedRole: "Ranged DPS",
    assignedSpec: "Shadow",
    offspecTank: false,
    offspecHealer: false,
    raidGroup: 2,
  },
  {
    teamId: "team-a",
    characterSlug: "alpha",
    characterName: "Alpha",
    assignedRole: "Healer",
    assignedSpec: "Restoration",
    offspecTank: false,
    offspecHealer: false,
    raidGroup: 2,
  },
];

test("team post uses unlabeled, visually separated two-column 10-man sections", () => {
  const message = buildDiscordRaidTeamPost(
    "team-a",
    assignments,
    "➕",
  );
  const header = message.embeds[0];
  const firstTenPlayerTeam = message.embeds[1];
  const secondTenPlayerTeam = message.embeds[2];
  assert.equal(message.embeds.length, 3);
  assert.equal(message.content, "");
  assert.deepEqual(message.allowed_mentions, { parse: [] });
  assert.equal(header?.title, "20-Man Raid");
  assert.equal(header?.description, "**Wednesday & Thursday · 8:00–11:00 PM**");
  assert.doesNotMatch(header?.description ?? "", /React|✅|Monday evening/);
  assert.equal(firstTenPlayerTeam?.title, "10-Man");
  assert.equal(secondTenPlayerTeam?.title, "10-Man");
  assert.deepEqual(firstTenPlayerTeam?.fields?.map((field) => field.name), ["\u200b", "\u200b"]);
  assert.deepEqual(firstTenPlayerTeam?.fields?.map((field) => field.inline), [true, true]);
  assert.match(firstTenPlayerTeam?.fields?.[0]?.value ?? "", /➕ \*\*Andúin\*\*/);
  assert.match(firstTenPlayerTeam?.fields?.[0]?.value ?? "", /🛡️ \*\*Tengen\*\*/);
  assert.doesNotMatch(firstTenPlayerTeam?.fields?.[0]?.value ?? "", /^┃ /m);
  assert.ok(firstTenPlayerTeam?.fields?.[1]?.value.split("\n").every((line) => line.startsWith("┃ ")));
  assert.deepEqual(
    firstTenPlayerTeam?.fields?.[1]?.value.split("\n").map((line) => line.match(/\*\*(.+?)\*\*/)?.[1]),
    ["Bravo", "Alpha", "Charlie"],
  );
  assert.match(firstTenPlayerTeam?.fields?.[1]?.value ?? "", /┃ ⚔️ \*\*Bravo\*\* \(🛡️\)/);
  assert.doesNotMatch(firstTenPlayerTeam?.fields?.[1]?.value ?? "", /Enhancement|T-OS|Unknown/);
  assert.equal(secondTenPlayerTeam?.footer, undefined);
});

test("Discord-to-character matching ignores accents, spaces, and punctuation", () => {
  assert.equal(normalizeDiscordRaidName(" Andúin! "), "anduin");
  assert.equal(normalizeDiscordRaidName("Tengen-Realm"), "tengenrealm");
});

