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

const roleEmojis = {
  tank: "<:mf_role_tank:123456789012345678>",
  healer: "<:mf_role_healer:123456789012345679>",
  damage: "<:mf_role_damage:123456789012345680>",
  spacer: "<:mf_role_spacer:123456789012345681>",
};

test("team post uses one embed with two aligned, unlabeled 10-man rows", () => {
  const message = buildDiscordRaidTeamPost(
    "team-a",
    assignments,
    roleEmojis,
  );
  const embed = message.embeds[0];
  assert.equal(message.embeds.length, 1);
  assert.equal(message.content, "");
  assert.deepEqual(message.allowed_mentions, { parse: [] });
  assert.equal(embed?.title, "20-Man Raid");
  assert.equal(embed?.description, "**Wednesday & Thursday · 8:00–11:00 PM**");
  assert.doesNotMatch(embed?.description ?? "", /React|✅|Monday evening/);
  assert.deepEqual(embed?.fields?.map((field) => field.name), ["10-Man", "\u200b", "\u200b", "10-Man", "\u200b", "\u200b"]);
  assert.deepEqual(embed?.fields?.map((field) => field.inline), [false, true, true, false, true, true]);
  assert.match(embed?.fields?.[1]?.value ?? "", /<:mf_role_healer:123456789012345679> \*\*Andúin\*\*/);
  assert.match(embed?.fields?.[1]?.value ?? "", /<:mf_role_tank:123456789012345678> \*\*Tengen\*\*/);
  assert.doesNotMatch(embed?.fields?.[1]?.value ?? "", /<:mf_role_spacer:123456789012345681>/);
  assert.ok(embed?.fields?.[2]?.value.split("\n").every((line) => line.startsWith("<:mf_role_spacer:123456789012345681> ")));
  assert.deepEqual(
    embed?.fields?.[2]?.value.split("\n").map((line) => line.match(/\*\*(.+?)\*\*/)?.[1]),
    ["Bravo", "Alpha", "Charlie"],
  );
  assert.match(embed?.fields?.[2]?.value ?? "", /<:mf_role_damage:123456789012345680> \*\*Bravo\*\* \(<:mf_role_tank:123456789012345678>\)/);
  assert.doesNotMatch(embed?.fields?.[2]?.value ?? "", /Enhancement|T-OS|Unknown/);
  assert.equal(embed?.footer, undefined);
});

test("Discord-to-character matching ignores accents, spaces, and punctuation", () => {
  assert.equal(normalizeDiscordRaidName(" Andúin! "), "anduin");
  assert.equal(normalizeDiscordRaidName("Tengen-Realm"), "tengenrealm");
});

