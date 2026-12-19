// ============================================================================
// YUKI DISCORD INTERACTIONS — HTTP Interactions Endpoint for Yuki's Bot
// Handles ONLY Yuki's reminder buttons ("Yes, watched" -> explicit confirm,
// "Confirm Ep X", "Cancel", "Not yet") with strict Ed25519 signature checks.
// Uses dedicated YUKI_DISCORD_PUBLIC_KEY (leaves independent server bot alone).
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";
import {
  REMINDER_COOLDOWN_MS,
  applySharedLibraryProgressUpdate,
  buildConfirmActionRows,
  buildReminderActionRows,
  formatYukiInteractionReply,
  isValidDiscordSnowflake,
  isValidUuid,
  verifyDiscordEd25519Signature,
} from "../_shared/yuki-discord-core.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const UPDATE_MESSAGE = 7; // Discord InteractionResponseType.UPDATE_MESSAGE
const CHANNEL_MESSAGE_EPHEMERAL = 4; // ResponseType 4 + flags 64

function ephemeralMsg(content: string) {
  return json({
    type: CHANNEL_MESSAGE_EPHEMERAL,
    data: { content, flags: 64, allowed_mentions: { parse: [] } },
  });
}

function updateMessage(content: string, components: unknown[] = []) {
  return json({
    type: UPDATE_MESSAGE,
    data: { content, components, allowed_mentions: { parse: [] } },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const publicKey = (Deno.env.get("YUKI_DISCORD_PUBLIC_KEY") ?? "").trim();
  if (!publicKey) {
    return json({ error: "YUKI_DISCORD_PUBLIC_KEY secret is not configured." }, 503);
  }

  const signature = req.headers.get("X-Signature-Ed25519") || "";
  const timestamp = req.headers.get("X-Signature-Timestamp") || "";
  const rawBody = await req.text();

  const validSig = await verifyDiscordEd25519Signature(publicKey, timestamp, rawBody, signature);
  if (!validSig) {
    return new Response("Invalid request signature", { status: 401 });
  }

  let interaction: Record<string, unknown>;
  try {
    interaction = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }

  // Type 1: Discord PING handshake
  if (interaction.type === 1) {
    return json({ type: 1 });
  }

  // Type 3: MESSAGE_COMPONENT (Button click)
  if (interaction.type !== 3) {
    return ephemeralMsg("I only handle reminder buttons here—chat with me anytime inside Anime Universe!");
  }

  const data = (interaction.data || {}) as { custom_id?: string };
  const customId = String(data.custom_id || "").trim();
  const actorObj =
    (interaction.user as { id?: string } | undefined) ||
    ((interaction.member as { user?: { id?: string } } | undefined)?.user ?? undefined);
  const clickingDiscordUserId = String(actorObj?.id || "").trim();

  if (!isValidDiscordSnowflake(clickingDiscordUserId)) {
    return ephemeralMsg("Could not verify your Discord account ID.");
  }

  const parts = customId.split(":");
  const actionKey = parts[0] || "";
  const reminderId = parts[1] || "";
  const epFromButton = parts[2] ? Math.floor(Number(parts[2])) : 0;

  if (!isValidUuid(reminderId)) {
    return ephemeralMsg("This reminder button is no longer valid.");
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const admin = createClient(supabaseUrl, serviceKey);

  // Verify the clicking Discord account owns a live link
  const { data: link } = await admin
    .from("yuki_discord_links")
    .select("user_id,discord_user_id")
    .eq("discord_user_id", clickingDiscordUserId)
    .maybeSingle();

  if (!link) {
    return ephemeralMsg("This Discord account isn't linked to an Anime Universe profile anymore.");
  }

  // Load the reminder strictly scoped to the verified owner
  const [{ data: reminder }, { data: mem }] = await Promise.all([
    admin
      .from("yuki_episode_reminders")
      .select("*")
      .eq("id", reminderId)
      .eq("user_id", link.user_id)
      .maybeSingle(),
    admin
      .from("yuki_user_memory")
      .select("user_settings")
      .eq("user_id", link.user_id)
      .maybeSingle(),
  ]);

  if (!reminder) {
    return ephemeralMsg("That reminder does not belong to your account or has been removed.");
  }

  const language = String(mem?.user_settings?.preferred_language || "en");
  const targetEp =
    epFromButton > 0 && epFromButton <= Number(reminder.missed_episodes_to)
      ? epFromButton
      : Number(reminder.missed_episodes_to);

  // ── Step 1: "Yes, watched" -> ALWAYS ask explicit confirmation first ──────
  if (actionKey === "yuki_rem_yes") {
    if (reminder.status === "completed") {
      return updateMessage(
        formatYukiInteractionReply({
          action: "already_updated",
          animeTitle: reminder.anime_title,
          targetEpisode: targetEp,
          currentProgress: targetEp,
          language,
        }),
        [],
      );
    }

    return updateMessage(
      formatYukiInteractionReply({
        action: "confirm_prompt",
        animeTitle: reminder.anime_title,
        targetEpisode: targetEp,
        language,
      }),
      buildConfirmActionRows(reminder.id, targetEp),
    );
  }

  // ── Step 1b: "Cancel" confirmation -> restore original prompt & buttons ────
  if (actionKey === "yuki_rem_cancel") {
    if (reminder.status === "completed" || reminder.status === "cancelled") {
      return updateMessage(
        formatYukiInteractionReply({
          action: "cancelled",
          animeTitle: reminder.anime_title,
          targetEpisode: targetEp,
          language,
        }),
        [],
      );
    }
    return updateMessage(
      formatYukiInteractionReply({
        action: "cancelled",
        animeTitle: reminder.anime_title,
        targetEpisode: targetEp,
        language,
      }),
      buildReminderActionRows(reminder.id, Number(reminder.missed_episodes_to)),
    );
  }

  // ── Step 2: Explicit "Confirm Ep X" -> update shared library securely ──────
  if (actionKey === "yuki_rem_confirm") {
    if (reminder.status === "completed") {
      return updateMessage(
        formatYukiInteractionReply({
          action: "already_updated",
          animeTitle: reminder.anime_title,
          targetEpisode: targetEp,
          currentProgress: targetEp,
          language,
        }),
        [],
      );
    }

    const updateRes = await applySharedLibraryProgressUpdate(
      admin,
      link.user_id,
      Number(reminder.anime_id),
      targetEp,
    );

    if (!updateRes.ok) {
      return ephemeralMsg(updateRes.error || "Could not update your library right now.");
    }

    const nowIso = new Date().toISOString();
    await admin
      .from("yuki_episode_reminders")
      .update({
        status: "completed",
        completed_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", reminder.id)
      .eq("user_id", link.user_id);

    if (updateRes.alreadyAtOrPast) {
      return updateMessage(
        formatYukiInteractionReply({
          action: "already_updated",
          animeTitle: reminder.anime_title,
          targetEpisode: targetEp,
          currentProgress: updateRes.episodeProgress,
          language,
        }),
        [],
      );
    }

    return updateMessage(
      formatYukiInteractionReply({
        action: "completed",
        animeTitle: reminder.anime_title,
        targetEpisode: Number(updateRes.episodeProgress ?? targetEp),
        autoCompleted: Boolean(updateRes.autoCompleted),
        language,
      }),
      [],
    );
  }

  // ── "Not yet" -> acknowledge & apply cooldown so Yuki never spams ──────────
  if (actionKey === "yuki_rem_no") {
    const nowIso = new Date().toISOString();
    const cooldownUntil = new Date(Date.now() + REMINDER_COOLDOWN_MS).toISOString();

    await admin
      .from("yuki_episode_reminders")
      .update({
        status: "acknowledged",
        acknowledged_at: nowIso,
        cooldown_until: cooldownUntil,
        updated_at: nowIso,
      })
      .eq("id", reminder.id)
      .eq("user_id", link.user_id);

    return updateMessage(
      formatYukiInteractionReply({
        action: "acknowledged",
        animeTitle: reminder.anime_title,
        targetEpisode: targetEp,
        language,
      }),
      [],
    );
  }

  return ephemeralMsg("Unknown button action.");
});
