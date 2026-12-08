/** Quick sync stores one current-day reading, not a multi-day aggregate. */
export function quickSyncStart(now: Date): Date {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return start;
}
