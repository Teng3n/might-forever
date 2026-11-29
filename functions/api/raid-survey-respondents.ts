import {
  hasOfficerPasswordConfig,
  hasValidOfficerSession,
  jsonResponse,
  type OfficerAuthEnv,
} from "../_shared/officer-auth";
import encryptedRaidSurveyResponses from "../../src/data/raidSurveyResponses.enc.json";
import type { RaidInterestResponse } from "../../src/lib/raidSurveyEligibility";

interface RaidSurveyRespondentsEnv extends OfficerAuthEnv {
  RAID_SURVEY_DATA_ENCRYPTION_KEY?: string;
  SURVEY_DATA_ENCRYPTION_KEY?: string;
  RAID_SURVEY_RESPONDENTS_JSON?: string;
}

interface PagesContext {
  request: Request;
  env: RaidSurveyRespondentsEnv;
}

type SurveyAnswer = {
  question: string;
  answer: string;
};

type RaidSurveyPerson = {
  id: string;
  name: string;
  discord: string;
  submittedAt: string;
  answers: SurveyAnswer[];
};

type RespondentStore = {
  version: number;
  responseCount: number;
  people: RaidSurveyPerson[];
};

type EncryptedSurveyEnvelope = {
  iv?: string;
  ciphertext?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseRespondentStore = (value: string): RespondentStore | undefined => {
  try {
    const parsed = JSON.parse(value) as unknown;

    if (!isRecord(parsed) || !Array.isArray(parsed.people)) {
      return undefined;
    }

    const people = parsed.people.filter((person): person is RaidSurveyPerson => {
      if (!isRecord(person) || !Array.isArray(person.answers)) {
        return false;
      }

      return (
        typeof person.id === "string" &&
        typeof person.name === "string" &&
        typeof person.discord === "string" &&
        typeof person.submittedAt === "string" &&
        person.answers.every(
          (answer) => isRecord(answer) && typeof answer.question === "string" && typeof answer.answer === "string",
        )
      );
    });

    if (people.length !== parsed.people.length) {
      return undefined;
    }

    return {
      version: typeof parsed.version === "number" ? parsed.version : 1,
      responseCount: typeof parsed.responseCount === "number" ? parsed.responseCount : people.length,
      people,
    };
  } catch {
    return undefined;
  }
};

const decodeBase64 = (value: string) => {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};

const affirmativeInterestAnswers = new Set(["yes - regularly", "yes - occasionally or as a fill-in"]);

const getRaidInterest = (person: RaidSurveyPerson): RaidInterestResponse => {
  const interest = person.answers.find((answer) => answer.question === "Interest")?.answer ?? "";
  return {
    name: person.name,
    className: person.answers.find((answer) => answer.question === "Class")?.answer ?? "",
    interested: affirmativeInterestAnswers.has(interest.trim().toLowerCase()),
  };
};

const decryptRespondentStore = async (keyValue: string): Promise<RespondentStore | undefined> => {
  const envelope = encryptedRaidSurveyResponses as EncryptedSurveyEnvelope;

  if (!envelope.iv || !envelope.ciphertext) {
    return undefined;
  }

  try {
    const keyBytes = decodeBase64(keyValue);

    if (keyBytes.byteLength !== 32) {
      return undefined;
    }

    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["decrypt"]);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: decodeBase64(envelope.iv), tagLength: 128 },
      key,
      decodeBase64(envelope.ciphertext),
    );

    return parseRespondentStore(new TextDecoder().decode(plaintext));
  } catch {
    return undefined;
  }
};

export const onRequest = async ({ request, env }: PagesContext) => {
  if (request.method !== "GET") {
    return jsonResponse({ ok: false, message: "Method not allowed." }, 405, { Allow: "GET" });
  }

  if (!hasOfficerPasswordConfig(env)) {
    console.error("[raid-survey-respondents] No officer password or password hash is configured.");
    return jsonResponse({ ok: false, message: "Unable to load player responses." }, 500);
  }

  if (!(await hasValidOfficerSession(request, env))) {
    return jsonResponse({ ok: false, message: "Officer access required." }, 401);
  }

  const encryptionKey = env.RAID_SURVEY_DATA_ENCRYPTION_KEY ?? env.SURVEY_DATA_ENCRYPTION_KEY;
  const encryptedStore = encryptionKey ? await decryptRespondentStore(encryptionKey) : undefined;
  const store = encryptedStore ?? parseRespondentStore(env.RAID_SURVEY_RESPONDENTS_JSON ?? "");

  if (!store) {
    console.error("[raid-survey-respondents] No valid encrypted or legacy respondent data is available.");
    return jsonResponse({ ok: false, message: "Player responses are not configured." }, 503);
  }

  if (new URL(request.url).searchParams.get("view") === "raid-interest") {
    return jsonResponse({ ok: true, responses: store.people.map(getRaidInterest) });
  }

  return jsonResponse({
    ok: true,
    responseCount: store.responseCount,
    people: store.people,
  });
};
