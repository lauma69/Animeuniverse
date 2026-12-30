// Supabase Edge Function: manage-pfp
// Handles secure Custom Profile Picture (PFP) lifecycle using the single
// `profile-pictures` bucket and `public.user_pfps` table (max 3 per user).
//
// Deploy with: supabase functions deploy manage-pfp
// Required environment variables (injected automatically by Supabase):
//   SUPABASE_URL
//   SUPABASE_ANON_KEY
//   SUPABASE_SERVICE_ROLE_KEY (Server-side only — NEVER expose in client code)

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.7";

const PFP_BUCKET = "profile-pictures";
const MAX_SAVED_PFPS = 3;
const MAX_WEBP_BYTES = 524288; // 512 KB hard server limit
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  let allowOrigin = "";
  if (origin) {
    try {
      const parsed = new URL(origin);
      const isAllowedScheme =
        parsed.protocol === "https:" ||
        (parsed.protocol === "http:" &&
          (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) ||
        parsed.protocol === "tauri:";
      if (isAllowedScheme) allowOrigin = origin;
    } catch {
      allowOrigin = "";
    }
  }
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (allowOrigin) headers["Access-Control-Allow-Origin"] = allowOrigin;
  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function isValidUserPfpPath(userId: string, storagePath: string): boolean {
  if (!UUID_RE.test(userId)) return false;
  const escapedUid = userId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${escapedUid}/pfp_[A-Za-z0-9_-]{8,64}\\.webp$`);
  return re.test(storagePath);
}

function isValidWebpHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  // "RIFF" at 0..3 and "WEBP" at 8..11
  return (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

function isNotFoundError(err: unknown): boolean {
  const msg = String((err as { message?: string } | null)?.message ?? err ?? "").toLowerCase();
  return msg.includes("not found") || msg.includes("no such") || msg.includes("404");
}

function buildPublicUrl(supabaseUrl: string, storagePath: string): string {
  const base = supabaseUrl.replace(/\/+$/, "");
  return `${base}/storage/v1/object/public/${PFP_BUCKET}/${storagePath}`;
}

interface PfpRow {
  id: string;
  user_id: string;
  storage_path: string;
  is_current: boolean;
  created_at: string;
}

function decorateRows(supabaseUrl: string, rows: PfpRow[]) {
  return rows.map((r) => ({
    id: r.id,
    user_id: r.user_id,
    storage_path: r.storage_path,
    public_url: buildPublicUrl(supabaseUrl, r.storage_path),
    is_current: Boolean(r.is_current),
    created_at: r.created_at,
  }));
}

async function fetchUserPfps(adminClient: ReturnType<typeof createClient>, userId: string): Promise<PfpRow[]> {
  const { data, error } = await adminClient
    .from("user_pfps")
    .select("id, user_id, storage_path, is_current, created_at")
    .eq("user_id", userId)
    .order("is_current", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to fetch profile pictures: ${error.message}`);
  }
  return (data ?? []) as PfpRow[];
}

serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed. Use POST." }, 405, corsHeaders);
  }

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.toLowerCase().startsWith("bearer ")) {
      return jsonResponse({ error: "Missing or invalid Authorization Bearer token." }, 401, corsHeaders);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey) {
      return jsonResponse({ error: "Server configuration incomplete." }, 500, corsHeaders);
    }

    // 1. Authenticate caller from JWT — NEVER trust a client-supplied user_id
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user?.id) {
      return jsonResponse({ error: "Unauthorized or expired session." }, 401, corsHeaders);
    }

    const userId = userData.user.id;
    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const payload = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(payload.action ?? "").trim().toLowerCase();

    // ── ACTION: LIST ──────────────────────────────────────────────────────────
    if (action === "list") {
      const rows = await fetchUserPfps(adminClient, userId);
      const history = decorateRows(supabaseUrl, rows);
      const current = history.find((r) => r.is_current) ?? null;
      return jsonResponse({ current, history, max_saved: MAX_SAVED_PFPS }, 200, corsHeaders);
    }

    // ── ACTION: COMMIT (after direct upload to `profile-pictures/<uid>/pfp_*.webp`) ─
    if (action === "commit") {
      const storagePath = String(payload.storage_path ?? "").trim();
      if (!isValidUserPfpPath(userId, storagePath)) {
        return jsonResponse({ error: "Invalid storage path for this account." }, 400, corsHeaders);
      }

      // Download uploaded bytes once to verify existence, size limit, and real WebP magic header
      const { data: fileBlob, error: downloadErr } = await adminClient.storage
        .from(PFP_BUCKET)
        .download(storagePath);

      if (downloadErr || !fileBlob) {
        return jsonResponse({ error: "Uploaded profile picture was not found in storage." }, 404, corsHeaders);
      }

      if (fileBlob.size <= 0 || fileBlob.size > MAX_WEBP_BYTES) {
        try { await adminClient.storage.from(PFP_BUCKET).remove([storagePath]); } catch { /* ignore */ }
        return jsonResponse(
          { error: "Compressed profile picture must be under 512 KB." },
          400,
          corsHeaders,
        );
      }

      const headerBytes = new Uint8Array(await fileBlob.slice(0, 16).arrayBuffer());
      if (!isValidWebpHeader(headerBytes)) {
        try { await adminClient.storage.from(PFP_BUCKET).remove([storagePath]); } catch { /* ignore */ }
        return jsonResponse(
          { error: "Invalid image format. Only optimized WebP images are accepted." },
          400,
          corsHeaders,
        );
      }

      // Remember previous current PFP in case rollback is needed
      const prevRows = await fetchUserPfps(adminClient, userId);
      const prevCurrent = prevRows.find((r) => r.is_current) ?? null;

      // Atomically flip old is_current -> false, insert new row, and list overflow (> 3)
      const { data: commitData, error: commitErr } = await adminClient.rpc("commit_user_pfp", {
        p_user_id: userId,
        p_storage_path: storagePath,
      });

      if (commitErr || !commitData) {
        // Safe rollback: clean up orphan uploaded object and restore previous is_current flag
        try {
          await adminClient.storage.from(PFP_BUCKET).remove([storagePath]);
        } catch {
          // ignore cleanup failure
        }
        if (prevCurrent) {
          try {
            await adminClient
              .from("user_pfps")
              .update({ is_current: true })
              .eq("id", prevCurrent.id)
              .eq("user_id", userId);
          } catch {
            // ignore rollback failure
          }
        }
        return jsonResponse(
          { error: `Could not save profile picture record: ${commitErr?.message ?? "unknown error"}` },
          500,
          corsHeaders,
        );
      }

      const overflow = Array.isArray((commitData as Record<string, unknown>).overflow)
        ? ((commitData as Record<string, unknown>).overflow as Array<{ id: string; storage_path: string }>)
        : [];

      const deletedOverflowIds: string[] = [];
      for (const old of overflow) {
        if (!old?.id || !old?.storage_path || !isValidUserPfpPath(userId, old.storage_path)) {
          continue;
        }
        // Delete Storage file FIRST; only delete DB row if file removal succeeded or was already gone
        const { error: rmErr } = await adminClient.storage.from(PFP_BUCKET).remove([old.storage_path]);
        if (!rmErr || isNotFoundError(rmErr)) {
          const { error: delRowErr } = await adminClient
            .from("user_pfps")
            .delete()
            .eq("id", old.id)
            .eq("user_id", userId);
          if (!delRowErr) deletedOverflowIds.push(old.id);
        }
      }

      const newPublicUrl = buildPublicUrl(supabaseUrl, storagePath);
      const { error: profileErr } = await adminClient
        .from("profiles")
        .update({ avatar_url: newPublicUrl, updated_at: new Date().toISOString() })
        .eq("id", userId);

      if (profileErr) {
        return jsonResponse(
          {
            error: `Profile picture saved, but failed to update profile: ${profileErr.message}`,
            partial: true,
          },
          500,
          corsHeaders,
        );
      }

      const rows = await fetchUserPfps(adminClient, userId);
      const history = decorateRows(supabaseUrl, rows);
      const current = history.find((r) => r.is_current) ?? null;

      return jsonResponse(
        {
          current,
          history,
          profile_avatar_url: newPublicUrl,
          deleted_oldest_count: deletedOverflowIds.length,
        },
        200,
        corsHeaders,
      );
    }

    // ── ACTION: RESTORE (no re-upload, no duplicate storage object) ───────────
    if (action === "restore") {
      const pfpId = String(payload.pfp_id ?? "").trim();
      if (!UUID_RE.test(pfpId)) {
        return jsonResponse({ error: "Invalid profile picture ID." }, 400, corsHeaders);
      }

      const { data: target, error: targetErr } = await adminClient
        .from("user_pfps")
        .select("id, user_id, storage_path, is_current, created_at")
        .eq("id", pfpId)
        .eq("user_id", userId)
        .maybeSingle();

      if (targetErr || !target) {
        return jsonResponse({ error: "Profile picture not found." }, 404, corsHeaders);
      }

      if (!isValidUserPfpPath(userId, target.storage_path)) {
        return jsonResponse({ error: "Ownership validation failed." }, 403, corsHeaders);
      }

      // Confirm object still exists in Storage before promoting it
      const fileName = target.storage_path.split("/").pop() ?? "";
      const { data: listed } = await adminClient.storage
        .from(PFP_BUCKET)
        .list(userId, { limit: 10, search: fileName });
      const exists = Array.isArray(listed) && listed.some((f) => f.name === fileName);
      if (!exists) {
        return jsonResponse(
          { error: "This saved profile picture is no longer in storage." },
          404,
          corsHeaders,
        );
      }

      // Mark previous current row false, then promote target row true
      const prevRows = await fetchUserPfps(adminClient, userId);
      const prevCurrent = prevRows.find((r) => r.is_current) ?? null;

      await adminClient
        .from("user_pfps")
        .update({ is_current: false })
        .eq("user_id", userId)
        .eq("is_current", true);

      const { error: promoteErr } = await adminClient
        .from("user_pfps")
        .update({ is_current: true })
        .eq("id", pfpId)
        .eq("user_id", userId);

      if (promoteErr) {
        if (prevCurrent) {
          try {
            await adminClient
              .from("user_pfps")
              .update({ is_current: true })
              .eq("id", prevCurrent.id)
              .eq("user_id", userId);
          } catch {
            // ignore rollback failure
          }
        }
        return jsonResponse({ error: `Failed to restore profile picture: ${promoteErr.message}` }, 500, corsHeaders);
      }

      const restoredUrl = buildPublicUrl(supabaseUrl, target.storage_path);
      const { error: profileErr } = await adminClient
        .from("profiles")
        .update({ avatar_url: restoredUrl, updated_at: new Date().toISOString() })
        .eq("id", userId);

      if (profileErr) {
        return jsonResponse({ error: `Failed to update profile avatar: ${profileErr.message}` }, 500, corsHeaders);
      }

      const rows = await fetchUserPfps(adminClient, userId);
      const history = decorateRows(supabaseUrl, rows);
      const current = history.find((r) => r.is_current) ?? null;

      return jsonResponse(
        { current, history, profile_avatar_url: restoredUrl },
        200,
        corsHeaders,
      );
    }

    // ── ACTION: DELETE (Storage file + DB record + current fallback) ──────────
    if (action === "delete") {
      const pfpId = String(payload.pfp_id ?? "").trim();
      if (!UUID_RE.test(pfpId)) {
        return jsonResponse({ error: "Invalid profile picture ID." }, 400, corsHeaders);
      }

      const { data: target, error: targetErr } = await adminClient
        .from("user_pfps")
        .select("id, user_id, storage_path, is_current, created_at")
        .eq("id", pfpId)
        .eq("user_id", userId)
        .maybeSingle();

      if (targetErr || !target) {
        return jsonResponse({ error: "Profile picture not found." }, 404, corsHeaders);
      }

      if (!isValidUserPfpPath(userId, target.storage_path)) {
        return jsonResponse({ error: "Ownership validation failed." }, 403, corsHeaders);
      }

      // Remove Storage object first so we never orphan files silently
      const { error: rmErr } = await adminClient.storage
        .from(PFP_BUCKET)
        .remove([target.storage_path]);
      if (rmErr && !isNotFoundError(rmErr)) {
        return jsonResponse(
          { error: `Failed to delete image from storage: ${rmErr.message}` },
          500,
          corsHeaders,
        );
      }

      const { error: delErr } = await adminClient
        .from("user_pfps")
        .delete()
        .eq("id", pfpId)
        .eq("user_id", userId);

      if (delErr) {
        return jsonResponse(
          { error: `Storage file removed, but failed to delete record: ${delErr.message}` },
          500,
          corsHeaders,
        );
      }

      // Handle fallback if the deleted PFP was the current one
      let nextProfileAvatarUrl: string | null = null;
      const remaining = await fetchUserPfps(adminClient, userId);

      if (target.is_current) {
        if (remaining.length > 0) {
          const fallbackRow = remaining[0]; // newest remaining
          await adminClient
            .from("user_pfps")
            .update({ is_current: true })
            .eq("id", fallbackRow.id)
            .eq("user_id", userId);
          nextProfileAvatarUrl = buildPublicUrl(supabaseUrl, fallbackRow.storage_path);
        } else {
          nextProfileAvatarUrl = null;
        }
        await adminClient
          .from("profiles")
          .update({ avatar_url: nextProfileAvatarUrl, updated_at: new Date().toISOString() })
          .eq("id", userId);
      } else {
        const curr = remaining.find((r) => r.is_current) ?? null;
        nextProfileAvatarUrl = curr ? buildPublicUrl(supabaseUrl, curr.storage_path) : null;
      }

      const updatedRows = await fetchUserPfps(adminClient, userId);
      const history = decorateRows(supabaseUrl, updatedRows);
      const current = history.find((r) => r.is_current) ?? null;

      return jsonResponse(
        {
          deleted: true,
          deleted_id: pfpId,
          current,
          history,
          profile_avatar_url: nextProfileAvatarUrl,
        },
        200,
        corsHeaders,
      );
    }

    return jsonResponse(
      { error: "Unsupported action. Use 'list', 'commit', 'restore', or 'delete'." },
      400,
      corsHeaders,
    );
  } catch (err) {
    return jsonResponse({ error: String(err instanceof Error ? err.message : err) }, 500, corsHeaders);
  }
});
