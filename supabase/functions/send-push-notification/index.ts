import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";

// ============================================================================
// ANIME UNIVERSE — Self-Contained `send-push-notification` Edge Function
// Supports:
// - Supabase Database Webhook on `public.notifications` (INSERT)
// - Direct authenticated invocation
// - `FIREBASE_SERVICE_ACCOUNT_JSON` (full service account JSON) OR
//   `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY`
// - FCM HTTP v1 API with RS256 OAuth2 token caching, deep-link routing extras,
//   user preference checks, deduplication, and invalid token cleanup.
// ============================================================================

interface NotificationSettingsRow {
  master_enabled?: boolean | null;
  notifications_enabled?: boolean | null;
  messages_enabled?: boolean | null;
  replies_enabled?: boolean | null;
  mentions_enabled?: boolean | null;
  updates_enabled?: boolean | null;
  reminders_enabled?: boolean | null;
}

interface UserDeviceRow {
  id?: string;
  user_id?: string;
  device_id: string;
  platform: string;
  push_provider: string;
  push_token: string | null;
  permission_status?: string | null;
  is_active?: boolean | null;
}

interface ParsedPushJob {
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
  isLegacyTable?: boolean;
  legacyNotificationId?: string | null;
}

interface FirebaseServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKeyPem: string;
}

interface FcmErrorClassification {
  invalidToken: boolean;
  retryable: boolean;
  errorCode: string;
  errorMessage: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

function timingSafeEqualStrings(a: string, b: string): boolean {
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

function resolveCorsOrigin(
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

function parsePushRequestPayload(rawBody: unknown): ParsedPushJob | null {
  if (!rawBody || typeof rawBody !== "object") return null;
  const obj = rawBody as Record<string, unknown>;

  // 1. Supabase Database Webhook / pg_net trigger payload
  if (
    obj.record &&
    typeof obj.record === "object" &&
    (!obj.table || obj.table === "notifications" || obj.table === "user_notifications")
  ) {
    const eventType = String(obj.type ?? "INSERT").toUpperCase();
    if (eventType !== "INSERT") return null;
    const rec = obj.record as Record<string, unknown>;
    const isLegacyTable = obj.table === "user_notifications" || Boolean(rec.recipient_user_id && !rec.user_id);
    const meta =
      rec.metadata && typeof rec.metadata === "object" && !Array.isArray(rec.metadata)
        ? (rec.metadata as Record<string, unknown>)
        : isLegacyTable
          ? {
              screen: "community",
              target_screen: "community",
              anime_id: rec.anime_id ?? null,
              comment_id: rec.comment_id ?? null,
              thread_id: rec.thread_id ?? null,
              reply_id: rec.reply_id ?? null,
              message_id: rec.reply_id ?? rec.comment_id ?? null,
            }
          : {};
    const rawType = String(rec.type ?? rec.notification_type ?? "message").trim().toLowerCase();
    const mappedType =
      rawType === "thread_reply"
        ? "reply"
        : rawType === "mention_comment" || rawType === "mention_reply"
          ? "mention"
          : rawType || "message";
    const defaultTitle =
      mappedType === "reply"
        ? "Someone replied to you"
        : mappedType === "mention"
          ? "Someone mentioned you"
          : "Anime Universe";
    const legacyNotificationId =
      isLegacyTable && (typeof rec.id === "string" || typeof rec.id === "number")
        ? String(rec.id).trim() || null
        : null;
    return {
      source: "webhook",
      notificationId: !isLegacyTable && isValidUuid(rec.id) ? rec.id.trim() : null,
      userId: isValidUuid(rec.user_id)
        ? rec.user_id.trim()
        : isValidUuid(rec.recipient_user_id)
          ? rec.recipient_user_id.trim()
          : null,
      senderUserId: isValidUuid(rec.sender_user_id) ? rec.sender_user_id.trim() : null,
      title: String(rec.title ?? "").trim() || defaultTitle,
      message:
        String(rec.message ?? rec.preview_text ?? rec.message_preview ?? "").trim() ||
        "Open Anime Universe to view this conversation.",
      type: mappedType,
      metadata: meta,
      dedupeKey: typeof rec.dedupe_key === "string" ? rec.dedupe_key.trim() : null,
      forceResend: false,
      isLegacyTable,
      legacyNotificationId,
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

function isNotificationAllowedBySettings(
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

function resolveAndroidChannelId(rawType: string): string {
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

function buildFcmV1Message(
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

function deduplicateDevicesByToken(devices: UserDeviceRow[]): UserDeviceRow[] {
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

function loadFirebaseCredentials(
  envLookup: (key: string) => string | undefined
): FirebaseServiceAccount | null {
  const rawJson = (envLookup("FIREBASE_SERVICE_ACCOUNT_JSON") ?? "").trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const projectId = String(parsed.project_id ?? "animeunivere-2e3bf").trim();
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

function classifyFcmError(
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

// In-memory OAuth2 access token cache for Firebase HTTP v1
let cachedFcmAccessToken: { token: string; expiresAtMs: number; clientEmail: string } | null = null;

function buildHeaders(req: Request): Record<string, string> {
  const origin = resolveCorsOrigin(
    req.headers.get("Origin"),
    Deno.env.get("ALLOWED_ORIGINS")
  );
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-internal-webhook-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getFirebaseOAuth2AccessToken(
  creds: FirebaseServiceAccount
): Promise<string> {
  const nowMs = Date.now();
  if (
    cachedFcmAccessToken &&
    cachedFcmAccessToken.clientEmail === creds.clientEmail &&
    cachedFcmAccessToken.expiresAtMs - nowMs > 300_000
  ) {
    return cachedFcmAccessToken.token;
  }

  const nowSec = Math.floor(nowMs / 1000);
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimB64 = base64UrlEncode(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${headerB64}.${claimB64}`;

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(creds.privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  const tokenData = await tokenResp.json().catch(() => ({}));
  if (!tokenResp.ok || !tokenData.access_token) {
    throw new Error(
      `Firebase OAuth2 token exchange failed (${tokenResp.status}): ${
        tokenData.error_description || tokenData.error || "unknown_error"
      }`
    );
  }

  const expiresInSec = Number(tokenData.expires_in ?? 3600);
  cachedFcmAccessToken = {
    token: String(tokenData.access_token),
    expiresAtMs: nowMs + Math.max(600, expiresInSec) * 1000,
    clientEmail: creds.clientEmail,
  };
  return cachedFcmAccessToken.token;
}

interface DeviceDeliveryResult {
  device_id: string;
  platform: string;
  provider: string;
  delivered: boolean;
  invalidToken: boolean;
  httpStatus?: number;
  providerMessageId?: string;
  errorCode?: string;
  error?: string;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendFcmToDevice(
  creds: FirebaseServiceAccount,
  accessToken: string,
  device: UserDeviceRow,
  job: {
    notificationId: string;
    title: string;
    message: string;
    type: string;
    metadata: Record<string, unknown>;
  }
): Promise<DeviceDeliveryResult> {
  const token = (device.push_token ?? "").trim();
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
    creds.projectId
  )}/messages:send`;
  const payload = buildFcmV1Message(token, job);

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify(payload),
      });

      const rawText = await resp.text();
      if (resp.ok) {
        let messageName: string | undefined;
        try {
          const parsed = JSON.parse(rawText);
          if (typeof parsed?.name === "string") messageName = parsed.name;
        } catch {
          // Ignore parse failure on ok response
        }
        return {
          device_id: device.device_id,
          platform: device.platform,
          provider: "fcm",
          delivered: true,
          invalidToken: false,
          httpStatus: resp.status,
          providerMessageId: messageName,
        };
      }

      const classified = classifyFcmError(resp.status, rawText);
      if (classified.retryable && attempt < maxAttempts) {
        await sleep(attempt * 300);
        continue;
      }

      return {
        device_id: device.device_id,
        platform: device.platform,
        provider: "fcm",
        delivered: false,
        invalidToken: classified.invalidToken,
        httpStatus: resp.status,
        errorCode: classified.errorCode,
        error: classified.errorMessage,
      };
    } catch (err) {
      if (attempt < maxAttempts) {
        await sleep(attempt * 300);
        continue;
      }
      return {
        device_id: device.device_id,
        platform: device.platform,
        provider: "fcm",
        delivered: false,
        invalidToken: false,
        errorCode: "NETWORK_ERROR",
        error: err instanceof Error ? err.message : "FCM network error",
      };
    }
  }

  return {
    device_id: device.device_id,
    platform: device.platform,
    provider: "fcm",
    delivered: false,
    invalidToken: false,
    errorCode: "MAX_RETRIES_EXCEEDED",
    error: "FCM delivery exhausted retries",
  };
}

serve(async (req: Request) => {
  const headers = buildHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed. Use POST." }),
      { status: 405, headers }
    );
  }

  try {
    const supabaseUrl = (Deno.env.get("SUPABASE_URL") ?? "").trim();
    const supabaseAnonKey = (Deno.env.get("SUPABASE_ANON_KEY") ?? "").trim();
    const supabaseServiceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
    const internalWebhookSecret = (
      Deno.env.get("INTERNAL_PUSH_WEBHOOK_SECRET") ??
      Deno.env.get("PUSH_WEBHOOK_SECRET") ??
      ""
    ).trim();

    if (!supabaseUrl || !supabaseServiceKey) {
      return new Response(
        JSON.stringify({ error: "Server configuration missing Supabase credentials" }),
        { status: 500, headers }
      );
    }

    const reqWebhookSecret = (req.headers.get("x-internal-webhook-secret") ?? "").trim();
    const authHeader = (req.headers.get("Authorization") ?? "").trim();
    const bearerToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";

    const isInternalWebhook =
      internalWebhookSecret.length >= 16 &&
      timingSafeEqualStrings(reqWebhookSecret, internalWebhookSecret);
    const isServiceRole =
      supabaseServiceKey.length > 0 &&
      timingSafeEqualStrings(bearerToken, supabaseServiceKey);

    let callerUserId: string | null = null;
    if (!isInternalWebhook && !isServiceRole) {
      if (!bearerToken || !supabaseAnonKey) {
        return new Response(
          JSON.stringify({ error: "Unauthorized: server secret or valid session required" }),
          { status: 401, headers }
        );
      }
      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: `Bearer ${bearerToken}` } },
      });
      const {
        data: { user },
        error: userError,
      } = await userClient.auth.getUser();
      if (userError || !user) {
        return new Response(
          JSON.stringify({ error: "Unauthorized: invalid or expired session token" }),
          { status: 401, headers }
        );
      }
      callerUserId = user.id;
    }

    const rawBody = await req.json().catch(() => null);
    const parsedJob = parsePushRequestPayload(rawBody);
    if (!parsedJob) {
      return new Response(
        JSON.stringify({ error: "Invalid push notification payload" }),
        { status: 400, headers }
      );
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let notificationId = parsedJob.notificationId;
    let userId = parsedJob.userId;
    let senderUserId = parsedJob.senderUserId;
    let title = parsedJob.title;
    let message = parsedJob.message;
    let type = parsedJob.type;
    let metadata = parsedJob.metadata;

    // If invoked by a legacy `user_notifications` webhook, resolve its bridged
    // `public.notifications` row (`dedupe_key = 'legacy:<id>'`) so both paths
    // share the same atomic claim lock and Android notification tag.
    if (!notificationId && parsedJob.isLegacyTable && parsedJob.legacyNotificationId) {
      const { data: bridgedRow } = await adminClient
        .from("notifications")
        .select("id")
        .eq("dedupe_key", `legacy:${parsedJob.legacyNotificationId}`)
        .maybeSingle();

      if (bridgedRow?.id && isValidUuid(bridgedRow.id)) {
        notificationId = bridgedRow.id;
      }
    }

    if (notificationId) {
      const { data: claimedRows, error: claimErr } = await adminClient.rpc(
        "claim_notification_push_dispatch",
        {
          p_notification_id: notificationId,
          p_force: parsedJob.forceResend,
        }
      );

      if (!claimErr && Array.isArray(claimedRows) && claimedRows.length > 0) {
        const claimed = claimedRows[0];
        if (!claimed.claimed) {
          return new Response(
            JSON.stringify({
              success: true,
              deduplicated: true,
              notification_id: notificationId,
              push_delivery_status: claimed.push_delivery_status,
            }),
            { status: 200, headers }
          );
        }
        userId = claimed.user_id ?? userId;
        senderUserId = claimed.sender_user_id ?? senderUserId;
        title = claimed.title || title;
        message = claimed.message || message;
        type = String(claimed.type || type || "message").toLowerCase();
        if (claimed.metadata && typeof claimed.metadata === "object") {
          metadata = claimed.metadata;
        }
      } else {
        const { data: notifRow } = await adminClient
          .from("notifications")
          .select("id, user_id, sender_user_id, title, message, type, metadata, push_delivery_status")
          .eq("id", notificationId)
          .maybeSingle();

        if (notifRow) {
          if (
            !parsedJob.forceResend &&
            ["sent", "partial", "skipped", "no_devices"].includes(
              String(notifRow.push_delivery_status ?? "")
            )
          ) {
            return new Response(
              JSON.stringify({
                success: true,
                deduplicated: true,
                notification_id: notificationId,
                push_delivery_status: notifRow.push_delivery_status,
              }),
              { status: 200, headers }
            );
          }
          userId = notifRow.user_id ?? userId;
          senderUserId = notifRow.sender_user_id ?? senderUserId;
          title = notifRow.title || title;
          message = notifRow.message || message;
          type = String(notifRow.type || type || "message").toLowerCase();
          if (notifRow.metadata && typeof notifRow.metadata === "object") {
            metadata = notifRow.metadata;
          }
        }
      }
    }

    if (!userId) {
      return new Response(
        JSON.stringify({ error: "Unable to resolve recipient user_id" }),
        { status: 400, headers }
      );
    }

    if (!isInternalWebhook && !isServiceRole && callerUserId !== userId) {
      return new Response(
        JSON.stringify({ error: "Forbidden: cannot send push notifications to another user" }),
        { status: 403, headers }
      );
    }

    const updateNotificationStatus = async (status: string, lastError: string | null = null) => {
      if (!notificationId) return;
      await adminClient
        .from("notifications")
        .update({
          push_delivery_status: status,
          push_last_error: lastError ? lastError.slice(0, 300) : null,
          push_dispatched_at: new Date().toISOString(),
        })
        .eq("id", notificationId);
    };

    if (senderUserId && senderUserId === userId && type !== "system") {
      await updateNotificationStatus("skipped", "self_notification_ignored");
      return new Response(
        JSON.stringify({ success: true, skipped: true, reason: "self_notification_ignored" }),
        { status: 200, headers }
      );
    }

    const metaObj = (metadata && typeof metadata === "object" ? metadata : {}) as Record<string, unknown>;
    const metaKind = String(metaObj.kind ?? "").trim().toLowerCase();
    const cleanTitleLower = String(title || "").trim().toLowerCase();
    const cleanMsgLower = String(message || "").trim().toLowerCase();
    if (
      metaKind === "dm_message" ||
      metaKind === "dm_request" ||
      cleanTitleLower === "new encrypted message" ||
      cleanTitleLower === "encrypted message request" ||
      cleanMsgLower === "open anime universe to read."
    ) {
      await updateNotificationStatus("skipped", "dm_system_notification_suppressed");
      return new Response(
        JSON.stringify({ success: true, skipped: true, reason: "dm_system_notification_suppressed" }),
        { status: 200, headers }
      );
    }

    const { data: recipientSettings } = await adminClient
      .from("user_notification_settings")
      .select(
        "master_enabled, notifications_enabled, messages_enabled, replies_enabled, mentions_enabled, updates_enabled, reminders_enabled"
      )
      .eq("user_id", userId)
      .maybeSingle();

    const prefCheck = isNotificationAllowedBySettings(recipientSettings, type);
    if (!prefCheck.allowed) {
      await updateNotificationStatus("skipped", prefCheck.reason ?? "preferences_disabled");
      return new Response(
        JSON.stringify({
          success: true,
          skipped: true,
          reason: prefCheck.reason,
        }),
        { status: 200, headers }
      );
    }

    const { data: rawDevices, error: devicesErr } = await adminClient
      .from("user_devices")
      .select("id, user_id, device_id, platform, push_provider, push_token, permission_status, is_active")
      .eq("user_id", userId)
      .eq("is_active", true)
      .eq("permission_status", "granted")
      .not("push_token", "is", null);

    if (devicesErr) {
      await updateNotificationStatus("failed", `device_lookup_failed: ${devicesErr.message}`);
      return new Response(
        JSON.stringify({ error: "Failed to query registered devices" }),
        { status: 500, headers }
      );
    }

    const devices = deduplicateDevicesByToken((rawDevices ?? []) as UserDeviceRow[]);
    if (devices.length === 0) {
      await updateNotificationStatus("no_devices", "no_active_push_devices");
      return new Response(
        JSON.stringify({
          success: true,
          delivered_count: 0,
          failed_count: 0,
          invalidated_tokens: 0,
          reason: "no_active_push_devices",
        }),
        { status: 200, headers }
      );
    }

    const fcmDevices = devices.filter(
      (d) => d.push_provider === "fcm" || d.platform === "android"
    );

    const fcmCreds = loadFirebaseCredentials((key) => Deno.env.get(key));
    if (fcmDevices.length > 0 && !fcmCreds) {
      await updateNotificationStatus(
        "unconfigured",
        "Missing server-side Firebase FCM credentials (FIREBASE_SERVICE_ACCOUNT_JSON or FCM_PROJECT_ID/FCM_CLIENT_EMAIL/FCM_PRIVATE_KEY)"
      );
      return new Response(
        JSON.stringify({
          success: false,
          unconfigured: true,
          error:
            "Firebase Cloud Messaging credentials are not configured in Supabase Edge Function secrets.",
        }),
        { status: 503, headers }
      );
    }

    let fcmAccessToken = "";
    if (fcmDevices.length > 0 && fcmCreds) {
      try {
        fcmAccessToken = await getFirebaseOAuth2AccessToken(fcmCreds);
      } catch (oauthErr) {
        const msg = oauthErr instanceof Error ? oauthErr.message : "Firebase OAuth2 failure";
        await updateNotificationStatus("failed", msg);
        return new Response(
          JSON.stringify({ success: false, error: msg }),
          { status: 502, headers }
        );
      }
    }

    const effectiveNotifId =
      notificationId ??
      (parsedJob.legacyNotificationId
        ? `legacy_${parsedJob.legacyNotificationId}`
        : `push_${Date.now()}`);
    const deliveryResults: DeviceDeliveryResult[] = await Promise.all(
      fcmDevices.map((device) =>
        sendFcmToDevice(fcmCreds!, fcmAccessToken, device, {
          notificationId: effectiveNotifId,
          title: title || "Anime Universe",
          message: message || "You have a new notification in Anime Universe.",
          type,
          metadata,
        })
      )
    );

    const invalidDeviceIds: string[] = [];
    const auditLogs: Array<Record<string, unknown>> = [];

    for (const res of deliveryResults) {
      auditLogs.push({
        notification_id: notificationId,
        user_id: userId,
        device_id: res.device_id,
        push_provider: res.provider,
        status: res.delivered ? "sent" : res.invalidToken ? "invalid_token" : "failed",
        http_status: res.httpStatus ?? null,
        provider_message_id: res.providerMessageId ?? null,
        error_code: res.errorCode ?? null,
        error_message: res.error ? res.error.slice(0, 300) : null,
      });

      if (res.invalidToken) {
        invalidDeviceIds.push(res.device_id);
        await adminClient
          .from("user_devices")
          .update({
            is_active: false,
            push_token: null,
            last_push_attempt_at: new Date().toISOString(),
            last_push_error: (res.errorCode || "invalid_token").slice(0, 200),
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", userId)
          .eq("device_id", res.device_id);
      } else {
        await adminClient
          .from("user_devices")
          .update({
            last_push_attempt_at: new Date().toISOString(),
            last_push_error: res.delivered ? null : (res.errorCode || "delivery_failed").slice(0, 200),
          })
          .eq("user_id", userId)
          .eq("device_id", res.device_id);
      }
    }

    if (auditLogs.length > 0) {
      await adminClient.from("push_delivery_logs").insert(auditLogs).then(() => {}, () => {});
    }

    const deliveredCount = deliveryResults.filter((r) => r.delivered).length;
    const failedCount = deliveryResults.length - deliveredCount;
    const finalStatus =
      deliveredCount > 0 && failedCount === 0
        ? "sent"
        : deliveredCount > 0 && failedCount > 0
          ? "partial"
          : "failed";
    const firstError = deliveryResults.find((r) => !r.delivered)?.error ?? null;

    await updateNotificationStatus(finalStatus, firstError);

    return new Response(
      JSON.stringify({
        success: deliveredCount > 0 || deliveryResults.length === 0,
        notification_id: notificationId,
        status: finalStatus,
        delivered_count: deliveredCount,
        failed_count: failedCount,
        invalidated_tokens: invalidDeviceIds.length,
        results: deliveryResults.map((r) => ({
          device_id: r.device_id,
          platform: r.platform,
          provider: r.provider,
          delivered: r.delivered,
          invalid_token: r.invalidToken,
          error_code: r.errorCode ?? null,
        })),
      }),
      { status: 200, headers }
    );
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : "Unexpected error in send-push-notification";
    return new Response(JSON.stringify({ error: errMsg }), { status: 500, headers });
  }
});
