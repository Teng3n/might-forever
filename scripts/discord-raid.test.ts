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

test("team post uses clear stacked 10-man sections and the configured healer emoji", () => {
  const message = buildDiscordRaidTeamPost(
    "team-a",
    assignments,
    "<:healer:123456789012345678>",
    "2026-12-04T20:00:00.000Z",
  );
  const header = message.embeds[0];
  const firstTenPlayerTeam = message.embeds[1];
  const secondTenPlayerTeam = message.embeds[2];
  assert.equal(message.embeds.length, 3);
  assert.equal(message.content, "");
  assert.deepEqual(message.allowed_mentions, { parse: [] });
  assert.match(header?.description ?? "", /8:00–11:00 PM/);
  assert.equal(firstTenPlayerTeam?.title, "10-Man Team 1");
  assert.equal(secondTenPlayerTeam?.title, "10-Man Team 2");
  assert.deepEqual(firstTenPlayerTeam?.fields?.map((field) => field.inline), [false, false]);
  assert.match(firstTenPlayerTeam?.fields?.[0]?.value ?? "", /<:healer:123456789012345678> \*\*Andúin\*\*/);
  assert.match(firstTenPlayerTeam?.fields?.[0]?.value ?? "", /🛡️ \*\*Tengen\*\*/);
  assert.deepEqual(
    firstTenPlayerTeam?.fields?.[1]?.value.split("\n").map((line) => line.match(/\*\*(.+?)\*\*/)?.[1]),
    ["Bravo", "Alpha", "Charlie"],
  );
  assert.match(firstTenPlayerTeam?.fields?.[1]?.value ?? "", /\*\*Bravo\*\* — Enhancement · T-OS/);
  assert.match(secondTenPlayerTeam?.footer?.text ?? "", /#testest/);
});

test("Discord-to-character matching ignores accents, spaces, and punctuation", () => {
  assert.equal(normalizeDiscordRaidName(" Andúin! "), "anduin");
  assert.equal(normalizeDiscordRaidName("Tengen-Realm"), "tengenrealm");
});

