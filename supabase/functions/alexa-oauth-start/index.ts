// ALEXA OAUTH START — begins app-initiated App-to-App account linking.
// Issues a single-use state (+ PKCE) bound to the signed-in person and returns
// the Alexa app URL and the Login with Amazon fallback URL.
import {
  configError, corsHeaders, json, pkceChallenge, randomToken, readConfig, requireUser, serviceClient,
} from "../_shared/alexa.ts";

const TAG = "ALEXA_OAUTH_START";
const STATE_TTL_MS = 10 * 60 * 1000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  console.info(`[${TAG}][BEGIN: Request]`);
  try {
    const cfg = readConfig(TAG, ["ALEXA_LWA_CLIENT_ID", "ALEXA_REDIRECT_URI"] as const);
    if (cfg.missing.length) return configError(TAG, cfg.missing);

    const supabase = serviceClient();
    const user = await requireUser(req, supabase);
    if (!user) {
      console.error(`[${TAG}][END: Request] unauthorized`);
      return json({ error: "unauthorized" }, 401);
    }

    const stage = Deno.env.get("ALEXA_SKILL_STAGE")?.trim() || "development";
    const usePkce = (Deno.env.get("ALEXA_PKCE") ?? "on").toLowerCase() !== "off";
    const state = randomToken(32);
    const codeVerifier = randomToken(48);

    console.info(`[${TAG}][BEGIN: StoreState] user=${user.id}`);
    const { error: insertError } = await supabase.from("alexa_oauth_states").insert({
      state,
      user_id: user.id,
      platform_guid: user.id,
      code_verifier: usePkce ? codeVerifier : "",
      expires_at: new Date(Date.now() + STATE_TTL_MS).toISOString(),
    });
    if (insertError) {
      console.error(`--- BEGIN ERROR HANDLING: ${TAG} state ---`);
      console.error(`[${TAG}][ERROR: StoreState] ${insertError.message}`);
      console.error(`--- END ERROR HANDLING: ${TAG} state ---`);
      return json({ error: "state_store_failed" }, 500);
    }
    console.info(`[${TAG}][END: StoreState]`);

    const params = new URLSearchParams({
      client_id: cfg.values.ALEXA_LWA_CLIENT_ID,
      scope: "alexa::skills:account_linking",
      response_type: "code",
      redirect_uri: cfg.values.ALEXA_REDIRECT_URI,
      state,
    });
    if (usePkce) {
      params.set("code_challenge", await pkceChallenge(codeVerifier));
      params.set("code_challenge_method", "S256");
    }

    const appParams = new URLSearchParams({ fragment: "skill-account-linking-consent" });
    for (const [k, v] of params) appParams.set(k, v);
    appParams.set("skill_stage", stage);

    console.info(`[${TAG}][END: Request] stage=${stage} pkce=${usePkce}`);
    return json({
      alexaAppUrl: `https://alexa.amazon.com/spa/skill-account-linking-consent?${appParams}`,
      lwaFallbackUrl: `https://www.amazon.com/ap/oa?${params}`,
      state,
    });
  } catch (error) {
    console.error(`--- BEGIN ERROR HANDLING: ${TAG} ---`);
    console.error(`[${TAG}][FATAL] ${(error as Error)?.message ?? error}`);
    console.error(`--- END ERROR HANDLING: ${TAG} ---`);
    return json({ error: "unexpected_error" }, 500);
  }
});
