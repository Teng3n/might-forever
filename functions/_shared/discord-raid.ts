import { orderRaidGroupSlots } from "../../src/lib/raidGroupOrder";

export type DiscordRaidTeamId = "team-a" | "team-b";
export type DiscordRaidRole = "Tank" | "Healer" | "Melee DPS" | "Ranged DPS";

export interface DiscordRaidAssignmentSnapshot {
  teamId: DiscordRaidTeamId;
  characterSlug: string;
  characterName: string;
  assignedRole: DiscordRaidRole;
  assignedSpec: string;
  offspecTank: boolean;
  offspecHealer: boolean;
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
  ? assignments.map((assignment) => {
      const offspecs = [assignment.offspecTank ? "T-OS" : "", assignment.offspecHealer ? "H-OS" : ""]
        .filter(Boolean)
        .join(" · ");
      return `${roleEmoji(assignment.assignedRole, healerEmoji)} **${assignment.characterName}** — ${assignment.assignedSpec}${offspecs ? ` · ${offspecs}` : ""}`;
    }).join("\n")
  : "*Open slot*";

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
      const groupAssignmentsBySlug = new Map(assignments
        .filter((assignment) => assignment.raidGroup === raidGroup)
        .map((assignment) => [assignment.characterSlug, assignment]));
      const groupAssignments = orderRaidGroupSlots([...groupAssignmentsBySlug.values()].map((assignment) => ({
        id: assignment.characterSlug,
        assignedRole: assignment.assignedRole,
        tankReady: assignment.assignedRole === "Tank" || assignment.offspecTank,
        healerReady: assignment.assignedRole === "Healer" || assignment.offspecHealer,
      }))).flatMap((candidate) => groupAssignmentsBySlug.get(candidate.id) ?? []);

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

