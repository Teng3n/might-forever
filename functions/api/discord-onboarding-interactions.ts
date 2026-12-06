interface PagesContext {
  request: Request;
}

interface DiscordInteraction {
  type: number;
  data?: {
    custom_id?: string;
    components?: Array<{
      components?: Array<{ custom_id?: string; value?: string }>;
    }>;
  };
}

const discordApplicationPublicKey = "6100571d5edaae1d41d7589cf476a29bbd13b8da871339889706a437cd835672";
const previewButtonId = "mf_onboarding_preview_name";
const previewModalId = "mf_onboarding_preview_submit";
const characterInputId = "mf_character_name";

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8" },
});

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
    return "That contains characters that are not valid for this preview.";
  }
  return "";
};

export const onRequestPost = async ({ request }: PagesContext) => {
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
    const characterName = readCharacterName(interaction);
    const validationError = validateCharacterName(characterName);
    return jsonResponse({
      type: 4,
      data: {
        flags: 64,
        content: validationError
          ? `⚠️ ${validationError}`
          : `✅ **Preview received:** ${characterName}\n\nIn the live version, this request will go to the officer review channel. Your Discord nickname will not change until an officer approves it.`,
        allowed_mentions: { parse: [] },
      },
    });
  }

  return jsonResponse({
    type: 4,
    data: {
      flags: 64,
      content: "This onboarding preview control is no longer active.",
      allowed_mentions: { parse: [] },
    },
  });
};

export const onRequestGet = () => jsonResponse({ ok: true, mode: "preview" });
