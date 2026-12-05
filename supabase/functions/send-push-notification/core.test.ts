import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFcmV1Message,
  classifyFcmError,
  deduplicateDevicesByToken,
  isNotificationAllowedBySettings,
  isValidUuid,
  loadFirebaseCredentials,
  parsePushRequestPayload,
  resolveAndroidChannelId,
  resolveCorsOrigin,
  timingSafeEqualStrings,
} from "./core.ts";

const SAMPLE_UUID_1 = "11111111-1111-4111-8111-111111111111";
const SAMPLE_UUID_2 = "22222222-2222-4222-8222-222222222222";
const SAMPLE_UUID_3 = "33333333-3333-4333-8333-333333333333";

test("timingSafeEqualStrings validates exact match and rejects mismatches", () => {
  assert.equal(timingSafeEqualStrings("secret-abc-123456", "secret-abc-123456"), true);
  assert.equal(timingSafeEqualStrings("secret-abc-123456", "secret-abc-123457"), false);
  assert.equal(timingSafeEqualStrings("short", "longer-string"), false);
  assert.equal(timingSafeEqualStrings("", ""), false);
});

test("isValidUuid validates UUIDs and rejects malformed strings", () => {
  assert.equal(isValidUuid(SAMPLE_UUID_1), true);
  assert.equal(isValidUuid("not-a-uuid"), false);
  assert.equal(isValidUuid(""), false);
  assert.equal(isValidUuid(null), false);
});

test("parsePushRequestPayload parses Supabase Database Webhook INSERT payload", () => {
  const parsed = parsePushRequestPayload({
    type: "INSERT",
    table: "notifications",
    schema: "public",
    record: {
      id: SAMPLE_UUID_1,
      user_id: SAMPLE_UUID_2,
      sender_user_id: SAMPLE_UUID_3,
      title: "Gojo mentioned you",
      message: "@senpai check out this episode!",
      type: "mention",
      metadata: {
        screen: "community",
        anime_id: 21,
        comment_id: SAMPLE_UUID_3,
      },
      dedupe_key: "legacy:123",
    },
  });

  assert.ok(parsed);
  assert.equal(parsed.source, "webhook");
  assert.equal(parsed.notificationId, SAMPLE_UUID_1);
  assert.equal(parsed.userId, SAMPLE_UUID_2);
  assert.equal(parsed.senderUserId, SAMPLE_UUID_3);
  assert.equal(parsed.type, "mention");
  assert.equal(parsed.metadata.anime_id, 21);
});

test("parsePushRequestPayload ignores non-INSERT webhook events", () => {
  const parsed = parsePushRequestPayload({
    type: "UPDATE",
    table: "notifications",
    record: { id: SAMPLE_UUID_1, user_id: SAMPLE_UUID_2 },
  });
  assert.equal(parsed, null);
});

test("parsePushRequestPayload parses direct service_role payload", () => {
  const parsed = parsePushRequestPayload({
    notification_id: SAMPLE_UUID_1,
    recipient_user_id: SAMPLE_UUID_2,
    title: "Feed Chat Mention",
    message: "@user look at this edit",
    type: "mention",
    metadata: { screen: "feed", subtab: "chat", message_id: SAMPLE_UUID_3 },
  });
  assert.ok(parsed);
  assert.equal(parsed.source, "direct");
  assert.equal(parsed.userId, SAMPLE_UUID_2);
  assert.equal(parsed.metadata.screen, "feed");
});

test("isNotificationAllowedBySettings enforces master, messages, mentions, replies, updates, reminders", () => {
  assert.equal(isNotificationAllowedBySettings(null, "mention").allowed, true);
  assert.equal(
    isNotificationAllowedBySettings({ master_enabled: false }, "mention").allowed,
    false
  );
  assert.equal(
    isNotificationAllowedBySettings({ notifications_enabled: false }, "reply").allowed,
    false
  );
  assert.equal(
    isNotificationAllowedBySettings({ master_enabled: true, mentions_enabled: false }, "mention").allowed,
    false
  );
  assert.equal(
    isNotificationAllowedBySettings({ master_enabled: true, mentions_enabled: false }, "reply").allowed,
    true
  );
  assert.equal(
    isNotificationAllowedBySettings({ master_enabled: true, replies_enabled: false }, "thread_reply").allowed,
    false
  );
  assert.equal(
    isNotificationAllowedBySettings({ master_enabled: true, messages_enabled: false }, "mention").allowed,
    false
  );
  assert.equal(
    isNotificationAllowedBySettings({ master_enabled: true, reminders_enabled: false }, "reminder").allowed,
    false
  );
  assert.equal(
    isNotificationAllowedBySettings({ master_enabled: true, updates_enabled: false }, "update").allowed,
    false
  );
});

test("buildFcmV1Message preserves Anime Live Chat deep-link extras and HIGH priority", () => {
  const payload = buildFcmV1Message("fcm-token-xyz", {
    notificationId: SAMPLE_UUID_1,
    title: "Levi mentioned you",
    message: "@mikasa check out this scene",
    type: "mention",
    metadata: {
      screen: "community",
      anime_id: 16498,
      anime_title: "Attack on Titan",
      comment_id: SAMPLE_UUID_2,
      reply_id: SAMPLE_UUID_3,
      sender_name: "Levi",
    },
  }) as {
    message: {
      token: string;
      notification: { title: string; body: string };
      data: Record<string, string>;
      android: { priority: string; collapse_key: string; notification: { channel_id: string } };
    };
  };

  assert.equal(payload.message.token, "fcm-token-xyz");
  assert.equal(payload.message.android.priority, "HIGH");
  assert.equal(payload.message.android.notification.channel_id, "anime_community_alerts");
  assert.equal(payload.message.android.collapse_key, "au_anime_16498");
  assert.equal(payload.message.data.notification_id, SAMPLE_UUID_1);
  assert.equal(payload.message.data.anime_id, "16498");
  assert.equal(payload.message.data.comment_id, SAMPLE_UUID_2);
  assert.equal(payload.message.data.reply_id, SAMPLE_UUID_3);
  assert.equal(payload.message.data.screen, "community");
  assert.equal(payload.message.data.target_screen, "community");
});

test("buildFcmV1Message preserves Universal Feed Chat deep-link extras", () => {
  const payload = buildFcmV1Message("fcm-token-feed", {
    notificationId: SAMPLE_UUID_1,
    title: "Satoru replied to you in Feed Chat",
    message: "Best AMV transition!",
    type: "reply",
    metadata: {
      screen: "feed",
      subtab: "chat",
      message_id: SAMPLE_UUID_2,
      parent_message_id: SAMPLE_UUID_3,
    },
  }) as {
    message: {
      data: Record<string, string>;
      android: { collapse_key: string };
    };
  };

  assert.equal(payload.message.data.screen, "feed");
  assert.equal(payload.message.data.target_screen, "feed");
  assert.equal(payload.message.data.subtab, "chat");
  assert.equal(payload.message.data.message_id, SAMPLE_UUID_2);
  assert.equal(payload.message.data.parent_message_id, SAMPLE_UUID_3);
  assert.equal(payload.message.android.collapse_key, "au_feed_chat");
});

test("deduplicateDevicesByToken preserves multiple distinct devices and drops duplicate/blank tokens", () => {
  const deduped = deduplicateDevicesByToken([
    { device_id: "phone-1", platform: "android", push_provider: "fcm", push_token: "tok-a" },
    { device_id: "phone-1-dup", platform: "android", push_provider: "fcm", push_token: "tok-a" },
    { device_id: "tablet-2", platform: "android", push_provider: "fcm", push_token: "tok-b" },
    { device_id: "empty-3", platform: "android", push_provider: "fcm", push_token: "   " },
  ]);
  assert.equal(deduped.length, 2);
  assert.deepEqual(
    deduped.map((d) => d.device_id),
    ["phone-1", "tablet-2"]
  );
});

test("classifyFcmError flags UNREGISTERED/404 as invalidToken and 503/UNAVAILABLE as retryable", () => {
  const unregistered = classifyFcmError(
    404,
    JSON.stringify({
      error: {
        code: 404,
        status: "NOT_FOUND",
        message: "Requested entity was not found.",
        details: [{ errorCode: "UNREGISTERED" }],
      },
    })
  );
  assert.equal(unregistered.invalidToken, true);
  assert.equal(unregistered.retryable, false);
  assert.equal(unregistered.errorCode, "UNREGISTERED");

  const invalidTokenArg = classifyFcmError(
    400,
    JSON.stringify({
      error: {
        status: "INVALID_ARGUMENT",
        message: "The registration token is not a valid FCM registration token",
      },
    })
  );
  assert.equal(invalidTokenArg.invalidToken, true);

  const unavailable = classifyFcmError(
    503,
    JSON.stringify({
      error: {
        status: "UNAVAILABLE",
        message: "Backend temporarily unavailable",
      },
    })
  );
  assert.equal(unavailable.invalidToken, false);
  assert.equal(unavailable.retryable, true);
});

test("loadFirebaseCredentials supports FIREBASE_SERVICE_ACCOUNT_JSON and discrete FCM_* secrets", () => {
  const fromJson = loadFirebaseCredentials((k) =>
    k === "FIREBASE_SERVICE_ACCOUNT_JSON"
      ? JSON.stringify({
          project_id: "anime-proj",
          client_email: "fcm@anime-proj.iam.gserviceaccount.com",
          private_key: "-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----",
        })
      : undefined
  );
  assert.ok(fromJson);
  assert.equal(fromJson.projectId, "anime-proj");
  assert.equal(fromJson.privateKeyPem.includes("\nABC\n"), true);

  const fromDiscrete = loadFirebaseCredentials((k) => {
    const map: Record<string, string> = {
      FCM_PROJECT_ID: "proj-2",
      FCM_CLIENT_EMAIL: "bot@proj-2.iam.gserviceaccount.com",
      FCM_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nXYZ\\n-----END PRIVATE KEY-----",
    };
    return map[k];
  });
  assert.ok(fromDiscrete);
  assert.equal(fromDiscrete.projectId, "proj-2");

  const missing = loadFirebaseCredentials(() => undefined);
  assert.equal(missing, null);
});

test("resolveAndroidChannelId and resolveCorsOrigin behave safely", () => {
  assert.equal(resolveAndroidChannelId("mention"), "anime_community_alerts");
  assert.equal(resolveAndroidChannelId("reminder"), "anime_reminders");
  assert.equal(resolveAndroidChannelId("update"), "anime_updates");
  assert.equal(
    resolveCorsOrigin("https://animeuniverse.pages.dev", ""),
    "https://animeuniverse.pages.dev"
  );
  assert.equal(
    resolveCorsOrigin("https://evil.example.com", ""),
    "https://animeuniverse.pages.dev"
  );
});
