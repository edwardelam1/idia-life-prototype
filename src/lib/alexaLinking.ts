// Alexa account-linking return handling shared by the iOS shell event, the
// Android deep link, and the /alexa-callback web page.
import { supabase } from "@/integrations/supabase/client";

export const ALEXA_CALLBACK_EVENT = "alexa:oauth-callback";
export const ALEXA_RETURNED_EVENT = "alexa:oauth-returned";
const PENDING_KEY = "__IDIA_PENDING_ALEXA_CALLBACK__";

import { type AlexaCallbackDetail } from "./alexaLinkParams";
export { alexaDeepLink, parseAlexaCallback, type AlexaCallbackDetail } from "./alexaLinkParams";

export interface AlexaLinkResult {
  ok: boolean;
  reason?: string;
  /** Secret names the server reported as absent (names only). */
  missing?: string[];
}

/** Reads the reason and any missing secret names out of a failed function call. */
export async function readAlexaFunctionError(error: unknown, fallback: string): Promise<{ reason: string; missing: string[] }> {
  let reason = fallback;
  let missing: string[] = [];
  try {
    const body = await (error as any)?.context?.json?.();
    if (body?.error) reason = String(body.error);
    if (Array.isArray(body?.missing)) missing = body.missing.map(String);
  } catch { /* keep the fallback */ }
  if (missing.length) console.error(`[ALEXA_LINK][ERROR: Config] ${reason} missing=${missing.join(", ")}`);
  return { reason, missing };
}

/** Hands a native return to whichever screen is listening, and parks it if none is mounted yet. */
export function publishAlexaCallback(detail: AlexaCallbackDetail) {
  (window as any)[PENDING_KEY] = detail;
  window.dispatchEvent(new CustomEvent(ALEXA_CALLBACK_EVENT, { detail }));
}

export function takePendingAlexaCallback(): AlexaCallbackDetail | null {
  const pending = (window as any)[PENDING_KEY] as AlexaCallbackDetail | undefined;
  if (!pending) return null;
  delete (window as any)[PENDING_KEY];
  return pending;
}

// A state is single-use on the server, so every return is submitted exactly once
// even when the event and the parked copy both arrive.
const submissions = new Map<string, Promise<AlexaLinkResult>>();

export function completeAlexaLinking(detail: AlexaCallbackDetail): Promise<AlexaLinkResult> {
  console.log("[ALEXA_LINK][BEGIN: Complete] source=", detail.source ?? "web");
  if (detail.error) {
    console.error("--- BEGIN ERROR HANDLING: Alexa link return ---");
    console.error(`[ALEXA_LINK][ERROR: Complete] Amazon returned ${detail.error}`);
    console.error("--- END ERROR HANDLING: Alexa link return ---");
    console.log("[ALEXA_LINK][END: Complete] failed");
    return Promise.resolve({ ok: false, reason: detail.error });
  }
  if (!detail.code || !detail.state) {
    console.log("[ALEXA_LINK][END: Complete] missing code or state");
    return Promise.resolve({ ok: false, reason: "missing_oauth_response" });
  }

  const existing = submissions.get(detail.state);
  if (existing) return existing;

  const submission = (async (): Promise<AlexaLinkResult> => {
    try {
      const { data, error } = await supabase.functions.invoke("alexa-oauth-callback", {
        body: { code: detail.code, state: detail.state },
      });
      if (error) {
        const failure = await readAlexaFunctionError(error, "link_failed");
        throw Object.assign(new Error(failure.reason), { missing: failure.missing });
      }
      if (!data?.success) throw new Error(String(data?.error ?? "link_failed"));
      console.log("[ALEXA_LINK][END: Complete] linked");
      return { ok: true };
    } catch (err: any) {
      console.error("--- BEGIN ERROR HANDLING: Alexa link completion ---");
      console.error(`[ALEXA_LINK][ERROR: Complete] ${err?.message ?? err}`);
      console.error("--- END ERROR HANDLING: Alexa link completion ---");
      console.log("[ALEXA_LINK][END: Complete] failed");
      return { ok: false, reason: err?.message ?? "link_failed", missing: err?.missing };
    }
  })();
  submissions.set(detail.state, submission);
  return submission;
}

const REASONS: Record<string, string> = {
  access_denied: "Linking was cancelled in Alexa.",
  invalid_state: "That link request expired. Please start again.",
  missing_consent_artifact: "Your consent record is missing. Please start again.",
  alexa_not_configured: "Alexa isn't set up on our side yet.",
  token_exchange_failed: "Amazon didn't accept the sign-in. Please try again.",
  skill_enablement_failed: "Amazon couldn't enable the Life by IDIA skill. Please try again.",
};

export function alexaFailureMessage(reason?: string, missing?: string[]): string {
  const message = (reason && REASONS[reason]) || "Please try connecting again.";
  return missing?.length ? `${message} Missing: ${missing.join(", ")}.` : message;
}
