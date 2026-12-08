/**
 * Apple Health bridge + zero-ingestion rules. Pure (no app imports) so the
 * rules are unit-testable and shared by the connect modal, the wake check and
 * the troubleshooting retry.
 */

export const APPLE_HEALTH_SYNC_ENDPOINT =
  "https://zxyngqciipcvveigrzqt.supabase.co/functions/v1/apple-health-sync";

/** A connection must be active this long with no rows before we alert. */
export const ZERO_INGESTION_WINDOW_MS = 24 * 60 * 60 * 1000;

export const APPLE_HEALTH_ALERT_KEY = "apple_health_zero_sync";
export const APPLE_HEALTH_TROUBLESHOOT_ACTION = "apple_health_troubleshoot";
export const APPLE_HEALTH_TROUBLESHOOT_EVENT = "apple-health:troubleshoot";
export const APPLE_HEALTH_PUSH_CATEGORY = "health_sync_warning";

export const APPLE_HEALTH_ALERT_TITLE = "Apple Health Data Not Syncing";
export const APPLE_HEALTH_ALERT_BODY =
  "Your Apple Health connection is active, but no health records have arrived in the past 24 hours. Tap to check your iPhone Privacy & Security settings and retry.";

export interface AppleHealthSyncInput {
  userId: string;
  authToken: string;
  acaHash: string;
  sessionId: string;
  dataTypes?: string[];
}

/**
 * Message for the native `syncHealthData` handler. Every user-initiated sync
 * (first connect, manual re-sync) forces the full 48-hour window so the phone
 * discards stale or empty anchors instead of reporting "nothing new".
 */
export function buildAppleHealthSyncMessage(input: AppleHealthSyncInput) {
  if (!input.userId) throw new Error("Apple Health sync needs a user id");
  if (!input.authToken) throw new Error("Apple Health sync needs an auth token");
  if (!input.acaHash) throw new Error("Apple Health sync needs an ACA hash");
  const requestedDataTypes: Record<string, boolean> = {};
  const requestedDataTypesArray = [...(input.dataTypes ?? [])];
  for (const id of requestedDataTypesArray) requestedDataTypes[id] = true;
  return {
    action: "comprehensive_health_sync",
    endpoint: `${APPLE_HEALTH_SYNC_ENDPOINT}?aca_hash_key=${input.acaHash}`,
    user_id: input.userId,
    auth_token: input.authToken,
    aca_hash_key: input.acaHash,
    sync_session_id: input.sessionId,
    force_full_window: true,
    requestedDataTypes,
    requestedDataTypesArray,
  };
}

/** The true count the phone reported: 0 stays 0, never coerced upward. */
export function reportedProcessedCount(serverResponse: unknown): number {
  const raw = (serverResponse as { processed_count?: unknown } | null | undefined)?.processed_count;
  const n = typeof raw === "string" ? Number(raw) : raw;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** When the connection was last switched on (falls back to when it was created). */
export function connectionActivatedAt(row: { created_at?: string | null; metadata?: unknown }): number | null {
  const stamped = (row.metadata as { activated_at?: unknown } | null | undefined)?.activated_at;
  const fromMeta = typeof stamped === "string" ? Date.parse(stamped) : NaN;
  if (Number.isFinite(fromMeta)) return fromMeta;
  const created = row.created_at ? Date.parse(row.created_at) : NaN;
  return Number.isFinite(created) ? created : null;
}

/** Alert only for an active connection, on for 24h or more, with no rows in the last 24h. */
export function shouldAlertZeroIngestion(input: {
  isActive: boolean;
  activatedAt: number | null;
  recentRows: number;
  now: number;
}): boolean {
  if (!input.isActive || input.activatedAt === null) return false;
  if (input.now - input.activatedAt < ZERO_INGESTION_WINDOW_MS) return false;
  return input.recentRows === 0;
}
