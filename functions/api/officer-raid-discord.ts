import { inheritedTeams, publicationWeeks, publicationWindows, teamDates, type RaidPlan } from "../../src/lib/raidLockouts";
import { upcomingRaids } from "../../src/lib/raidPostOuts";
import { readDiscordPostDates } from "../_shared/discord-post-outs";
import {
  hasOfficerPasswordConfig,
  hasValidOfficerSession,
  jsonResponse,
  safeParseJson,
  type OfficerAuthEnv,
} from "../_shared/officer-auth";
import type { D1Database } from "../_shared/character-history";
import {
  applyDiscordRaidConfirmationFormatting,
  buildDiscordRaidTeamPost,
  classifyDiscordRaidReaction,
  normalizeDiscordRaidName,
  type DiscordRaidAssignmentSnapshot,
  type DiscordRaidMessagePayload,
  type DiscordRaidRole,
  type DiscordRaidRoleEmojis,
  type DiscordRaidTeamId,
} from "../_shared/discord-raid";

interface DiscordRaidEnv extends OfficerAuthEnv {
  HISTORY_DB?: D1Database;
  DISCORD_BOT_TOKEN?: string;
  DISCORD_GUILD_ID?: string;
  DISCORD_RAID_TEST_CHANNEL_ID?: string;
  DISCORD_HEALER_EMOJI?: string;
}

interface PagesContext {
  request: Request;
  env: DiscordRaidEnv;
}

interface PlanRow {
  version: number;
  plan_json: string;
}

interface PublicationRow {
  channel_id: string;
  channel_name: string;
  team_a_message_id: string;
  team_b_message_id: string;
  plan_version: number;
  assignments_json: string;
  published_at: string;
  updated_at: string;
}

interface DiscordChannel {
  id: string;
  guild_id?: string;
  name: string;
  type: number;
  parent_id?: string | null;
}

interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
  bot?: boolean;
}

interface DiscordGuildMember {
  user: DiscordUser;
  nick?: string | null;
}

interface DiscordEmoji {
  id: string;
  name: string;
  animated?: boolean;
}

interface DiscordMessage {
  id: string;
  timestamp?: string;
  edited_timestamp?: string | null;
  author?: DiscordUser;
  content?: string;
  embeds?: Array<{
    title?: string;
    description?: string;
    color?: number;
    fields?: Array<{ name?: string; value?: string; inline?: boolean }>;
    footer?: { text?: string };
    timestamp?: string;
  }>;
}

type DiscordConfirmationMap = Record<
  string,
  { discordUserId: string; discordName: string; teamId: DiscordRaidTeamId; lockout?: string }
>;

class DiscordApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const apiBase = "https://discord.com/api/v10";
const raidChannelName = "announcements";
// Raiders → #announcements. Never fall back to another channel with this name.
const raidChannelId = "1583272340639453284";
const testRaidChannelName = "testest";
const confirmationEmoji = "✅";
const confirmedCharacterOverridesByDiscordUserId = new Map([
  ["309514268775153664", "Slynx Jinx"],
]);
const allowedRoles = new Set<DiscordRaidRole>(["Tank", "Healer", "Melee DPS", "Ranged DPS"]);
const allowedTeams = new Set<DiscordRaidTeamId>(["team-a", "team-b"]);
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const roleEmojiAssets = [
  { key: "tank", name: "mf_role_tank", path: "/images/discord-role-icons/tank.png" },
  { key: "healer", name: "mf_role_healer", path: "/images/discord-role-icons/healer.png" },
  { key: "damage", name: "mf_role_damage", path: "/images/discord-role-icons/damage.png" },
] as const;

const getDiscordConfig = (env: DiscordRaidEnv) => {
  const token = env.DISCORD_BOT_TOKEN?.trim() ?? "";
  const guildId = env.DISCORD_GUILD_ID?.trim() ?? "";
  return { token, guildId, configured: Boolean(token && guildId) };
};

const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const discordRequest = async <T>(token: string, route: string, init: RequestInit = {}): Promise<T> => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(`${apiBase}${route}`, {
      ...init,
      headers: {
        Authorization: `Bot ${token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });

    if (response.status === 429 && attempt < 2) {
      const rateLimit = await response.json().catch(() => ({})) as { retry_after?: number };
      const retryAfter = Math.min(Math.max(rateLimit.retry_after ?? 1, 0.25), 5);
      await delay(Math.ceil(retryAfter * 1_000));
      continue;
    }

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      throw new DiscordApiError(
        response.status,
        `Discord API ${response.status} ${response.statusText}${detail ? `: ${detail}` : ""}`,
      );
    }

    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  }

  throw new DiscordApiError(429, "Discord repeatedly rate-limited the request.");
};

const readPublication = async (db: D1Database, target: "announcements" | "test" = "announcements") => db
  .prepare(`SELECT channel_id, channel_name, team_a_message_id, team_b_message_id,
                   plan_version, assignments_json, published_at, updated_at
            FROM ${target === "test" ? "discord_raid_publications" : "discord_raid_announcements"} WHERE id = ?`)
  .bind("default")
  .first<PublicationRow>();

const readPlan = async (db: D1Database) => db
  .prepare("SELECT version, plan_json FROM officer_raid_plans WHERE id = ?")
  .bind("default")
  .first<PlanRow>();

const resolveRaidChannel = async (token: string, guildId: string) => {
  const channel = await discordRequest<DiscordChannel>(token, `/channels/${raidChannelId}`);
  if (channel.id !== raidChannelId || channel.guild_id !== guildId || channel.name !== raidChannelName ||
      (channel.type !== 0 && channel.type !== 5)) {
    throw new Error("Could not verify the Raiders announcements channel in the configured guild.");
  }
  return channel;
};

const resolveTestRaidChannel = async (env: DiscordRaidEnv, token: string, guildId: string) => {
  const configuredId = env.DISCORD_RAID_TEST_CHANNEL_ID?.trim();
  const channels = await discordRequest<DiscordChannel[]>(token, `/guilds/${guildId}/channels`);
  const matches = channels.filter((candidate) =>
    candidate.name === testRaidChannelName
    && (candidate.type === 0 || candidate.type === 5),
  );
  const channel = configuredId
    ? channels.find((candidate) => candidate.id === configuredId && (candidate.type === 0 || candidate.type === 5))
    : matches[0];

  if (!configuredId && matches.length > 1) {
    throw new Error(`More than one Discord channel is named #${testRaidChannelName}. Configure DISCORD_RAID_TEST_CHANNEL_ID.`);
  }

  if (!channel || (channel.guild_id && channel.guild_id !== guildId)) {
    throw new Error(configuredId
      ? `Could not find the configured Discord test channel (${configuredId}) in this guild, or it is not a text channel.`
      : `Could not find #${testRaidChannelName} in the configured Discord guild.`);
  }

  return channel;
};

const encodeBase64 = (buffer: ArrayBuffer) => {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
};

const ensureDiscordRoleEmojis = async (
  request: Request,
  token: string,
  guildId: string,
): Promise<DiscordRaidRoleEmojis> => {
  const emojis = await discordRequest<DiscordEmoji[]>(token, `/guilds/${guildId}/emojis`);
  const emojisByName = new Map(emojis.map((emoji) => [emoji.name, emoji]));
  const resolved = {} as Record<(typeof roleEmojiAssets)[number]["key"], DiscordEmoji>;
  const origin = new URL(request.url).origin;

  for (const asset of roleEmojiAssets) {
    let emoji = emojisByName.get(asset.name);
    if (!emoji) {
      const imageResponse = await fetch(new URL(asset.path, origin));
      if (!imageResponse.ok) {
        throw new Error(`Could not load the ${asset.key} role icon (${imageResponse.status}).`);
      }
      const image = `data:image/png;base64,${encodeBase64(await imageResponse.arrayBuffer())}`;
      emoji = await discordRequest<DiscordEmoji>(token, `/guilds/${guildId}/emojis`, {
        method: "POST",
        body: JSON.stringify({ name: asset.name, image }),
      });
      emojisByName.set(asset.name, emoji);
    }
    resolved[asset.key] = emoji;
  }

  return {
    tank: `<:mf_role_tank:${resolved.tank.id}>`,
    healer: `<:mf_role_healer:${resolved.healer.id}>`,
    damage: `<:mf_role_damage:${resolved.damage.id}>`,
  };
};

const parseDisplayMembers = (value: unknown) => {
  if (!Array.isArray(value) || value.length > 40) return null;
  const members = new Map<string, string>();

  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object") return null;
    const row = candidate as Record<string, unknown>;
    const slug = typeof row.slug === "string" ? row.slug.trim().toLocaleLowerCase() : "";
    const name = typeof row.name === "string" ? row.name.trim().slice(0, 64) : "";
    if (!slugPattern.test(slug) || !name || members.has(slug)) return null;
    members.set(slug, name);
  }

  return members;
};

const snapshotAssignments = (planJson: string, displayMembers: Map<string, string>, weeks: Record<DiscordRaidTeamId, string>) => {
  let plan: unknown;
  try {
    plan = JSON.parse(planJson);
  } catch {
    return null;
  }
  if (!plan || typeof plan !== "object" || !Array.isArray((plan as Record<string, unknown>).teams)) return null;

  const snapshots: DiscordRaidAssignmentSnapshot[] = [];
  const teams: unknown[] = (["team-a", "team-b"] as const).map(id =>
    inheritedTeams(plan as RaidPlan, weeks[id]).find(team => team.id === id));
  for (const candidate of teams) {
    if (!candidate || typeof candidate !== "object") return null;
    const team = candidate as Record<string, unknown>;
    const teamId = team.id as DiscordRaidTeamId;
    if (!allowedTeams.has(teamId) || !Array.isArray(team.assignments)) return null;

    for (const value of team.assignments) {
      if (!value || typeof value !== "object") return null;
      const assignment = value as Record<string, unknown>;
      const characterSlug = typeof assignment.characterSlug === "string"
        ? assignment.characterSlug.trim().toLocaleLowerCase()
        : "";
      const assignedRole = assignment.assignedRole as DiscordRaidRole;
      const assignedSpec = typeof assignment.assignedSpec === "string" ? assignment.assignedSpec.trim().slice(0, 64) : "";
      const offspecTank = assignment.offspecTank === true;
      const offspecHealer = assignment.offspecHealer === true;
      const raidGroup = assignment.raidGroup;
      const characterName = displayMembers.get(characterSlug) ?? "";

      if (
        !slugPattern.test(characterSlug) || !characterName || !allowedRoles.has(assignedRole) || !assignedSpec ||
        (raidGroup !== 1 && raidGroup !== 2 && raidGroup !== 3 && raidGroup !== 4)
      ) return null;

      snapshots.push({
        teamId, characterSlug, characterName, assignedRole, assignedSpec, offspecTank, offspecHealer, raidGroup, lockout: weeks[teamId],
      });
    }
  }

  return snapshots.length <= 40 ? snapshots : null;
};

const upsertDiscordMessage = async (
  token: string,
  channelId: string,
  existingMessageId: string | undefined,
  payload: DiscordRaidMessagePayload,
) => {
  if (existingMessageId) {
    try {
      return {
        message: await discordRequest<DiscordMessage>(
          token,
          `/channels/${channelId}/messages/${existingMessageId}`,
          { method: "PATCH", body: JSON.stringify(payload) },
        ),
        created: false,
      };
    } catch (error) {
      if (!(error instanceof DiscordApiError) || error.status !== 404) throw error;
    }
  }

  return {
    message: await discordRequest<DiscordMessage>(token, `/channels/${channelId}/messages`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
    created: true,
  };
};

const recoverRecentRosterMessageIds = async (
  token: string,
  channelId: string,
  assignments: DiscordRaidAssignmentSnapshot[],
  dates?: (id: DiscordRaidTeamId) => string,
) => {
  const [botUser, messages] = await Promise.all([
    discordRequest<DiscordUser>(token, "/users/@me"),
    discordRequest<DiscordMessage[]>(token, `/channels/${channelId}/messages?limit=20`),
  ]);
  const ids = {} as Partial<Record<DiscordRaidTeamId, string>>;
  const claimedMessageIds = new Set<string>();

  for (const teamId of ["team-a", "team-b"] as const) {
    if (dates) {
      const message = messages.find(m => m.author?.id === botUser.id && m.embeds?.some(embed =>
        embed.title === "20-Man Raid" && embed.description?.startsWith("**" + dates(teamId) + " · ")));
      if (message) ids[teamId] = message.id;
      continue;
    }
    const characterNames = assignments
      .filter((assignment) => assignment.teamId === teamId)
      .map((assignment) => assignment.characterName);
    const candidates = messages
      .filter((candidate) => candidate.author?.id === botUser.id && !claimedMessageIds.has(candidate.id))
      .map((candidate) => {
        const rosterText = candidate.embeds
          ?.filter((embed) => embed.title === "20-Man Raid")
          .flatMap((embed) => embed.fields ?? [])
          .map((field) => field.value ?? "")
          .join("\n") ?? "";
        // Names are plain until confirmed and bold afterward, so recovery must
        // recognize either state to avoid replacing a post (and its reactions).
        const score = characterNames.filter((name) => rosterText.includes(name)).length;
        return { candidate, score };
      })
      .filter(({ score }) => score > 0)
      .sort((left, right) => right.score - left.score);
    const message = candidates[0]?.candidate;
    if (message) {
      ids[teamId] = message.id;
      claimedMessageIds.add(message.id);
    }
  }

  return ids;
};

const ensureConfirmationReaction = async (
  token: string,
  channelId: string,
  messageId: string,
) => {
  const encodedEmoji = encodeURIComponent(confirmationEmoji);
  await discordRequest<void>(token, `/channels/${channelId}/messages/${messageId}/reactions/${encodedEmoji}/@me`, {
    method: "PUT",
  });
};

const syncPublicationConfirmationFormatting = async (
  token: string,
  publication: PublicationRow,
  sourceAssignments: DiscordRaidAssignmentSnapshot[],
  confirmations: DiscordConfirmationMap,
) => {
  let assignments: DiscordRaidAssignmentSnapshot[];
  try {
    assignments = JSON.parse(publication.assignments_json) as DiscordRaidAssignmentSnapshot[];
    if (!Array.isArray(assignments)) return;
  } catch {
    return;
  }

  for (const teamId of ["team-a", "team-b"] as const) {
    const confirmed = sourceAssignments.filter(player => player.teamId === teamId &&
      confirmations[teamId + ":" + player.characterSlug]);
    const confirmedSlugs = new Set(assignments.filter(player => player.teamId === teamId && confirmed.some(other =>
      other.lockout === player.lockout && (other.characterSlug === player.characterSlug ||
        normalizeDiscordRaidName(other.characterName) === normalizeDiscordRaidName(player.characterName))))
      .map(player => player.characterSlug));
    const messageId = teamId === "team-a" ? publication.team_a_message_id : publication.team_b_message_id;
    let message: DiscordMessage;
    try {
      message = await discordRequest<DiscordMessage>(
        token,
        `/channels/${publication.channel_id}/messages/${messageId}`,
      );
    } catch (error) {
      if (error instanceof DiscordApiError && error.status === 404) continue;
      throw error;
    }

    let changed = false;
    const teamAssignments = assignments.filter((assignment) => assignment.teamId === teamId);
    const embeds = (message.embeds ?? []).map((embed) => ({
      ...embed,
      fields: embed.fields?.map((field) => {
        if (typeof field.value !== "string") return field;
        const value = applyDiscordRaidConfirmationFormatting(field.value, teamAssignments, confirmedSlugs);
        if (value !== field.value) changed = true;
        return { ...field, value };
      }),
    }));

    if (changed) {
      await discordRequest<DiscordMessage>(
        token,
        `/channels/${publication.channel_id}/messages/${messageId}`,
        { method: "PATCH", body: JSON.stringify({ embeds }) },
      );
    }
  }
};

const publicationResponse = (guildId: string, row: PublicationRow) => ({
  channelId: row.channel_id,
  channelName: row.channel_name,
  planVersion: row.plan_version,
  publishedAt: row.published_at,
  updatedAt: row.updated_at,
  messages: {
    "team-a": `https://discord.com/channels/${guildId}/${row.channel_id}/${row.team_a_message_id}`,
    "team-b": `https://discord.com/channels/${guildId}/${row.channel_id}/${row.team_b_message_id}`,
  },
});

const publish = async (request: Request, env: DiscordRaidEnv, db: D1Database, token: string, guildId: string) => {
  const body = await safeParseJson(request);
  if (!body || typeof body !== "object") return jsonResponse({ ok: false, message: "Invalid publish request." }, 400);
  const record = body as Record<string, unknown>;
  const requestedVersion = typeof record.version === "number" && Number.isInteger(record.version) ? record.version : -1;
  const displayMembers = parseDisplayMembers(record.members);
  const target = record.target === "test" ? "test" : record.target === undefined || record.target === "announcements"
    ? "announcements"
    : null;
  if (record.action !== "publish" || !target || requestedVersion < 1 || !displayMembers) {
    return jsonResponse({ ok: false, message: "Invalid Discord roster publication." }, 400);
  }

  const saved = await readPlan(db);
  if (!saved) return jsonResponse({ ok: false, message: "Save the raid plan before publishing it." }, 409);
  if (saved.version !== requestedVersion) {
    return jsonResponse({ ok: false, message: "The raid plan changed. Reload it before publishing to Discord." }, 409);
  }

  const upcoming = upcomingRaids(new Date(), 2);
  const weeks = record.dates === undefined ? publicationWeeks(upcoming)
    : publicationWindows(upcoming).map(window => publicationWeeks(window, record.dates)).find(Boolean);
  if (!weeks) return jsonResponse({ ok: false, message: "Raid dates changed. Reload before publishing." }, 409);
  if (target === "announcements" && (!record.dates || record.lockout !== weeks["team-a"] || record.lockout !== weeks["team-b"])) {
    return jsonResponse({ ok: false, message: "Select a lockout with both rosters before publishing." }, 400);
  }
  const dateLabel = (id: DiscordRaidTeamId) => teamDates(weeks[id], id).map(date =>
    new Date(date).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })).join(" & ");
  const assignments = snapshotAssignments(saved.plan_json, displayMembers, weeks);
  if (!assignments || assignments.length === 0) {
    return jsonResponse({ ok: false, message: "The saved raid plan has no publishable assignments." }, 400);
  }

  if (target === "announcements" && new Set(assignments.map(a => a.teamId)).size !== 2) {
    return jsonResponse({ ok: false, message: "Both rosters need at least one player before publishing." }, 400);
  }
  const channel = target === "test"
    ? await resolveTestRaidChannel(env, token, guildId)
    : await resolveRaidChannel(token, guildId);
  const existing = await readPublication(db, target);
  const sameWeek = existing?.channel_id === channel.id &&
    (JSON.parse(existing.assignments_json) as DiscordRaidAssignmentSnapshot[]).every(a => a.lockout === record.lockout);
  const existingIds: Partial<Record<DiscordRaidTeamId, string>> = target === "test"
    ? await recoverRecentRosterMessageIds(token, channel.id, assignments)
    : sameWeek && existing ? {
        "team-a": existing.team_a_message_id,
        "team-b": existing.team_b_message_id,
      } : await recoverRecentRosterMessageIds(token, channel.id, assignments, dateLabel);
  const updatedAt = new Date().toISOString();
  const roleEmojis = await ensureDiscordRoleEmojis(request, token, guildId);

  // Post in WoW reset-week order: Wednesday/Thursday first, then Sunday/Monday.
  const teamB = await upsertDiscordMessage(
    token,
    channel.id,
    existingIds?.["team-b"],
    buildDiscordRaidTeamPost("team-b", assignments.filter((assignment) => assignment.teamId === "team-b"), roleEmojis, dateLabel("team-b")),
  );
  const teamA = await upsertDiscordMessage(
    token,
    channel.id,
    existingIds?.["team-a"],
    buildDiscordRaidTeamPost("team-a", assignments.filter((assignment) => assignment.teamId === "team-a"), roleEmojis, dateLabel("team-a")),
  );

  await ensureConfirmationReaction(token, channel.id, teamA.message.id);
  await ensureConfirmationReaction(token, channel.id, teamB.message.id);

  const publishedAt = sameWeek && existing ? existing.published_at : updatedAt;
  await db.prepare(
    `INSERT INTO ${target === "test" ? "discord_raid_publications" : "discord_raid_announcements"} (
         id, channel_id, channel_name, team_a_message_id, team_b_message_id,
         plan_version, assignments_json, published_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         channel_id = excluded.channel_id,
         channel_name = excluded.channel_name,
         team_a_message_id = excluded.team_a_message_id,
         team_b_message_id = excluded.team_b_message_id,
         plan_version = excluded.plan_version,
         assignments_json = excluded.assignments_json,
         published_at = excluded.published_at,
         updated_at = excluded.updated_at`,
  ).bind(
    "default", channel.id, channel.name, teamA.message.id, teamB.message.id,
    saved.version, JSON.stringify(assignments), publishedAt, updatedAt,
  ).run();

  const row: PublicationRow = {
    channel_id: channel.id,
    channel_name: channel.name,
    team_a_message_id: teamA.message.id,
    team_b_message_id: teamB.message.id,
    plan_version: saved.version,
    assignments_json: JSON.stringify(assignments),
    published_at: publishedAt,
    updated_at: updatedAt,
  };

  return jsonResponse({
    ok: true,
    target,
    message: target === "test"
      ? `Updated both test roster posts in #${channel.name}. Existing reactions were preserved.`
      : `Published both raid rosters to Raiders → #${raidChannelName}.`,
    publication: publicationResponse(guildId, row),
  });
};

const readConfirmations = async (db: D1Database, token: string, guildId: string) => {
  const [announcementPublication, testPublication, savedPlan] = await Promise.all([
    readPublication(db, "announcements"),
    readPublication(db, "test"),
    readPlan(db),
  ]);
  // Published announcements are the source of truth once their messages exist;
  // deleted or not-yet-published announcements fall back to #testest reactions.
  const candidates = [
    announcementPublication?.channel_id === raidChannelId && announcementPublication.channel_name === raidChannelName
      ? { publication: announcementPublication, target: "announcements" as const }
      : null,
    testPublication?.channel_name === testRaidChannelName
      ? { publication: testPublication, target: "test" as const }
      : null,
  ].filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate));
  if (candidates.length === 0) {
    await resolveRaidChannel(token, guildId);
    return { publication: null, confirmations: {}, unmatchedReactors: [], stale: false };
  }

  const encodedEmoji = encodeURIComponent(confirmationEmoji);
  const readReactionUsers = async (channelId: string, messageId: string) => {
    try {
      return {
        users: await discordRequest<DiscordUser[]>(
          token,
          `/channels/${channelId}/messages/${messageId}/reactions/${encodedEmoji}?limit=100`,
        ),
        missing: false,
      };
    } catch (error) {
      if (!(error instanceof DiscordApiError) || error.status !== 404) throw error;
      return { users: [], missing: true };
    }
  };
  let selected: {
    publication: PublicationRow;
    target: "announcements" | "test";
    assignments: DiscordRaidAssignmentSnapshot[];
    teamAUsers: DiscordUser[];
    teamBUsers: DiscordUser[];
  } | null = null;

  for (const candidate of candidates) {
    let assignments: DiscordRaidAssignmentSnapshot[];
    try {
      assignments = JSON.parse(candidate.publication.assignments_json) as DiscordRaidAssignmentSnapshot[];
      if (!Array.isArray(assignments)) continue;
    } catch {
      continue;
    }

    let publication = candidate.publication;
    let [teamAReactionResult, teamBReactionResult] = await Promise.all([
      readReactionUsers(publication.channel_id, publication.team_a_message_id),
      readReactionUsers(publication.channel_id, publication.team_b_message_id),
    ]);

    if ((teamAReactionResult.missing || teamBReactionResult.missing) && candidate.target === "test") {
      const recoveredIds = await recoverRecentRosterMessageIds(token, publication.channel_id, assignments);
      if (recoveredIds["team-a"] && recoveredIds["team-b"]) {
        const repairedAt = new Date().toISOString();
        publication = {
          ...publication,
          team_a_message_id: recoveredIds["team-a"],
          team_b_message_id: recoveredIds["team-b"],
          updated_at: repairedAt,
        };
        [teamAReactionResult, teamBReactionResult] = await Promise.all([
          readReactionUsers(publication.channel_id, publication.team_a_message_id),
          readReactionUsers(publication.channel_id, publication.team_b_message_id),
        ]);
        if (!teamAReactionResult.missing && !teamBReactionResult.missing) {
          await db.prepare(
            `UPDATE discord_raid_publications
             SET team_a_message_id = ?, team_b_message_id = ?, updated_at = ?
             WHERE id = ?`,
          ).bind(publication.team_a_message_id, publication.team_b_message_id, repairedAt, "default").run();
        }
      }
    }

    if (teamAReactionResult.missing || teamBReactionResult.missing) continue;
    selected = {
      publication,
      target: candidate.target,
      assignments,
      teamAUsers: teamAReactionResult.users,
      teamBUsers: teamBReactionResult.users,
    };
    break;
  }

  if (!selected) {
    return {
      publication: null,
      confirmations: {},
      unmatchedReactors: [],
      stale: false,
      message: "Previous roster posts were deleted. Publish again to create fresh roster posts.",
    };
  }
  const { publication, assignments, teamAUsers, teamBUsers } = selected;
  const guildMembers = await discordRequest<DiscordGuildMember[]>(token, `/guilds/${guildId}/members?limit=1000`);

  const guildMemberById = new Map(guildMembers.map((member) => [member.user.id, member]));
  const confirmations: DiscordConfirmationMap = {};
  const unmatchedReactors: Array<{ discordUserId: string; discordName: string; teamId: DiscordRaidTeamId }> = [];

  const matchTeam = (teamId: DiscordRaidTeamId, users: DiscordUser[]) => {
    for (const user of users.filter((candidate) => !candidate.bot)) {
      const member = guildMemberById.get(user.id);
      const names = [member?.nick, member?.user.global_name, user.global_name, user.username]
        .filter((value): value is string => Boolean(value));
      const overrideName = confirmedCharacterOverridesByDiscordUserId.get(user.id);
      const match = classifyDiscordRaidReaction(assignments, teamId, names, overrideName);
      const discordName = member?.nick ?? member?.user.global_name ?? user.global_name ?? user.username;
      if (match.kind === "confirmed") {
        confirmations[teamId + ":" + match.assignment.characterSlug] ??= {
          discordUserId: user.id, discordName, teamId, lockout: match.assignment.lockout,
        };
        continue;
      }
      if (match.kind === "known-other-team") continue;
      unmatchedReactors.push({ discordUserId: user.id, discordName, teamId });
    }
  };

  matchTeam("team-a", teamAUsers);
  matchTeam("team-b", teamBUsers);

  // Keep the published announcement roster and its test mirror in sync. Discord
  // message PATCH preserves message IDs and all reactions.
  const formattingTargets = selected.target === "announcements"
    ? [announcementPublication, testPublication]
    : [testPublication];
  for (const targetPublication of formattingTargets) {
    if (!targetPublication) continue;
    try {
      await syncPublicationConfirmationFormatting(token, targetPublication, assignments, confirmations);
    } catch (error) {
      console.error("[officer-raid-discord] Unable to sync confirmation formatting.", {
        channelId: targetPublication.channel_id,
        message: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  // Post-outs change the plan version without changing the published assignments.
  const publishedNames = new Map(assignments.map(player => [player.characterSlug, player.characterName]));
  const upcoming = upcomingRaids(new Date(), 2);
  const weeks = publicationWeeks(upcoming)!;
  for (const player of assignments) {
    const { teamId, lockout } = player;
    if (lockout && teamDates(lockout, teamId).some(date => upcoming.some(night => night.date === date))) {
      weeks[teamId] = lockout;
    }
  }
  const current = savedPlan && snapshotAssignments(savedPlan.plan_json, publishedNames, weeks);
  return {
    publication: publicationResponse(guildId, publication),
    confirmations,
    unmatchedReactors,
    stale: JSON.stringify(current) !== JSON.stringify(assignments),
  };
};

const readPostOuts = async (token: string, guildId: string) => {
  const channels = await discordRequest<DiscordChannel[]>(token, `/guilds/${guildId}/channels`);
  const matches = channels.filter(channel => channel.type === 0 && channel.name === "raid_post_out");
  if (matches.length !== 1) {
    return jsonResponse({ ok: false, message: "Could not identify a unique #raid_post_out channel." }, 409);
  }
  const channelId = matches[0].id;
  const [messages, members] = await Promise.all([
    discordRequest<DiscordMessage[]>(token, `/channels/${channelId}/messages?limit=100`),
    discordRequest<DiscordGuildMember[]>(token, `/guilds/${guildId}/members?limit=1000`).catch(() => []),
  ]);
  const nicknames = new Map(members.map(member => [member.user.id, member.nick]));
  const cutoff = Date.now() - 30 * 86400000;
  const posts = messages.flatMap(({ author, content, id, timestamp, edited_timestamp }) => {
    if (!author || author.bot || !timestamp || Date.parse(timestamp) < cutoff) return [];
    const dates = readDiscordPostDates(id, timestamp, edited_timestamp ?? null, content);
    if (dates === null) return [];
    const names = [confirmedCharacterOverridesByDiscordUserId.get(author.id), nicknames.get(author.id),
      author.global_name, author.username].filter((name): name is string => Boolean(name));
    return [{
      id, names, timestamp, dates, hidden: !content && !dates.length,
      url: `https://discord.com/channels/${guildId}/${channelId}/${id}`,
    }];
  });
  return jsonResponse({ ok: true, posts });
};

export const onRequest = async ({ request, env }: PagesContext) => {
  if (request.method !== "GET" && request.method !== "POST") {
    return jsonResponse({ ok: false, message: "Method not allowed." }, 405, { Allow: "GET, POST" });
  }
  if (!hasOfficerPasswordConfig(env)) {
    return jsonResponse({ ok: false, message: "Officer authentication is not configured." }, 500);
  }
  if (!(await hasValidOfficerSession(request, env))) {
    return jsonResponse({ ok: false, message: "Officer access required." }, 401);
  }
  if (!env.HISTORY_DB) {
    return jsonResponse({ ok: false, message: "Raid-plan storage is not connected." }, 503);
  }

  const { token, guildId, configured } = getDiscordConfig(env);
  const postOutView = request.method === "GET" && new URL(request.url).searchParams.get("view") === "post-outs";
  if (postOutView && !configured) return jsonResponse({ ok: false, message: "Discord is not configured." }, 503);
  if (!configured) {
    return request.method === "GET"
      ? jsonResponse({
          ok: true,
          configured: false,
          channelName: raidChannelName,
          message: `Configure DISCORD_BOT_TOKEN and DISCORD_GUILD_ID to publish to #${raidChannelName}.`,
          publication: null,
          confirmations: {},
          unmatchedReactors: [],
          stale: false,
        })
      : jsonResponse({ ok: false, message: "Discord raid publishing is not configured." }, 503);
  }

  try {
    if (postOutView) return await readPostOuts(token, guildId);
    if (request.method === "POST") return await publish(request, env, env.HISTORY_DB, token, guildId);
    return jsonResponse({
      ok: true,
      configured: true,
      channelName: raidChannelName,
      ...await readConfirmations(env.HISTORY_DB, token, guildId),
    });
  } catch (error) {
    console.error("[officer-raid-discord] Request failed.", {
      message: error instanceof Error ? error.message : "Unknown error",
    });
    const message = error instanceof Error ? error.message : "Unable to communicate with Discord.";
    return jsonResponse({ ok: false, message }, error instanceof DiscordApiError ? 502 : 500);
  }
};
