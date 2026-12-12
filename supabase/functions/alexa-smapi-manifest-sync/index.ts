// ALEXA SMAPI MANIFEST SYNC — temporary, one-time admin function.
// Updates the development skill manifest (reminders permission + event
// subscriptions) through Amazon's SMAPI. Live calls only; fails loudly.
// Guarded by ALEXA_SMAPI_ADMIN_TOKEN on start and a single-use state on return.
// The LWA access token is never logged or returned.
import { z } from "npm:zod@3";
import { json, LWA_TOKEN_URL, readConfig, serviceClient, timingSafeEqual } from "../_shared/alexa.ts";
import { EVENT_SUBSCRIPTIONS, patchManifest, rejectsUnlinkedEvent, UNLINKED_EVENT } from "./manifest.ts";

const TAG = "ALEXA_SMAPI";
const SMAPI = "https://api.amazonalexa.com";
const SCOPE = "alexa::ask:skills:readwrite";
const STATE_TTL_MS = 10 * 60 * 1000;
const STATE_MARKER = "smapi-manifest-sync"; // keeps these states apart from account-linking ones
const NIL_UUID = "00000000-0000-0000-0000-000000000000"; // no person is involved in this flow
const POLL_ATTEMPTS = 10;
const POLL_DELAY_MS = 2000;

const begin = (stage: string, extra = "") => console.info(`[${TAG}][BEGIN: ${stage}]${extra ? " " + extra : ""}`);
const end = (stage: string, extra = "") => console.info(`[${TAG}][END: ${stage}]${extra ? " " + extra : ""}`);

function fail(stage: string, status: number, body: Record<string, unknown>, detail = "") {
  console.error("--- BEGIN ERROR HANDLING ---");
  console.error(`[${TAG}][ERROR: ${stage}] ${detail || JSON.stringify(body)}`);
  console.error("--- END ERROR HANDLING ---");
  end(stage, "failed");
  return json({ stage, ...body }, status);
}

/** Upstream (Amazon) failure: surface the exact HTTP status and response body. */
function upstreamFail(stage: string, upstreamStatus: number, upstreamBody: string) {
  return fail(
    stage, 502,
    { error: "amazon_request_failed", upstream_status: upstreamStatus, upstream_body: upstreamBody },
    `HTTP ${upstreamStatus} body=${upstreamBody}`,
  );
}

const StartQuery = z.object({ action: z.literal("start"), token: z.string().min(1).max(512) });
const CallbackQuery = z.object({
  code: z.string().min(1).max(2048),
  state: z.string().regex(/^[0-9a-f]{64}$/),
});

const hex = (bytes: Uint8Array) => Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  begin("Request", req.method);
  try {
    if (req.method !== "GET") return fail("Request", 405, { error: "method_not_allowed" });

    const cfg = readConfig(
      ["ALEXA_SKILL_ID", "ALEXA_SMAPI_CLIENT_ID", "ALEXA_SMAPI_CLIENT_SECRET", "ALEXA_SMAPI_ADMIN_TOKEN", "SUPABASE_URL"] as const,
    );
    if (cfg.missing.length) {
      return fail("Config", 503, { error: "alexa_smapi_not_configured", missing: cfg.missing });
    }
    const env = cfg.values;
    const base = env.SUPABASE_URL.replace(/\/+$/, "");
    const callbackUrl = `${base}/functions/v1/alexa-smapi-manifest-sync`;
    const webhookUrl = `${base}/functions/v1/alexa-skill-webhook`;
    const params = Object.fromEntries(new URL(req.url).searchParams);
    const supabase = serviceClient();

    // ── ROUTE A: start ────────────────────────────────────────────────
    if (params.action !== undefined) {
      begin("Start");
      const parsed = StartQuery.safeParse(params);
      if (!parsed.success) {
        return fail("Start", 400, { error: "invalid_request", fields: parsed.error.flatten().fieldErrors });
      }
      if (!timingSafeEqual(parsed.data.token, env.ALEXA_SMAPI_ADMIN_TOKEN)) {
        return fail("Start", 401, { error: "unauthorized" }, "admin token mismatch");
      }

      begin("StoreState");
      const state = hex(crypto.getRandomValues(new Uint8Array(32)));
      const { error: insertError } = await supabase.from("alexa_oauth_states").insert({
        state,
        user_id: NIL_UUID,
        platform_guid: NIL_UUID,
        code_verifier: STATE_MARKER,
        expires_at: new Date(Date.now() + STATE_TTL_MS).toISOString(),
      });
      if (insertError) {
        return fail("StoreState", 500, { error: "state_store_failed", detail: insertError.message });
      }
      end("StoreState");

      const authorizeUrl = `https://www.amazon.com/ap/oa?client_id=${encodeURIComponent(env.ALEXA_SMAPI_CLIENT_ID)}` +
        `&scope=${encodeURIComponent(SCOPE)}&response_type=code` +
        `&redirect_uri=${encodeURIComponent(callbackUrl)}&state=${state}`;
      end("Start", "redirecting to Amazon");
      end("Request");
      return new Response(null, { status: 302, headers: { Location: authorizeUrl, "Cache-Control": "no-store" } });
    }

    // ── ROUTE B: callback ─────────────────────────────────────────────
    begin("Callback");
    if (params.error) {
      return fail("Callback", 400, {
        error: "amazon_authorization_denied",
        amazon_error: String(params.error).slice(0, 200),
        amazon_error_description: String(params.error_description ?? "").slice(0, 500),
      });
    }
    const parsed = CallbackQuery.safeParse(params);
    if (!parsed.success) {
      return fail("Callback", 400, { error: "invalid_request", fields: parsed.error.flatten().fieldErrors });
    }
    const { code, state } = parsed.data;

    begin("ConsumeState");
    const nowIso = new Date().toISOString();
    const { data: consumed, error: consumeError } = await supabase
      .from("alexa_oauth_states")
      .update({ consumed_at: nowIso })
      .eq("state", state)
      .eq("code_verifier", STATE_MARKER)
      .is("consumed_at", null)
      .gt("expires_at", nowIso)
      .select("state");
    if (consumeError) {
      return fail("ConsumeState", 500, { error: "state_check_failed", detail: consumeError.message });
    }
    if (!consumed?.length) {
      return fail("ConsumeState", 400, { error: "invalid_or_expired_state" }, "state unknown, expired or already used");
    }
    end("ConsumeState");

    begin("TokenExchange");
    const tokenRes = await fetch(LWA_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: callbackUrl,
        client_id: env.ALEXA_SMAPI_CLIENT_ID,
        client_secret: env.ALEXA_SMAPI_CLIENT_SECRET,
      }),
    });
    if (!tokenRes.ok) return upstreamFail("TokenExchange", tokenRes.status, await tokenRes.text());
    const tokenJson = await tokenRes.json().catch(() => null);
    const accessToken = typeof tokenJson?.access_token === "string" ? tokenJson.access_token : "";
    if (!accessToken) {
      // Body deliberately not echoed: a 200 from LWA may carry token material.
      return fail("TokenExchange", 502, { error: "amazon_token_missing", upstream_status: tokenRes.status });
    }
    end("TokenExchange", `HTTP ${tokenRes.status}`);

    const skillId = encodeURIComponent(env.ALEXA_SKILL_ID);
    const manifestUrl = `${SMAPI}/v1/skills/${skillId}/stages/development/manifest`;
    const auth = { Authorization: `Bearer ${accessToken}` };

    begin("FetchManifest");
    const getRes = await fetch(manifestUrl, { headers: auth });
    const getText = await getRes.text();
    if (!getRes.ok) return upstreamFail("FetchManifest", getRes.status, getText);
    let doc: Record<string, unknown>;
    try {
      doc = JSON.parse(getText);
    } catch {
      return upstreamFail("FetchManifest", getRes.status, getText);
    }
    end("FetchManifest", `HTTP ${getRes.status}`);

    begin("PatchManifest");
    let events: string[] = [...EVENT_SUBSCRIPTIONS];
    let patched: Record<string, unknown>;
    try {
      patched = patchManifest(doc, webhookUrl, events);
    } catch (e) {
      return fail("PatchManifest", 502, { error: "unexpected_manifest_shape", detail: (e as Error).message });
    }
    end("PatchManifest", `events=${events.length}`);

    const put = (body: unknown) =>
      fetch(manifestUrl, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });

    begin("PutManifest");
    let putRes = await put(patched);
    let putText = await putRes.text();
    let retriedWithoutUnlinked = false;
    if (rejectsUnlinkedEvent(putRes.status, putText)) {
      console.error("--- BEGIN ERROR HANDLING ---");
      console.error(`[${TAG}][ERROR: PutManifest] HTTP ${putRes.status} body=${putText}`);
      console.error(`[${TAG}][ERROR: PutManifest] removing only ${UNLINKED_EVENT} and retrying once`);
      console.error("--- END ERROR HANDLING ---");
      begin("PutManifestRetry");
      events = events.filter((e) => e !== UNLINKED_EVENT);
      patched = patchManifest(doc, webhookUrl, events);
      retriedWithoutUnlinked = true;
      putRes = await put(patched);
      putText = await putRes.text();
      if (!putRes.ok) return upstreamFail("PutManifestRetry", putRes.status, putText);
      end("PutManifestRetry", `HTTP ${putRes.status}`);
    } else if (!putRes.ok) {
      return upstreamFail("PutManifest", putRes.status, putText);
    }
    end("PutManifest", `HTTP ${putRes.status}`);

    begin("PollStatus");
    const statusUrl = `${SMAPI}/v1/skills/${skillId}/status?resource=manifest`;
    let status = "IN_PROGRESS";
    let statusDetails: unknown = null;
    for (let attempt = 1; attempt <= POLL_ATTEMPTS; attempt++) {
      const res = await fetch(statusUrl, { headers: auth });
      const text = await res.text();
      if (!res.ok) return upstreamFail("PollStatus", res.status, text);
      let body: Record<string, any> | null = null; // deno-lint-ignore-line no-explicit-any
      try {
        body = JSON.parse(text);
      } catch {
        return upstreamFail("PollStatus", res.status, text);
      }
      statusDetails = body?.manifest?.lastUpdateRequest ?? body;
      status = String(body?.manifest?.lastUpdateRequest?.status ?? "UNKNOWN");
      console.info(`[${TAG}][PollStatus] attempt=${attempt}/${POLL_ATTEMPTS} status=${status}`);
      if (status === "SUCCEEDED" || status === "FAILED") break;
      if (attempt < POLL_ATTEMPTS) await sleep(POLL_DELAY_MS);
    }
    if (status === "FAILED") {
      console.error("--- BEGIN ERROR HANDLING ---");
      console.error(`[${TAG}][ERROR: PollStatus] manifest update FAILED details=${JSON.stringify(statusDetails)}`);
      console.error("--- END ERROR HANDLING ---");
    }
    end("PollStatus", `status=${status}`);

    begin("VerifyManifest");
    const verifyRes = await fetch(manifestUrl, { headers: auth });
    const verifyText = await verifyRes.text();
    if (!verifyRes.ok) return upstreamFail("VerifyManifest", verifyRes.status, verifyText);
    let updated: Record<string, any>; // deno-lint-ignore-line no-explicit-any
    try {
      updated = JSON.parse(verifyText);
    } catch {
      return upstreamFail("VerifyManifest", verifyRes.status, verifyText);
    }
    end("VerifyManifest", `HTTP ${verifyRes.status}`);

    end("Callback");
    end("Request");
    return json({
      status,
      statusDetails,
      events: updated?.manifest?.events ?? null,
      permissions: updated?.manifest?.permissions ?? null,
      retriedWithoutAccountUnlinked: retriedWithoutUnlinked,
    }, 200, { "Cache-Control": "no-store" });
  } catch (e) {
    return fail("Request", 500, { error: "unexpected_error", detail: (e as Error).message });
  }
});
