import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";

/**
 * ANIME UNIVERSE — Discord HTTP Interactions Endpoint (`discord-interactions`)
 *
 * Strictly implements ONLY the `/setup` slash command for Discord server owners:
 * - Verifies Discord Ed25519 signature (`X-Signature-Ed25519` + `X-Signature-Timestamp`).
 * - Verifies server ownership authoritatively via Discord Guild REST API (`GET /guilds/{guild_id}`)
 *   using the server-side `DISCORD_BOT_TOKEN`. Never trusts client claims.
 * - Provides inside `/setup`:
 *     1. Discord-native channel selector (`ComponentType = 8`, text/announcement channels)
 *     2. Discord-native role selector (`ComponentType = 6`)
 *     3. Save button (`ComponentType = 2`)
 * - When the owner runs `/setup` again, displays the currently configured channel and role
 *   and allows either or both to be changed.
 * - Validates required bot permissions on the selected channel before saving:
 *     VIEW_CHANNEL (1 << 10), SEND_MESSAGES (1 << 11), EMBED_LINKS (1 << 14),
 *     ATTACH_FILES (1 << 15), and MENTION_EVERYONE (1 << 17) when role is not mentionable.
 */

const DISCORD_API_BASE = "https://discord.com/api/v10";

// Discord Interaction Types
const INTERACTION_PING = 1;
const INTERACTION_APPLICATION_COMMAND = 2;
const INTERACTION_MESSAGE_COMPONENT = 3;

// Discord Interaction Response Types
const RESPONSE_PONG = 1;
const RESPONSE_CHANNEL_MESSAGE_WITH_SOURCE = 4;
const RESPONSE_UPDATE_MESSAGE = 7;

// Ephemeral Message Flag (1 << 6)
const EPHEMERAL_FLAG = 64;

// Discord Permission Bits (BigInt)
const PERM_ADMINISTRATOR = 1n << 3n;
const PERM_VIEW_CHANNEL = 1n << 10n;
const PERM_SEND_MESSAGES = 1n << 11n;
const PERM_EMBED_LINKS = 1n << 14n;
const PERM_ATTACH_FILES = 1n << 15n;
const PERM_MENTION_EVERYONE = 1n << 17n;

function hexToUint8Array(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0) return new Uint8Array(0);
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    bytes[i / 2] = parseInt(clean.substring(i, i + 2), 16);
  }
  return bytes;
}

async function verifyDiscordSignature(
  publicKeyHex: string,
  signatureHex: string,
  timestamp: string,
  rawBody: string
): Promise<boolean> {
  try {
    const pubKeyBytes = hexToUint8Array(publicKeyHex);
    const sigBytes = hexToUint8Array(signatureHex);
    if (pubKeyBytes.length !== 32 || sigBytes.length !== 64) return false;
    const key = await crypto.subtle.importKey(
      "raw",
      pubKeyBytes,
      "Ed25519",
      false,
      ["verify"]
    );
    const messageBytes = new TextEncoder().encode(timestamp + rawBody);
    return await crypto.subtle.verify("Ed25519", key, sigBytes, messageBytes);
  } catch (_) {
    return false;
  }
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function ephemeralMessage(content: string): Response {
  return jsonResponse({
    type: RESPONSE_CHANNEL_MESSAGE_WITH_SOURCE,
    data: {
      content,
      flags: EPHEMERAL_FLAG,
      allowed_mentions: { parse: [] },
    },
  });
}

async function discordApiGet(path: string, botToken: string): Promise<{ ok: boolean; status: number; data: any }> {
  const resp = await fetch(`${DISCORD_API_BASE}${path}`, {
    method: "GET",
    headers: {
      Authorization: `Bot ${botToken}`,
      "Content-Type": "application/json",
    },
  });
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}

function hasSignedAdminPermission(signedPermissions?: string): boolean {
  if (!signedPermissions) return false;
  try {
    return (BigInt(signedPermissions) & PERM_ADMINISTRATOR) === PERM_ADMINISTRATOR;
  } catch (_) {
    return false;
  }
}

/**
 * Verifies whether `discordUserId` is the Discord server owner OR a server administrator.
 * Uses Discord's Ed25519-signed `interaction.member.permissions` (which Discord always sets
 * with ADMINISTRATOR for both server owners and server admins) for instant responses, and
 * falls back to Discord's live Guild & Member APIs if needed.
 */
async function verifyGuildOwnerOrAdmin(
  guildId: string,
  discordUserId: string,
  botToken: string,
  signedInteractionPermissions?: string,
  needGuildObject = false
): Promise<{ isAuthorized: boolean; isOwner: boolean; isAdmin: boolean; guildOwnerId: string; guild: any; error?: string }> {
  const signedAdmin = hasSignedAdminPermission(signedInteractionPermissions);

  if (signedAdmin && !needGuildObject) {
    return {
      isAuthorized: true,
      isOwner: false,
      isAdmin: true,
      guildOwnerId: discordUserId,
      guild: null,
    };
  }

  const guildRes = await discordApiGet(`/guilds/${guildId}`, botToken);
  if (!guildRes.ok || !guildRes.data?.id) {
    if (signedAdmin && !needGuildObject) {
      return {
        isAuthorized: true,
        isOwner: false,
        isAdmin: true,
        guildOwnerId: discordUserId,
        guild: null,
      };
    }
    return {
      isAuthorized: false,
      isOwner: false,
      isAdmin: false,
      guildOwnerId: "",
      guild: null,
      error: "Unable to access this Discord server via Discord API. Ensure the bot is invited to this server and DISCORD_BOT_TOKEN is valid.",
    };
  }

  const guild = guildRes.data;
  const actualOwnerId = String(guild.owner_id || "");
  const isOwner = Boolean(actualOwnerId && actualOwnerId === discordUserId);
  if (isOwner || signedAdmin) {
    return {
      isAuthorized: true,
      isOwner,
      isAdmin: true,
      guildOwnerId: actualOwnerId || discordUserId,
      guild,
    };
  }

  let isAdmin = false;
  const memberRes = await discordApiGet(`/guilds/${guildId}/members/${discordUserId}`, botToken);
  if (memberRes.ok && memberRes.data) {
    const memberRoleIds = new Set<string>([
      guildId,
      ...(Array.isArray(memberRes.data.roles) ? memberRes.data.roles.map((r: any) => String(r)) : []),
    ]);
    const guildRoles: any[] = Array.isArray(guild.roles) ? guild.roles : [];
    let memberPerms = 0n;
    for (const role of guildRoles) {
      if (memberRoleIds.has(String(role.id))) {
        memberPerms |= BigInt(role.permissions || "0");
      }
    }
    isAdmin = (memberPerms & PERM_ADMINISTRATOR) === PERM_ADMINISTRATOR;
  }

  return {
    isAuthorized: isOwner || isAdmin,
    isOwner,
    isAdmin,
    guildOwnerId: actualOwnerId || discordUserId,
    guild,
  };
}

/**
 * Computes effective permissions for the bot in the target guild channel
 * and validates all required permissions before saving.
 */
async function validateBotChannelAndRolePermissions(
  guild: any,
  channelId: string,
  roleId: string,
  botToken: string,
  applicationId: string
): Promise<{ valid: boolean; missing: string[]; error?: string }> {
  const guildId = String(guild.id);
  const meRes = await discordApiGet(`/users/@me`, botToken);
  const resolvedBotId = String(meRes.data?.id || applicationId || "").trim();
  const [channelRes, botMemberRes] = await Promise.all([
    discordApiGet(`/channels/${channelId}`, botToken),
    discordApiGet(`/guilds/${guildId}/members/${resolvedBotId}`, botToken),
  ]);

  if (!channelRes.ok || !channelRes.data?.id) {
    return {
      valid: false,
      missing: ["View Channel"],
      error: "The bot cannot access the selected channel. Grant the bot View Channel permission first.",
    };
  }

  const channel = channelRes.data;
  if (String(channel.guild_id || "") !== guildId) {
    return {
      valid: false,
      missing: [],
      error: "The selected channel does not belong to this Discord server.",
    };
  }

  if (!botMemberRes.ok || !botMemberRes.data?.user?.id) {
    return {
      valid: false,
      missing: [],
      error: "Unable to inspect bot member permissions in this server.",
    };
  }

  const botUserId = String(botMemberRes.data.user.id);
  const botRoleIds = new Set<string>([guildId, ...(botMemberRes.data.roles || []).map((r: any) => String(r))]);
  const guildRoles: any[] = Array.isArray(guild.roles) ? guild.roles : [];

  // Base guild permissions
  let permissions = 0n;
  for (const role of guildRoles) {
    if (botRoleIds.has(String(role.id))) {
      permissions |= BigInt(role.permissions || "0");
    }
  }

  if ((permissions & PERM_ADMINISTRATOR) !== PERM_ADMINISTRATOR) {
    const overwrites: any[] = Array.isArray(channel.permission_overwrites) ? channel.permission_overwrites : [];

    // 1. @everyone overwrite
    const everyoneOw = overwrites.find((o) => String(o.id) === guildId);
    if (everyoneOw) {
      permissions &= ~BigInt(everyoneOw.deny || "0");
      permissions |= BigInt(everyoneOw.allow || "0");
    }

    // 2. Role overwrites
    let roleAllow = 0n;
    let roleDeny = 0n;
    for (const ow of overwrites) {
      if (Number(ow.type) === 0 && String(ow.id) !== guildId && botRoleIds.has(String(ow.id))) {
        roleAllow |= BigInt(ow.allow || "0");
        roleDeny |= BigInt(ow.deny || "0");
      }
    }
    permissions &= ~roleDeny;
    permissions |= roleAllow;

    // 3. Member-specific overwrite
    const memberOw = overwrites.find((o) => Number(o.type) === 1 && String(o.id) === botUserId);
    if (memberOw) {
      permissions &= ~BigInt(memberOw.deny || "0");
      permissions |= BigInt(memberOw.allow || "0");
    }
  }

  const targetRole = guildRoles.find((r) => String(r.id) === roleId);
  if (!targetRole) {
    return {
      valid: false,
      missing: [],
      error: "The selected notification role could not be found in this server.",
    };
  }

  if (String(targetRole.id) === guildId) {
    return {
      valid: false,
      missing: [],
      error: "Please select a dedicated notification role instead of @everyone.",
    };
  }

  const isAdmin = (permissions & PERM_ADMINISTRATOR) === PERM_ADMINISTRATOR;
  const missing: string[] = [];

  if (!isAdmin) {
    if ((permissions & PERM_VIEW_CHANNEL) !== PERM_VIEW_CHANNEL) missing.push("View Channel");
    if ((permissions & PERM_SEND_MESSAGES) !== PERM_SEND_MESSAGES) missing.push("Send Messages");
    if ((permissions & PERM_ATTACH_FILES) !== PERM_ATTACH_FILES) missing.push("Attach Files");
    if ((permissions & PERM_EMBED_LINKS) !== PERM_EMBED_LINKS) missing.push("Embed Links");
    if (!targetRole.mentionable && (permissions & PERM_MENTION_EVERYONE) !== PERM_MENTION_EVERYONE) {
      missing.push("Mention @everyone, @here, and All Roles (or enable 'Allow anyone to @mention this role' on the role)");
    }
  }

  return {
    valid: missing.length === 0,
    missing,
  };
}

function buildSetupPanelPayload(
  existingConfig: {
    channel_id?: string | null;
    role_id?: string | null;
    draft_channel_id?: string | null;
    draft_role_id?: string | null;
  } | null,
  statusBanner?: string
) {
  const configuredChannelId = existingConfig?.channel_id || null;
  const configuredRoleId = existingConfig?.role_id || null;
  const activeChannelId = existingConfig?.draft_channel_id || configuredChannelId;
  const activeRoleId = existingConfig?.draft_role_id || configuredRoleId;

  const currentStatusLines = [
    "**Anime Universe — Discord Recommendation Setup**",
    configuredChannelId && configuredRoleId
      ? `Currently Saved: Channel <#${configuredChannelId}> • Notification Role <@&${configuredRoleId}>`
      : "Currently Saved: *Not configured yet*",
  ];

  if (activeChannelId || activeRoleId) {
    currentStatusLines.push(
      `Selected Draft: Channel ${activeChannelId ? `<#${activeChannelId}>` : "*None*"} • Role ${
        activeRoleId ? `<@&${activeRoleId}>` : "*None*"
      }`
    );
  }
  if (statusBanner) {
    currentStatusLines.push("", statusBanner);
  }

  const channelSelect: Record<string, unknown> = {
    type: 8, // CHANNEL_SELECT
    custom_id: "au_setup_select_channel",
    placeholder: "Select recommendation channel...",
    channel_types: [0, 5], // GUILD_TEXT (0), GUILD_ANNOUNCEMENT (5)
    min_values: 1,
    max_values: 1,
  };
  if (activeChannelId) {
    channelSelect.default_values = [{ id: activeChannelId, type: "channel" }];
  }

  const roleSelect: Record<string, unknown> = {
    type: 6, // ROLE_SELECT
    custom_id: "au_setup_select_role",
    placeholder: "Select notification role...",
    min_values: 1,
    max_values: 1,
  };
  if (activeRoleId) {
    roleSelect.default_values = [{ id: activeRoleId, type: "role" }];
  }

  return {
    content: currentStatusLines.join("\n"),
    flags: EPHEMERAL_FLAG,
    allowed_mentions: { parse: [] },
    components: [
      {
        type: 1,
        components: [channelSelect],
      },
      {
        type: 1,
        components: [roleSelect],
      },
      {
        type: 1,
        components: [
          {
            type: 2, // BUTTON
            style: 3, // SUCCESS (Green)
            label: "Save",
            custom_id: "au_setup_save_btn",
          },
        ],
      },
    ],
  };
}

serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const publicKey = (Deno.env.get("DISCORD_PUBLIC_KEY") || "").trim();
  const botToken = (Deno.env.get("DISCORD_BOT_TOKEN") || "").trim().replace(/^Bot\s+/i, "");
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const supabaseServiceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();

  if (!publicKey || !botToken || !supabaseUrl || !supabaseServiceKey) {
    return new Response("Server configuration incomplete", { status: 500 });
  }

  const signature = req.headers.get("X-Signature-Ed25519") || "";
  const timestamp = req.headers.get("X-Signature-Timestamp") || "";
  const rawBody = await req.text();

  const isVerified = await verifyDiscordSignature(publicKey, signature, timestamp, rawBody);
  if (!isVerified) {
    return new Response("Invalid request signature", { status: 401 });
  }

  let interaction: any;
  try {
    interaction = JSON.parse(rawBody);
  } catch (_) {
    return new Response("Bad JSON", { status: 400 });
  }

  // 1. Handle Discord PING
  if (interaction.type === INTERACTION_PING) {
    return jsonResponse({ type: RESPONSE_PONG });
  }

  const guildId = String(interaction.guild_id || "").trim();
  const discordUserId = String(interaction.member?.user?.id || interaction.user?.id || "").trim();
  const applicationId = String(interaction.application_id || Deno.env.get("DISCORD_APPLICATION_ID") || "").trim();

  if (!guildId || !discordUserId) {
    return ephemeralMessage("This command can only be used inside a Discord server.");
  }

  const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 2. Handle Slash Command: strictly ONLY `/setup`
  if (interaction.type === INTERACTION_APPLICATION_COMMAND) {
    const commandName = String(interaction.data?.name || "").trim().toLowerCase();
    if (commandName !== "setup") {
      return ephemeralMessage("Only the `/setup` command is supported.");
    }

    const authCheck = await verifyGuildOwnerOrAdmin(
      guildId,
      discordUserId,
      botToken,
      interaction.member?.permissions
    );
    if (authCheck.error) {
      return ephemeralMessage(`⚠️ ${authCheck.error}`);
    }
    if (!authCheck.isAuthorized) {
      return ephemeralMessage("🔒 Access Denied: Only the Discord server owner or a server administrator can run `/setup`.");
    }

    const { data: existing } = await supabaseAdmin
      .from("discord_server_configs")
      .select("*")
      .eq("guild_id", guildId)
      .maybeSingle();

    const resetDraftRow = {
      guild_id: guildId,
      owner_discord_user_id: authCheck.guildOwnerId || discordUserId,
      channel_id: existing?.channel_id || null,
      role_id: existing?.role_id || null,
      draft_channel_id: existing?.channel_id || null,
      draft_role_id: existing?.role_id || null,
      updated_at: new Date().toISOString(),
    };
    await supabaseAdmin.from("discord_server_configs").upsert(resetDraftRow, { onConflict: "guild_id" });

    return jsonResponse({
      type: RESPONSE_CHANNEL_MESSAGE_WITH_SOURCE,
      data: buildSetupPanelPayload(resetDraftRow),
    });
  }

  // 3. Handle Component Interactions inside `/setup` (Channel Select, Role Select, Save Button)
  if (interaction.type === INTERACTION_MESSAGE_COMPONENT) {
    const customId = String(interaction.data?.custom_id || "").trim();
    if (
      customId !== "au_setup_select_channel" &&
      customId !== "au_setup_select_role" &&
      customId !== "au_setup_save_btn"
    ) {
      return ephemeralMessage("Unknown interaction component.");
    }

    const authCheck = await verifyGuildOwnerOrAdmin(
      guildId,
      discordUserId,
      botToken,
      interaction.member?.permissions,
      customId === "au_setup_save_btn"
    );
    if (authCheck.error) {
      return ephemeralMessage(`⚠️ ${authCheck.error}`);
    }
    if (!authCheck.isAuthorized) {
      return ephemeralMessage("🔒 Access Denied: Only the Discord server owner or a server administrator can modify `/setup` settings.");
    }

    const { data: existing } = await supabaseAdmin
      .from("discord_server_configs")
      .select("*")
      .eq("guild_id", guildId)
      .maybeSingle();

    const selectedValue = Array.isArray(interaction.data?.values) ? String(interaction.data.values[0] || "") : "";

    if (customId === "au_setup_select_channel") {
      const updated = {
        guild_id: guildId,
        owner_discord_user_id: authCheck.guildOwnerId || discordUserId,
        channel_id: existing?.channel_id || null,
        role_id: existing?.role_id || null,
        draft_channel_id: selectedValue || existing?.draft_channel_id || existing?.channel_id || null,
        draft_role_id: existing?.draft_role_id || existing?.role_id || null,
        updated_at: new Date().toISOString(),
      };
      await supabaseAdmin.from("discord_server_configs").upsert(updated, { onConflict: "guild_id" });
      return jsonResponse({
        type: RESPONSE_UPDATE_MESSAGE,
        data: buildSetupPanelPayload(updated, "Channel selected. Choose a notification role and click **Save**."),
      });
    }

    if (customId === "au_setup_select_role") {
      const updated = {
        guild_id: guildId,
        owner_discord_user_id: authCheck.guildOwnerId || discordUserId,
        channel_id: existing?.channel_id || null,
        role_id: existing?.role_id || null,
        draft_channel_id: existing?.draft_channel_id || existing?.channel_id || null,
        draft_role_id: selectedValue || existing?.draft_role_id || existing?.role_id || null,
        updated_at: new Date().toISOString(),
      };
      await supabaseAdmin.from("discord_server_configs").upsert(updated, { onConflict: "guild_id" });
      return jsonResponse({
        type: RESPONSE_UPDATE_MESSAGE,
        data: buildSetupPanelPayload(updated, "Notification role selected. Click **Save** to validate and store."),
      });
    }

    if (customId === "au_setup_save_btn") {
      const targetChannelId = existing?.draft_channel_id || existing?.channel_id || "";
      const targetRoleId = existing?.draft_role_id || existing?.role_id || "";

      if (!targetChannelId || !targetRoleId) {
        return jsonResponse({
          type: RESPONSE_UPDATE_MESSAGE,
          data: buildSetupPanelPayload(
            existing,
            "⚠️ Please select both a **recommendation channel** and a **notification role** before saving."
          ),
        });
      }

      const permCheck = await validateBotChannelAndRolePermissions(
        authCheck.guild,
        targetChannelId,
        targetRoleId,
        botToken,
        applicationId
      );

      if (permCheck.error) {
        return jsonResponse({
          type: RESPONSE_UPDATE_MESSAGE,
          data: buildSetupPanelPayload(existing, `❌ ${permCheck.error}`),
        });
      }

      if (!permCheck.valid) {
        return jsonResponse({
          type: RESPONSE_UPDATE_MESSAGE,
          data: buildSetupPanelPayload(
            existing,
            `❌ Missing required bot permissions in <#${targetChannelId}>: **${permCheck.missing.join(", ")}**.\nPlease grant these permissions and click **Save** again.`
          ),
        });
      }

      const savedRow = {
        guild_id: guildId,
        owner_discord_user_id: authCheck.guildOwnerId || discordUserId,
        channel_id: targetChannelId,
        role_id: targetRoleId,
        draft_channel_id: targetChannelId,
        draft_role_id: targetRoleId,
        updated_at: new Date().toISOString(),
      };

      const { error: saveErr } = await supabaseAdmin
        .from("discord_server_configs")
        .upsert(savedRow, { onConflict: "guild_id" });

      if (saveErr) {
        return jsonResponse({
          type: RESPONSE_UPDATE_MESSAGE,
          data: buildSetupPanelPayload(existing, "❌ Failed to save configuration. Please try again."),
        });
      }

      return jsonResponse({
        type: RESPONSE_UPDATE_MESSAGE,
        data: buildSetupPanelPayload(
          savedRow,
          `✅ Saved! Recommendations will post in <#${targetChannelId}> and mention <@&${targetRoleId}>.`
        ),
      });
    }
  }

  return ephemeralMessage("Unsupported interaction type.");
});
