import { createRaidInterestResponse } from "./raid-survey-response";

const tokenUrl = "https://oauth2.googleapis.com/token";
const readOnlyScope = "https://www.googleapis.com/auth/spreadsheets.readonly";
const defaultSheetId = "1j3cOyXOr86n-Ajq9ZyBFq35i5CCjR66S1akaO14JDRI";
const defaultRange = "'Form Responses 1'!A:S";

let cachedToken: { credentials: string; accessToken: string; expiresAt: number } | undefined;

const base64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=+$/, "").replaceAll("+", "-").replaceAll("/", "_");
const encodeSegment = (value: object) => base64Url(new TextEncoder().encode(JSON.stringify(value)));

const getAccessToken = async (credentials: string) => {
  if (cachedToken?.credentials === credentials && cachedToken.expiresAt > Date.now()) return cachedToken.accessToken;

  const { client_email: email, private_key: pem } = JSON.parse(credentials) as { client_email?: unknown; private_key?: unknown };
  if (typeof email !== "string" || !email || typeof pem !== "string" || !pem.startsWith("-----BEGIN PRIVATE KEY-----")) {
    throw new Error("Invalid raid survey service account configuration.");
  }

  const keyBytes = Uint8Array.from(atob(pem.replace(/-----\w+ PRIVATE KEY-----|\s/g, "")), (character) => character.charCodeAt(0));
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("pkcs8", keyBytes, algorithm, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const header = encodeSegment({ alg: "RS256", typ: "JWT" });
  const claims = encodeSegment({ iss: email, scope: readOnlyScope, aud: tokenUrl, iat: now, exp: now + 300 });
  const unsigned = `${header}.${claims}`;
  const signature = await crypto.subtle.sign(algorithm, key, new TextEncoder().encode(unsigned));
  const response = await fetch(tokenUrl, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${base64Url(new Uint8Array(signature))}` }),
    signal: AbortSignal.timeout(4_000),
  });

  if (!response.ok) throw new Error(`Survey access token request returned HTTP ${response.status}.`);
  const { access_token: accessToken, expires_in: lifetime } = await response.json() as { access_token?: string; expires_in?: number };
  if (!accessToken || !Number.isFinite(lifetime)) throw new Error("Invalid survey access token response.");
  cachedToken = { credentials, accessToken, expiresAt: Date.now() + Math.max(0, Math.min(lifetime ?? 0, 3_600) - 60) * 1_000 };
  return accessToken;
};

export const readRaidSurveySheet = async (credentials: string, sheetId?: string, range?: string) => {
  const id = encodeURIComponent(sheetId?.trim() || defaultSheetId);
  const valuesRange = encodeURIComponent(range?.trim() || defaultRange);
  const accessToken = await getAccessToken(credentials);
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${valuesRange}`, {
    headers: { Authorization: `Bearer ${accessToken}`, "Cache-Control": "no-cache" },
    cache: "no-store",
    signal: AbortSignal.timeout(4_000),
  });

  if (!response.ok) {
    if (response.status === 401) cachedToken = undefined;
    throw new Error(`Raid survey sheet returned HTTP ${response.status}.`);
  }

  const { values } = await response.json() as { values?: unknown };
  if (!Array.isArray(values) || !values.every(Array.isArray)) throw new Error("Invalid raid survey sheet rows.");
  const [headers = [], ...rows] = values as unknown[][];
  const readCell = (row: unknown[], column: number) => typeof row[column] === "string" ? row[column].trim() : "";
  const columns = ["Main", "Class", "Interest", "Main Spec"].map((header) => headers.findIndex((_, index) => readCell(headers, index) === header));
  if (columns.includes(-1)) throw new Error("Required raid survey columns are missing.");
  const [main, className, interest, mainSpec] = columns;
  const discord = headers.findIndex((_, index) => readCell(headers, index) === "Discord");

  return Promise.all(rows.filter((row) => row.some((_, index) => readCell(row, index))).map((row) =>
    createRaidInterestResponse(
      readCell(row, main), readCell(row, className), readCell(row, interest), readCell(row, mainSpec),
      readCell(row, discord), readCell(row, 0),
    ),
  ));
};
