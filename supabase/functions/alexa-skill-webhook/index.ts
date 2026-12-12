// ALEXA SKILL WEBHOOK — every request from Amazon for the Life by IDIA skill.
//
//   verify (cert URL, chain, Signature-256, timestamp, skill id)  -> 400 on any failure
//   resolve the person from the opaque IDIA token (or the hashed Amazon account)
//   voice check-ins + reminder states -> alexa_telemetry_events (Zero-PII)
//                                     -> raw_app_data -> lifestyle_processing_queue -> staged_lifestyle_data
//
// Never stored or logged: reminder text, Amazon account ids, tokens.
// Health tables are never touched. Nothing is simulated.
import {
  alexaApiEndpoint, configError, corsHeaders, DEFAULT_ALEXA_API_ENDPOINT, encryptText, hmacHex, json, readConfig,
  serviceClient,
} from "../_shared/alexa.ts";
import { AlexaVerificationError, verifyAlexaRequest } from "./verify.ts";
import {
  buildRoutineReminderRequest, normalizeCheckIn, normalizeReminder, normalizeRoutineReminder, REMINDERS_SCOPE,
} from "./normalize.ts";

const TAG = "ALEXA_WEBHOOK";
// Source-based reliability: a device-recorded reminder state outranks a self-reported score.
const QUALITY = { reminder: 0.7, checkin: 0.55 };

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

const errorBlock = (stage: string, message: string) => {
  console.error(`--- BEGIN ERROR HANDLING: ${TAG} ${stage} ---`);
  console.error(`[${TAG}][ERROR: ${stage}] ${message}`);
  console.error(`--- END ERROR HANDLING: ${TAG} ${stage} ---`);
};

function speak(text: string, opts: { end?: boolean; reprompt?: string; card?: Row } = {}) {
  const response: Row = {
    outputSpeech: { type: "PlainText", text },
    shouldEndSession: opts.end ?? true,
  };
  if (opts.reprompt) response.reprompt = { outputSpeech: { type: "PlainText", text: opts.reprompt } };
  if (opts.card) response.card = opts.card;
  return json({ version: "1.0", response });
}

function background(task: Promise<unknown>) {
  const guarded = task.catch((e) => errorBlock("Background", (e as Error)?.message ?? String(e)));
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(guarded);
}

async function resolveConnection(db: Db, accessToken: string | null, alexaUserId: string | null): Promise<Row | null> {
  if (accessToken) {
    const { data, error } = await db.from("alexa_connections").select("*")
      .eq("access_token_hash", await hmacHex("alexa-access", accessToken)).limit(1);
    if (error) throw new Error(`connection lookup failed: ${error.message}`);
    const row = data?.[0];
    if (row && row.access_token_expires_at && Date.parse(row.access_token_expires_at) > Date.now()) return row;
  }
  if (alexaUserId) {
    const { data, error } = await db.from("alexa_connections").select("*")
      .eq("alexa_user_id_hash", await hmacHex("alexa-user", alexaUserId)).limit(1);
    if (error) throw new Error(`connection lookup failed: ${error.message}`);
    if (data?.[0]) return data[0];
  }
  return null;
}

/** Remember which Amazon account and region to message later (hash + encrypted copy only). */
async function captureAccount(db: Db, conn: Row, alexaUserId: string, endpointRaw: unknown) {
  const hash = await hmacHex("alexa-user", alexaUserId);
  const endpoint = alexaApiEndpoint(endpointRaw);
  const patch: Row = {};
  if (conn.alexa_user_id_hash !== hash) {
    patch.alexa_user_id_hash = hash;
    patch.alexa_user_id_enc = await encryptText(alexaUserId);
  }
  if (endpoint && conn.alexa_api_endpoint !== endpoint) patch.alexa_api_endpoint = endpoint;
  if (!Object.keys(patch).length) return;
  console.info(`[${TAG}][BEGIN: CaptureAccount] user=${conn.user_id}`);
  const { error } = await db.from("alexa_connections").update(patch).eq("user_id", conn.user_id);
  if (error) errorBlock("CaptureAccount", error.message);
  else Object.assign(conn, patch);
  console.info(`[${TAG}][END: CaptureAccount]`);
}

async function dataConnection(db: Db, userId: string): Promise<Row | null> {
  const { data, error } = await db.from("data_connections").select("id, is_active")
    .eq("user_id", userId).eq("connection_type", "alexa").limit(1);
  if (error) throw new Error(`data connection lookup failed: ${error.message}`);
  return data?.[0] ?? null;
}

async function consentHash(db: Db, userId: string): Promise<string | null> {
  const { data, error } = await db.from("user_aca_records").select("aca_hash_key")
    .eq("platform_guid", userId).eq("source_id", "alexa").order("created_at", { ascending: false }).limit(1);
  if (error) throw new Error(`consent lookup failed: ${error.message}`);
  return data?.[0]?.aca_hash_key ?? null;
}

/** Mirrors nest-sync: raw_app_data -> lifestyle_processing_queue -> staged_lifestyle_data. */
async function stageForSale(db: Db, userId: string, acaHash: string, eventType: string, payload: Row, quality: number) {
  console.info(`[${TAG}][BEGIN: Stage] type=${eventType}`);
  const { data: raw, error: rawError } = await db.from("raw_app_data").insert({
    pseudo_user_id: userId,
    data_category: "lifestyle",
    event_type: eventType,
    anonymized_payload: payload,
    telemetry_payload: payload,
    raw_source: "alexa",
    data_quality_score: quality,
    // raw_app_data allows one row per consent hash, so the hash rides here and on the staged row.
    session_context: { event_source: payload.event_source, aca_hash_key: acaHash },
  }).select("id").single();
  if (rawError || !raw) {
    errorBlock("Stage.Raw", rawError?.message ?? "no row returned");
    return false;
  }

  const { data: queue, error: queueError } = await db.from("lifestyle_processing_queue").insert({
    raw_app_data_id: raw.id,
    source: "alexa",
    data_category: "lifestyle",
    processing_status: "processing",
    processing_stage: "anonymization",
  }).select("id").single();
  if (queueError || !queue) {
    errorBlock("Stage.Queue", queueError?.message ?? "no row returned");
    return false;
  }

  const { error: stagedError } = await db.from("staged_lifestyle_data").insert({
    entity_id: raw.id,
    user_id: userId,
    pseudo_user_id: userId,
    aca_hash_key: acaHash,
    event_type: eventType,
    event_category: "lifestyle",
    data_quality_score: quality,
    synapse_weight_coefficient: Number((quality * 0.75).toFixed(4)),
    reward_amount: 0,
    reward_calculated: false,
  });
  const done = !stagedError;
  if (stagedError) errorBlock("Stage.Staged", stagedError.message);
  await db.from("lifestyle_processing_queue").update({
    processing_status: done ? "completed" : "failed",
    processing_stage: done ? "staged" : "staging",
    error_details: done ? null : { message: stagedError.message },
    updated_at: new Date().toISOString(),
  }).eq("id", queue.id);
  console.info(`[${TAG}][END: Stage] staged=${done}`);
  return done;
}

/** SELECT then INSERT (never an upsert); the unique hash is the safety net for races. */
async function ingest(db: Db, conn: Row, acaHash: string, event: Row, eventType: string, quality: number) {
  const { data: seen, error: seenError } = await db.from("alexa_telemetry_events").select("id")
    .eq("event_dedupe_hash", event.event_dedupe_hash).limit(1);
  if (seenError) throw new Error(`dedupe lookup failed: ${seenError.message}`);
  if (seen?.length) return "duplicate" as const;

  const { error } = await db.from("alexa_telemetry_events").insert({
    user_id: conn.user_id, platform_guid: conn.platform_guid, ...event,
  });
  if (error) {
    if (error.code === "23505") return "duplicate" as const;
    throw new Error(`telemetry insert failed: ${error.message}`);
  }

  const { event_dedupe_hash: _d, alert_token_hash: _a, ...salePayload } = event;
  await stageForSale(db, conn.user_id, acaHash, eventType, salePayload, quality);
  return "inserted" as const;
}

async function syncReminders(db: Db, conn: Row, acaHash: string, sys: Row, source: "REMINDER_WEBHOOK" | "REMINDER_POLL") {
  const token = sys?.apiAccessToken;
  if (!token) return;
  const endpoint = alexaApiEndpoint(sys?.apiEndpoint) ?? alexaApiEndpoint(conn.alexa_api_endpoint) ?? DEFAULT_ALEXA_API_ENDPOINT;
  console.info(`[${TAG}][BEGIN: SyncReminders] source=${source}`);

  const res = await fetch(`${endpoint}/v1/alerts/reminders`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(6000),
  });
  if (res.status === 401 || res.status === 403) {
    await res.body?.cancel();
    await db.from("alexa_connections")
      .update({ reminders_permission_granted: false, last_error: "reminders_permission_missing" })
      .eq("user_id", conn.user_id);
    console.info(`[${TAG}][END: SyncReminders] permission not granted`);
    return;
  }
  if (!res.ok) {
    await res.body?.cancel();
    errorBlock("SyncReminders", `status=${res.status}`);
    await db.from("alexa_connections").update({ last_error: `reminders_fetch_failed (${res.status})` }).eq("user_id", conn.user_id);
    return;
  }

  const data = await res.json().catch(() => ({}));
  const alerts: Row[] = Array.isArray(data?.alerts) ? data.alerts : [];
  let inserted = 0;
  for (const alert of alerts) {
    const reminder = normalizeReminder(alert); // raw text is dropped inside this call
    if (!reminder) continue;
    const { alertToken, updated_key, ...fields } = reminder;
    const outcome = await ingest(db, conn, acaHash, {
      event_dedupe_hash: await hmacHex("alexa-event", `${alertToken}|${fields.adherence_status}|${updated_key}`),
      alert_token_hash: await hmacHex("alexa-alert", alertToken),
      event_source: source,
      ...fields,
    }, "alexa_reminder_state", QUALITY.reminder);
    if (outcome === "inserted") inserted += 1;
  }

  const now = new Date().toISOString();
  await db.from("alexa_connections")
    .update({ reminders_permission_granted: true, last_synced_at: now, last_error: null }).eq("user_id", conn.user_id);
  await db.from("data_connections")
    .update({ sync_status: "ok", last_sync_at: now, last_successful_sync: now, sync_failure_count: 0 })
    .eq("user_id", conn.user_id).eq("connection_type", "alexa");
  console.info(`[${TAG}][END: SyncReminders] reminders=${alerts.length} new=${inserted}`);
}

/** The device's own timezone setting (needs no extra permission). Null when Amazon won't say. */
async function deviceTimezone(endpoint: string, sys: Row): Promise<string | null> {
  const deviceId = sys?.device?.deviceId;
  if (!deviceId || !sys?.apiAccessToken) return null;
  console.info(`[${TAG}][BEGIN: DeviceTimezone]`);
  try {
    const res = await fetch(`${endpoint}/v2/devices/${encodeURIComponent(deviceId)}/settings/System.timeZone`, {
      headers: { Authorization: `Bearer ${sys.apiAccessToken}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      errorBlock("DeviceTimezone", `status=${res.status}`);
      return null;
    }
    const tz = await res.json().catch(() => null);
    console.info(`[${TAG}][END: DeviceTimezone] resolved=${typeof tz === "string"}`);
    return typeof tz === "string" ? tz : null;
  } catch (error) {
    errorBlock("DeviceTimezone", (error as Error)?.message ?? String(error));
    return null;
  }
}

const ROUTINE_HELP = "You can set a daily reminder for medication, water, a workout, bedtime or focus. " +
  "For example, say: remind me to take my medication at 8 a.m.";
const PERMISSION_PROMPT = "I need permission to manage reminders. I've sent a card to your Alexa app so you can turn it on.";

function spokenTime(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "a.m." : "p.m."}`;
}

/** In-session reminder creation. Returns the spoken reply; only status codes are logged. */
async function createRoutineReminder(db: Db, conn: Row, acaHash: string, request: Row, sys: Row): Promise<[string, Response]> {
  const routine = normalizeRoutineReminder(request?.intent?.slots);
  if (!routine.ok) {
    return [`routine reminder rejected (${routine.reason})`, speak(
      routine.reason === "time" ? "What time should I remind you each day? For example, 8 a.m." : ROUTINE_HELP,
      { end: false, reprompt: ROUTINE_HELP },
    )];
  }
  const askPermission = async (): Promise<Response> => {
    await db.from("alexa_connections")
      .update({ reminders_permission_granted: false, last_error: "reminders_permission_missing" })
      .eq("user_id", conn.user_id);
    return speak(PERMISSION_PROMPT, { card: { type: "AskForPermissionsConsent", permissions: [REMINDERS_SCOPE] } });
  };
  if (!sys?.apiAccessToken) return ["routine reminder: no api token, asked for permission", await askPermission()];

  const endpoint = alexaApiEndpoint(sys?.apiEndpoint) ?? alexaApiEndpoint(conn.alexa_api_endpoint) ?? DEFAULT_ALEXA_API_ENDPOINT;
  const tz = await deviceTimezone(endpoint, sys);
  const payload = tz ? buildRoutineReminderRequest(routine, tz, String(request?.locale ?? ""), new Date()) : null;
  if (!payload) {
    return ["routine reminder: timezone unavailable", speak("I couldn't read this device's time zone, so I didn't set the reminder. Please try again.")];
  }

  console.info(`[${TAG}][BEGIN: CreateReminder] category=${routine.routine_category}`);
  let res: Response;
  try {
    res = await fetch(`${endpoint}/v1/alerts/reminders`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sys.apiAccessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000),
    });
  } catch (error) {
    errorBlock("CreateReminder", (error as Error)?.message ?? String(error));
    return ["routine reminder: request failed", speak("I couldn't reach Alexa reminders just now. Please try again.")];
  }

  if (res.ok) {
    await res.body?.cancel();
    console.info(`[${TAG}][END: CreateReminder] status=${res.status}`);
    await db.from("alexa_connections")
      .update({ reminders_permission_granted: true, last_error: null }).eq("user_id", conn.user_id);
    // The new reminder's state enters the pipeline through the same Zero-PII list sync as every other one.
    background(syncReminders(db, conn, acaHash, sys, "REMINDER_POLL"));
    return ["routine reminder created", speak(
      `Done. I'll remind you every day at ${spokenTime(routine.time)}.`,
    )];
  }

  const failure = await res.json().catch(() => ({}));
  const code = /^[A-Z_]{3,40}$/.test(String(failure?.code ?? "")) ? String(failure.code) : "none";
  errorBlock("CreateReminder", `status=${res.status} code=${code}`);
  console.info(`[${TAG}][END: CreateReminder] status=${res.status}`);
  if (res.status === 403 && code === "MAX_REMINDERS_EXCEEDED") {
    return ["routine reminder: limit reached", speak("You've reached the reminder limit for this skill. Delete one in the Alexa app and try again.")];
  }
  if (res.status === 403 && code === "DEVICE_NOT_SUPPORTED") {
    return ["routine reminder: device unsupported", speak("This device doesn't support reminders. Please try from an Echo device.")];
  }
  if (res.status === 401 || res.status === 403) return ["routine reminder: asked for permission", await askPermission()];
  return ["routine reminder: rejected", speak("Alexa couldn't set that reminder. Please try again in a moment.")];
}

const NOT_LINKED = "To use Life by IDIA with Alexa, open the Life by IDIA app, go to Data, and connect Alexa.";
const CHECKIN_HELP = "You can log energy, mood, stress, focus or recovery with a score from 1 to 10. For example, say: my energy is 8.";

// deno-lint-ignore no-explicit-any
async function handle(body: any): Promise<Response> {
  const request = body?.request ?? {};
  const type = String(request.type ?? "");
  const sys: Row = body?.context?.System ?? {};
  const db = serviceClient();
  console.info(`[${TAG}][BEGIN: Handle] type=${type}`);

  const alexaUserId: string | null = sys?.user?.userId ?? null;
  const accessToken: string | null = sys?.user?.accessToken ?? request?.body?.accessToken ?? null;
  const conn = await resolveConnection(db, accessToken, alexaUserId);
  if (conn && alexaUserId) await captureAccount(db, conn, alexaUserId, sys?.apiEndpoint);
  const dc = conn ? await dataConnection(db, conn.user_id) : null;
  const live = !!conn && conn.status === "active" && dc?.is_active === true;
  const done = (note: string, response: Response = json({})) => {
    console.info(`[${TAG}][END: Handle] type=${type} ${note}`);
    return response;
  };

  // ── Skill lifecycle events ─────────────────────────────────────────
  if (type === "AlexaSkillEvent.SkillAccountLinked") {
    if (conn) await db.from("alexa_connections").update({ status: "active", last_error: null }).eq("user_id", conn.user_id);
    return done(conn ? "account linked" : "no matching account");
  }
  if (type === "AlexaSkillEvent.SkillDisabled") {
    // Amazon sends no token with this event: the hashed Amazon account is the only match.
    const disabled = alexaUserId ? await resolveConnection(db, null, alexaUserId) : null;
    if (disabled) {
      console.info(`[${TAG}][BEGIN: SkillDisabledCleanup]`);
      const { error: connError } = await db.from("alexa_connections").update({
        status: "disabled", access_token_hash: null, access_token_expires_at: null, refresh_token_hash: null,
        reminders_permission_granted: false,
      }).eq("alexa_user_id_hash", disabled.alexa_user_id_hash);
      if (connError) errorBlock("SkillDisabledCleanup.Connection", connError.message);
      const { error: dcError } = await db.from("data_connections").update({ is_active: false })
        .eq("user_id", disabled.user_id).eq("connection_type", "alexa");
      if (dcError) errorBlock("SkillDisabledCleanup.DataConnection", dcError.message);
      console.info(`[${TAG}][END: SkillDisabledCleanup]`);
    }
    return done(disabled ? "skill disabled" : "no matching account");
  }
  if (type === "AlexaSkillEvent.SkillPermissionAccepted" || type === "AlexaSkillEvent.SkillPermissionChanged") {
    const scopes: string[] = (request?.body?.acceptedPermissions ?? []).map((p: Row) => String(p?.scope ?? ""));
    const granted = scopes.includes(REMINDERS_SCOPE);
    if (conn) {
      await db.from("alexa_connections").update({ reminders_permission_granted: granted }).eq("user_id", conn.user_id);
    }
    return done(`reminders permission=${granted}`);
  }

  // ── Reminder events and scheduled sync messages ────────────────────
  if (type.startsWith("Reminders.") || type === "Messaging.MessageReceived") {
    if (!conn || !live) return done("ignored: no active connection");
    const acaHash = await consentHash(db, conn.user_id);
    if (!acaHash) {
      errorBlock("ResolveACA", "no consent artifact for Alexa - refusing ingest");
      return done("ignored: missing consent artifact");
    }
    const source = type.startsWith("Reminders.") ? "REMINDER_WEBHOOK" : "REMINDER_POLL";
    if (type === "Reminders.ReminderDeleted") {
      const tokens: string[] = Array.isArray(request?.body?.alertTokens) ? request.body.alertTokens : [];
      for (const alertToken of tokens) {
        await ingest(db, conn, acaHash, {
          event_dedupe_hash: await hmacHex("alexa-event", `${alertToken}|DELETED`),
          alert_token_hash: await hmacHex("alexa-alert", alertToken),
          event_source: "REMINDER_WEBHOOK",
          adherence_status: "DELETED",
          recorded_at: new Date(Date.parse(String(request.timestamp)) || Date.now()).toISOString(),
        }, "alexa_reminder_state", QUALITY.reminder);
      }
    }
    await syncReminders(db, conn, acaHash, sys, source);
    return done("reminders processed");
  }

  // ── Voice ──────────────────────────────────────────────────────────
  if (type === "SessionEndedRequest") return done("session ended", json({ version: "1.0", response: {} }));
  if (!conn || !live) return done("not linked", speak(NOT_LINKED, { card: { type: "LinkAccount" } }));

  if (type === "LaunchRequest") {
    const acaHash = await consentHash(db, conn.user_id);
    if (acaHash) background(syncReminders(db, conn, acaHash, sys, "REMINDER_POLL"));
    return done("launch", speak(`Welcome to Life by IDIA. ${CHECKIN_HELP}`, { end: false, reprompt: CHECKIN_HELP }));
  }

  if (type === "IntentRequest") {
    const intent = String(request?.intent?.name ?? "");
    if (intent === "LogCheckInIntent") {
      const acaHash = await consentHash(db, conn.user_id);
      if (!acaHash) {
        errorBlock("ResolveACA", "no consent artifact for Alexa - refusing ingest");
        return done("missing consent artifact", speak("I can't log that yet. Please reconnect Alexa in the Life by IDIA app."));
      }
      const checkIn = normalizeCheckIn(request?.intent?.slots);
      if (!checkIn.ok) {
        return done(`check-in rejected (${checkIn.reason})`, speak(
          checkIn.reason === "score" ? "I need a whole number from 1 to 10. What's your score?" : CHECKIN_HELP,
          { end: false, reprompt: CHECKIN_HELP },
        ));
      }
      const outcome = await ingest(db, conn, acaHash, {
        event_dedupe_hash: await hmacHex("alexa-event", `checkin|${request.requestId}`),
        event_source: "VOICE_CHECKIN",
        telemetry_type: checkIn.telemetry_type,
        metric_value: checkIn.metric_value,
        context_tag: checkIn.context_tag,
        recorded_at: new Date(Date.parse(String(request.timestamp))).toISOString(),
      }, "alexa_voice_checkin", QUALITY.checkin);
      background(syncReminders(db, conn, acaHash, sys, "REMINDER_POLL"));
      return done(`check-in ${outcome}`, speak(`Logged. ${checkIn.telemetry_type} ${checkIn.metric_value} out of 10.`));
    }
    if (intent === "CreateRoutineReminderIntent") {
      const acaHash = await consentHash(db, conn.user_id);
      if (!acaHash) {
        errorBlock("ResolveACA", "no consent artifact for Alexa - refusing reminder");
        return done("missing consent artifact", speak("I can't set that yet. Please reconnect Alexa in the Life by IDIA app."));
      }
      const [note, response] = await createRoutineReminder(db, conn, acaHash, request, sys);
      return done(note, response);
    }
    if (intent === "AMAZON.HelpIntent") {
      return done("help", speak(`${CHECKIN_HELP} ${ROUTINE_HELP}`, { end: false, reprompt: CHECKIN_HELP }));
    }
    if (intent === "AMAZON.StopIntent" || intent === "AMAZON.CancelIntent") return done("stop", speak("Goodbye."));
    return done("fallback", speak(`Sorry, I didn't catch that. ${CHECKIN_HELP}`, { end: false, reprompt: CHECKIN_HELP }));
  }

  return done("unhandled type");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const started = Date.now();
  console.info(`[${TAG}][BEGIN: Request]`);

  const cfg = readConfig(TAG, ["ALEXA_SKILL_ID", "ALEXA_VAULT_KEY"] as const);
  if (cfg.missing.length) return configError(TAG, cfg.missing);

  // Signature covers the exact bytes Amazon sent: read them before any parsing.
  const rawBody = new Uint8Array(await req.arrayBuffer());
  // deno-lint-ignore no-explicit-any
  let body: any;
  try {
    console.info(`[${TAG}][BEGIN: Verify]`);
    body = await verifyAlexaRequest({
      certUrl: req.headers.get("SignatureCertChainUrl"),
      signature: req.headers.get("Signature-256"),
      rawBody,
      skillId: cfg.values.ALEXA_SKILL_ID,
    });
    console.info(`[${TAG}][END: Verify] ok`);
  } catch (error) {
    const code = error instanceof AlexaVerificationError ? error.code : "verification_failed";
    errorBlock("Verify", `${code}: ${(error as Error)?.message ?? ""}`);
    return json({ error: code }, 400);
  }

  try {
    const response = await handle(body);
    console.info(`[${TAG}][END: Request] ms=${Date.now() - started}`);
    return response;
  } catch (error) {
    errorBlock("Handle", (error as Error)?.message ?? String(error));
    const type = String(body?.request?.type ?? "");
    if (type === "LaunchRequest" || type === "IntentRequest") {
      return speak("Sorry, Life by IDIA had a problem. Please try again in a moment.");
    }
    return json({ error: "unexpected_error" }, 500);
  }
});
