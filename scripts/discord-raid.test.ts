import assert from "node:assert/strict";
import test from "node:test";
import {
  applyDiscordRaidConfirmationFormatting,
  buildDiscordRaidTeamPost,
  classifyDiscordRaidReaction,
  matchDiscordRaidAssignment,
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
  {
    teamId: "team-a",
    characterSlug: "delta",
    characterName: "Delta",
    assignedRole: "Tank",
    assignedSpec: "Protection",
    offspecTank: false,
    offspecHealer: false,
    raidGroup: 3,
  },
  {
    teamId: "team-a",
    characterSlug: "echo",
    characterName: "Echo",
    assignedRole: "Healer",
    assignedSpec: "Holy",
    offspecTank: false,
    offspecHealer: false,
    raidGroup: 4,
  },
];

const roleEmojis = {
  tank: "<:mf_role_tank:123456789012345678>",
  healer: "<:mf_role_healer:123456789012345679>",
  damage: "<:mf_role_damage:123456789012345680>",
  spacer: "<:mf_role_spacer:123456789012345681>",
};

test("team post puts groups 1–2 on the 10-Man A row and groups 3–4 on the 10-Man B row", () => {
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
  assert.equal(embed?.description, "**Sunday & Monday · 8:00–11:00 PM PST**");
  assert.doesNotMatch(embed?.description ?? "", /React|✅|Monday evening/);
  assert.deepEqual(embed?.fields?.map((field) => field.name), ["10-Man A", "<:rs:123456789012345681> \u200b"]);
  assert.deepEqual(embed?.fields?.map((field) => field.inline), [true, true]);
  assert.match(embed?.fields?.[0]?.value ?? "", /<:rh:123456789012345679> Andúin/);
  assert.match(embed?.fields?.[0]?.value ?? "", /<:rt:123456789012345678> Tengen/);
  assert.match(embed?.fields?.[0]?.value ?? "", /Andúin\n\u200b\n\u200b\n\*\*10-Man B\*\*\n<:rt:123456789012345678> Delta/);
  assert.doesNotMatch(embed?.fields?.[0]?.value ?? "", /Bravo|Alpha|Charlie|Echo/);
  assert.doesNotMatch(embed?.fields?.[0]?.value ?? "", /<:mf_role_spacer:123456789012345681>/);
  assert.ok(embed?.fields?.[1]?.value.split("\n").every((line) => line.startsWith("<:rs:123456789012345681> ")));
  assert.match(embed?.fields?.[1]?.value ?? "", /<:rd:123456789012345680> Bravo \(<:rt:123456789012345678>\)/);
  assert.match(embed?.fields?.[1]?.value ?? "", /Charlie\n<:rs:123456789012345681> \u200b\n<:rs:123456789012345681> \u200b\n<:rs:123456789012345681> <:rh:123456789012345679> Echo/);
  assert.doesNotMatch(embed?.fields?.[1]?.value ?? "", /Tengen|Andúin|Delta/);
  assert.doesNotMatch(embed?.fields?.map((field) => field.value).join("\n") ?? "", /\*\*(?:Tengen|Andúin|Alpha|Bravo|Charlie|Delta|Echo)\*\*/);
  assert.doesNotMatch(embed?.fields?.[1]?.value ?? "", /Enhancement|T-OS|Unknown/);
  assert.doesNotMatch(JSON.stringify(embed), /mf_role_/);
  assert.ok(embed?.fields?.every((field) => field.value.length <= 1024));
  assert.equal(embed?.footer, undefined);

  const secondTeam = buildDiscordRaidTeamPost("team-b", assignments, roleEmojis);
  assert.equal(secondTeam.embeds[0]?.description, "**Wednesday & Thursday · 8:00–11:00 PM PST**");
});

test("Discord-to-character matching ignores accents, spaces, and punctuation", () => {
  assert.equal(normalizeDiscordRaidName(" Andúin! "), "anduin");
  assert.equal(normalizeDiscordRaidName("Tengen-Realm"), "tengenrealm");

  const matchingAssignments = [
    ...assignments,
    {
      ...assignments[0],
      characterSlug: "go-outside",
      characterName: "Go Outside",
      raidGroup: 3 as const,
    },
  ];
  assert.equal(
    matchDiscordRaidAssignment(matchingAssignments, ["Go Outside (Nick)"])?.characterSlug,
    "go-outside",
  );
  assert.equal(
    matchDiscordRaidAssignment(matchingAssignments, ["Raider | Go Outside"])?.characterSlug,
    "go-outside",
  );
  assert.equal(
    matchDiscordRaidAssignment(matchingAssignments, ["GoOutsideNick"])?.characterSlug,
    "go-outside",
  );
  assert.equal(
    matchDiscordRaidAssignment([{
      ...assignments[0],
      characterSlug: "tengen-ryn",
      characterName: "Tengen Ryn",
    }], ["Tengen"])?.characterSlug,
    "tengen-ryn",
  );
  assert.equal(
    matchDiscordRaidAssignment([{
      ...assignments[0],
      characterSlug: "slynx-jinx",
      characterName: "Slynx Jinx",
    }], ["Slynx the Jinx"])?.characterSlug,
    "slynx-jinx",
  );
  assert.equal(
    matchDiscordRaidAssignment([{
      ...assignments[0],
      characterSlug: "slynx-jinx",
      characterName: "Slynx Jinx",
    }], ["SlynxTheJinx"])?.characterSlug,
    "slynx-jinx",
  );
  assert.equal(
    matchDiscordRaidAssignment([{
      ...assignments[0],
      characterSlug: "tiny-teehee",
      characterName: "Tiny Teehee",
    }], ["Teehee"])?.characterSlug,
    "tiny-teehee",
  );
  assert.equal(matchDiscordRaidAssignment(matchingAssignments, ["Nobody Here"]), null);
});

test("known players reacting to the other team are not confirmed or labeled unmatched", () => {
  const crossTeamAssignments: DiscordRaidAssignmentSnapshot[] = [
    ...assignments,
    {
      ...assignments[0],
      teamId: "team-b",
      characterSlug: "bob-orino",
      characterName: "Bob Orino",
    },
  ];

  assert.deepEqual(
    classifyDiscordRaidReaction(crossTeamAssignments, "team-a", ["Bob Orino"]),
    { kind: "known-other-team", assignment: crossTeamAssignments.at(-1) },
  );
  assert.equal(
    classifyDiscordRaidReaction(crossTeamAssignments, "team-b", ["Bob Orino"]).kind,
    "confirmed",
  );
  assert.deepEqual(
    classifyDiscordRaidReaction(crossTeamAssignments, "team-a", ["Koju"]),
    { kind: "unmatched", assignment: null },
  );
});

test("only confirmed roster names are bolded and legacy checkmarks are removed", () => {
  const value = [
    "<:rt:123456789012345678> **Tengen** ✅",
    "<:rd:123456789012345680> **Bravo** ✅ (<:rt:123456789012345678>)",
  ].join("\n");

  const formatted = applyDiscordRaidConfirmationFormatting(value, assignments, new Set(["tengen"]));
  assert.equal(
    formatted,
    [
      "<:rt:123456789012345678> **Tengen**",
      "<:rd:123456789012345680> Bravo (<:rt:123456789012345678>)",
    ].join("\n"),
  );
  assert.equal(
    applyDiscordRaidConfirmationFormatting(formatted, assignments, new Set(["bravo"])),
    [
      "<:rt:123456789012345678> Tengen",
      "<:rd:123456789012345680> **Bravo** (<:rt:123456789012345678>)",
    ].join("\n"),
  );
});

