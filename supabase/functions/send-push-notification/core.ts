/**
 * Pure, runtime-agnostic core logic for Anime Universe's `send-push-notification`
 * Supabase Edge Function.
 *
 * Kept free of Deno-only globals so the exact same validation, auth comparison,
 * preference gating, FCM payload construction, and error classification rules
 * can be verified with automated unit tests.
 */

export interface NotificationSettingsRow {
  master_enabled?: boolean | null;
  notifications_enabled?: boolean | null;
  messages_enabled?: boolean | null;
  replies_enabled?: boolean | null;
  mentions_enabled?: boolean | null;
  updates_enabled?: boolean | null;
  reminders_enabled?: boolean | null;
}

export interface UserDeviceRow {
  id?: string;
  user_id?: string;
  device_id: string;
  platform: string;
  push_provider: string;
  push_token: string | null;
  permission_status?: string | null;
  is_active?: boolean | null;
}

export interface ParsedPushJob {
  source: "webhook" | "direct";
  notificationId: string | null;
  userId: string | null;
  senderUserId: string | null;
  title: string;
  message: string;
  type: string;
  metadata: Record<string, unknown>;
  dedupeKey: string | null;
  forceResend: boolean;
}

export interface FirebaseServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKeyPem: string;
}

export interface FcmErrorClassification {
  invalidToken: boolean;
  retryable: boolean;
  errorCode: string;
  errorMessage: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

/**
 * Constant-time string comparison to prevent timing side-channels when
 * verifying internal webhook secrets or service role bearer tokens.
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const bytesA = enc.encode(a);
  const bytesB = enc.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    const ba = i < bytesA.length ? bytesA[i] : 0;
    const bb = i < bytesB.length ? bytesB[i] : 0;
    diff |= ba ^ bb;
  }
  return diff === 0;
}

export function resolveCorsOrigin(
  requestOrigin: string | null,
  allowedOriginsEnv?: string | null
): string {
  const defaultAllowed = [
    "https://animeuniverse.pages.dev",
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "http://localhost:1420",
    "http://localhost:3000",
    "http://127.0.0.1:1420",
  ];
  const configured = (allowedOriginsEnv ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowList = configured.length > 0 ? configured : defaultAllowed;
  if (requestOrigin && allowList.includes(requestOrigin)) {
    return requestOrigin;
  }
  return allowList[0];
}

export function parsePushRequestPayload(rawBody: unknown): ParsedPushJob | null {
  if (!rawBody || typeof rawBody !== "object") return null;
  const obj = rawBody as Record<string, unknown>;

  // 1. Supabase Database Webhook / pg_net trigger payload
  if (
    obj.record &&
    typeof obj.record === "object" &&
    (!obj.table || obj.table === "notifications")
  ) {
    const eventType = String(obj.type ?? "INSERT").toUpperCase();
    if (eventType !== "INSERT") return null;
    const rec = obj.record as Record<string, unknown>;
    const meta =
      rec.metadata && typeof rec.metadata === "object" && !Array.isArray(rec.metadata)
        ? (rec.metadata as Record<string, unknown>)
        : {};
    return {
      source: "webhook",
      notificationId: isValidUuid(rec.id) ? rec.id.trim() : null,
      userId: isValidUuid(rec.user_id) ? rec.user_id.trim() : null,
      senderUserId: isValidUuid(rec.sender_user_id) ? rec.sender_user_id.trim() : null,
      title: String(rec.title ?? "").trim(),
      message: String(rec.message ?? "").trim(),
      type: String(rec.type ?? "message").trim().toLowerCase() || "message",
      metadata: meta,
      dedupeKey: typeof rec.dedupe_key === "string" ? rec.dedupe_key.trim() : null,
      forceResend: false,
    };
  }

  // 2. Direct invocation payload
  const meta =
    obj.metadata && typeof obj.metadata === "object" && !Array.isArray(obj.metadata)
      ? (obj.metadata as Record<string, unknown>)
      : {};
  const notificationId = isValidUuid(obj.notification_id)
    ? obj.notification_id.trim()
    : isValidUuid(obj.id)
      ? obj.id.trim()
      : null;
  const userId = isValidUuid(obj.user_id)
    ? obj.user_id.trim()
    : isValidUuid(obj.recipient_user_id)
      ? obj.recipient_user_id.trim()
      : null;

  if (!notificationId && !userId) return null;

  return {
    source: "direct",
    notificationId,
    userId,
    senderUserId: isValidUuid(obj.sender_user_id) ? obj.sender_user_id.trim() : null,
    title: String(obj.title ?? "").trim(),
    message: String(obj.message ?? "").trim(),
    type: String(obj.type ?? "message").trim().toLowerCase() || "message",
    metadata: meta,
    dedupeKey: typeof obj.dedupe_key === "string" ? obj.dedupe_key.trim() : null,
    forceResend: obj.force_resend === true,
  };
}

export function isNotificationAllowedBySettings(
  settings: NotificationSettingsRow | null | undefined,
  rawType: string
): { allowed: boolean; reason?: string } {
  if (!settings) return { allowed: true };

  if (settings.master_enabled === false || settings.notifications_enabled === false) {
    return { allowed: false, reason: "recipient_master_notifications_disabled" };
  }

  const type = String(rawType || "message").trim().toLowerCase();

  if (type === "reply" || type === "thread_reply") {
    if (settings.messages_enabled === false) {
      return { allowed: false, reason: "recipient_messages_disabled" };
    }
    if (settings.replies_enabled === false) {
      return { allowed: false, reason: "recipient_replies_disabled" };
    }
    return { allowed: true };
  }

  if (type === "mention" || type === "mention_comment" || type === "mention_reply") {
    if (settings.messages_enabled === false) {
      return { allowed: false, reason: "recipient_messages_disabled" };
    }
    if (settings.mentions_enabled === false) {
      return { allowed: false, reason: "recipient_mentions_disabled" };
    }
    return { allowed: true };
  }

  if (type === "message") {
    if (settings.messages_enabled === false) {
      return { allowed: false, reason: "recipient_messages_disabled" };
    }
    return { allowed: true };
  }

  if (type === "update" && settings.updates_enabled === false) {
    return { allowed: false, reason: "recipient_updates_disabled" };
  }

  if (type === "reminder" && settings.reminders_enabled === false) {
    return { allowed: false, reason: "recipient_reminders_disabled" };
  }

  return { allowed: true };
}

export function resolveAndroidChannelId(rawType: string): string {
  const type = String(rawType || "message").trim().toLowerCase();
  if (type === "reminder") return "anime_reminders";
  if (type === "update" || type === "system") return "anime_updates";
  return "anime_community_alerts";
}

function stringifyMetaField(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

/**
 * Builds the complete FCM HTTP v1 message payload preserving all deep-link
 * fields required to open the exact Anime Live Chat or Feed Chat message
 * from foreground, background, or cold-start taps.
 */
export function buildFcmV1Message(
  deviceToken: string,
  job: {
    notificationId: string;
    title: string;
    message: string;
    type: string;
    metadata: Record<string, unknown>;
  }
): Record<string, unknown> {
  const meta = job.metadata ?? {};
  const cleanTitle = (job.title || "Anime Universe").slice(0, 120);
  const cleanBody = (
    job.message || "You have a new notification in Anime Universe."
  ).slice(0, 260);
  const cleanType = (job.type || "message").toLowerCase();

  const animeId = stringifyMetaField(meta.anime_id ?? meta.animeId);
  const commentId = stringifyMetaField(meta.comment_id ?? meta.commentId);
  const threadId = stringifyMetaField(meta.thread_id ?? meta.threadId);
  const replyId = stringifyMetaField(meta.reply_id ?? meta.replyId);
  const messageId = stringifyMetaField(
    meta.message_id ?? meta.messageId ?? replyId ?? commentId
  );
  const parentMessageId = stringifyMetaField(
    meta.parent_message_id ?? meta.parentMessageId
  );
  const subtab = stringifyMetaField(meta.subtab);
  const rawScreen = stringifyMetaField(meta.screen ?? meta.target_screen);
  const screen =
    rawScreen || (animeId ? "community" : subtab === "chat" ? "feed" : "notifications");
  const targetScreen = stringifyMetaField(meta.target_screen) || screen;
  const senderName = stringifyMetaField(meta.sender_name ?? meta.senderName);
  const animeTitle = stringifyMetaField(meta.anime_title ?? meta.animeTitle);
  const topic = stringifyMetaField(meta.topic) || (screen === "feed" ? "feed_chat" : "community");
  const channelId = resolveAndroidChannelId(cleanType);

  const data: Record<string, string> = {
    notification_id: job.notificationId,
    type: cleanType,
    title: cleanTitle,
    message: cleanBody,
    screen,
    target_screen: targetScreen,
    topic,
  };

  if (subtab) data.subtab = subtab;
  if (animeId) data.anime_id = animeId;
  if (animeTitle) data.anime_title = animeTitle;
  if (commentId) data.comment_id = commentId;
  if (threadId) data.thread_id = threadId;
  if (replyId) data.reply_id = replyId;
  if (messageId) data.message_id = messageId;
  if (parentMessageId) data.parent_message_id = parentMessageId;
  if (senderName) data.sender_name = senderName;

  const collapseKey =
    screen === "feed"
      ? "au_feed_chat"
      : animeId
        ? `au_anime_${animeId}`
        : `au_${cleanType}`;

  return {
    message: {
      token: deviceToken,
      notification: {
        title: cleanTitle,
        body: cleanBody,
      },
      data,
      android: {
        priority: "HIGH",
        ttl: "86400s",
        collapse_key: collapseKey,
        notification: {
          channel_id: channelId,
          tag: `au_${job.notificationId}`,
          sound: "default",
          default_sound: true,
        },
      },
    },
  };
}

export function deduplicateDevicesByToken(devices: UserDeviceRow[]): UserDeviceRow[] {
  const prioritized = [...devices].sort((a, b) => {
    const aIsFcm = a.push_provider === "fcm" || a.platform === "android" ? 0 : 1;
    const bIsFcm = b.push_provider === "fcm" || b.platform === "android" ? 0 : 1;
    return aIsFcm - bIsFcm;
  });
  const seenTokens = new Set<string>();
  const out: UserDeviceRow[] = [];
  for (const device of prioritized) {
    const token = (device.push_token ?? "").trim();
    if (!token) continue;
    if (seenTokens.has(token)) continue;
    seenTokens.add(token);
    out.push({ ...device, push_token: token });
  }
  return out;
}

export function loadFirebaseCredentials(
  envLookup: (key: string) => string | undefined
): FirebaseServiceAccount | null {
  const rawJson = (envLookup("FIREBASE_SERVICE_ACCOUNT_JSON") ?? "").trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const projectId = String(parsed.project_id ?? "").trim();
      const clientEmail = String(parsed.client_email ?? "").trim();
      const privateKeyPem = String(parsed.private_key ?? "")
        .replace(/\\n/g, "\n")
        .trim();
      if (projectId && clientEmail && privateKeyPem) {
        return { projectId, clientEmail, privateKeyPem };
      }
    } catch {
      // Fall through to discrete env vars
    }
  }

  const projectId = (
    envLookup("FIREBASE_PROJECT_ID") ??
    envLookup("FCM_PROJECT_ID") ??
    "animeunivere-2e3bf"
  ).trim();
  const clientEmail = (
    envLookup("FIREBASE_CLIENT_EMAIL") ??
    envLookup("FCM_CLIENT_EMAIL") ??
    ""
  ).trim();
  const privateKeyPem = (
    envLookup("FIREBASE_PRIVATE_KEY") ??
    envLookup("FCM_PRIVATE_KEY") ??
    ""
  )
    .replace(/\\n/g, "\n")
    .trim();

  if (!projectId || !clientEmail || !privateKeyPem) {
    return null;
  }

  return { projectId, clientEmail, privateKeyPem };
}

export function classifyFcmError(
  httpStatus: number,
  rawBody: string
): FcmErrorClassification {
  let errorCode = `HTTP_${httpStatus}`;
  let errorMessage = rawBody.slice(0, 240);

  try {
    const parsed = JSON.parse(rawBody) as {
      error?: {
        status?: string;
        message?: string;
        details?: Array<{ errorCode?: string; "@type"?: string }>;
      };
    };
    const fcmDetailCode = parsed?.error?.details?.find(
      (d) => typeof d.errorCode === "string" && d.errorCode.length > 0
    )?.errorCode;
    errorCode = fcmDetailCode || parsed?.error?.status || errorCode;
    if (parsed?.error?.message) {
      errorMessage = parsed.error.message.slice(0, 240);
    }
  } catch {
    // Keep raw text fallback
  }

  const upperCode = errorCode.toUpperCase();
  const upperMsg = errorMessage.toUpperCase();

  const invalidToken =
    httpStatus === 404 ||
    httpStatus === 410 ||
    upperCode === "UNREGISTERED" ||
    upperCode === "SENDER_ID_MISMATCH" ||
    upperCode === "REGISTRATION_TOKEN_NOT_REGISTERED" ||
    (upperCode === "INVALID_ARGUMENT" &&
      (upperMsg.includes("REGISTRATION TOKEN") ||
        upperMsg.includes("INVALID TOKEN") ||
        upperMsg.includes("NOT A VALID FCM")));

  const retryable =
    !invalidToken &&
    (httpStatus === 429 ||
      httpStatus >= 500 ||
      upperCode === "UNAVAILABLE" ||
      upperCode === "INTERNAL" ||
      upperCode === "QUOTA_EXCEEDED");

  return {
    invalidToken,
    retryable,
    errorCode,
    errorMessage,
  };
}
