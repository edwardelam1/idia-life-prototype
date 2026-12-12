import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  buildRoutineReminderRequest, classifyRoutine, nextLocalOccurrence, normalizeCheckIn, normalizeReminder,
  normalizeRoutineReminder, ROUTINE_REMINDER_TEXT, slotValue, zonedToUtcMs,
} from "./normalize.ts";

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

const resolvedSlot = (value: string, id: string, code = "ER_SUCCESS_MATCH") => ({
  value,
  resolutions: { resolutionsPerAuthority: [{ status: { code }, values: [{ value: { name: value, id } }] }] },
});

Deno.test("a slot uses its canonical resolution id before the spoken words", () => {
  assertEquals(slotValue(resolvedSlot("my get up and go", "energy")), "energy");
  assertEquals(slotValue({ value: "Energy" }), "energy");
  assertEquals(slotValue({ value: "tired", resolutions: { resolutionsPerAuthority: [{ status: { code: "ER_SUCCESS_NO_MATCH" } }] } }), "tired");
  assertEquals(normalizeCheckIn({ metric: resolvedSlot("my get up and go", "energy"), score: { value: "8" } }),
    { ok: true, telemetry_type: "energy", metric_value: 8, context_tag: null });
});

Deno.test("a routine reminder needs one of the five routines and an exact time", () => {
  assertEquals(normalizeRoutineReminder({ routine: resolvedSlot("my pills", "MEDICATION"), time: { value: "08:00" } }),
    { ok: true, routine_category: "MEDICATION", time: "08:00" });
  assertEquals(normalizeRoutineReminder({ routine: { value: "drink water" }, time: { value: "14:30" } }),
    { ok: true, routine_category: "HYDRATION", time: "14:30" });
  assertEquals(normalizeRoutineReminder({ routine: { value: "call my sister Dana" }, time: { value: "08:00" } }),
    { ok: false, reason: "routine" });
  assertEquals(normalizeRoutineReminder({ routine: { value: "gym" }, time: { value: "MO" } }), { ok: false, reason: "time" });
  assertEquals(normalizeRoutineReminder({ routine: { value: "gym" } }), { ok: false, reason: "time" });
});

Deno.test("a routine reminder starts at the next local occurrence of its time", () => {
  const now = new Date("2026-12-12T18:30:00Z"); // 13:30 in New York
  assertEquals(nextLocalOccurrence("20:00", "America/New_York", now), "2026-12-12T20:00:00.000");
  assertEquals(nextLocalOccurrence("08:00", "America/New_York", now), "2026-12-13T08:00:00.000");
  assertEquals(nextLocalOccurrence("13:30", "America/New_York", now), "2026-12-13T13:30:00.000");
  assertEquals(nextLocalOccurrence("08:00", "Not/AZone", now), null);
});

Deno.test("a routine reminder is daily and carries only fixed category wording", () => {
  const body = buildRoutineReminderRequest(
    { ok: true, routine_category: "MEDICATION", time: "08:05" }, "America/New_York", "en-US", new Date("2026-12-12T18:30:00Z"),
  );
  assertEquals(body?.trigger, {
    type: "SCHEDULED_ABSOLUTE",
    scheduledTime: "2026-12-13T08:05:00.000",
    timeZoneId: "America/New_York",
    recurrence: {
      startDateTime: "2026-12-13T08:05:00.000",
      recurrenceRules: ["FREQ=DAILY;BYHOUR=8;BYMINUTE=5;BYSECOND=0;INTERVAL=1;"],
    },
  });
  assertEquals(body?.alertInfo.spokenInfo.content, [{ locale: "en-US", text: "Time to take your medication." }]);
  // Each fixed wording reads back as its own category when the reminder list is synced.
  for (const [category, text] of Object.entries(ROUTINE_REMINDER_TEXT)) assertEquals(classifyRoutine(text), category);
});
