import assert from "node:assert/strict";
import test from "node:test";
import { onRequest } from "../functions/api/officer-raid-discord";
import { createOfficerSessionCookie } from "../functions/_shared/officer-auth";
import type { D1Database } from "../functions/_shared/character-history";
import { publicationWindows, lockoutStart } from "../src/lib/raidLockouts";
import { upcomingRaids } from "../src/lib/raidPostOuts";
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
};

const assertTwoByTwo = (fields: { name: string; value: string; inline?: boolean }[] = []) => {
  assert.deepEqual(fields.map(field => [field.name, field.inline]), [
    ["Group 1", true], ["Group 2", true],
    ["\u200b", false],
    ["Group 3", true], ["Group 4", true],
  ]);
  assert.equal(fields[2].value, "\u200b");
  return fields.filter(field => field.inline);
};

test("a partial roster keeps both group rows and the role icons in one raid post", () => {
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
  const groups = assertTwoByTwo(embed.fields);
  assert.match(groups[0].value, /<:rh:123456789012345679> Andúin/);
  assert.match(groups[0].value, /<:rt:123456789012345678> Tengen/);
  assert.match(groups[1].value, /<:rd:123456789012345680> Bravo \(<:rt:123456789012345678>\)/);
  assert.match(groups[2].value, /Delta/);
  assert.match(groups[3].value, /Echo/);
  assert.doesNotMatch(JSON.stringify(embed), /10-Man|T-OS|Unknown/);
  assert.doesNotMatch(JSON.stringify(embed), /mf_role_/);
  assert.ok(embed?.fields?.every((field) => field.value.length <= 1024));
  assert.equal(embed?.footer, undefined);

  const secondTeam = buildDiscordRaidTeamPost("team-b", assignments, roleEmojis);
  assert.equal(secondTeam.embeds[0]?.description, "**Wednesday & Thursday · 8:00–11:00 PM PST**");
});

test("each full 20-man post keeps five players per group in a two-by-two layout", () => {
  for (const teamId of ["team-a", "team-b"] as const) {
    const roster = ([1, 2, 3, 4] as const).flatMap(raidGroup =>
      Array.from({ length: 5 }, (_, i) => ({
        ...assignments[0], teamId, raidGroup,
        characterSlug: "player-" + raidGroup + "-" + i,
        characterName: "Player " + raidGroup + "-" + i,
      })));
    const post = buildDiscordRaidTeamPost(teamId, roster, roleEmojis);
    assert.equal(post.embeds.length, 1);
    const groups = assertTwoByTwo(post.embeds[0].fields);
    groups.forEach((field, index) => {
      assert.deepEqual(field.value.split("\n").map(line => line.split("> ")[1]).sort(),
        roster.filter(player => player.raidGroup === index + 1).map(player => player.characterName));
    });
  }
});

test("a raider on both sides of reset matches the team that received the reaction", () => {
  const across = [
    { ...assignments[0], lockout: "2026-12-22" },
    { ...assignments[0], lockout: "2026-12-29", teamId: "team-b" as const },
  ];
  assert.equal(classifyDiscordRaidReaction(across, "team-a", ["Tengen"]).assignment?.lockout, "2026-12-22");
  assert.equal(classifyDiscordRaidReaction(across, "team-b", ["Tengen"]).assignment?.lockout, "2026-12-29");
  const post = buildDiscordRaidTeamPost("team-b", [across[1]], roleEmojis, "Wed, Dec 30 & Thu, Dec 31");
  assert.match(post.embeds[0].description ?? "", /Wed, Dec 30 & Thu, Dec 31/);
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

test("announcements only use the requested Raiders channel and a single reset, and re-publish edits both posts", async t => {
  const channel = "1583272340639453284";
  const week = publicationWindows(upcomingRaids(new Date(), 2))[0];
  const start = lockoutStart(week[0].date);
  const dates = Object.fromEntries(week.map(n => [n.teamId, n.date]));
  const players = [assignments[0], { ...assignments[1], teamId: "team-b", characterSlug: "recruit-" + "1".repeat(32) }];
  const teams = players.map(p => ({ id: p.teamId, assignments: [p] }));
  const plan_json = JSON.stringify({ teams: [], lockouts: { [start]: teams } });
  let saved: unknown = null;
  const env = {
    SYNC_TRIGGER_PASSWORD: "fixture", DISCORD_GUILD_ID: "guild", DISCORD_BOT_TOKEN: "mock",
    HISTORY_DB: { prepare: (sql: string) => ({
      bind: (...args: string[]) => ({
        first: async () => sql.includes("officer_raid_plans") ? { version: 1, plan_json } : saved,
        run: async () => {
          saved = { channel_id: args[1], team_a_message_id: args[3], team_b_message_id: args[4], assignments_json: args[6] };
        },
      }),
    }) } as unknown as D1Database,
  };
  const posted: string[] = [];
  const edits: string[] = [];
  let deleted = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/v10", "");
    if (path === "/channels/" + channel) return Response.json({ id: channel, name: "announcements", guild_id: "guild", type: 0 });
    if (path === "/users/@me") return Response.json({ id: "bot" });
    if (path === "/guilds/guild/emojis") return Response.json(["tank", "healer", "damage"].map((role, i) =>
      ({ id: String(i + 1), name: "mf_role_" + role })));
    assert.ok(path.startsWith("/channels/" + channel + "/messages"));
    if (init.method === "PUT") return new Response(null, { status: 204 });
    if (init.method === "PATCH" || init.method === "POST") {
      assertTwoByTwo(JSON.parse(String(init.body)).embeds[0].fields);
    }
    if (init.method === "PATCH") {
      edits.push(path);
      if (deleted && path.endsWith("/1")) return new Response("Unknown Message", { status: 404 });
      return Response.json({ id: path.split("/").at(-1) });
    }
    if (init.method === "POST") {
      const payload = JSON.parse(String(init.body));
      assert.deepEqual(payload.allowed_mentions.parse, []);
      posted.push(payload.embeds[0].description);
      return Response.json({ id: String(posted.length) });
    }
    return Response.json([]);
  });
  const cookie = (await createOfficerSessionCookie(env)).split(";")[0];
  const send = (lockout: string) => onRequest({ env, request: new Request("https://example.org/api/officer-raid-discord", {
    method: "POST", headers: { cookie }, body: JSON.stringify({
      action: "publish", target: "announcements", version: 1, dates, lockout,
      members: players.map(p => ({ slug: p.characterSlug, name: p.characterName })),
    }),
  }) });
  assert.equal((await send("other-week")).status, 400);
  assert.equal(posted.length, 0);
  assert.equal((await send(start)).status, 200);
  assert.equal((await send(start)).status, 200);
  assert.equal(posted.length, 2);
  assert.match(posted[0], /Wed, .*Thu,/);
  assert.match(posted[1], /Sun, .*Mon,/);
  assert.deepEqual(edits, ["1", "2"].map(id => "/channels/" + channel + "/messages/" + id));
  deleted = true;
  assert.equal((await send(start)).status, 200);
  assert.deepEqual(posted, [posted[0], posted[1], posted[0]]);
  assert.equal((await send(start)).status, 200);
  assert.equal(posted.length, 3);
  assert.deepEqual(edits.slice(-2), ["3", "2"].map(id => "/channels/" + channel + "/messages/" + id));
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

