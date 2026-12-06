import "dotenv/config";

interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
  bot?: boolean;
}

interface DiscordMember {
  user: DiscordUser;
  nick?: string | null;
}

interface DiscordChannel {
  id: string;
  name?: string;
  type: number;
}

interface DiscordMessage {
  id: string;
  channel_id: string;
}

const apiBase = "https://discord.com/api/v10";
const previewButtonId = "mf_onboarding_preview_name";
const requestedUsername = process.argv.find((argument) => argument.startsWith("--user="))?.slice(7).trim();

const clean = (value: unknown) => String(value ?? "").trim();
const normalize = (value: string) => value.toLocaleLowerCase("en-US").replace(/[^a-z0-9]/g, "");

const discordRequest = async <T>(route: string, init: RequestInit = {}) => {
  const token = clean(process.env.DISCORD_BOT_TOKEN);
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bot ${token}`);
  headers.set("Content-Type", "application/json");
  const response = await fetch(`${apiBase}${route}`, { ...init, headers });
  if (!response.ok) {
    throw new Error(`Discord API ${response.status} for ${route}: ${await response.text()}`);
  }
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
};

const fetchGuildMembers = async (guildId: string) => {
  const members: DiscordMember[] = [];
  let after = "0";
  while (true) {
    const page = await discordRequest<DiscordMember[]>(
      `/guilds/${guildId}/members?limit=1000&after=${encodeURIComponent(after)}`,
    );
    members.push(...page);
    if (page.length < 1000) return members;
    after = page.at(-1)?.user.id ?? "0";
  }
};

const main = async () => {
  const token = clean(process.env.DISCORD_BOT_TOKEN);
  const guildId = clean(process.env.DISCORD_GUILD_ID);
  if (!token || !guildId) throw new Error("DISCORD_BOT_TOKEN and DISCORD_GUILD_ID are required.");
  if (!requestedUsername) throw new Error("Pass one exact Discord username with --user=username.");

  const [members, channels] = await Promise.all([
    fetchGuildMembers(guildId),
    discordRequest<DiscordChannel[]>(`/guilds/${guildId}/channels`),
  ]);
  const matches = members.filter((member) =>
    normalize(member.user.username) === normalize(requestedUsername)
    || normalize(member.user.global_name ?? "") === normalize(requestedUsername));
  if (matches.length !== 1) {
    throw new Error(`Expected one Discord member matching ${requestedUsername}; found ${matches.length}.`);
  }

  const recipient = matches[0];
  const roleChannel = channels.find((channel) => channel.type === 0 && channel.name === "role_assignment");
  if (!roleChannel) throw new Error("Could not find the #role_assignment channel.");
  const dm = await discordRequest<DiscordChannel>("/users/@me/channels", {
    method: "POST",
    body: JSON.stringify({ recipient_id: recipient.user.id }),
  });
  const message = await discordRequest<DiscordMessage>(`/channels/${dm.id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      content: "",
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: "Welcome to Might!",
          color: 0x5b7cfa,
          description: "Before you jump in, please finish these two quick setup steps.",
          fields: [
            {
              name: "1 · Request your server nickname",
              value: "Your Discord server nickname should match your main in-game character name. Submit that character name below; an officer will review it before your nickname changes.",
            },
            {
              name: "2 · Choose your class role",
              value: "Open **#role_assignment** and select the class role that matches your main character.",
            },
            {
              name: "Keep it accurate",
              value: "Submit only your real in-game character name. Abusive, misleading, or inappropriate submissions may result in removal from the server.",
            },
          ],
          footer: { text: "Might Chronicler · Private onboarding preview" },
        },
      ],
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 1,
              label: "Submit character name",
              custom_id: previewButtonId,
            },
            {
              type: 2,
              style: 5,
              label: "Choose class role",
              url: `https://discord.com/channels/${guildId}/${roleChannel.id}`,
            },
          ],
        },
      ],
    }),
  });

  console.log(JSON.stringify({
    recipientId: recipient.user.id,
    recipientUsername: recipient.user.username,
    messageId: message.id,
    channelId: message.channel_id,
  }));
};

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
