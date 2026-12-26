export const normalizeDiscordRaidName = (value: string) => value
  .normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLocaleLowerCase()
  .replace(/[^a-z0-9]/g, "");

export type DiscordRaidNameAssignment = { characterSlug: string; characterName: string };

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
  exactOnly = false,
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

  if (exactOnly) return null;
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
