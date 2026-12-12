// Zero-PII normalization rules for Alexa telemetry (pure, no I/O).
// Reminder text is classified in memory and never returned from this module.

export const ROUTINE_CATEGORIES = ["MEDICATION", "HYDRATION", "FITNESS", "SLEEP", "FOCUS", "OTHER"] as const;
export type RoutineCategory = typeof ROUTINE_CATEGORIES[number];

export const CHECKIN_METRICS = ["energy", "mood", "stress", "focus", "recovery"] as const;
export const CONTEXT_TAGS = [
  "post_workout", "pre_workout", "morning", "afternoon", "evening", "bedtime",
  "at_work", "after_meal", "after_medication",
] as const;
export const REMINDERS_SCOPE = "alexa::alerts:reminders:skill:readwrite";

// Order is the tie-break: the first category with a match wins.
const KEYWORDS: Array<[RoutineCategory, string[]]> = [
  ["MEDICATION", ["medication", "medications", "medicine", "meds", "med", "pill", "pills", "vitamin", "vitamins",
    "supplement", "supplements", "prescription", "insulin", "inhaler", "antibiotic", "antibiotics", "dose",
    "tablet", "tablets", "capsule", "capsules"]],
  ["HYDRATION", ["water", "hydrate", "hydration", "drink", "fluids"]],
  ["FITNESS", ["workout", "work out", "exercise", "gym", "run", "running", "jog", "jogging", "walk", "walking",
    "yoga", "stretch", "stretching", "lift", "lifting", "training", "cardio", "pilates", "swim", "swimming",
    "bike", "cycling"]],
  ["SLEEP", ["sleep", "bed", "bedtime", "nap", "wind down", "lights out", "wake", "wake up"]],
  ["FOCUS", ["focus", "study", "studying", "meditate", "meditation", "deep work", "read", "reading", "journal",
    "journaling", "breathe", "breathing", "mindfulness", "pomodoro"]],
];

export function classifyRoutine(text: unknown): RoutineCategory {
  if (typeof text !== "string") return "OTHER";
  const normalized = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  for (const [category, words] of KEYWORDS) {
    if (words.some((word) => normalized.includes(` ${word} `))) return category;
  }
  return "OTHER";
}

/**
 * Canonical Entity Resolution id first (the matched authority, else the first one),
 * then the resolved name, and only then what the person literally said.
 */
// deno-lint-ignore no-explicit-any
export function slotValue(slot: any): string | null {
  const authorities = slot?.resolutions?.resolutionsPerAuthority;
  const resolved = (Array.isArray(authorities)
    // deno-lint-ignore no-explicit-any
    ? authorities.find((a: any) => a?.status?.code === "ER_SUCCESS_MATCH") ?? authorities[0]
    : undefined)?.values?.[0]?.value;
  const raw = resolved?.id ?? resolved?.name ?? slot?.value;
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const cleaned = String(raw).trim().toLowerCase().replace(/[\s-]+/g, "_");
  return cleaned || null;
}

export type CheckIn =
  | { ok: true; telemetry_type: typeof CHECKIN_METRICS[number]; metric_value: number; context_tag: string | null }
  | { ok: false; reason: "metric" | "score" };

/** Closed allowlists only: an unknown metric or an out-of-range score is rejected, never coerced. */
// deno-lint-ignore no-explicit-any
export function normalizeCheckIn(slots: any): CheckIn {
  const metric = slotValue(slots?.metric);
  if (!metric || !(CHECKIN_METRICS as readonly string[]).includes(metric)) return { ok: false, reason: "metric" };
  const scoreRaw = slotValue(slots?.score);
  if (!scoreRaw || !/^\d{1,2}$/.test(scoreRaw)) return { ok: false, reason: "score" };
  const score = Number(scoreRaw);
  if (score < 1 || score > 10) return { ok: false, reason: "score" };
  const tag = slotValue(slots?.contextTag);
  return {
    ok: true,
    telemetry_type: metric as typeof CHECKIN_METRICS[number],
    metric_value: score,
    context_tag: tag && (CONTEXT_TAGS as readonly string[]).includes(tag) ? tag : null,
  };
}

export function isIanaTimezone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Alexa sends scheduledTime as a wall-clock time in the reminder's timezone. */
export function zonedToUtcMs(local: unknown, tz: string): number | null {
  if (typeof local !== "string") return null;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(local)) {
    const direct = Date.parse(local);
    return Number.isFinite(direct) ? direct : null;
  }
  const wall = Date.parse(`${local}Z`);
  if (!Number.isFinite(wall) || !isIanaTimezone(tz)) return null;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const offsetAt = (instant: number) => {
    const parts: Record<string, number> = {};
    for (const p of formatter.formatToParts(new Date(instant))) {
      if (p.type !== "literal") parts[p.type] = Number(p.value);
    }
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) -
      Math.floor(instant / 1000) * 1000;
  };
  const first = wall - offsetAt(wall);
  return wall - offsetAt(first);
}

const REMINDER_STATUSES = ["ON", "COMPLETED"];
const DAY_SEC = 86400;

export interface NormalizedReminder {
  alertToken: string;
  adherence_status: string;
  routine_category: RoutineCategory;
  completion_delta_sec: number | null;
  recurrence_freq: string | null;
  iana_timezone: string | null;
  recorded_at: string;
  updated_key: string;
}

/** Keeps only state, schedule cadence, timezone and a category. The text itself is dropped here. */
// deno-lint-ignore no-explicit-any
export function normalizeReminder(alert: any, fallbackNow = new Date()): NormalizedReminder | null {
  const alertToken = alert?.alertToken;
  if (typeof alertToken !== "string" || !alertToken) return null;

  const status = String(alert?.status ?? "").toUpperCase();
  const adherence_status = REMINDER_STATUSES.includes(status) ? status : "UNKNOWN";
  const tz = isIanaTimezone(alert?.trigger?.timeZoneId) ? alert.trigger.timeZoneId as string : null;
  const freqRaw = String(alert?.trigger?.recurrence?.freq ?? "").toUpperCase();
  const recurrence_freq = /^[A-Z]{3,12}$/.test(freqRaw) ? freqRaw : null;

  const updatedMs = Date.parse(String(alert?.updatedTime ?? ""));
  const recordedMs = Number.isFinite(updatedMs) ? updatedMs : fallbackNow.getTime();

  let completion_delta_sec: number | null = null;
  if (adherence_status === "COMPLETED" && Number.isFinite(updatedMs) && tz) {
    const scheduledMs = zonedToUtcMs(alert?.trigger?.scheduledTime, tz);
    if (scheduledMs !== null) {
      const delta = Math.round((updatedMs - scheduledMs) / 1000);
      if (recurrence_freq) completion_delta_sec = ((delta % DAY_SEC) + DAY_SEC) % DAY_SEC;
      else if (delta >= 0) completion_delta_sec = delta;
    }
  }

  const contents = Array.isArray(alert?.alertInfo?.spokenInfo?.content) ? alert.alertInfo.spokenInfo.content : [];
  // deno-lint-ignore no-explicit-any
  const routine_category = classifyRoutine(contents.map((c: any) => c?.text ?? "").join(" "));

  return {
    alertToken,
    adherence_status,
    routine_category,
    completion_delta_sec,
    recurrence_freq,
    iana_timezone: tz,
    recorded_at: new Date(recordedMs).toISOString(),
    updated_key: Number.isFinite(updatedMs) ? new Date(updatedMs).toISOString() : "unknown",
  };
}

// ── Routine reminders created by voice ───────────────────────────────
// The reminder wording is fixed per category, so nothing the person said is sent or stored.
export const ROUTINE_REMINDER_TEXT: Record<Exclude<RoutineCategory, "OTHER">, string> = {
  MEDICATION: "Time to take your medication.",
  HYDRATION: "Time to drink some water.",
  FITNESS: "Time for your workout.",
  SLEEP: "Time to wind down for bed.",
  FOCUS: "Time for your focus session.",
};

export type RoutineReminder =
  | { ok: true; routine_category: Exclude<RoutineCategory, "OTHER">; time: string }
  | { ok: false; reason: "routine" | "time" };

/** `routine` must resolve to one of the five categories and `time` to an exact HH:MM. */
// deno-lint-ignore no-explicit-any
export function normalizeRoutineReminder(slots: any): RoutineReminder {
  const resolved = slotValue(slots?.routine)?.toUpperCase() ?? "";
  const category = (ROUTINE_CATEGORIES as readonly string[]).includes(resolved)
    ? resolved as RoutineCategory
    : classifyRoutine(slots?.routine?.value); // spoken words are classified in memory only
  if (category === "OTHER") return { ok: false, reason: "routine" };
  const time = typeof slots?.time?.value === "string" ? slots.time.value.trim() : "";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { ok: false, reason: "time" };
  return { ok: true, routine_category: category, time };
}

/** Next wall-clock occurrence of HH:MM in the given timezone, as Alexa's local format. */
export function nextLocalOccurrence(time: string, tz: string, now = new Date()): string | null {
  if (!isIanaTimezone(tz) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const parts: Record<string, number> = {};
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  for (const p of formatter.formatToParts(now)) if (p.type !== "literal") parts[p.type] = Number(p.value);
  const [hour, minute] = time.split(":").map(Number);
  const later = hour * 60 + minute > parts.hour * 60 + parts.minute;
  const day = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + (later ? 0 : 1)));
  return `${day.toISOString().slice(0, 10)}T${time}:00.000`;
}

/** Body for POST /v1/alerts/reminders: a daily reminder with fixed, category-only wording. */
export function buildRoutineReminderRequest(
  reminder: Extract<RoutineReminder, { ok: true }>, tz: string, locale: string, now = new Date(),
) {
  const scheduledTime = nextLocalOccurrence(reminder.time, tz, now);
  if (!scheduledTime) return null;
  const [hour, minute] = reminder.time.split(":").map(Number);
  return {
    requestTime: now.toISOString(),
    trigger: {
      type: "SCHEDULED_ABSOLUTE",
      scheduledTime,
      timeZoneId: tz,
      recurrence: {
        startDateTime: scheduledTime,
        recurrenceRules: [`FREQ=DAILY;BYHOUR=${hour};BYMINUTE=${minute};BYSECOND=0;INTERVAL=1;`],
      },
    },
    alertInfo: {
      spokenInfo: {
        content: [{
          locale: /^[a-z]{2}-[A-Z]{2}$/.test(locale) ? locale : "en-US",
          text: ROUTINE_REMINDER_TEXT[reminder.routine_category],
        }],
      },
    },
    pushNotification: { status: "ENABLED" },
  };
}
