export type DiscordRaidTeamId = "team-a" | "team-b";
export type DiscordRaidRole = "Tank" | "Healer" | "Melee DPS" | "Ranged DPS";

export interface DiscordRaidAssignmentSnapshot {
  teamId: DiscordRaidTeamId;
  characterSlug: string;
  characterName: string;
  assignedRole: DiscordRaidRole;
  assignedSpec: string;
  raidGroup: 1 | 2 | 3 | 4;
}

export interface DiscordRaidMessagePayload {
  content: string;
  embeds: Array<{
    title: string;
    description?: string;
    color: number;
    fields?: Array<{ name: string; value: string; inline?: boolean }>;
    footer?: { text: string };
    timestamp?: string;
  }>;
  allowed_mentions: { parse: string[] };
}

const embedColor = 0x5b7cfa;

const roleSortOrder: Record<DiscordRaidRole, number> = {
  Tank: 0,
  Healer: 1,
  "Melee DPS": 2,
  "Ranged DPS": 3,
};

const roleEmoji = (role: DiscordRaidRole, healerEmoji: string) => {
  if (role === "Tank") return "🛡️";
  if (role === "Healer") return healerEmoji;
  if (role === "Melee DPS") return "⚔️";
  return "🏹";
};

const groupValue = (
  assignments: DiscordRaidAssignmentSnapshot[],
  healerEmoji: string,
) => assignments.length
  ? assignments.map((assignment) =>
      `${roleEmoji(assignment.assignedRole, healerEmoji)} **${assignment.characterName}** — ${assignment.assignedSpec}`,
    ).join("\n")
  : "*Open slot*";

export const buildDiscordRaidAnnouncement = (publishedAt: string): DiscordRaidMessagePayload => ({
  // Testing is deliberately mention-free. Production publishing can enable the
  // everyone mention only after a separate production channel is configured.
  content: "",
  allowed_mentions: { parse: [] },
  embeds: [{
    title: "Might Raid Rosters",
    color: embedColor,
    description: [
      "It is great to see how much interest we have in raiding. We currently have more interest than we can accommodate, so not everyone will have a guaranteed raid spot each week.",
      "",
      "Below are the initial rosters for our two 20-man raid groups and four 10-man teams.",
    ].join("\n"),
    fields: [
      {
        name: "20-Man Raid Schedule",
        value: [
          "**Group 1:** Wednesday & Thursday · **8:00–11:00 PM**",
          "**Group 2:** Sunday & Monday · **8:00–11:00 PM**",
        ].join("\n"),
      },
      {
        name: "40-Man Raid Schedule",
        value: "We will aim to run the 40-man raid on Sundays at **8:00 PM**. Once it is finished, Group 2 will transition into its 20-man raid.",
      },
      {
        name: "Important Things to Keep in Mind",
        value: [
          "• Assignments are not permanent and will change as we get both groups running smoothly.",
          "• If you cannot make one or both assigned days, contact an officer directly.",
          "• Being unavailable does not guarantee a spot in the other group.",
          "• Having a spot this week does not guarantee one next week.",
          "• Missing a spot this week does not mean you will not have one later.",
        ].join("\n"),
      },
      {
        name: "Required Roster Confirmation",
        value: [
          "If you are assigned, react with ✅ on your group’s roster post by **Monday evening** to confirm that you reviewed your assignment and can attend your scheduled raid days.",
          "",
          "If you cannot make one or both days, contact an officer directly instead of leaving the post unconfirmed. Anyone who has not confirmed by Monday evening may be replaced.",
        ].join("\n"),
      },
      {
        name: "Moving Forward",
        value: "Our goal is to accommodate as many people as possible while building two consistent, successful raid groups. Please be patient and flexible while we balance availability, composition, and the needs of both groups.",
      },
    ],
    footer: { text: "Might · Initial raid assignments · Test post in #testest" },
    timestamp: publishedAt,
  }],
});

export const buildDiscordRaidTeamPost = (
  teamId: DiscordRaidTeamId,
  assignments: DiscordRaidAssignmentSnapshot[],
  healerEmoji: string,
  publishedAt: string,
): DiscordRaidMessagePayload => {
  const isFirstTeam = teamId === "team-a";
  const raidGroupNumber = isFirstTeam ? 1 : 2;
  const schedule = isFirstTeam ? "Wednesday & Thursday" : "Sunday & Monday";
  const tenPlayerOffset = isFirstTeam ? 1 : 3;
  const tenPlayerTeams = [
    { teamNumber: tenPlayerOffset, raidGroups: [1, 2] as const },
    { teamNumber: tenPlayerOffset + 1, raidGroups: [3, 4] as const },
  ];

  const teamEmbeds = tenPlayerTeams.map(({ teamNumber, raidGroups }, index) => ({
    title: `10-Man Team ${teamNumber}`,
    color: embedColor,
    fields: raidGroups.map((raidGroup) => {
      const groupAssignments = assignments
        .filter((assignment) => assignment.raidGroup === raidGroup)
        .sort((left, right) =>
          roleSortOrder[left.assignedRole] - roleSortOrder[right.assignedRole]
          || left.characterName.localeCompare(right.characterName),
        );

      return {
        name: `Group ${raidGroup}`,
        value: groupValue(groupAssignments, healerEmoji),
        inline: false,
      };
    }),
    ...(index === tenPlayerTeams.length - 1
      ? {
          footer: { text: "✅ means you reviewed the assignment and can attend · Test post in #testest" },
          timestamp: publishedAt,
        }
      : {}),
  }));

  return {
    content: "",
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: `20-Man Raid Group ${raidGroupNumber} — ${schedule}`,
        color: embedColor,
        description: [
          "**Raid time: 8:00–11:00 PM**",
          isFirstTeam ? "" : "Sunday begins with the 40-man raid at 8:00 PM; Group 2 transitions afterward.",
          "React with ✅ below by **Monday evening** to confirm that you reviewed your assignment and can attend both scheduled days.",
        ].filter(Boolean).join("\n\n"),
      },
      ...teamEmbeds,
    ],
  };
};

export const normalizeDiscordRaidName = (value: string) => value
  .normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLocaleLowerCase()
  .replace(/[^a-z0-9]/g, "");

export const isDiscordCustomEmoji = (value: string) => /^<a?:[a-zA-Z0-9_]{2,32}:\d{17,20}>$/.test(value);

