// Pure manifest patching for the one-time SMAPI sync. No network, no secrets.

export const REMINDERS_PERMISSION = "alexa::alerts:reminders:skill:readwrite";
export const UNLINKED_EVENT = "SKILL_ACCOUNT_UNLINKED";

export const EVENT_SUBSCRIPTIONS = [
  "SKILL_ENABLED",
  "SKILL_DISABLED",
  "SKILL_ACCOUNT_LINKED",
  UNLINKED_EVENT,
  "SKILL_PERMISSION_ACCEPTED",
  "SKILL_PERMISSION_CHANGED",
  "REMINDER_STARTED",
  "REMINDER_CREATED",
  "REMINDER_UPDATED",
  "REMINDER_DELETED",
  "REMINDER_STATUS_CHANGED",
] as const;

// deno-lint-ignore no-explicit-any
type Doc = Record<string, any>;

/**
 * Returns a patched copy of the manifest document Amazon returned:
 * reminders permission present exactly once, and `manifest.events` pointing at
 * the skill webhook with the requested subscriptions.
 */
export function patchManifest(
  doc: Doc,
  webhookUri: string,
  events: readonly string[] = EVENT_SUBSCRIPTIONS,
): Doc {
  if (!doc || typeof doc !== "object" || !doc.manifest || typeof doc.manifest !== "object") {
    throw new Error("manifest_document_missing_manifest");
  }
  const next: Doc = structuredClone(doc);
  const manifest: Doc = next.manifest;

  const permissions: Doc[] = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  if (!permissions.some((p) => p?.name === REMINDERS_PERMISSION)) {
    permissions.push({ name: REMINDERS_PERMISSION });
  }
  manifest.permissions = permissions;

  const existingCertType = manifest?.apis?.custom?.endpoint?.sslCertificateType || "Wildcard";
  manifest.events = {
    endpoint: { uri: webhookUri, sslCertificateType: existingCertType },
    subscriptions: events.map((eventName) => ({ eventName })),
  };
  return next;
}

/** True only when Amazon's 400 names the unlinked event, so nothing else is ever dropped. */
export function rejectsUnlinkedEvent(status: number, body: string): boolean {
  return status === 400 && body.includes(UNLINKED_EVENT);
}
