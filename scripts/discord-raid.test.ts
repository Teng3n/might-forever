import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDiscordRaidAnnouncement,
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
    raidGroup: 1,
  },
  {
    teamId: "team-a",
    characterSlug: "anduin",
    characterName: "Andúin",
    assignedRole: "Healer",
    assignedSpec: "Holy",
    raidGroup: 1,
  },
];

test("test announcement never includes an everyone mention", () => {
  const message = buildDiscordRaidAnnouncement("2026-12-04T20:00:00.000Z");
  assert.equal(message.content, "");
  assert.deepEqual(message.allowed_mentions, { parse: [] });
  assert.match(message.embeds[0]?.fields?.[0]?.value ?? "", /8:00–11:00 PM/);
});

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
  assert.match(header?.description ?? "", /8:00–11:00 PM/);
  assert.equal(firstTenPlayerTeam?.title, "10-Man Team 1");
  assert.equal(secondTenPlayerTeam?.title, "10-Man Team 2");
  assert.deepEqual(firstTenPlayerTeam?.fields?.map((field) => field.inline), [false, false]);
  assert.match(firstTenPlayerTeam?.fields?.[0]?.value ?? "", /<:healer:123456789012345678> \*\*Andúin\*\*/);
  assert.match(firstTenPlayerTeam?.fields?.[0]?.value ?? "", /🛡️ \*\*Tengen\*\*/);
  assert.match(secondTenPlayerTeam?.footer?.text ?? "", /#testest/);
});

test("Discord-to-character matching ignores accents, spaces, and punctuation", () => {
  assert.equal(normalizeDiscordRaidName(" Andúin! "), "anduin");
  assert.equal(normalizeDiscordRaidName("Tengen-Realm"), "tengenrealm");
});

