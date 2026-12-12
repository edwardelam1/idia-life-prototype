import { assert, assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  EVENT_SUBSCRIPTIONS, patchManifest, rejectsUnlinkedEvent, REMINDERS_PERMISSION, UNLINKED_EVENT,
} from "./manifest.ts";

const HOOK = "https://example.supabase.co/functions/v1/alexa-skill-webhook";

Deno.test("adds the reminders permission once and all 11 events", () => {
  const doc = { manifest: { apis: { custom: { endpoint: { uri: "x", sslCertificateType: "Trusted" } } } } };
  const out = patchManifest(doc, HOOK);
  assertEquals(out.manifest.permissions, [{ name: REMINDERS_PERMISSION }]);
  assertEquals(out.manifest.events.endpoint, { uri: HOOK, sslCertificateType: "Trusted" });
  assertEquals(out.manifest.events.subscriptions.length, 11);
  assertEquals(
    out.manifest.events.subscriptions.map((s: { eventName: string }) => s.eventName),
    [...EVENT_SUBSCRIPTIONS],
  );
  // the document Amazon returned is not mutated
  assertEquals("events" in doc.manifest, false);
});

Deno.test("does not duplicate an existing reminders permission and keeps the others", () => {
  const doc = { manifest: { permissions: [{ name: "alexa::profile:email:read" }, { name: REMINDERS_PERMISSION }] } };
  const out = patchManifest(doc, HOOK);
  assertEquals(out.manifest.permissions, [{ name: "alexa::profile:email:read" }, { name: REMINDERS_PERMISSION }]);
});

Deno.test("certificate type falls back to Wildcard", () => {
  assertEquals(patchManifest({ manifest: {} }, HOOK).manifest.events.endpoint.sslCertificateType, "Wildcard");
});

Deno.test("retry list drops only the unlinked event", () => {
  const events = EVENT_SUBSCRIPTIONS.filter((e) => e !== UNLINKED_EVENT);
  const out = patchManifest({ manifest: {} }, HOOK, events);
  assertEquals(out.manifest.events.subscriptions.length, 10);
});

Deno.test("only a 400 naming the unlinked event triggers the retry", () => {
  assert(rejectsUnlinkedEvent(400, `{"message":"Invalid event SKILL_ACCOUNT_UNLINKED"}`));
  assertEquals(rejectsUnlinkedEvent(400, `{"message":"Invalid event REMINDER_STARTED"}`), false);
  assertEquals(rejectsUnlinkedEvent(403, `SKILL_ACCOUNT_UNLINKED`), false);
});

Deno.test("a document without a manifest is rejected", () => {
  assertThrows(() => patchManifest({}, HOOK));
});
