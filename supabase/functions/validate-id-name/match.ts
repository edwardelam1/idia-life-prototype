// Pure name-matching rules for photo ID name changes. No I/O, no PII logging.

export const ACCEPTED_DOCUMENTS = [
  "us_drivers_license",
  "us_state_id",
  "us_military_id",
  "us_passport",
  "us_passport_card",
] as const;

export interface LegalName {
  first_names: string[];
  middle_names: string[];
  last_names: string[];
}

export type MatchResult =
  | { ok: true }
  | { ok: false; reason: "first_name_mismatch" | "last_name_mismatch" };

const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);

/** Lowercase, strip accents and punctuation, split on spaces/hyphens, drop suffixes. */
export function nameTokens(value: string): string[] {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.'’`]/g, "")
    .split(/[\s\-,]+/)
    .filter((t) => t && !SUFFIXES.has(t));
}

function subsetOf(wanted: string[], pool: string[]): boolean {
  const left = [...pool];
  for (const token of wanted) {
    const at = left.indexOf(token);
    if (at === -1) return false;
    left.splice(at, 1);
  }
  return true;
}

/** "Maryann" also matches a legal "Mary Ann" (any contiguous run of the pool). */
function joinedRun(wanted: string[], pool: string[]): boolean {
  const target = wanted.join("");
  for (let i = 0; i < pool.length; i++) {
    let run = "";
    for (let j = i; j < pool.length; j++) {
      run += pool[j];
      if (run === target) return true;
    }
  }
  return false;
}

function partMatches(wanted: string[], pool: string[]): boolean {
  if (wanted.length === 0 || pool.length === 0) return false;
  return subsetOf(wanted, pool) || joinedRun(wanted, pool);
}

/**
 * The requested first name may be any of the legal first and middle names;
 * the requested last name may be any of the legal last names.
 */
export function matchRequestedName(first: string, last: string, legal: LegalName): MatchResult {
  const given = [...legal.first_names, ...legal.middle_names].flatMap(nameTokens);
  const surnames = legal.last_names.flatMap(nameTokens);
  if (!partMatches(nameTokens(first), given)) return { ok: false, reason: "first_name_mismatch" };
  if (!partMatches(nameTokens(last), surnames)) return { ok: false, reason: "last_name_mismatch" };
  return { ok: true };
}

export function isAcceptedDocument(type: string, isUsIssued: boolean): boolean {
  return isUsIssued && (ACCEPTED_DOCUMENTS as readonly string[]).includes(type);
}
