// ALEXA OAUTH TOKEN — IDIA's OAuth 2.0 token endpoint, called only by Amazon.
// Grants: authorization_code (single-use code minted by alexa-oauth-callback)
// and refresh_token. Tokens are opaque and stored only as peppered hashes.
import {
  ACCESS_TOKEN_TTL_SEC, configError, corsHeaders, hmacHex, json, randomToken, readConfig, serviceClient,
  timingSafeEqual,
} from "../_shared/alexa.ts";

const TAG = "ALEXA_OAUTH_TOKEN";
const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };
const oauthError = (error: string, status = 400) => json({ error }, status, NO_STORE);

function clientCredentials(req: Request, form: URLSearchParams) {
  const header = req.headers.get("Authorization") ?? "";
  if (/^Basic\s+/i.test(header)) {
    try {
      const decoded = atob(header.replace(/^Basic\s+/i, "").trim());
      const split = decoded.indexOf(":");
      if (split > 0) {
        return {
          id: decodeURIComponent(decoded.slice(0, split)),
          secret: decodeURIComponent(decoded.slice(split + 1)),
        };
      }
    } catch { /* fall through to the form */ }
  }
  return { id: form.get("client_id") ?? "", secret: form.get("client_secret") ?? "" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return oauthError("invalid_request", 405);
  console.info(`[${TAG}][BEGIN: Request]`);
  try {
    const cfg = readConfig(TAG, ["ALEXA_IDIA_OAUTH_CLIENT_ID", "ALEXA_IDIA_OAUTH_CLIENT_SECRET", "ALEXA_VAULT_KEY"] as const);
    if (cfg.missing.length) return configError(TAG, cfg.missing);

    const form = new URLSearchParams(await req.text());
    const client = clientCredentials(req, form);
    const clientOk = timingSafeEqual(client.id, cfg.values.ALEXA_IDIA_OAUTH_CLIENT_ID) &&
      timingSafeEqual(client.secret, cfg.values.ALEXA_IDIA_OAUTH_CLIENT_SECRET);
    if (!clientOk) {
      console.error(`--- BEGIN ERROR HANDLING: ${TAG} client ---`);
      console.error(`[${TAG}][ERROR: ClientAuth] client credentials rejected`);
      console.error(`--- END ERROR HANDLING: ${TAG} client ---`);
      return oauthError("invalid_client", 401);
    }

    const supabase = serviceClient();
    const grant = form.get("grant_type");
    const now = new Date();
    const accessToken = randomToken(32);
    const expiresAt = new Date(now.getTime() + ACCESS_TOKEN_TTL_SEC * 1000).toISOString();

    if (grant === "authorization_code") {
      console.info(`[${TAG}][BEGIN: CodeGrant]`);
      const code = form.get("code") ?? "";
      if (!code) return oauthError("invalid_request");
      const { data: rows, error } = await supabase
        .from("alexa_oauth_codes")
        .update({ consumed_at: now.toISOString() })
        .eq("auth_code_hash", await hmacHex("alexa-code", code))
        .is("consumed_at", null)
        .gt("expires_at", now.toISOString())
        .select("user_id, redirect_uri");
      if (error) throw new Error(`code lookup failed: ${error.message}`);
      const row = rows?.[0];
      const redirectUri = form.get("redirect_uri");
      if (!row || (redirectUri && redirectUri !== row.redirect_uri)) {
        console.error(`[${TAG}][END: CodeGrant] invalid_grant`);
        return oauthError("invalid_grant");
      }

      const refreshToken = randomToken(48);
      const patch = {
        platform_guid: row.user_id,
        access_token_hash: await hmacHex("alexa-access", accessToken),
        access_token_expires_at: expiresAt,
        refresh_token_hash: await hmacHex("alexa-refresh", refreshToken),
      };
      const { data: existing, error: selError } = await supabase
        .from("alexa_connections").select("user_id").eq("user_id", row.user_id).limit(1);
      if (selError) throw new Error(`connection lookup failed: ${selError.message}`);
      const { error: writeError } = existing?.length
        ? await supabase.from("alexa_connections").update(patch).eq("user_id", row.user_id)
        : await supabase.from("alexa_connections").insert({ user_id: row.user_id, ...patch });
      if (writeError) throw new Error(`token store failed: ${writeError.message}`);

      console.info(`[${TAG}][END: CodeGrant] issued for user=${row.user_id}`);
      return json({
        access_token: accessToken, token_type: "bearer", expires_in: ACCESS_TOKEN_TTL_SEC, refresh_token: refreshToken,
      }, 200, NO_STORE);
    }

    if (grant === "refresh_token") {
      console.info(`[${TAG}][BEGIN: RefreshGrant]`);
      const refreshToken = form.get("refresh_token") ?? "";
      if (!refreshToken) return oauthError("invalid_request");
      const { data: rows, error } = await supabase
        .from("alexa_connections").select("user_id, status")
        .eq("refresh_token_hash", await hmacHex("alexa-refresh", refreshToken)).limit(1);
      if (error) throw new Error(`refresh lookup failed: ${error.message}`);
      const row = rows?.[0];
      if (!row || row.status === "disabled") {
        console.error(`[${TAG}][END: RefreshGrant] invalid_grant`);
        return oauthError("invalid_grant");
      }
      const { error: writeError } = await supabase.from("alexa_connections").update({
        access_token_hash: await hmacHex("alexa-access", accessToken),
        access_token_expires_at: expiresAt,
      }).eq("user_id", row.user_id);
      if (writeError) throw new Error(`token store failed: ${writeError.message}`);

      console.info(`[${TAG}][END: RefreshGrant] issued for user=${row.user_id}`);
      return json({
        access_token: accessToken, token_type: "bearer", expires_in: ACCESS_TOKEN_TTL_SEC, refresh_token: refreshToken,
      }, 200, NO_STORE);
    }

    console.error(`[${TAG}][END: Request] unsupported_grant_type`);
    return oauthError("unsupported_grant_type");
  } catch (error) {
    console.error(`--- BEGIN ERROR HANDLING: ${TAG} ---`);
    console.error(`[${TAG}][FATAL] ${(error as Error)?.message ?? error}`);
    console.error(`--- END ERROR HANDLING: ${TAG} ---`);
    return oauthError("server_error", 500);
  }
});
