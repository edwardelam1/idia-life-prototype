// Required consent versions. Bumping any REQUIRED_* version forces every user
// (new + existing) through the corresponding onboarding gate on next login.
export const REQUIRED_AGE_VERIFICATION_VERSION = "v1";
export const REQUIRED_TOS_VERSION = "v2";
export const REQUIRED_AOR_VERSION = "v1";

export interface ConsentMeta {
  age_verified?: boolean;
  age_verified_at?: string;
  age_verification_version?: string;
  tos_version?: string;
  tos_accepted_at?: string;
  aor_decision?: "accepted" | "declined" | null;
  aor_version?: string;
  aor_decided_at?: string;
}

export type ConsentGateTarget = "/age-verification" | "/terms" | "/authority-of-record" | null;

export function nextConsentRoute(meta: ConsentMeta | null | undefined): ConsentGateTarget {
  const m = meta || {};
  // Age gate ALWAYS wins — must pass before ToS or AoR.
  if (m.age_verification_version !== REQUIRED_AGE_VERIFICATION_VERSION || m.age_verified !== true) {
    return "/age-verification";
  }
  if (m.tos_version !== REQUIRED_TOS_VERSION || !isConsentTimestamp(m.tos_accepted_at)) return "/terms";
  // Authority of Record remains elective: a recorded decline is a valid decision.
  if (m.aor_version !== REQUIRED_AOR_VERSION ||
      (m.aor_decision !== "accepted" && m.aor_decision !== "declined") ||
      !isConsentTimestamp(m.aor_decided_at)) return "/authority-of-record";
  return null;
}

/** Profile columns mirroring an accepted Terms stamp; Auth metadata stays authoritative. */
export function termsProfilePatch(acceptedAt: string, version: string = REQUIRED_TOS_VERSION) {
  if (!isConsentTimestamp(acceptedAt)) throw new Error("Invalid Terms acceptance timestamp");
  return { terms_accepted: true as const, terms_accepted_at: acceptedAt, terms_version: version };
}

function isConsentTimestamp(value: string | undefined): boolean {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** Consent scopes recorded in the audit artifact when Alexa is connected. */
export const ALEXA_SOURCE_ID = "alexa";
export const ALEXA_CONSENT_SCOPES = ["DATA_CONNECTION", "ROUTINE_ADHERENCE", "VOICE_CHECKINS", "OAUTH_AUTHORIZATION"];
export const ALEXA_REVOKE_SCOPES = ["DATA_CONNECTION_REVOKE", "ROUTINE_ADHERENCE", "VOICE_CHECKINS"];
