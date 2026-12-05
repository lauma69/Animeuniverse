import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";
import {
  buildFcmV1Message,
  classifyFcmError,
  deduplicateDevicesByToken,
  isNotificationAllowedBySettings,
  loadFirebaseCredentials,
  parsePushRequestPayload,
  resolveCorsOrigin,
  timingSafeEqualStrings,
  type FirebaseServiceAccount,
  type UserDeviceRow,
} from "./core.ts";

// In-memory OAuth2 access token cache for Firebase HTTP v1 (reused across warm isolates)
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

    // --- 1. Server-side authentication & authorization ---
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

    // --- 2. Parse webhook or direct payload ---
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

    // --- 3. Atomic claim & authoritative notification hydration ---
    let notificationId = parsedJob.notificationId;
    let userId = parsedJob.userId;
    let senderUserId = parsedJob.senderUserId;
    let title = parsedJob.title;
    let message = parsedJob.message;
    let type = parsedJob.type;
    let metadata = parsedJob.metadata;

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
        // Fallback if migration RPC is not yet applied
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

    // Regular authenticated users may ONLY dispatch test pushes to themselves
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

    // Never push self-authored chat mentions/replies (allow explicit system self-tests)
    if (senderUserId && senderUserId === userId && type !== "system") {
      await updateNotificationStatus("skipped", "self_notification_ignored");
      return new Response(
        JSON.stringify({ success: true, skipped: true, reason: "self_notification_ignored" }),
        { status: 200, headers }
      );
    }

    // --- 4. Enforce recipient notification preferences ---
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

    // --- 5. Fetch ALL active push-capable devices for this user (multi-device) ---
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

    const effectiveNotifId = notificationId ?? `push_${Date.now()}`;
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

    // --- 6. Deactivate expired/invalid tokens & persist delivery audit logs ---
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
