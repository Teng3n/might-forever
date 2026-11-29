export type RaidInterestResponse = {
  name: string;
  className: string;
  interested: boolean;
};

type RosterIdentity = {
  slug: string;
  name: string;
  firstName: string;
  className: string;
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

  const interestBySlug = new Map<string, boolean>();
  const unmatchedInterest = new Map<string, boolean>();

  // The sync retains submission order, so a later answer replaces an earlier one for the same main.
  for (const { name, className, interested } of responses) {
    const key = normalizeName(name);
    const classKey = normalizeName(className);
    const matchesClass = (member: RosterIdentity) => !classKey || normalizeName(member.className) === classKey;
    const exact = [...(fullNames.get(key) ?? [])].filter(matchesClass);
    const matches = exact.length ? exact : [...(firstNames.get(key) ?? [])].filter(matchesClass);

    if (matches.length === 1) {
      interestBySlug.set(matches[0].slug, interested);
    } else {
      unmatchedInterest.set(`${key}:${classKey}`, interested);
    }
  }

  return {
    eligibleSlugs: new Set([...interestBySlug].filter(([, interested]) => interested).map(([slug]) => slug)),
    unmatchedOptIns: [...unmatchedInterest.values()].filter(Boolean).length,
  };
};
