export const raidRoles = ["Tank", "Healer", "Melee DPS", "Ranged DPS"] as const;
export type RaidRole = (typeof raidRoles)[number];

export const parseRaidRole = (value: string | undefined): RaidRole | null => {
  const key = value?.trim().toLowerCase();
  return raidRoles.find((role) => role.toLowerCase() === key) ?? null;
};

export type RaidInterestResponse = {
  name: string;
  className: string;
  interested: boolean;
  mainRole: RaidRole | null;
};

const affirmativeInterestAnswers = new Set(["yes - regularly", "yes - occasionally or as a fill-in"]);

export const summarizeRaidInterest = (name: string, className: string, interest: string, mainSpec: string): RaidInterestResponse => ({
  name,
  className,
  interested: affirmativeInterestAnswers.has(interest.trim().toLowerCase()),
  mainRole: parseRaidRole(mainSpec),
});

type RosterIdentity = {
  slug: string;
  name: string;
  firstName: string;
  className: string;
};

export type UnmatchedRaidSurveyResponse = RaidInterestResponse & {
  reason: "missing-name" | "no-name-match" | "class-mismatch" | "ambiguous-name";
  candidates: RosterIdentity[];
};

const normalizeName = (name: string) => name.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const matchRaidSurveyResponses = (
  roster: readonly RosterIdentity[],
  responses: readonly RaidInterestResponse[],
) => {
  const fullNames = new Map<string, Set<RosterIdentity>>();
  const firstNames = new Map<string, Set<RosterIdentity>>();
  const indexName = (index: Map<string, Set<RosterIdentity>>, name: string, member: RosterIdentity) => {
    const key = normalizeName(name);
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
  const unmatched = new Map<string, UnmatchedRaidSurveyResponse>();

  // The sync retains submission order, so a later answer replaces an earlier one for the same main.
  for (const [index, response] of responses.entries()) {
    const { name, className, interested, mainRole } = response;
    const key = normalizeName(name);
    const classKey = normalizeName(className);
    const responseKey = `${key}:${classKey}`;
    if (!key || key === "unknownplayer") {
      unmatched.set(`missing:${index}`, { ...response, reason: "missing-name", candidates: [] });
      continue;
    }

    const fullNameMatches = [...(fullNames.get(key) ?? [])];
    const firstNameMatches = [...(firstNames.get(key) ?? [])];
    const matchesClass = (member: RosterIdentity) => !classKey || normalizeName(member.className) === classKey;
    const exact = fullNameMatches.filter(matchesClass);
    const matches = exact.length ? exact : firstNameMatches.filter(matchesClass);

    if (matches.length !== 1) {
      const nameMatches = [...new Set([...fullNameMatches, ...firstNameMatches])];
      const reason = matches.length > 1 ? "ambiguous-name" : nameMatches.length ? "class-mismatch" : "no-name-match";
      unmatched.set(responseKey, { ...response, reason, candidates: matches.length ? matches : nameMatches });
    } else if (interested) {
      eligibleRolesBySlug.set(matches[0].slug, mainRole ?? null);
    } else {
      eligibleRolesBySlug.delete(matches[0].slug);
    }
  }

  return {
    eligibleRolesBySlug,
    unmatchedResponses: [...unmatched.values()].sort((left, right) =>
      Number(right.interested) - Number(left.interested) || left.name.localeCompare(right.name),
    ),
  };
};
