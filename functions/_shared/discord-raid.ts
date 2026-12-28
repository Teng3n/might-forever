import { matchDiscordRaidAssignment, normalizeDiscordRaidName, type DiscordRaidNameAssignment } from "../../src/lib/discordRaidNames";
export { matchDiscordRaidAssignment, normalizeDiscordRaidName } from "../../src/lib/discordRaidNames";
import { orderRaidGroupSlots } from "../../src/lib/raidGroupOrder";

export type DiscordRaidTeamId = "team-a" | "team-b";
export type DiscordRaidRole = "Tank" | "Healer" | "Melee DPS" | "Ranged DPS";

export interface DiscordRaidRoleEmojis {
  tank: string;
  healer: string;
  damage: string;
}

export interface DiscordRaidAssignmentSnapshot {
  teamId: DiscordRaidTeamId;
  lockout?: string;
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
) => assignments.length
  ? assignments.map((assignment) => {
      return `${roleEmoji(assignment.assignedRole, roleEmojis)} ${assignment.characterName}${assignment.offspecTank ? ` (${roleEmojis.tank})` : ""}`;
    }).join("\n")
  : "*Open slot*";

export const buildDiscordRaidTeamPost = (
  teamId: DiscordRaidTeamId,
  assignments: DiscordRaidAssignmentSnapshot[],
  roleEmojis: DiscordRaidRoleEmojis,
  dates?: string,
): DiscordRaidMessagePayload => {
  const isFirstTeam = teamId === "team-a";
  const schedule = isFirstTeam ? "Sunday & Monday" : "Wednesday & Thursday";
  const raidGroups = [1, 2, 3, 4] as const;
  const messageRoleEmojis = {
    tank: compactDiscordEmoji(roleEmojis.tank, "rt"),
    healer: compactDiscordEmoji(roleEmojis.healer, "rh"),
    damage: compactDiscordEmoji(roleEmojis.damage, "rd"),
  };

  const groupRosters = raidGroups.map((raidGroup) => {
    const groupAssignmentsBySlug = new Map(assignments
      .filter((assignment) => assignment.raidGroup === raidGroup)
      .map((assignment) => [assignment.characterSlug, assignment]));
    const groupAssignments = orderRaidGroupSlots([...groupAssignmentsBySlug.values()].map((assignment) => ({
      id: assignment.characterSlug,
      assignedRole: assignment.assignedRole,
      tankReady: assignment.assignedRole === "Tank" || assignment.offspecTank,
      healerReady: assignment.assignedRole === "Healer" || assignment.offspecHealer,
    }))).flatMap((candidate) => groupAssignmentsBySlug.get(candidate.id) ?? []);

    return groupValue(groupAssignments, messageRoleEmojis);
  });

  const teamFields = groupRosters.map((value, index) => ({
    name: "Group " + (index + 1),
    value,
    inline: true,
  }));
  // Discord can fit three inline fields per row. Break after the first
  // pair so groups 3 and 4 line up under groups 1 and 2.
  teamFields.splice(2, 0, { name: "\u200b", value: "\u200b", inline: false });

  return {
    content: "",
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: "20-Man Raid",
        color: embedColor,
        description: `**${dates ?? schedule} · 8:00–11:00 PM ${dates ? "Pacific" : "PST"}**`,
        fields: teamFields,
      },
    ],
  };
};

export const classifyDiscordRaidReaction = <T extends DiscordRaidNameAssignment & { teamId: DiscordRaidTeamId }>(
  assignments: readonly T[],
  teamId: DiscordRaidTeamId,
  discordNames: readonly string[],
  overrideName?: string,
) => {
  const findAssignment = (candidates: readonly T[]) => (overrideName
    ? candidates.find((candidate) =>
        normalizeDiscordRaidName(candidate.characterName) === normalizeDiscordRaidName(overrideName))
    : undefined)
    ?? matchDiscordRaidAssignment(candidates, discordNames);
  const teamAssignment = findAssignment(assignments.filter((candidate) => candidate.teamId === teamId));
  if (teamAssignment) return { kind: "confirmed" as const, assignment: teamAssignment };

  const rosterAssignment = findAssignment(assignments);
  return rosterAssignment
    ? { kind: "known-other-team" as const, assignment: rosterAssignment }
    : { kind: "unmatched" as const, assignment: null };
};

const escapeRegularExpression = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const applyDiscordRaidConfirmationFormatting = (
  value: string,
  assignments: readonly DiscordRaidNameAssignment[],
  confirmedSlugs: ReadonlySet<string>,
) => {
  let updated = value;
  const longestNamesFirst = [...assignments]
    .sort((left, right) => right.characterName.length - left.characterName.length);
  for (const assignment of longestNamesFirst) {
    const namePattern = new RegExp(
      `(?:\\*\\*${escapeRegularExpression(assignment.characterName)}\\*\\*|${escapeRegularExpression(assignment.characterName)})(?:\\s*✅)?`,
      "g",
    );
    updated = updated.replace(
      namePattern,
      confirmedSlugs.has(assignment.characterSlug) ? `**${assignment.characterName}**` : assignment.characterName,
    );
  }
  return updated;
};

export const isDiscordCustomEmoji = (value: string) => /^<a?:[a-zA-Z0-9_]{2,32}:\d{17,20}>$/.test(value);

