import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { classifyRoutine, normalizeCheckIn, normalizeReminder, zonedToUtcMs } from "./normalize.ts";

Deno.test("reminder text maps to one closed category", () => {
  assertEquals(classifyRoutine("Take morning vitamins"), "MEDICATION");
  assertEquals(classifyRoutine("Drink a glass of water"), "HYDRATION");
  assertEquals(classifyRoutine("Go to the gym"), "FITNESS");
  assertEquals(classifyRoutine("Bedtime"), "SLEEP");
  assertEquals(classifyRoutine("Meditate for ten minutes"), "FOCUS");
  assertEquals(classifyRoutine("Call Dr. Maria Lopez at 555-0199"), "OTHER");
  assertEquals(classifyRoutine("Remedy the runner bug"), "OTHER"); // whole words only
});

Deno.test("voice check-in accepts only the five metrics and whole scores 1-10", () => {
  const slot = (value: string) => ({ value });
  assertEquals(
    normalizeCheckIn({ metric: slot("energy"), score: slot("8"), contextTag: slot("post workout") }),
    { ok: true, telemetry_type: "energy", metric_value: 8, context_tag: "post_workout" },
  );
  assertEquals(normalizeCheckIn({ metric: slot("Recovery"), score: slot("10") }),
    { ok: true, telemetry_type: "recovery", metric_value: 10, context_tag: null });
  assertEquals(normalizeCheckIn({ metric: slot("hunger"), score: slot("8") }), { ok: false, reason: "metric" });
  assertEquals(normalizeCheckIn({ metric: slot("mood"), score: slot("0") }), { ok: false, reason: "score" });
  assertEquals(normalizeCheckIn({ metric: slot("mood"), score: slot("11") }), { ok: false, reason: "score" });
  assertEquals(normalizeCheckIn({ metric: slot("mood"), score: slot("7.5") }), { ok: false, reason: "score" });
  // A free-text context tag is dropped, never stored.
  assertEquals(normalizeCheckIn({ metric: slot("stress"), score: slot("3"), contextTag: slot("at my mom's house") }),
    { ok: true, telemetry_type: "stress", metric_value: 3, context_tag: null });
});

Deno.test("reminder wall-clock time converts through its timezone", () => {
  assertEquals(zonedToUtcMs("2026-12-11T13:00:00.000", "America/New_York"), Date.parse("2026-12-11T18:00:00Z"));
  assertEquals(zonedToUtcMs("2026-07-01T13:00:00.000", "America/New_York"), Date.parse("2026-07-01T17:00:00Z"));
  assertEquals(zonedToUtcMs("2026-12-11T13:00:00.000", "Not/AZone"), null);
});

Deno.test("reminder is reduced to state, cadence, timezone and category with no text", () => {
  const normalized = normalizeReminder({
    alertToken: "29b4d123-0912-4c11-a212-8f8b1c7a0001",
    updatedTime: "2026-12-11T18:02:11.000Z",
    status: "COMPLETED",
    trigger: {
      type: "SCHEDULED_ABSOLUTE", scheduledTime: "2026-12-11T13:00:00.000", timeZoneId: "America/New_York",
      recurrence: { freq: "DAILY", interval: 1 },
    },
    alertInfo: { spokenInfo: { content: [{ locale: "en-US", text: "Take morning vitamins" }] } },
  });
  assertEquals(normalized, {
    alertToken: "29b4d123-0912-4c11-a212-8f8b1c7a0001",
    adherence_status: "COMPLETED",
    routine_category: "MEDICATION",
    completion_delta_sec: 131,
    recurrence_freq: "DAILY",
    iana_timezone: "America/New_York",
    recorded_at: "2026-12-11T18:02:11.000Z",
    updated_key: "2026-12-11T18:02:11.000Z",
  });
  assertEquals(JSON.stringify(normalized).includes("vitamins"), false);
  assertEquals(normalizeReminder({ status: "ON" }), null);
});
