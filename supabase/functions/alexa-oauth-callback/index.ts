// ALEXA OAUTH CALLBACK — finishes app-initiated account linking.
//   1. consume the single-use state (must belong to the signed-in caller)
//   2. exchange Amazon's code for a short-lived Amazon token (never stored)
//   3. mint a single-use IDIA authorization code
//   4. enable the skill for the person, handing Amazon that code
//   5. activate the connection (select -> insert/update, never an upsert)
import { z } from "npm:zod@3";
import {
  alexaApiEndpoint, configError, corsHeaders, DEFAULT_ALEXA_API_ENDPOINT, hmacHex, json, LWA_TOKEN_URL,
  randomToken, readConfig, requireUser, serviceClient,
} from "../_shared/alexa.ts";

const TAG = "ALEXA_OAUTH_CALLBACK";
const CODE_TTL_MS = 5 * 60 * 1000;
const Body = z.object({ code: z.string().min(1).max(2048), state: z.string().min(16).max(256) });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  console.info(`[${TAG}][BEGIN: Request]`);
  const fail = (stage: string, message: string) => {
    console.error(`--- BEGIN ERROR HANDLING: ${TAG} ${stage} ---`);
    console.error(`[${TAG}][ERROR: ${stage}] ${message}`);
    console.error(`--- END ERROR HANDLING: ${TAG} ${stage} ---`);
  };

  try {
    const cfg = readConfig(TAG, [
      "ALEXA_SKILL_ID", "ALEXA_LWA_CLIENT_ID", "ALEXA_LWA_CLIENT_SECRET", "ALEXA_REDIRECT_URI",
      "ALEXA_IDIA_OAUTH_CLIENT_ID", "ALEXA_IDIA_OAUTH_CLIENT_SECRET", "ALEXA_VAULT_KEY",
    ] as const);
    if (cfg.missing.length) return configError(TAG, cfg.missing);
    // The redirect URI bound to the IDIA code. Amazon echoes it to alexa-oauth-token,
    // which compares it with the stored one, so it only has to be the same value in
    // both places: the app's own return address unless an override is set.
    const linkRedirectUri = Deno.env.get("ALEXA_SKILL_LINK_REDIRECT_URI")?.trim() || cfg.values.ALEXA_REDIRECT_URI;
    const stage = Deno.env.get("ALEXA_SKILL_STAGE")?.trim() || "development";

    const supabase = serviceClient();
    const user = await requireUser(req, supabase);
    if (!user) return json({ error: "unauthorized" }, 401);

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: "invalid_request", fields: parsed.error.flatten().fieldErrors }, 400);
    const { code, state } = parsed.data;

    // ── 1. Single-use state ──────────────────────────────────────────
    console.info(`[${TAG}][BEGIN: ConsumeState] user=${user.id}`);
    const { data: stateRows, error: stateError } = await supabase
      .from("alexa_oauth_states")
      .update({ consumed_at: new Date().toISOString() })
      .eq("state", state)
      .eq("user_id", user.id)
      .is("consumed_at", null)
      .gt("expires_at", new Date().toISOString())
      .select("code_verifier");
    if (stateError) {
      fail("ConsumeState", stateError.message);
      return json({ error: "state_lookup_failed" }, 500);
    }
    if (!stateRows?.length) {
      fail("ConsumeState", "state unknown, expired, already used, or owned by another account");
      return json({ error: "invalid_state" }, 400);
    }
    const codeVerifier: string = stateRows[0].code_verifier ?? "";
    console.info(`[${TAG}][END: ConsumeState]`);

    // ── 2. Consent artifact must already exist ───────────────────────
    console.info(`[${TAG}][BEGIN: ResolveACA]`);
    const { data: acaRows, error: acaError } = await supabase
      .from("user_aca_records").select("aca_hash_key")
      .eq("platform_guid", user.id).eq("source_id", "alexa")
      .order("created_at", { ascending: false }).limit(1);
    if (acaError) {
      fail("ResolveACA", acaError.message);
      return json({ error: "aca_lookup_failed" }, 500);
    }
    if (!acaRows?.[0]?.aca_hash_key) {
      fail("ResolveACA", "no consent artifact for Alexa - refusing to link");
      return json({ error: "missing_consent_artifact" }, 403);
    }
    console.info(`[${TAG}][END: ResolveACA]`);

    // ── 3. Amazon code -> Amazon token ───────────────────────────────
    console.info(`[${TAG}][BEGIN: TokenExchange]`);
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: cfg.values.ALEXA_REDIRECT_URI,
      client_id: cfg.values.ALEXA_LWA_CLIENT_ID,
      client_secret: cfg.values.ALEXA_LWA_CLIENT_SECRET,
    });
    if (codeVerifier) form.set("code_verifier", codeVerifier);
    const tokenRes = await fetch(LWA_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData?.access_token) {
      fail("TokenExchange", `status=${tokenRes.status} error=${tokenData?.error ?? "unknown"}`);
      return json({ error: "token_exchange_failed", amazon_error: tokenData?.error ?? null }, 502);
    }
    const lwaAccessToken: string = tokenData.access_token;
    console.info(`[${TAG}][END: TokenExchange]`);

    // ── 4. Which Amazon region serves this person ────────────────────
    console.info(`[${TAG}][BEGIN: ResolveEndpoint]`);
    let apiEndpoint = DEFAULT_ALEXA_API_ENDPOINT;
    try {
      const epRes = await fetch(`${DEFAULT_ALEXA_API_ENDPOINT}/v1/alexaApiEndpoint`, {
        headers: { Authorization: `Bearer ${lwaAccessToken}` },
      });
      if (epRes.ok) {
        const epData = await epRes.json().catch(() => ({}));
        apiEndpoint = alexaApiEndpoint(epData?.endpoints?.[0]) ?? DEFAULT_ALEXA_API_ENDPOINT;
      } else {
        console.warn(`[${TAG}][WARN: ResolveEndpoint] status=${epRes.status}, using default region`);
      }
    } catch (e) {
      console.warn(`[${TAG}][WARN: ResolveEndpoint] ${(e as Error).message}, using default region`);
    }
    console.info(`[${TAG}][END: ResolveEndpoint] endpoint=${apiEndpoint}`);

    // ── 5. Pending connection row + single-use IDIA code ─────────────
    console.info(`[${TAG}][BEGIN: PrepareLink]`);
    const { data: existing, error: selError } = await supabase
      .from("alexa_connections").select("user_id").eq("user_id", user.id).limit(1);
    if (selError) {
      fail("PrepareLink", selError.message);
      return json({ error: "connection_store_failed" }, 500);
    }
    const pending = { platform_guid: user.id, status: "pending", alexa_api_endpoint: apiEndpoint, last_error: null };
    const { error: prepError } = existing?.length
      ? await supabase.from("alexa_connections").update(pending).eq("user_id", user.id)
      : await supabase.from("alexa_connections").insert({ user_id: user.id, ...pending });
    if (prepError) {
      fail("PrepareLink", prepError.message);
      return json({ error: "connection_store_failed" }, 500);
    }

    const idiaAuthCode = randomToken(32);
    const { error: codeError } = await supabase.from("alexa_oauth_codes").insert({
      auth_code_hash: await hmacHex("alexa-code", idiaAuthCode),
      user_id: user.id,
      platform_guid: user.id,
      redirect_uri: linkRedirectUri,
      expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
    });
    if (codeError) {
      fail("PrepareLink", codeError.message);
      return json({ error: "auth_code_store_failed" }, 500);
    }
    console.info(`[${TAG}][END: PrepareLink]`);

    // ── 6. Enable the skill and link the account ─────────────────────
    console.info(`[${TAG}][BEGIN: SkillEnablement] stage=${stage}`);
    const enableRes = await fetch(
      `${apiEndpoint}/v1/users/~current/skills/${encodeURIComponent(cfg.values.ALEXA_SKILL_ID)}/enablement`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${lwaAccessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          stage,
          accountLinkRequest: {
            redirectUri: linkRedirectUri,
            authCode: idiaAuthCode,
            type: "AUTH_CODE",
          },
        }),
      },
    );
    const enableData = await enableRes.json().catch(() => ({}));
    const linked = enableRes.ok && enableData?.accountLink?.status === "LINKED";
    if (!linked) {
      const reason = `status=${enableRes.status} link=${enableData?.accountLink?.status ?? "none"} message=${
        String(enableData?.message ?? "").slice(0, 200)}`;
      fail("SkillEnablement", reason);
      await supabase.from("alexa_connections")
        .update({ status: "error", last_error: `skill_enablement_failed (${enableRes.status})` })
        .eq("user_id", user.id);
      return json({
        error: "skill_enablement_failed",
        amazon_status: enableRes.status,
        amazon_message: String(enableData?.message ?? "").slice(0, 200) || null,
      }, 502);
    }
    console.info(`[${TAG}][END: SkillEnablement] linked`);

    // ── 7. Activate ──────────────────────────────────────────────────
    console.info(`[${TAG}][BEGIN: Activate]`);
    const now = new Date().toISOString();
    await supabase.from("alexa_connections").update({ status: "active", last_error: null }).eq("user_id", user.id);
    const { data: dcRows, error: dcSelError } = await supabase
      .from("data_connections").select("id").eq("user_id", user.id).eq("connection_type", "alexa").limit(1);
    if (dcSelError) {
      fail("Activate", dcSelError.message);
      return json({ error: "connection_store_failed" }, 500);
    }
    const dcRow = { connection_name: "Alexa", is_active: true, last_sync_at: now, sync_status: "healthy", sync_failure_count: 0 };
    const { error: dcError } = dcRows?.length
      ? await supabase.from("data_connections").update(dcRow).eq("id", dcRows[0].id)
      : await supabase.from("data_connections").insert({ user_id: user.id, connection_type: "alexa", ...dcRow });
    if (dcError) {
      fail("Activate", dcError.message);
      return json({ error: "connection_store_failed" }, 500);
    }
    console.info(`[${TAG}][END: Activate]`);

    // First sync is best-effort: Amazon's first event may not have arrived yet.
    try {
      console.info(`[${TAG}][BEGIN: InitialSync]`);
      const { error: syncError } = await supabase.functions.invoke("alexa-sync", {
        body: { user_id: user.id, trigger: "oauth_callback" },
      });
      if (syncError) console.warn(`[${TAG}][WARN: InitialSync] ${syncError.message}`);
      console.info(`[${TAG}][END: InitialSync]`);
    } catch (e) {
      console.warn(`[${TAG}][WARN: InitialSync] ${(e as Error).message}`);
    }

    console.info(`[${TAG}][END: Request] success`);
    return json({ success: true, linked: true });
  } catch (error) {
    fail("Fatal", (error as Error)?.message ?? String(error));
    return json({ error: "unexpected_error" }, 500);
  }
});
