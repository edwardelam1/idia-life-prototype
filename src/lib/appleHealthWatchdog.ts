/**
 * Apple Health zero-ingestion check (client side) and the one-tap re-sync.
 * Real database reads only: the alert is raised from an actual row count and
 * withdrawn the moment records arrive.
 */
import { supabase } from "@/integrations/supabase/client";
import { notify } from "@/lib/notify";
import { notificationStore } from "@/stores/notificationStore";
import {
  APPLE_HEALTH_ALERT_BODY,
  APPLE_HEALTH_ALERT_KEY,
  APPLE_HEALTH_ALERT_TITLE,
  APPLE_HEALTH_TROUBLESHOOT_ACTION,
  ZERO_INGESTION_WINDOW_MS,
  buildAppleHealthSyncMessage,
  connectionActivatedAt,
  shouldAlertZeroIngestion,
} from "@/lib/appleHealthSync";

const lastAlertKey = (userId: string) => `idia_apple_health_zero_alert_${userId}`;
let checking = false;

/** Runs on app wake. Adds the in-app alert at most once per 24 hours; clears it when data lands. */
export async function checkAppleHealthIngestion(userId: string): Promise<void> {
  if (checking) return;
  checking = true;
  console.log(`[BEGIN: AppleHealth.Watchdog] user=${userId} window_ms=${ZERO_INGESTION_WINDOW_MS}`);
  try {
    const { data: conn, error: connError } = await supabase
      .from("data_connections")
      .select("id, is_active, created_at, metadata")
      .eq("user_id", userId)
      .eq("connection_type", "apple_health")
      .maybeSingle();
    if (connError) {
      console.error(`[ERROR: AppleHealth.Watchdog] connection lookup failed: ${connError.message}`);
      return;
    }
    if (!conn || conn.is_active !== true) {
      notificationStore.removeByKey(APPLE_HEALTH_ALERT_KEY);
      console.log("[END: AppleHealth.Watchdog] no active Apple Health connection — nothing to verify");
      return;
    }

    const now = Date.now();
    const since = new Date(now - ZERO_INGESTION_WINDOW_MS).toISOString();
    const { count, error: countError } = await supabase
      .from("staged_health_data")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", since);
    if (countError || count === null) {
      console.error(`[ERROR: AppleHealth.Watchdog] row count failed: ${countError?.message ?? "no count returned"}`);
      return;
    }

    const activatedAt = connectionActivatedAt(conn);
    const alert = shouldAlertZeroIngestion({ isActive: true, activatedAt, recentRows: count, now });
    console.log(
      `[INFO: AppleHealth.Watchdog] rows_last_24h=${count} activated_at=${activatedAt ? new Date(activatedAt).toISOString() : "unknown"} alert=${alert}`,
    );

    if (!alert) {
      if (count > 0) {
        notificationStore.removeByKey(APPLE_HEALTH_ALERT_KEY);
        localStorage.removeItem(lastAlertKey(userId));
      }
      console.log("[END: AppleHealth.Watchdog] no alert needed");
      return;
    }

    const last = parseInt(localStorage.getItem(lastAlertKey(userId)) ?? "0", 10) || 0;
    if (notificationStore.hasKey(APPLE_HEALTH_ALERT_KEY) || now - last < ZERO_INGESTION_WINDOW_MS) {
      console.log("[END: AppleHealth.Watchdog] alert already shown in this 24-hour cycle");
      return;
    }
    localStorage.setItem(lastAlertKey(userId), String(now));
    notify.warning(APPLE_HEALTH_ALERT_TITLE, {
      description: APPLE_HEALTH_ALERT_BODY,
      key: APPLE_HEALTH_ALERT_KEY,
      action: APPLE_HEALTH_TROUBLESHOOT_ACTION,
    });
    console.log("[END: AppleHealth.Watchdog] in-app alert created");
  } catch (err: any) {
    console.error(`[ERROR: AppleHealth.Watchdog] unexpected failure: ${err?.message || err}`);
  } finally {
    checking = false;
  }
}

export type ResyncResult =
  | { ok: true }
  | { ok: false; reason: "not_ios" | "signed_out" | "no_consent" | "failed"; detail?: string };

/** One-tap retry: re-sends the user's current consent hash and forces the full 48-hour pull. */
export async function resyncAppleHealthNow(): Promise<ResyncResult> {
  console.log("[BEGIN: AppleHealth.Resync] one-tap retry requested");
  try {
    const handler = (window as any).webkit?.messageHandlers?.syncHealthData;
    if (!handler?.postMessage) {
      console.warn("[END: AppleHealth.Resync] native bridge missing — not running inside the iOS app");
      return { ok: false, reason: "not_ios" };
    }
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user?.id || !session.access_token) {
      console.warn("[END: AppleHealth.Resync] no active session");
      return { ok: false, reason: "signed_out" };
    }
    const userId = session.user.id;
    const { data: profile, error: profileError } = await supabase
      .from("profiles").select("platform_guid").eq("user_id", userId).maybeSingle();
    if (profileError) {
      console.error(`[ERROR: AppleHealth.Resync] profile lookup failed: ${profileError.message}`);
      return { ok: false, reason: "failed", detail: profileError.message };
    }
    const platformGuid = profile?.platform_guid || userId;
    const { data: aca, error: acaError } = await supabase
      .from("user_aca_records")
      .select("aca_hash_key, created_at")
      .eq("platform_guid", platformGuid)
      .eq("source_id", "apple_health")
      .order("created_at", { ascending: false })
      .limit(1);
    if (acaError) {
      console.error(`[ERROR: AppleHealth.Resync] consent lookup failed: ${acaError.message}`);
      return { ok: false, reason: "failed", detail: acaError.message };
    }
    const acaHash = aca?.[0]?.aca_hash_key;
    if (!acaHash) {
      console.warn("[END: AppleHealth.Resync] no Apple Health consent record found — reconnect required");
      return { ok: false, reason: "no_consent" };
    }
    const sessionId = Math.random().toString(36).substring(7);
    const message = buildAppleHealthSyncMessage({
      userId, authToken: session.access_token, acaHash, sessionId,
    });
    console.log(
      `[ACTION: AppleHealth.Resync] dispatching user=${userId} session=${sessionId} force_full_window=${message.force_full_window} aca=${acaHash.slice(0, 8)}…`,
    );
    handler.postMessage(message);
    console.log("[END: AppleHealth.Resync] dispatched to the phone");
    return { ok: true };
  } catch (err: any) {
    console.error(`[ERROR: AppleHealth.Resync] dispatch failed: ${err?.message || err}`);
    return { ok: false, reason: "failed", detail: err?.message };
  }
}
