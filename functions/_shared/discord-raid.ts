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
      return `${padding}${roleEmoji(assignment.assignedRole, roleEmojis)} ${assignment.characterName}${assignment.offspecTank ? ` (${roleEmojis.tank})` : ""}`;
    }).join("\n")
  : `${indented ? `${roleEmojis.spacer} ` : ""}*Open slot*`;

export const buildDiscordRaidTeamPost = (
  teamId: DiscordRaidTeamId,
  assignments: DiscordRaidAssignmentSnapshot[],
  roleEmojis: DiscordRaidRoleEmojis,
): DiscordRaidMessagePayload => {
  const isFirstTeam = teamId === "team-a";
  const schedule = isFirstTeam ? "Sunday & Monday" : "Wednesday & Thursday";
  const raidGroups = [1, 2, 3, 4] as const;
  const messageRoleEmojis = {
    tank: compactDiscordEmoji(roleEmojis.tank, "rt"),
    healer: compactDiscordEmoji(roleEmojis.healer, "rh"),
    damage: compactDiscordEmoji(roleEmojis.damage, "rd"),
    spacer: compactDiscordEmoji(roleEmojis.spacer, "rs"),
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

    return groupValue(groupAssignments, messageRoleEmojis, raidGroup === 2 || raidGroup === 4);
  });

  const firstRowLineCount = Math.max(groupRosters[0].split("\n").length, groupRosters[1].split("\n").length);
  const padRoster = (value: string, lineCount: number, placeholder: string) => {
    const lines = value.split("\n");
    return [...lines, ...Array(Math.max(0, lineCount - lines.length)).fill(placeholder)].join("\n");
  };

  const teamFields = [
    {
      name: "10-Man A",
      value: `${padRoster(groupRosters[0], firstRowLineCount, "\u200b")}\n\u200b\n**10-Man B**\n${groupRosters[2]}`,
      inline: true,
    },
    {
      name: `${messageRoleEmojis.spacer} \u200b`,
      value: `${padRoster(groupRosters[1], firstRowLineCount, `${messageRoleEmojis.spacer} \u200b`)}\n${messageRoleEmojis.spacer} \u200b\n${messageRoleEmojis.spacer} \u200b\n${groupRosters[3]}`,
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
        description: `**${schedule} · 8:00–11:00 PM PST**`,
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

type DiscordRaidNameAssignment = Pick<DiscordRaidAssignmentSnapshot, "characterSlug" | "characterName">;

const discordNameVariants = (value: string) => {
  const variants: string[] = [value];
  const withoutBracketedText = value.replace(/\s*[([{][^\])}]*[\])}]\s*/g, " ").trim();
  if (withoutBracketedText && withoutBracketedText !== value) variants.push(withoutBracketedText);
  const withoutAliasFillers = value.replace(/\b(?:the|aka|alt)\b/gi, " ").replace(/\s+/g, " ").trim();
  if (withoutAliasFillers && withoutAliasFillers !== value) variants.push(withoutAliasFillers);

  for (const segment of value.split(/\s+(?:[|/•·—–-])\s+/g)) {
    if (segment.trim()) variants.push(segment.trim());
  }
  for (const match of value.matchAll(/[([{]([^\])}]+)[\])}]/g)) {
    if (match[1]?.trim()) variants.push(match[1].trim());
  }

  return [...new Set(variants.map(normalizeDiscordRaidName).filter(Boolean))];
};

/**
 * Match a Discord nickname/display name to one published character. Exact variants
 * win first; a unique longest contained character name is the fallback for names
 * such as "Go Outside (Nick)" or "GoOutsideNick".
 */
export const matchDiscordRaidAssignment = <T extends DiscordRaidNameAssignment>(
  assignments: readonly T[],
  discordNames: readonly string[],
) => {
  const exactAliases = new Map<string, T[]>();
  const addAlias = (value: string, assignment: T) => {
    const alias = normalizeDiscordRaidName(value);
    if (!alias) return;
    const matches = exactAliases.get(alias) ?? [];
    if (!matches.some((candidate) => candidate.characterSlug === assignment.characterSlug)) {
      exactAliases.set(alias, [...matches, assignment]);
    }
  };

  for (const assignment of assignments) {
    addAlias(assignment.characterName, assignment);
    addAlias(assignment.characterName.split(/\s+/)[0] ?? "", assignment);
    for (const token of assignment.characterName.split(/\s+/).filter((value) => normalizeDiscordRaidName(value).length >= 5)) {
      addAlias(token, assignment);
    }
    addAlias(assignment.characterSlug, assignment);
    addAlias(assignment.characterSlug.split("-")[0] ?? "", assignment);
  }

  const variants = discordNames.flatMap(discordNameVariants);
  for (const variant of variants) {
    const matches = exactAliases.get(variant) ?? [];
    if (matches.length === 1) return matches[0];
  }

  const partialMatches = new Map<string, { assignment: T; score: number }>();
  for (const assignment of assignments) {
    const aliases = [
      normalizeDiscordRaidName(assignment.characterName),
      normalizeDiscordRaidName(assignment.characterSlug),
      ...assignment.characterName.split(/\s+/).map(normalizeDiscordRaidName),
      ...assignment.characterSlug.split("-").map(normalizeDiscordRaidName),
    ].filter((alias) => alias.length >= 4);
    for (const variant of variants) {
      for (const alias of aliases) {
        if (!variant.includes(alias)) continue;
        const previous = partialMatches.get(assignment.characterSlug);
        if (!previous || alias.length > previous.score) {
          partialMatches.set(assignment.characterSlug, { assignment, score: alias.length });
        }
      }
    }
  }

  const ranked = [...partialMatches.values()].sort((left, right) => right.score - left.score);
  if (ranked.length === 0 || (ranked[1] && ranked[1].score === ranked[0].score)) return null;
  return ranked[0].assignment;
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

