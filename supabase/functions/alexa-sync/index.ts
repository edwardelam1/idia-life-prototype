// ALEXA SYNC — asks Alexa for a fresh reminders pull.
// Amazon only hands out a reminders-capable token inside a request to the
// skill, so an out-of-session sync sends the skill a message; the webhook then
// receives Messaging.MessageReceived with that token and pulls the reminders.
// Callers: data-source-refresh (6-hour schedule + app wake) and the signed-in app.
import { z } from "npm:zod@3";
import {
  alexaApiEndpoint, configError, corsHeaders, decryptText, DEFAULT_ALEXA_API_ENDPOINT, isServiceCaller, json,
  LWA_TOKEN_URL, readConfig, requireUser, serviceClient,
} from "../_shared/alexa.ts";

const TAG = "ALEXA_SYNC";
const Body = z.object({
  user_id: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  trigger: z.string().max(64).optional(),
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  console.info(`[${TAG}][BEGIN: Request]`);
  const fail = (stage: string, message: string) => {
    console.error(`--- BEGIN ERROR HANDLING: ${TAG} ${stage} ---`);
    console.error(`[${TAG}][ERROR: ${stage}] ${message}`);
    console.error(`--- END ERROR HANDLING: ${TAG} ${stage} ---`);
  };

  try {
    const cfg = readConfig(TAG, ["ALEXA_LWA_CLIENT_ID", "ALEXA_LWA_CLIENT_SECRET", "ALEXA_VAULT_KEY"] as const);
    if (cfg.missing.length) return configError(TAG, cfg.missing);

    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return json({ error: "invalid_request", fields: parsed.error.flatten().fieldErrors }, 400);

    const supabase = serviceClient();
    let userId: string | null = null;
    if (isServiceCaller(req)) {
      userId = parsed.data.user_id ?? parsed.data.userId ?? null;
      if (!userId) return json({ error: "user_id is required" }, 400);
    } else {
      // A signed-in person can only ever sync their own connection.
      userId = (await requireUser(req, supabase))?.id ?? null;
      if (!userId) return json({ error: "unauthorized" }, 401);
    }
    console.info(`[${TAG}][TRACE: Auth] user=${userId} trigger=${parsed.data.trigger ?? "manual"}`);

    console.info(`[${TAG}][BEGIN: LoadConnection]`);
    const { data: links, error: linkError } = await supabase
      .from("alexa_connections").select("status, alexa_user_id_enc, alexa_api_endpoint")
      .eq("user_id", userId).limit(1);
    const { data: dcRows, error: dcError } = await supabase
      .from("data_connections").select("id").eq("user_id", userId)
      .eq("connection_type", "alexa").eq("is_active", true).limit(1);
    if (linkError || dcError) {
      fail("LoadConnection", (linkError ?? dcError)!.message);
      return json({ error: "connection_lookup_failed" }, 500);
    }
    const link = links?.[0];
    if (!link || link.status !== "active" || !dcRows?.length) {
      fail("LoadConnection", "no active Alexa connection");
      return json({ error: "no_active_connection" }, 404);
    }
    console.info(`[${TAG}][END: LoadConnection]`);

    if (!link.alexa_user_id_enc) {
      // Nothing is fabricated: until Amazon's first event arrives there is nobody to message.
      console.info(`[${TAG}][END: Request] awaiting first Alexa event`);
      return json({ success: false, pending: "awaiting_first_alexa_event" });
    }

    console.info(`[${TAG}][BEGIN: MessagingToken]`);
    const tokenRes = await fetch(LWA_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: cfg.values.ALEXA_LWA_CLIENT_ID,
        client_secret: cfg.values.ALEXA_LWA_CLIENT_SECRET,
        scope: "alexa:skill_messaging",
      }).toString(),
    });
    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData?.access_token) {
      fail("MessagingToken", `status=${tokenRes.status} error=${tokenData?.error ?? "unknown"}`);
      await supabase.from("alexa_connections").update({ last_error: "messaging_token_failed" }).eq("user_id", userId);
      return json({ error: "messaging_token_failed", amazon_error: tokenData?.error ?? null }, 502);
    }
    console.info(`[${TAG}][END: MessagingToken]`);

    console.info(`[${TAG}][BEGIN: SendSyncMessage]`);
    const endpoint = alexaApiEndpoint(link.alexa_api_endpoint) ?? DEFAULT_ALEXA_API_ENDPOINT;
    const alexaUserId = await decryptText(link.alexa_user_id_enc);
    const messageRes = await fetch(`${endpoint}/v1/skillmessages/users/${encodeURIComponent(alexaUserId)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenData.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ data: { action: "sync_reminders" }, expiresAfterSeconds: 60 }),
    });
    if (!messageRes.ok) {
      await messageRes.body?.cancel();
      fail("SendSyncMessage", `status=${messageRes.status}`);
      await supabase.from("alexa_connections")
        .update({ last_error: `sync_message_failed (${messageRes.status})` }).eq("user_id", userId);
      return json({ error: "sync_message_failed", amazon_status: messageRes.status }, 502);
    }
    await messageRes.body?.cancel();
    await supabase.from("alexa_connections")
      .update({ last_sync_requested_at: new Date().toISOString() }).eq("user_id", userId);
    console.info(`[${TAG}][END: SendSyncMessage] accepted`);

    console.info(`[${TAG}][END: Request] sync requested`);
    return json({ success: true, requested: true });
  } catch (error) {
    fail("Fatal", (error as Error)?.message ?? String(error));
    return json({ error: "unexpected_error" }, 500);
  }
});
