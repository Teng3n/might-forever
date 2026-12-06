import type { D1Database } from "../_shared/character-history";

interface OnboardingEnv {
  HISTORY_DB?: D1Database;
  DISCORD_BOT_TOKEN?: string;
  DISCORD_GUILD_ID?: string;
  DISCORD_ONBOARDING_APPROVAL_CHANNEL_ID?: string;
}

interface PagesContext {
  request: Request;
  env: OnboardingEnv;
}

interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
}

interface DiscordInteraction {
  type: number;
  guild_id?: string;
  channel_id?: string;
  member?: {
    user?: DiscordUser;
    nick?: string | null;
  };
  user?: DiscordUser;
  data?: {
    custom_id?: string;
    components?: Array<{
      components?: Array<{ custom_id?: string; value?: string }>;
    }>;
  };
}

interface DiscordMessage {
  id: string;
}

interface DiscordGuildMember {
  user: DiscordUser;
  nick?: string | null;
}

interface NameRequestRow {
  id: string;
  guild_id: string;
  requester_id: string;
  requester_label: string;
  requested_name: string;
  status: "pending" | "processing" | "approved" | "rejected";
  requested_at: string;
  reviewed_by_id: string | null;
  reviewed_at: string | null;
}

const discordApplicationPublicKey = "6100571d5edaae1d41d7589cf476a29bbd13b8da871339889706a437cd835672";
const defaultApprovalChannelId = "1578988924498481333";
const previewButtonId = "mf_onboarding_preview_name";
const previewModalId = "mf_onboarding_preview_submit";
const characterInputId = "mf_character_name";
const approvePrefix = "mf_onboarding_approve:";
const rejectPrefix = "mf_onboarding_reject:";
const discordApiBase = "https://discord.com/api/v10";

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8" },
});

const ephemeral = (content: string) => jsonResponse({
  type: 4,
  data: {
    flags: 64,
    content,
    allowed_mentions: { parse: [] },
  },
});

const clean = (value: unknown) => String(value ?? "").trim();
const escapeMarkdown = (value: string) => value.replace(/([\\`*_{}\[\]()<>#+\-.!|~])/g, "\\$1");

const hexBytes = (value: string) => {
  if (!/^[a-f0-9]+$/i.test(value) || value.length % 2 !== 0) return null;
  return Uint8Array.from(value.match(/.{2}/g) ?? [], (pair) => Number.parseInt(pair, 16));
};

const verifyDiscordRequest = async (request: Request, body: string) => {
  const signature = hexBytes(request.headers.get("X-Signature-Ed25519") ?? "");
  const timestamp = request.headers.get("X-Signature-Timestamp") ?? "";
  const publicKey = hexBytes(discordApplicationPublicKey);
  if (!signature || !timestamp || !publicKey) return false;

  try {
    const key = await crypto.subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      signature,
      new TextEncoder().encode(`${timestamp}${body}`),
    );
  } catch {
    return false;
  }
};

const discordRequest = async <T>(token: string, route: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bot ${token}`);
  headers.set("User-Agent", "DiscordBot (https://might-forever.pages.dev, 1.0)");
  if (init.body) headers.set("Content-Type", "application/json");
  const response = await fetch(`${discordApiBase}${route}`, { ...init, headers });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Discord API ${response.status}${detail ? `: ${detail}` : ""}`);
  }
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
};

const ensureRequestTable = async (db: D1Database) => {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS discord_onboarding_name_requests (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      requester_id TEXT NOT NULL,
      requester_label TEXT NOT NULL,
      requested_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'approved', 'rejected')),
      review_channel_id TEXT NOT NULL,
      review_message_id TEXT,
      requested_at TEXT NOT NULL,
      reviewed_by_id TEXT,
      reviewed_at TEXT
    )
  `).run();
};

const readCharacterName = (interaction: DiscordInteraction) => interaction.data?.components
  ?.flatMap((row) => row.components ?? [])
  .find((component) => component.custom_id === characterInputId)
  ?.value?.trim() ?? "";

const validateCharacterName = (value: string) => {
  if (value.length < 2 || value.length > 32) return "Use a character name between 2 and 32 characters.";
  if (/[@#<>`*_~|\\/\r\n\t\u0000-\u001f]/u.test(value)) {
    return "Use only the character name—no mentions, links, formatting, or extra notes.";
  }
  if (!/^[\p{L}\p{M}\d '\-]+$/u.test(value)) {
    return "That contains characters that are not valid for this request.";
  }
  return "";
};

const requestButtons = (requestId: string, disabled = false) => [{
  type: 1,
  components: [
    {
      type: 2,
      style: 3,
      label: "Approve",
      custom_id: `${approvePrefix}${requestId}`,
      disabled,
    },
    {
      type: 2,
      style: 4,
      label: "Reject",
      custom_id: `${rejectPrefix}${requestId}`,
      disabled,
    },
  ],
}];

const requestEmbed = (row: NameRequestRow, reviewerId?: string) => {
  const approved = row.status === "approved";
  const rejected = row.status === "rejected";
  const status = approved ? "Approved" : rejected ? "Rejected" : "Pending officer review";
  return {
    title: approved ? "Character name approved" : rejected ? "Character name rejected" : "Character name request",
    color: approved ? 0x57f287 : rejected ? 0xed4245 : 0xfee75c,
    fields: [
      {
        name: "Discord member",
        value: `<@${row.requester_id}>\n${escapeMarkdown(row.requester_label)}`,
        inline: true,
      },
      {
        name: "Requested nickname",
        value: `**${escapeMarkdown(row.requested_name)}**`,
        inline: true,
      },
      {
        name: "Status",
        value: reviewerId ? `${status} by <@${reviewerId}>` : status,
        inline: false,
      },
    ],
    footer: { text: `Might Chronicler · Request ${row.id}` },
    timestamp: row.requested_at,
  };
};

const submitNameRequest = async (interaction: DiscordInteraction, env: OnboardingEnv) => {
  const characterName = readCharacterName(interaction);
  const validationError = validateCharacterName(characterName);
  if (validationError) return ephemeral(`⚠️ ${validationError}`);

  const db = env.HISTORY_DB;
  const token = clean(env.DISCORD_BOT_TOKEN);
  const guildId = clean(env.DISCORD_GUILD_ID);
  const approvalChannelId = clean(env.DISCORD_ONBOARDING_APPROVAL_CHANNEL_ID) || defaultApprovalChannelId;
  const requester = interaction.member?.user ?? interaction.user;
  if (!db || !token || !guildId) {
    return ephemeral("⚠️ Officer review is not configured yet. No nickname change was made.");
  }
  if (!requester || (interaction.guild_id && interaction.guild_id !== guildId)) {
    return ephemeral("⚠️ This request is only available to members of the Might Discord server.");
  }

  let guildMember: DiscordGuildMember;
  try {
    guildMember = await discordRequest<DiscordGuildMember>(
      token,
      `/guilds/${guildId}/members/${requester.id}`,
    );
  } catch {
    return ephemeral("⚠️ I could not verify your Might server membership. No request was created.");
  }

  await ensureRequestTable(db);
  const requestId = crypto.randomUUID().replaceAll("-", "").slice(0, 20);
  const requestedAt = new Date().toISOString();
  const requesterLabel = guildMember.nick || guildMember.user.global_name || guildMember.user.username;
  const row: NameRequestRow = {
    id: requestId,
    guild_id: guildId,
    requester_id: requester.id,
    requester_label: requesterLabel,
    requested_name: characterName,
    status: "pending",
    requested_at: requestedAt,
    reviewed_by_id: null,
    reviewed_at: null,
  };

  await db.prepare(`
    INSERT INTO discord_onboarding_name_requests (
      id, guild_id, requester_id, requester_label, requested_name, status,
      review_channel_id, requested_at
    ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
  `).bind(
    requestId,
    guildId,
    requester.id,
    requesterLabel,
    characterName,
    approvalChannelId,
    requestedAt,
  ).run();

  try {
    const reviewMessage = await discordRequest<DiscordMessage>(token, `/channels/${approvalChannelId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        allowed_mentions: { parse: [] },
        embeds: [requestEmbed(row)],
        components: requestButtons(requestId),
      }),
    });
    await db.prepare(`
      UPDATE discord_onboarding_name_requests
      SET review_message_id = ?
      WHERE id = ?
    `).bind(reviewMessage.id, requestId).run();
  } catch (error) {
    await db.prepare("DELETE FROM discord_onboarding_name_requests WHERE id = ?").bind(requestId).run();
    const detail = error instanceof Error ? error.message : "Unknown Discord error";
    return ephemeral(`⚠️ I could not create the officer review request. No nickname change was made.\n\n${detail}`);
  }

  return ephemeral(
    `✅ **Request submitted:** ${characterName}\n\nAn officer must approve it before your Discord nickname changes.`,
  );
};

const reviewNameRequest = async (interaction: DiscordInteraction, env: OnboardingEnv, action: "approve" | "reject") => {
  const db = env.HISTORY_DB;
  const token = clean(env.DISCORD_BOT_TOKEN);
  const guildId = clean(env.DISCORD_GUILD_ID);
  const approvalChannelId = clean(env.DISCORD_ONBOARDING_APPROVAL_CHANNEL_ID) || defaultApprovalChannelId;
  const reviewer = interaction.member?.user ?? interaction.user;
  const customId = interaction.data?.custom_id ?? "";
  const requestId = customId.slice(action === "approve" ? approvePrefix.length : rejectPrefix.length);
  if (!db || !token || !guildId || !reviewer) return ephemeral("⚠️ Officer review is not configured.");
  if (interaction.guild_id !== guildId || interaction.channel_id !== approvalChannelId) {
    return ephemeral("⚠️ This request can only be reviewed in the configured officer channel.");
  }

  await ensureRequestTable(db);
  const row = await db.prepare(`
    SELECT id, guild_id, requester_id, requester_label, requested_name, status,
      requested_at, reviewed_by_id, reviewed_at
    FROM discord_onboarding_name_requests
    WHERE id = ?
  `).bind(requestId).first<NameRequestRow>();
  if (!row) return ephemeral("⚠️ This name request could not be found.");
  if (row.status !== "pending") {
    return ephemeral(`This request has already been ${row.status === "processing" ? "claimed by another officer" : row.status}.`);
  }

  const reviewedAt = new Date().toISOString();
  if (action === "reject") {
    const result = await db.prepare(`
      UPDATE discord_onboarding_name_requests
      SET status = 'rejected', reviewed_by_id = ?, reviewed_at = ?
      WHERE id = ? AND status = 'pending'
    `).bind(reviewer.id, reviewedAt, requestId).run();
    if ((result.meta?.changes ?? 0) !== 1) return ephemeral("Another officer already reviewed this request.");
    row.status = "rejected";
  } else {
    const claim = await db.prepare(`
      UPDATE discord_onboarding_name_requests
      SET status = 'processing', reviewed_by_id = ?, reviewed_at = ?
      WHERE id = ? AND status = 'pending'
    `).bind(reviewer.id, reviewedAt, requestId).run();
    if ((claim.meta?.changes ?? 0) !== 1) return ephemeral("Another officer already reviewed this request.");

    try {
      await discordRequest<void>(token, `/guilds/${guildId}/members/${row.requester_id}`, {
        method: "PATCH",
        body: JSON.stringify({ nick: row.requested_name }),
      });
      await db.prepare(`
        UPDATE discord_onboarding_name_requests
        SET status = 'approved'
        WHERE id = ? AND status = 'processing'
      `).bind(requestId).run();
      row.status = "approved";
    } catch (error) {
      await db.prepare(`
        UPDATE discord_onboarding_name_requests
        SET status = 'pending', reviewed_by_id = NULL, reviewed_at = NULL
        WHERE id = ? AND status = 'processing'
      `).bind(requestId).run();
      const detail = error instanceof Error ? error.message : "Unknown Discord error";
      return ephemeral(`⚠️ The nickname could not be changed. The request is still pending.\n\n${detail}`);
    }
  }

  row.reviewed_by_id = reviewer.id;
  row.reviewed_at = reviewedAt;
  return jsonResponse({
    type: 7,
    data: {
      allowed_mentions: { parse: [] },
      embeds: [requestEmbed(row, reviewer.id)],
      components: requestButtons(requestId, true),
    },
  });
};

export const onRequestPost = async ({ request, env }: PagesContext) => {
  const rawBody = await request.text();
  if (!(await verifyDiscordRequest(request, rawBody))) return new Response("Invalid request signature", { status: 401 });

  let interaction: DiscordInteraction;
  try {
    interaction = JSON.parse(rawBody) as DiscordInteraction;
  } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }

  if (interaction.type === 1) return jsonResponse({ type: 1 });

  if (interaction.type === 3 && interaction.data?.custom_id === previewButtonId) {
    return jsonResponse({
      type: 9,
      data: {
        custom_id: previewModalId,
        title: "Request your character name",
        components: [
          {
            type: 1,
            components: [
              {
                type: 4,
                custom_id: characterInputId,
                label: "Main character name",
                style: 1,
                min_length: 2,
                max_length: 32,
                placeholder: "Example: Bob Orino",
                required: true,
              },
            ],
          },
        ],
      },
    });
  }

  if (interaction.type === 5 && interaction.data?.custom_id === previewModalId) {
    return await submitNameRequest(interaction, env);
  }

  if (interaction.type === 3 && interaction.data?.custom_id?.startsWith(approvePrefix)) {
    return await reviewNameRequest(interaction, env, "approve");
  }

  if (interaction.type === 3 && interaction.data?.custom_id?.startsWith(rejectPrefix)) {
    return await reviewNameRequest(interaction, env, "reject");
  }

  return ephemeral("This onboarding control is no longer active.");
};

export const onRequestGet = () => jsonResponse({ ok: true, mode: "officer-review-preview" });
