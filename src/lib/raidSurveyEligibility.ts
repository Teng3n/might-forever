import type { RaidSurveyAvailability } from "./raidAvailability";

export const raidRoles = ["Tank", "Healer", "Melee DPS", "Ranged DPS"] as const;
export type RaidRole = (typeof raidRoles)[number];

export const parseRaidRole = (value: string | undefined): RaidRole | null => {
  const key = value?.trim().toLowerCase();
  return raidRoles.find((role) => role.toLowerCase() === key) ?? null;
};

export type RaidInterestResponse = {
  matchKey: string | null;
  name: string;
  className: string;
  interested: boolean;
  mainRole: RaidRole | null;
  availability?: RaidSurveyAvailability;
};

export type SurveyCharacterLinks = Record<string, number>;

export type RaidSurveyGuest = { matchKey: string; name: string; className: string };

const surveyMatchKeyPattern = /^[a-f0-9]{64}$/;

export const surveyGuestSlug = (matchKey: string) => `survey-${matchKey}`;

export const parseRaidSurveyGuest = (value: unknown): RaidSurveyGuest | null => {
  if (!value || typeof value !== "object") return null;
  const { matchKey, name, className } = value as Record<string, unknown>;
  if (typeof matchKey !== "string" || !surveyMatchKeyPattern.test(matchKey) ||
    typeof name !== "string" || typeof className !== "string") return null;
  const nameKey = normalizeRaidSurveyName(name);
  if (!nameKey || nameKey === "unknownplayer") return null;
  return { matchKey, name: name.trim().slice(0, 80), className: className.trim().slice(0, 32) || "Unknown" };
};

export const parseSurveyCharacterLinks = (value: unknown): SurveyCharacterLinks | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.some(([key, id]) => !surveyMatchKeyPattern.test(key) || !Number.isSafeInteger(id) || id <= 0)) return null;
  return Object.fromEntries(entries);
};

const affirmativeInterestAnswers = new Set(["yes - regularly", "yes - occasionally or as a fill-in"]);

export const summarizeRaidInterest = (name: string, className: string, interest: string, mainSpec: string): Omit<RaidInterestResponse, "matchKey"> => ({
  name,
  className,
  interested: affirmativeInterestAnswers.has(interest.trim().toLowerCase()),
  mainRole: parseRaidRole(mainSpec),
});

type RosterIdentity = {
  id: number;
  slug: string;
  name: string;
  firstName: string;
  className: string;
};

export type UnmatchedRaidSurveyResponse = RaidInterestResponse & {
  reason: "missing-name" | "no-name-match" | "class-mismatch" | "ambiguous-name" | "linked-character-unavailable";
  candidates: RosterIdentity[];
};

export const normalizeRaidSurveyName = (name: string) => name.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const matchRaidSurveyResponses = (
  roster: readonly RosterIdentity[],
  responses: readonly RaidInterestResponse[],
  links: SurveyCharacterLinks = {},
) => {
  const fullNames = new Map<string, Set<RosterIdentity>>();
  const firstNames = new Map<string, Set<RosterIdentity>>();
  const membersById = new Map(roster.map((member) => [member.id, member]));
  const indexName = (index: Map<string, Set<RosterIdentity>>, name: string, member: RosterIdentity) => {
    const key = normalizeRaidSurveyName(name);
    if (!key) return;
    if (!index.has(key)) index.set(key, new Set());
    index.get(key)?.add(member);
  };

  for (const member of roster) {
    indexName(fullNames, member.name, member);
    indexName(fullNames, member.slug, member);
    indexName(firstNames, member.firstName, member);
  }

  const eligibleRolesBySlug = new Map<string, RaidRole | null>();
  const responsesBySlug = new Map<string, RaidInterestResponse>();
  const matchedSlugsByKey = new Map<string, string>();
  const unmatched = new Map<string, UnmatchedRaidSurveyResponse>();
  const recordResponse = (member: RosterIdentity, response: RaidInterestResponse) => {
    responsesBySlug.set(member.slug, response);
    if (response.matchKey) matchedSlugsByKey.set(response.matchKey, member.slug);
    if (response.interested) {
      eligibleRolesBySlug.set(member.slug, response.mainRole ?? null);
    } else {
      eligibleRolesBySlug.delete(member.slug);
    }
  };

  // The sync retains submission order, so a later answer replaces an earlier one for the same main.
  for (const [index, response] of responses.entries()) {
    const { matchKey, name, className } = response;
    const key = normalizeRaidSurveyName(name);
    const classKey = normalizeRaidSurveyName(className);
    const responseKey = matchKey ?? `${key}:${classKey}`;
    const linkedId = matchKey ? links[matchKey] : undefined;
    if (linkedId !== undefined) {
      const linked = membersById.get(linkedId);
      if (!linked) {
        unmatched.set(responseKey, { ...response, reason: "linked-character-unavailable", candidates: [] });
      } else {
        recordResponse(linked, response);
      }
      continue;
    }

    if (!key || key === "unknownplayer") {
      unmatched.set(matchKey ?? `missing:${index}`, { ...response, reason: "missing-name", candidates: [] });
      continue;
    }

    const fullNameMatches = [...(fullNames.get(key) ?? [])];
    const firstNameMatches = [...(firstNames.get(key) ?? [])];
    const matchesClass = (member: RosterIdentity) => !classKey || normalizeRaidSurveyName(member.className) === classKey;
    const exact = fullNameMatches.filter(matchesClass);
    const matches = exact.length ? exact : firstNameMatches.filter(matchesClass);

    if (matches.length !== 1) {
      const nameMatches = [...new Set([...fullNameMatches, ...firstNameMatches])];
      const reason = matches.length > 1 ? "ambiguous-name" : nameMatches.length ? "class-mismatch" : "no-name-match";
      unmatched.set(responseKey, { ...response, reason, candidates: matches.length ? matches : nameMatches });
    } else {
      recordResponse(matches[0], response);
    }
  }

  return {
    eligibleRolesBySlug,
    responsesBySlug,
    matchedSlugsByKey,
    unmatchedResponses: [...unmatched.values()].sort((left, right) =>
      Number(right.interested) - Number(left.interested) || left.name.localeCompare(right.name),
    ),
  };
};
