import { importPKCS8, SignJWT } from "npm:jose@5";

// Only documented Apple reason codes may enter logs; never log raw bodies or tokens.
const APPLE_REASONS = new Set([
  "BadCollapseId", "BadDeviceToken", "BadExpirationDate", "BadMessageId", "BadPriority", "BadTopic",
  "DeviceTokenNotForTopic", "DuplicateHeaders", "IdleTimeout", "InvalidPushType", "MissingDeviceToken",
  "MissingTopic", "PayloadEmpty", "TopicDisallowed", "BadCertificate", "BadCertificateEnvironment",
  "ExpiredProviderToken", "Forbidden", "InvalidProviderToken", "MissingProviderToken", "BadPath",
  "MethodNotAllowed", "Unregistered", "PayloadTooLarge", "TooManyProviderTokenUpdates", "TooManyRequests",
  "InternalServerError", "ServiceUnavailable", "Shutdown",
]);

export function appleReason(status: number, reason: unknown): string {
  if (status === 0) return "TransportFailure";
  return typeof reason === "string" && APPLE_REASONS.has(reason) ? reason : "UnknownAppleReason";
}

export interface ApnsConfig { endpoint: string; bundleId: string; jwt: string }

export async function loadApnsConfig(): Promise<ApnsConfig | null> {
  const keyId = Deno.env.get("APNS_KEY_ID");
  const teamId = Deno.env.get("APNS_TEAM_ID");
  const bundleId = Deno.env.get("APNS_BUNDLE_ID");
  const privateKey = Deno.env.get("APNS_PRIVATE_KEY");
  const env = Deno.env.get("APNS_ENVIRONMENT");
  if (!keyId || !teamId || !bundleId || !privateKey || !env) return null;
  const endpoint = env === "production" ? "https://api.push.apple.com"
    : env === "sandbox" ? "https://api.sandbox.push.apple.com" : null;
  if (!endpoint) return null;
  const key = await importPKCS8(privateKey.replace(/\\n/g, "\n"), "ES256");
  const jwt = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: keyId })
    .setIssuer(teamId).setIssuedAt().sign(key);
  return { endpoint, bundleId, jwt };
}

export async function sendApns(cfg: ApnsConfig, token: string, payload: unknown, collapseId: string) {
  let status = 0, reason = "", timestamp: number | undefined;
  try {
    const res = await fetch(`${cfg.endpoint}/3/device/${encodeURIComponent(token)}`, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      headers: {
        authorization: `bearer ${cfg.jwt}`,
        "apns-topic": cfg.bundleId,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-collapse-id": collapseId.slice(0, 64),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    status = res.status;
    if (!res.ok) {
      const f = await res.json().catch(() => ({}));
      reason = appleReason(status, f?.reason);
      timestamp = typeof f?.timestamp === "number" ? f.timestamp : undefined;
    } else await res.body?.cancel();
  } catch {
    reason = "TransportFailure";
  }
  return { status, reason, timestamp };
}
