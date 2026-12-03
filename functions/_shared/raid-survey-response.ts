import { readRaidAvailability } from "../../src/lib/raidAvailability";
import { normalizeRaidSurveyName, summarizeRaidInterest, type RaidInterestResponse } from "../../src/lib/raidSurveyEligibility";
import { sha256Hex } from "./officer-auth";

export const createRaidInterestResponse = async (
  name: string, className: string, interest: string, mainSpec: string, discord: string, submittedAt: string,
  answerFor: (question: string) => string,
): Promise<RaidInterestResponse> => {
  const discordKey = discord.normalize("NFKC").trim().toLowerCase();
  const timestamp = submittedAt.trim();
  const nameKey = normalizeRaidSurveyName(name);
  // The same main from the same respondent keeps its link across syncs and resubmissions.
  const identity = discordKey ? ["discord", discordKey] : ["submission", timestamp];
  const matchKey = discordKey || timestamp ? await sha256Hex(JSON.stringify([
    "might-forever-raid-survey", ...identity, nameKey === "unknownplayer" ? "" : nameKey, normalizeRaidSurveyName(className),
  ])) : null;
  return { ...summarizeRaidInterest(name, className, interest, mainSpec), matchKey, availability: readRaidAvailability(answerFor) };
};
