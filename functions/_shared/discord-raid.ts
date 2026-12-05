import { orderRaidGroupSlots } from "../../src/lib/raidGroupOrder";

export type DiscordRaidTeamId = "team-a" | "team-b";
export type DiscordRaidRole = "Tank" | "Healer" | "Melee DPS" | "Ranged DPS";

export interface DiscordRaidRoleEmojis {
  tank: string;
  healer: string;
  damage: string;
  spacer: string;
}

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

const compactDiscordEmoji = (value: string, alias: string) => value.replace(
  /^<(a?):[a-zA-Z0-9_]{2,32}:(\d{17,20})>$/,
  (_match, animated: string, id: string) => `<${animated ? "a" : ""}:${alias}:${id}>`,
);

const roleEmoji = (role: DiscordRaidRole, roleEmojis: DiscordRaidRoleEmojis) => {
  if (role === "Tank") return roleEmojis.tank;
  if (role === "Healer") return roleEmojis.healer;
  return roleEmojis.damage;
};

const groupValue = (
  assignments: DiscordRaidAssignmentSnapshot[],
  roleEmojis: DiscordRaidRoleEmojis,
  indented = false,
) => assignments.length
  ? assignments.map((assignment) => {
      const padding = indented ? `${roleEmojis.spacer} ` : "";
      return `${padding}${roleEmoji(assignment.assignedRole, roleEmojis)} **${assignment.characterName}**${assignment.offspecTank ? ` (${roleEmojis.tank})` : ""}`;
    }).join("\n")
  : `${indented ? `${roleEmojis.spacer} ` : ""}*Open slot*`;

export const buildDiscordRaidTeamPost = (
  teamId: DiscordRaidTeamId,
  assignments: DiscordRaidAssignmentSnapshot[],
  roleEmojis: DiscordRaidRoleEmojis,
): DiscordRaidMessagePayload => {
  const isFirstTeam = teamId === "team-a";
  const schedule = isFirstTeam ? "Wednesday & Thursday" : "Sunday & Monday";
  const tenPlayerTeams = [
    [1, 2],
    [3, 4],
  ] as const;
  const messageRoleEmojis = {
    tank: compactDiscordEmoji(roleEmojis.tank, "rt"),
    healer: compactDiscordEmoji(roleEmojis.healer, "rh"),
    damage: compactDiscordEmoji(roleEmojis.damage, "rd"),
    spacer: compactDiscordEmoji(roleEmojis.spacer, "rs"),
  };

  const rosterRows = tenPlayerTeams.map((raidGroups) => raidGroups.map((raidGroup, columnIndex) => {
    const groupAssignmentsBySlug = new Map(assignments
      .filter((assignment) => assignment.raidGroup === raidGroup)
      .map((assignment) => [assignment.characterSlug, assignment]));
    const groupAssignments = orderRaidGroupSlots([...groupAssignmentsBySlug.values()].map((assignment) => ({
      id: assignment.characterSlug,
      assignedRole: assignment.assignedRole,
      tankReady: assignment.assignedRole === "Tank" || assignment.offspecTank,
      healerReady: assignment.assignedRole === "Healer" || assignment.offspecHealer,
    }))).flatMap((candidate) => groupAssignmentsBySlug.get(candidate.id) ?? []);

    return groupValue(groupAssignments, messageRoleEmojis, columnIndex === 1);
  }));

  const firstRowLineCount = Math.max(...rosterRows[0].map((value) => value.split("\n").length));
  const padRoster = (value: string, lineCount: number, placeholder: string) => {
    const lines = value.split("\n");
    return [...lines, ...Array(Math.max(0, lineCount - lines.length)).fill(placeholder)].join("\n");
  };

  const teamFields = [
    {
      name: "10-Man",
      value: `${padRoster(rosterRows[0][0], firstRowLineCount, "\u200b")}\n\u200b\n**10-Man**\n${rosterRows[1][0]}`,
      inline: true,
    },
    {
      name: "\u200b",
      value: `${padRoster(rosterRows[0][1], firstRowLineCount, `${messageRoleEmojis.spacer} \u200b`)}\n${messageRoleEmojis.spacer} \u200b\n${messageRoleEmojis.spacer} \u200b\n${rosterRows[1][1]}`,
      inline: true,
    },
  ];

  return {
    content: "",
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: "20-Man Raid",
        color: embedColor,
        description: `**${schedule} · 8:00–11:00 PM**`,
        fields: teamFields,
      },
    ],
  };
};

export const normalizeDiscordRaidName = (value: string) => value
  .normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLocaleLowerCase()
  .replace(/[^a-z0-9]/g, "");

export const isDiscordCustomEmoji = (value: string) => /^<a?:[a-zA-Z0-9_]{2,32}:\d{17,20}>$/.test(value);

