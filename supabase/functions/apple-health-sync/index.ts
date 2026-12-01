// Canonical ingestion path: apple-health-sync → raw_health_data → (trigger) → staged_health_data → best-friend-ai
//
// Response contract: this function ACKNOWLEDGES fast and finishes the heavy
// insert work in the background (EdgeRuntime.waitUntil). A full HealthKit
// firehose can exceed the isolate's wall-clock budget if the response waits on
// every chunk — that is what left the native shell spinning forever even though
// the rows landed in staged_health_data.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };

const reply = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: jsonHeaders });

// Map Apple HealthKit & Android Health Connect identifiers to internal schema keys
// Expanded to include the High-Fidelity Discovery labels from Swift & Kotlin
const healthKitKeyMapping: Record<string, string> = {
  HKQuantityTypeIdentifierStepCount: "steps",
  HKQuantityTypeIdentifierDistanceWalkingRunning: "distanceWalkingRunning",
  HKQuantityTypeIdentifierDistanceCycling: "distanceCycling",
  HKQuantityTypeIdentifierFlightsClimbed: "flightsClimbed",
  HKQuantityTypeIdentifierActiveEnergyBurned: "calories",
  HKQuantityTypeIdentifierBasalEnergyBurned: "basalEnergy",
  HKQuantityTypeIdentifierAppleExerciseTime: "exerciseTime",
  HKQuantityTypeIdentifierHeartRate: "heartRate",
  HKQuantityTypeIdentifierHeartRateVariabilitySDNN: "hrv",
  HKQuantityTypeIdentifierRestingHeartRate: "restingHR",
  HKQuantityTypeIdentifierOxygenSaturation: "bloodOxygen",
  HKQuantityTypeIdentifierBloodPressureSystolic: "bpSystolic",
  HKQuantityTypeIdentifierBloodPressureDiastolic: "bpDiastolic",
  HKQuantityTypeIdentifierRespiratoryRate: "respiratoryRate",
  HKQuantityTypeIdentifierBodyTemperature: "bodyTemp",
  HKQuantityTypeIdentifierVO2Max: "vo2max",
  HKQuantityTypeIdentifierHeight: "height",
  HKQuantityTypeIdentifierBodyMass: "weight",
  HKQuantityTypeIdentifierBodyMassIndex: "bodyMassIndex",
  HKQuantityTypeIdentifierBodyFatPercentage: "bodyFatPercentage",
  HKQuantityTypeIdentifierLeanBodyMass: "leanBodyMass",
  HKQuantityTypeIdentifierWaistCircumference: "waistCircumference",
  HKQuantityTypeIdentifierDietaryEnergyConsumed: "dietaryEnergyConsumed",
  HKQuantityTypeIdentifierDietaryFatTotal: "totalFat",
  HKQuantityTypeIdentifierDietaryFatSaturated: "saturatedFat",
  HKQuantityTypeIdentifierDietaryCarbohydrates: "carbohydrates",
  HKQuantityTypeIdentifierDietaryFiber: "fiber",
  HKQuantityTypeIdentifierDietarySugar: "sugar",
  HKQuantityTypeIdentifierDietaryProtein: "protein",
  HKQuantityTypeIdentifierDietaryWater: "water",
  HKQuantityTypeIdentifierDietaryCaffeine: "caffeine",
  HKQuantityTypeIdentifierWalkingSpeed: "walkingSpeed",
  HKQuantityTypeIdentifierWalkingStepLength: "stepLength",
  HKQuantityTypeIdentifierWalkingAsymmetryPercentage: "walkingAsymmetry",
  HKQuantityTypeIdentifierWalkingDoubleSupportPercentage: "doubleSupport",
  HKQuantityTypeIdentifierAppleWalkingSteadiness: "steadiness",
  HKQuantityTypeIdentifierEnvironmentalAudioExposure: "noiseLevel",
  HKQuantityTypeIdentifierUVExposure: "uvExposure",
  HKCategoryTypeIdentifierSleepAnalysis: "sleep",
  HKCategoryTypeIdentifierMindfulSession: "mindfulSession",
  HKCategoryTypeIdentifierMenstrualFlow: "menstrualFlow",
  HKQuantityTypeIdentifierBasalBodyTemperature: "basalBodyTemperature",
  HKWorkoutTypeIdentifier: "workouts",
  // Direct Bridge Mapping for Tactical Labels (iOS Swift + Android Health Connect)
  steps: "steps",
  heartRate: "heartRate",
  hrv: "hrv",
  restingHR: "restingHR",
  bloodOxygen: "bloodOxygen",
  oxygenSaturation: "bloodOxygen",
  bloodOxygenSaturation: "bloodOxygen",
  respiratoryRate: "respiratoryRate",
  walkingSpeed: "walkingSpeed",
  stepLength: "stepLength",
  walkingAsymmetry: "walkingAsymmetry",
  doubleSupport: "doubleSupport",
  steadiness: "steadiness",
  calories: "calories",
  basalEnergy: "basalEnergy",
  noiseLevel: "noiseLevel",
  uvExposure: "uvExposure",
  bodyTemp: "bodyTemp",
  vo2max: "vo2max",
  bpSystolic: "bpSystolic",
  bpDiastolic: "bpDiastolic",
  bloodPressureSystolic: "bpSystolic",
  bloodPressureDiastolic: "bpDiastolic",
  sleep: "sleep",
  sleepAnalysis: "sleep",
};

// EXPANDED WHITELIST: The complete Discovery Set from Swift & Health Connect
const healthDataTypes = [
  "steps",
  "heartRate",
  "hrv",
  "restingHR",
  "walkingHeartRateAverage",
  "bloodOxygen",
  "bloodOxygenSaturation",
  "respiratoryRate",
  "walkingSpeed",
  "stepLength",
  "walkingAsymmetry",
  "doubleSupport",
  "steadiness",
  "stairAscentSpeed",
  "stairDescentSpeed",
  "sixMinuteWalkDistance",
  "calories",
  "basalEnergy",
  "noiseLevel",
  "headphoneAudioExposure",
  "uvExposure",
  "bodyTemp",
  "basalBodyTemperature",
  "wristTemp",
  "timeInDaylight",
  "bloodGlucose",
  "electrodermalActivity",
  "vo2max",
  "bpSystolic",
  "bpDiastolic",
  "sleep",
  "sleepAnalysis",
  "mindfulSession",
  "menstrualFlow",
  "standHour",
  "standTime",
  "distanceWalkingRunning",
  "distanceCycling",
  "flightsClimbed",
  "exerciseTime",
  "height",
  "weight",
  "bodyMassIndex",
  "bodyFatPercentage",
  "leanBodyMass",
  "waistCircumference",
  "dietaryEnergyConsumed",
  "totalFat",
  "saturatedFat",
  "carbohydrates",
  "fiber",
  "sugar",
  "protein",
  "water",
  "caffeine",
  "workouts",
];

const CHUNK_SIZE = 250;
const CONCURRENCY = 4;

/** Defensive scale normalization (e.g., converts legacy 0.98 SpO2 decimal to 98.0 percentage). */
function normalizeMetricValue(dataType: string, rawValue: unknown, reqId: string): unknown {
  if (dataType === "bloodOxygen" || dataType === "bloodOxygenSaturation") {
    const num = typeof rawValue === "number" ? rawValue : typeof rawValue === "string" ? Number(rawValue) : NaN;
    if (Number.isFinite(num) && num > 0 && num <= 1.0) {
      const scaled = Math.round(num * 10000) / 100;
      console.log(
        `[TRACE: Edge.Normalize.SpO2] ${reqId} scaled fractional bloodOxygen ${num} -> ${scaled}`,
      );
      return scaled;
    }
  }
  return rawValue;
}

/** Background writer — runs AFTER the response has been flushed. */
async function drainInserts(supabase: any, records: any[], reqId: string) {
  console.log(`[BEGIN: Edge.ChunkedInsert] ${reqId} draining ${records.length} records.`);
  let inserted = 0;
  let rejected = 0;

  const chunks: any[][] = [];
  for (let i = 0; i < records.length; i += CHUNK_SIZE) chunks.push(records.slice(i, i + CHUNK_SIZE));
  console.log(`[TRACE: Edge.ChunkedInsert.Plan] ${reqId} totalChunks=${chunks.length} chunkSize=${CHUNK_SIZE} concurrency=${CONCURRENCY}.`);

  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    const batch = chunks.slice(i, i + CONCURRENCY);
    console.log(`[BEGIN: Edge.Batch_${i}] ${reqId} executing ${batch.length} concurrent chunk insert(s).`);

    const results = await Promise.allSettled(
      batch.map((chunk, idx) => {
        const chunkIndex = i + idx;
        console.log(`[BEGIN: Edge.Chunk_${chunkIndex}] ${reqId} inserting ${chunk.length} rows.`);
        return supabase.from("raw_health_data").insert(chunk);
      }),
    );

    results.forEach((r, idx) => {
      const chunkIndex = i + idx;
      const size = batch[idx].length;
      if (r.status === "rejected") {
        rejected += size;
        console.error(`--- BEGIN ERROR HANDLING: Edge.Chunk_${chunkIndex}.Rejected ---`);
        console.error(`🚨 [FATAL: Edge.Chunk_${chunkIndex}] ${reqId} promise threw while inserting ${size} rows:`, r.reason);
        console.error(`🚨 [END: Edge.Chunk_${chunkIndex}.Error] ${reqId} -> Silent stall prevented: continuing remaining chunks.`);
        console.error(`--- END ERROR HANDLING: Edge.Chunk_${chunkIndex}.Rejected ---`);
        return;
      }
      const err = (r.value as any)?.error;
      if (err) {
        rejected += size;
        console.error(`--- BEGIN ERROR HANDLING: Edge.Chunk_${chunkIndex}.SupabaseError ---`);
        console.error(`🚨 [ERROR: Edge.Chunk_${chunkIndex}] ${reqId} Supabase rejected ${size} rows:`, JSON.stringify(err));
        console.error(`🚨 [END: Edge.Chunk_${chunkIndex}.Error] ${reqId} -> Rows in this chunk were not written to raw_health_data.`);
        console.error(`--- END ERROR HANDLING: Edge.Chunk_${chunkIndex}.SupabaseError ---`);
        return;
      }
      inserted += size;
      console.log(`[END: Edge.Chunk_${chunkIndex}] ${reqId} inserted ${size} rows.`);
    });

    console.log(`[END: Edge.Batch_${i}] ${reqId} runningTotals inserted=${inserted} rejected=${rejected}.`);
  }

  console.log(`[END: Edge.ChunkedInsert] ${reqId} inserted=${inserted} rejected=${rejected}.`);
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const reqId = crypto.randomUUID().substring(0, 8);
  const url = new URL(req.url);

  // Reachability probe — no DB, no auth, no payload.
  if (url.searchParams.get("ping") === "1") {
    console.log(`[PING: Edge.Execution] ${reqId} reachability probe.`);
    return reply({ ok: true, request_id: reqId, ts: new Date().toISOString() });
  }

  console.log(
    `[BEGIN: Edge.Execution] ${reqId} method=${req.method} len=${req.headers.get("content-length") ?? "?"} headers=${[
      ...req.headers.keys(),
    ].join(",")}`,
  );

  try {
    console.log(`[BEGIN: Edge.EnvVerification] ${reqId}`);
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !supabaseKey) {
      console.error(`--- BEGIN ERROR HANDLING: Edge.EnvVerification ---`);
      console.error(`🚨 [FATAL: Edge.EnvVerification] ${reqId} Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.`);
      console.error(`--- END ERROR HANDLING: Edge.EnvVerification ---`);
      throw new Error("Missing Supabase configuration");
    }

    const supabase = createClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: `Bearer ${supabaseKey}` } },
    });
    console.log(`[END: Edge.EnvVerification] ${reqId} client instantiated.`);

    // Granular parse — never swallow OOM / malformed payloads behind .catch(() => ({}))
    console.log(`[BEGIN: Edge.RequestParse] ${reqId}`);
    let rawBody: any;
    try {
      rawBody = await req.json();
    } catch (parseErr) {
      console.error(`--- BEGIN ERROR HANDLING: Edge.RequestParse ---`);
      console.error(`🚨 [FATAL: Edge.RequestParse] ${reqId} payload unreadable:`, parseErr);
      console.error(`🚨 [END: Edge.RequestParse.Error] ${reqId} -> Returning HTTP 400.`);
      console.error(`--- END ERROR HANDLING: Edge.RequestParse ---`);
      return reply(
        {
          success: false,
          request_id: reqId,
          error: "Invalid or excessively large JSON payload.",
        },
        400,
      );
    }
    console.log(`[END: Edge.RequestParse] ${reqId} keys=${Object.keys(rawBody || {}).join(",")}`);

    console.log(`[BEGIN: Edge.DataExtraction] ${reqId}`);
    const userId = rawBody.user_id || rawBody.userId || rawBody.config?.user_id || url.searchParams.get("user_id");
    const acaHash =
      url.searchParams.get("aca_hash_key") || rawBody.aca_hash_key || rawBody.aca_hash || rawBody.acaHash;

    let healthData =
      rawBody.data ||
      rawBody.apple_health_data ||
      rawBody.healthData ||
      rawBody.health_data ||
      rawBody.samples ||
      rawBody.config?.apple_health_data ||
      rawBody.config?.healthData ||
      rawBody.config?.health_data;

    // Root-level check for flat structures
    if (
      !healthData ||
      (typeof healthData === "object" && !Array.isArray(healthData) && Object.keys(healthData).length === 0)
    ) {
      const allKnownKeys = [...Object.keys(healthKitKeyMapping), ...Object.values(healthKitKeyMapping)];
      const rootHealthData: Record<string, any> = {};
      for (const key of Object.keys(rawBody)) {
        if (allKnownKeys.includes(key)) rootHealthData[key] = rawBody[key];
      }
      if (Object.keys(rootHealthData).length > 0) healthData = rootHealthData;
    }

    const receivedCount = Array.isArray(healthData)
      ? healthData.length
      : healthData && typeof healthData === "object"
        ? Object.keys(healthData).length
        : 0;
    console.log(
      `[END: Edge.DataExtraction] ${reqId} shape=${Array.isArray(healthData) ? "firehose" : healthData ? "object" : "null"} received=${receivedCount}`,
    );

    if (!userId) {
      console.error(`--- BEGIN ERROR HANDLING: Edge.Validation.UserId ---`);
      console.error(`🚨 [FATAL: Edge.Validation] ${reqId} user_id missing.`);
      console.error(`🚨 [END: Edge.Validation.Error] ${reqId} -> Returning HTTP 400.`);
      console.error(`--- END ERROR HANDLING: Edge.Validation.UserId ---`);
      return reply({ success: false, request_id: reqId, error: "Missing required field: user_id" }, 400);
    }

    if (!acaHash) {
      console.error(`--- BEGIN ERROR HANDLING: Edge.Validation.AcaHash ---`);
      console.error(`🚨 [FATAL: Edge.Validation] ${reqId} aca_hash_key missing.`);
      console.error(`🚨 [END: Edge.Validation.Error] ${reqId} -> Returning HTTP 400.`);
      console.error(`--- END ERROR HANDLING: Edge.Validation.AcaHash ---`);
      return reply(
        {
          success: false,
          request_id: reqId,
          error: "Missing required field: aca_hash_key. DELT Protocol requires a valid audit anchor.",
        },
        400,
      );
    }

    // ── DELT / ACA verification ───────────────────────────────────────────────
    console.log(`[BEGIN: Edge.DELT_Verify] ${reqId} resolving platform_guid.`);
    const { data: profile, error: profileErr } = await supabase
      .from("profiles")
      .select("platform_guid")
      .eq("user_id", userId)
      .maybeSingle();
    if (profileErr) {
      console.error(`--- BEGIN ERROR HANDLING: Edge.DELT_Verify.Profile ---`);
      console.error(`🚨 [ERROR: Edge.DELT_Verify.Profile] ${reqId}`, profileErr);
      console.error(`--- END ERROR HANDLING: Edge.DELT_Verify.Profile ---`);
    }

    const platformGuid = profile?.platform_guid;
    if (!platformGuid) {
      console.error(`--- BEGIN ERROR HANDLING: Edge.DELT_Verify.NoProfile ---`);
      console.error(`🚨 [FATAL: Edge.DELT_Verify] ${reqId} no platform_guid for user ${userId}.`);
      console.error(`🚨 [END: Edge.DELT_Verify.Error] ${reqId} -> Returning HTTP 403.`);
      console.error(`--- END ERROR HANDLING: Edge.DELT_Verify.NoProfile ---`);
      return reply({ success: false, request_id: reqId, error: "No profile/platform_guid found for user" }, 403);
    }

    console.log(`[BEGIN: Edge.DELT_Verify.ACA] ${reqId} hash=${String(acaHash).substring(0, 12)}…`);
    const { data: acaRecord, error: acaErr } = await supabase
      .from("user_aca_records")
      .select("id, platform_guid")
      .eq("aca_hash_key", acaHash)
      .maybeSingle();
    if (acaErr) {
      console.error(`--- BEGIN ERROR HANDLING: Edge.DELT_Verify.ACAQuery ---`);
      console.error(`🚨 [ERROR: Edge.DELT_Verify.ACA] ${reqId}`, acaErr);
      console.error(`--- END ERROR HANDLING: Edge.DELT_Verify.ACAQuery ---`);
    }

    if (!acaRecord) {
      console.error(`--- BEGIN ERROR HANDLING: Edge.DELT_Verify.NoACARecord ---`);
      console.error(`🚨 [FATAL: Edge.DELT_Verify.ACA] ${reqId} no audit record for this hash.`);
      console.error(`🚨 [END: Edge.DELT_Verify.ACA.Error] ${reqId} -> Returning HTTP 403.`);
      console.error(`--- END ERROR HANDLING: Edge.DELT_Verify.NoACARecord ---`);
      return reply(
        {
          success: false,
          request_id: reqId,
          error: "DELT Protocol Verification Failed: no audit record matches this consent hash.",
        },
        403,
      );
    }
    if (acaRecord.platform_guid && String(acaRecord.platform_guid) !== String(platformGuid)) {
      console.error(`--- BEGIN ERROR HANDLING: Edge.DELT_Verify.GuidMismatch ---`);
      console.error(`🚨 [FATAL: Edge.DELT_Verify.ACA] ${reqId} platform_guid mismatch on audit record.`);
      console.error(`🚨 [END: Edge.DELT_Verify.ACA.Error] ${reqId} -> Returning HTTP 403.`);
      console.error(`--- END ERROR HANDLING: Edge.DELT_Verify.GuidMismatch ---`);
      return reply(
        {
          success: false,
          request_id: reqId,
          error: "DELT Protocol Verification Failed: consent artifact belongs to a different platform identity.",
        },
        403,
      );
    }
    console.log(`[END: Edge.DELT_Verify] ${reqId} DELT cleared.`);

    // ── Normalize + build rows ────────────────────────────────────────────────
    console.log(`[BEGIN: Edge.DataTransformation] ${reqId}`);
    const processableData: Record<string, any> = {};
    if (healthData && typeof healthData === "object" && !Array.isArray(healthData)) {
      for (const key of Object.keys(healthData)) {
        processableData[healthKitKeyMapping[key] || key] = healthData[key];
      }
    }

    const recordsToInsert: any[] = [];
    const acceptedTypeCounts: Record<string, number> = {};
    const skippedRawTypes = new Set<string>();
    let skipped = 0;

    // CASE 1: native firehose array (iOS Swift Anchored Engine)
    if (Array.isArray(healthData)) {
      for (const item of healthData) {
        const rawType = item?.dataType || item?.type || item?.typeIdentifier;
        const dataType = healthKitKeyMapping[rawType] || rawType;

        if (!dataType || !healthDataTypes.includes(dataType)) {
          skipped++;
          skippedRawTypes.add(String(rawType ?? "undefined"));
          continue;
        }

        const rawValue = typeof item === "object" && item !== null && item.value !== undefined ? item.value : item;
        const actualValue = normalizeMetricValue(dataType, rawValue, reqId);
        const parsedSteps = dataType === "steps" ? parseInt(String(actualValue)) : NaN;
        const itemMeta = item?.metadata && typeof item.metadata === "object" ? item.metadata : {};
        const startDate = item?.startDate || item?.date || itemMeta?.startDate || null;
        const endDate = item?.endDate || itemMeta?.endDate || null;

        recordsToInsert.push({
          user_id: userId,
          aca_hash_key: acaHash,
          device_type: "Apple Health",
          raw_payload: {
            dataType,
            value: actualValue,
            unit: item?.unit || itemMeta?.unit || null,
            startDate,
            endDate,
            sourceBundle: item?.sourceBundle || itemMeta?.src_source_bundle || "com.apple.health",
            sourceName: item?.sourceName || itemMeta?.src_source_name || itemMeta?.src_device || "Apple Health",
            metadata: itemMeta,
            src_v: itemMeta?.src_v || "Native-PureAlpha",
          },
          recorded_at: startDate || new Date().toISOString(),
          processing_status: "pending",
          processed: false,
          step_count: Number.isNaN(parsedSteps) ? null : parsedSteps,
        });

        acceptedTypeCounts[dataType] = (acceptedTypeCounts[dataType] || 0) + 1;
      }
    }
    // CASE 2: structured object (legacy / web / Android Health Connect flat telemetry)
    else {
      for (const dataType of healthDataTypes) {
        if (processableData[dataType] === undefined || processableData[dataType] === null) continue;
        const dataArray = Array.isArray(processableData[dataType])
          ? processableData[dataType]
          : [processableData[dataType]];

        for (const record of dataArray) {
          const isObj = typeof record === "object" && record !== null;
          const rawValue = isObj && record.value !== undefined ? record.value : record;
          const actualValue = normalizeMetricValue(dataType, rawValue, reqId);

          const healthRecord: any = {
            user_id: userId,
            aca_hash_key: acaHash,
            device_type: "Apple Health",
            raw_payload: {
              dataType,
              value: actualValue,
              unit: isObj ? record.unit || null : null,
              startDate: isObj ? record.startDate || record.date : null,
              endDate: isObj ? record.endDate || record.date : null,
              sourceBundle: isObj ? record.sourceBundle || "com.apple.health" : "com.apple.health",
              sourceName: isObj ? record.sourceName || "Apple Health" : "Apple Health",
              metadata: isObj ? record.metadata || {} : {},
              originalRecord: isObj ? record : { value: actualValue },
            },
            recorded_at: (isObj ? record.startDate || record.date : null) || new Date().toISOString(),
            processing_status: "pending",
            processed: false,
          };

          if (dataType === "steps" && actualValue !== undefined && actualValue !== null) {
            const parsed = parseInt(String(actualValue));
            if (!Number.isNaN(parsed)) healthRecord.step_count = parsed;
          }

          recordsToInsert.push(healthRecord);
          acceptedTypeCounts[dataType] = (acceptedTypeCounts[dataType] || 0) + 1;
        }
      }
    }

    // Workouts keep their original shape
    if (processableData.workouts && Array.isArray(processableData.workouts)) {
      for (const workout of processableData.workouts) {
        recordsToInsert.push({
          user_id: userId,
          aca_hash_key: acaHash,
          device_type: "Apple Health",
          raw_payload: {
            dataType: "workout",
            workoutActivityType: workout.workoutActivityType,
            duration: workout.duration,
            totalEnergyBurned: workout.totalEnergyBurned,
            totalDistance: workout.totalDistance,
            startDate: workout.startDate,
            endDate: workout.endDate,
            sourceBundle: workout.sourceBundle || "com.apple.health",
            heartRateSamples: workout.heartRateSamples || [],
            route: workout.route || null,
            metadata: workout.metadata || {},
            originalRecord: workout,
          },
          recorded_at: workout.startDate || new Date().toISOString(),
          processing_status: "pending",
          processed: false,
        });
        acceptedTypeCounts["workout"] = (acceptedTypeCounts["workout"] || 0) + 1;
      }
    }

    if (skipped > 0) {
      console.warn(
        `--- BEGIN ERROR HANDLING: Edge.DataTransformation.SkippedKeys ---\n⚠️ [WARN: Edge.DataTransformation] ${reqId} skipped=${skipped} unrecognized types=[${[...skippedRawTypes].join(", ")}]\n--- END ERROR HANDLING: Edge.DataTransformation.SkippedKeys ---`,
      );
    }

    console.log(
      `[END: Edge.DataTransformation] ${reqId} accepted=${recordsToInsert.length} skipped=${skipped} received=${receivedCount} byType=${JSON.stringify(acceptedTypeCounts)}`,
    );

    if (recordsToInsert.length === 0) {
      console.log(`[ACTION: Edge.EarlyExit] ${reqId} nothing actionable.`);
      return reply({
        success: true,
        request_id: reqId,
        message: "No actionable health data found",
        received_count: receivedCount,
        accepted: 0,
        skipped,
        processed_count: 0,
      });
    }

    // Stamp the connection BEFORE the heavy write so the app's realtime/poll
    // watcher on data_connections can close the modal even if the client
    // dropped the HTTP response.
    console.log(`[BEGIN: Edge.StatusUpsert] ${reqId}`);
    const payloadSource = String(rawBody.source || rawBody.config?.source || "apple_health").toLowerCase();
    const isHealthConnect = payloadSource.includes("health_connect") || payloadSource.includes("android");
    const { error: connError } = await supabase.from("data_connections").upsert(
      {
        user_id: userId,
        connection_type: isHealthConnect ? "health_connect" : "apple_health",
        connection_name: isHealthConnect ? "Health Connect" : "Apple Health",
        is_active: true,
        last_sync_at: new Date().toISOString(),
      },
      { onConflict: "user_id,connection_type" },
    );
    if (connError) {
      console.error(`--- BEGIN ERROR HANDLING: Edge.StatusUpsert ---`);
      console.error(`🚨 [ERROR: Edge.StatusUpsert] ${reqId} data_connections upsert failed:`, connError);
      console.error(`--- END ERROR HANDLING: Edge.StatusUpsert ---`);
    }
    console.log(`[END: Edge.StatusUpsert] ${reqId}`);

    // Acknowledge now; drain in the background.
    console.log(`[BEGIN: Edge.BackgroundSchedule] ${reqId} scheduling drainInserts for ${recordsToInsert.length} rows.`);
    const drain = drainInserts(supabase, recordsToInsert, reqId).catch((e) => {
      console.error(`--- BEGIN ERROR HANDLING: Edge.ChunkedInsert.Unhandled ---`);
      console.error(`🚨 [FATAL: Edge.ChunkedInsert] ${reqId} drain failed:`, e?.stack || e);
      console.error(`--- END ERROR HANDLING: Edge.ChunkedInsert.Unhandled ---`);
    });
    try {
      // @ts-ignore — EdgeRuntime is provided by supabase edge-runtime
      EdgeRuntime.waitUntil(drain);
      console.log(`[END: Edge.BackgroundSchedule] ${reqId} EdgeRuntime.waitUntil registered.`);
    } catch (rtErr) {
      console.warn(
        `⚠️ [WARN: Edge.BackgroundSchedule] ${reqId} EdgeRuntime.waitUntil unavailable; drain running in-isolate:`,
        rtErr,
      );
    }

    console.log(`[END: Edge.Execution] ${reqId} acknowledged ${recordsToInsert.length} records.`);
    return reply({
      success: true,
      request_id: reqId,
      message: "Apple Health data accepted via IDIA Protocol",
      received_count: receivedCount,
      accepted: recordsToInsert.length,
      skipped,
      accepted_by_type: acceptedTypeCounts,
      // Legacy field the native shell reads for its success banner.
      processed_count: recordsToInsert.length,
      processed_data: [],
      delt_anchor: String(acaHash).substring(0, 12),
      sync_timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    const detail = error?.stack || error?.message || String(error);
    console.error(`--- BEGIN ERROR HANDLING: Edge.Execution.Unhandled ---`);
    console.error(`🚨 [FATAL: Edge.Execution.Unhandled] ${reqId} stalled:`, detail);
    console.error(`🚨 [END: Edge.Execution.Unhandled] ${reqId} -> Returning HTTP 500.`);
    console.error(`--- END ERROR HANDLING: Edge.Execution.Unhandled ---`);
    return reply({ success: false, request_id: reqId, error: error?.message || String(error) }, 500);
  }
});
