import fs from "node:fs/promises";
import path from "node:path";
import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { google } from "googleapis";

type SheetRow = string[];
type AnswerCount = { label: string; count: number };

type SeriesDefinition = {
  id: string;
  title: string;
  header: string;
  splitAnswers?: boolean;
};

type ServiceAccountCredentials = {
  client_email?: string;
  private_key?: string;
  [key: string]: unknown;
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
loadEnv({ path: path.join(root, ".env.local"), override: false });
loadEnv({ path: path.join(root, ".env"), override: false });

const spreadsheetId = String(
  process.env.RAID_SURVEY_SHEET_ID ?? "1j3cOyXOr86n-Ajq9ZyBFq35i5CCjR66S1akaO14JDRI",
).trim();
const range = String(process.env.RAID_SURVEY_RESPONSES_RANGE ?? "'Form Responses 1'!A:S").trim();
const sheetGid = String(process.env.RAID_SURVEY_SHEET_GID ?? "125853819").trim();
const serviceAccountJson = String(process.env.GOOGLE_SERVICE_ACCOUNT_JSON ?? "").trim();
const surveyEncryptionKey = String(
  process.env.RAID_SURVEY_DATA_ENCRYPTION_KEY ?? process.env.SURVEY_DATA_ENCRYPTION_KEY ?? "",
).trim();

const availabilityHeaders = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

const seriesDefinitions: SeriesDefinition[] = [
  { id: "interest", title: "Raid interest", header: "Interest" },
  { id: "classInterest", title: "Main class", header: "Class" },
  { id: "levelReadiness", title: "Level 60 readiness", header: "Level" },
  { id: "mainSpec", title: "Main raid role", header: "Main Spec" },
  { id: "offSpec", title: "Available off-spec roles", header: "Off Spec", splitAnswers: true },
  { id: "raidOffSpec", title: "Role-switching flexibility", header: "Raid Off Spec" },
  { id: "raidTimes", title: "Selected raid start times", header: "Raid Times", splitAnswers: true },
  {
    id: "raidSupport",
    title: "Raid team support interests",
    header: "Would you be interested in supporting a raid team?",
    splitAnswers: true,
  },
];

const commentsHeader = "Anything else raid leadership should know?";
const supportHeader = "Would you be interested in supporting a raid team?";
const mainHeader = "Main";
const discordHeader = "Discord";
const clean = (value: unknown) => String(value ?? "").trim();
const formatJson = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const loadCredentials = () => {
  if (!serviceAccountJson) {
    return undefined;
  }

  const credentials = JSON.parse(serviceAccountJson) as ServiceAccountCredentials;
  credentials.private_key = clean(credentials.private_key).replace(/\\n/g, "\n");

  if (!clean(credentials.client_email) || !clean(credentials.private_key)) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.");
  }

  return credentials;
};

const loadEncryptionKey = () => {
  if (!surveyEncryptionKey) {
    throw new Error("Missing RAID_SURVEY_DATA_ENCRYPTION_KEY or SURVEY_DATA_ENCRYPTION_KEY.");
  }

  const key = Buffer.from(surveyEncryptionKey, "base64");

  if (key.length !== 32) {
    throw new Error("The raid survey encryption key must be a base64-encoded 32-byte key.");
  }

  return key;
};

const encryptPrivateSurveyData = (plaintext: string, key: Buffer) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);

  return {
    iv: iv.toString("base64"),
    ciphertext: encrypted.toString("base64"),
  };
};

const countAnswers = (rows: SheetRow[], columnIndex: number, splitAnswers = false): AnswerCount[] => {
  const counts = new Map<string, number>();

  for (const row of rows) {
    const raw = clean(row[columnIndex]);
    const answers = splitAnswers ? raw.split(",").map(clean).filter(Boolean) : raw ? [raw] : [];

    for (const answer of answers) {
      counts.set(answer, (counts.get(answer) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
};

const tabNameFromRange = (value: string) => {
  const separatorIndex = value.lastIndexOf("!");
  const rawTabName = separatorIndex >= 0 ? value.slice(0, separatorIndex) : value;
  return rawTabName.replace(/^'/, "").replace(/'$/, "") || "Form Responses 1";
};

async function main() {
  const credentials = loadCredentials();
  const auth = new google.auth.GoogleAuth({
    ...(credentials ? { credentials } : {}),
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const sheets = google.sheets({ version: "v4", auth });
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range,
    valueRenderOption: "FORMATTED_VALUE",
    dateTimeRenderOption: "FORMATTED_STRING",
  });
  const values = (response.data.values ?? []).map((row) => row.map(clean));
  const headers = values[0] ?? [];
  const rows = values.slice(1).filter((row) => row.some(Boolean));

  if (rows.length === 0) {
    throw new Error("The raid survey response sheet contains no response rows.");
  }

  const requireColumn = (header: string) => {
    const columnIndex = headers.indexOf(header);

    if (columnIndex < 0) {
      throw new Error(`Raid survey response column not found: ${header}`);
    }

    return columnIndex;
  };

  const series = seriesDefinitions.map((definition) => ({
    id: definition.id,
    title: definition.title,
    answers: countAnswers(rows, requireColumn(definition.header), definition.splitAnswers),
  }));
  const availability = availabilityHeaders.map((day) => ({
    day,
    answers: countAnswers(rows, requireColumn(day)),
  }));
  const supportColumnIndex = requireColumn(supportHeader);
  const commentsColumnIndex = requireColumn(commentsHeader);
  const mainColumnIndex = requireColumn(mainHeader);
  const discordColumnIndex = requireColumn(discordHeader);
  const aggregateCore = {
    responseCount: rows.length,
    lastResponseAt: clean(rows.at(-1)?.[0]),
    supportVolunteerCount: rows.filter((row) => clean(row[supportColumnIndex])).length,
    commentsCount: rows.filter((row) => clean(row[commentsColumnIndex])).length,
    source: {
      spreadsheetId,
      tabName: tabNameFromRange(range),
      sheetGid,
    },
    availability,
    series,
  };
  const targetPath = path.join(root, "src/data/raidSurveyInsights.json");
  const previousText = await fs.readFile(targetPath, "utf8").catch(() => "");
  let previous: Record<string, unknown> | undefined;

  try {
    previous = JSON.parse(previousText) as Record<string, unknown>;
  } catch {
    previous = undefined;
  }

  const previousCore = previous
    ? {
        responseCount: previous.responseCount,
        lastResponseAt: previous.lastResponseAt,
        supportVolunteerCount: previous.supportVolunteerCount,
        commentsCount: previous.commentsCount,
        source: previous.source,
        availability: previous.availability,
        series: previous.series,
      }
    : undefined;
  const changed = JSON.stringify(previousCore) !== JSON.stringify(aggregateCore);
  const generatedAt = changed ? new Date().toISOString() : clean(previous?.generatedAt) || new Date().toISOString();
  const next = formatJson({ generatedAt, ...aggregateCore });

  if (previousText !== next) {
    await fs.writeFile(targetPath, next, "utf8");
    console.log(`Raid survey insights updated (${rows.length} responses).`);
  } else {
    console.log(`Raid survey insights unchanged (${rows.length} responses).`);
  }

  const encryptionKey = loadEncryptionKey();
  const privateQuestionHeaders = headers.slice(3).filter(Boolean);
  const people = rows.map((row, index) => {
    const name = clean(row[mainColumnIndex]) || "Unknown player";
    const discord = clean(row[discordColumnIndex]);
    const submittedAt = clean(row[0]);
    const stableId = createHmac("sha256", encryptionKey)
      .update(`${submittedAt}|${name}|${discord}|${index}`)
      .digest("hex")
      .slice(0, 16);

    return {
      id: `raid-response-${stableId}`,
      name,
      discord,
      submittedAt,
      answers: privateQuestionHeaders.map((question) => ({
        question,
        answer: clean(row[headers.indexOf(question)]),
      })),
    };
  });
  const privateData = {
    version: 1,
    generatedAt,
    responseCount: rows.length,
    people,
  };
  const privatePlaintext = JSON.stringify(privateData);
  const privateTargetPath = path.join(root, "src/data/raidSurveyResponses.enc.json");
  const previousPrivateText = await fs.readFile(privateTargetPath, "utf8").catch(() => "");
  const contentHash = createHmac("sha256", encryptionKey).update(privatePlaintext).digest("hex");
  let previousPrivateHash = "";

  try {
    previousPrivateHash = clean((JSON.parse(previousPrivateText) as { contentHash?: string }).contentHash);
  } catch {
    previousPrivateHash = "";
  }

  if (contentHash !== previousPrivateHash) {
    const encrypted = encryptPrivateSurveyData(privatePlaintext, encryptionKey);
    const privateEnvelope = {
      version: 1,
      algorithm: "AES-256-GCM",
      generatedAt,
      responseCount: rows.length,
      source: aggregateCore.source,
      contentHash,
      ...encrypted,
    };

    await fs.writeFile(privateTargetPath, formatJson(privateEnvelope), "utf8");
    console.log(`Encrypted raid survey player data updated (${rows.length} responses).`);
  } else {
    console.log(`Encrypted raid survey player data unchanged (${rows.length} responses).`);
  }

  console.log("Names and individual answers are encrypted at rest and served only through officer authentication.");
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
