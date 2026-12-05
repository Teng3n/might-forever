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

test("team post uses one embed with two compact, aligned 10-man rows", () => {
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
  assert.deepEqual(embed?.fields?.map((field) => field.name), ["10-Man", "\u200b"]);
  assert.deepEqual(embed?.fields?.map((field) => field.inline), [true, true]);
  assert.match(embed?.fields?.[0]?.value ?? "", /<:mf_role_healer:123456789012345679> \*\*Andúin\*\*/);
  assert.match(embed?.fields?.[0]?.value ?? "", /<:mf_role_tank:123456789012345678> \*\*Tengen\*\*/);
  assert.match(embed?.fields?.[0]?.value ?? "", /\u200b\n\u200b\n\*\*10-Man\*\*\n\*Open slot\*/);
  assert.doesNotMatch(embed?.fields?.[0]?.value ?? "", /<:mf_role_spacer:123456789012345681>/);
  assert.ok(embed?.fields?.[1]?.value.split("\n")[0]?.startsWith("<:mf_role_spacer:123456789012345681> "));
  assert.ok(embed?.fields?.[1]?.value.split("\n").slice(1).every((line) => line.startsWith("\u2003\u2003")));
  assert.equal(embed?.fields?.[1]?.value.match(/<:mf_role_spacer:123456789012345681>/g)?.length, 1);
  assert.deepEqual(
    embed?.fields?.[1]?.value.split("\n").slice(0, 3).map((line) => line.match(/\*\*(.+?)\*\*/)?.[1]),
    ["Bravo", "Alpha", "Charlie"],
  );
  assert.match(embed?.fields?.[1]?.value ?? "", /\*\*Charlie\*\*\n\u2003\u2003\u200b\n\u2003\u2003\u200b\n\u2003\u2003\*Open slot\*/);
  assert.match(embed?.fields?.[1]?.value ?? "", /<:mf_role_damage:123456789012345680> \*\*Bravo\*\* \(<:mf_role_tank:123456789012345678>\)/);
  assert.doesNotMatch(embed?.fields?.[1]?.value ?? "", /Enhancement|T-OS|Unknown/);
  assert.ok(embed?.fields?.every((field) => field.value.length <= 1024));
  assert.equal(embed?.footer, undefined);
});

test("Discord-to-character matching ignores accents, spaces, and punctuation", () => {
  assert.equal(normalizeDiscordRaidName(" Andúin! "), "anduin");
  assert.equal(normalizeDiscordRaidName("Tengen-Realm"), "tengenrealm");
});

