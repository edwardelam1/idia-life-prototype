// Turns machine keys like "hrv_ms_trend" or "walking_asymmetry_pct_avg" into
// readable labels ("HRV", "Walking Asymmetry") for Pro insight cards.
const ACRONYMS: Record<string, string> = {
  hrv: "HRV", hr: "Heart Rate", spo2: "SpO2", vo2: "VO2", bp: "Blood Pressure",
  hri: "HRI", uv: "UV", db: "dB",
};
const DROP = new Set(["avg", "trend", "ms", "pct", "kmh", "cm", "db", "count", "percentage", "score", "value", "24h", "7d", "30d"]);

export function humanizeLabel(raw: string | null | undefined): string {
  if (!raw) return "";
  const s = String(raw).trim();
  // Already human text (contains spaces and no underscores) — keep it.
  if (/\s/.test(s) && !s.includes("_")) return s;
  const parts = s.replace(/([a-z])([A-Z])/g, "$1_$2").split(/[_\-.:\s]+/).filter(Boolean);
  const kept = parts.filter((p, i) => !(DROP.has(p.toLowerCase()) && i > 0 && parts.length > 1));
  const words = (kept.length ? kept : parts).map((p) => {
    const l = p.toLowerCase();
    if (ACRONYMS[l]) return ACRONYMS[l];
    return l.charAt(0).toUpperCase() + l.slice(1);
  });
  return words.join(" ").replace(/\bHeart Rate Rate\b/, "Heart Rate");
}
