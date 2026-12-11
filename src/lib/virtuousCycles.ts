/**
 * Virtuous Cycle impacts.
 *
 * The Hub writes one `virtuous_cycle_impacts` row per data owner for every paid
 * data purchase. Life only reads and presents those rows; it never derives an
 * impact of its own, so both apps always show the same thing.
 */

export interface VirtuousCycleImpact {
  id: string;
  reference_id: string;
  buyer_type: string;
  buyer_industries: string[];
  buyer_role: string | null;
  data_category: string;
  intent_type: string | null;
  potential_uses: string[];
  impact_summary: string;
  payout_amount: number | null;
  created_at: string;
}

/** Asks the Data page to show one payout's impact, by sale reference or payout ledger row. */
export interface ImpactRequest {
  reference?: string | null;
  ledgerId?: string | null;
}

export const IMPACT_REQUEST_EVENT = "data:open-virtuous-cycle";
/** Push category the payout alert is sent with. */
export const PAYOUT_PUSH_CATEGORY = "royalty";

/** Sale reference carried in a payout's ledger description ("... Ref: SYN-00881463"). */
export function payoutReference(description: string | null | undefined): string | null {
  return /Ref: ([A-Za-z0-9_-]+)/.exec(description ?? "")?.[1] ?? null;
}

export function findImpact<T extends { reference_id: string }>(
  impacts: readonly T[],
  reference: string | null | undefined,
): T | null {
  if (!reference) return null;
  return impacts.find((i) => i.reference_id === reference) ?? null;
}

const titleCase = (value: string) =>
  value
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

/** Roles come from question 0.1 of the Hub's buyer questionnaire. */
const ROLE_LABELS: Record<string, string> = {
  TRADING_DESK: "Trading desk",
  ORG_ADMIN: "Enterprise operations",
  COMPLIANCE_OFFICER: "Compliance and risk",
  INDIVIDUAL: "Independent researcher",
};

export function buyerTypeLabel(type: string | null | undefined): string {
  return type?.trim() ? titleCase(type) : "Buyer";
}

export function buyerRoleLabel(role: string | null | undefined): string | null {
  if (!role?.trim()) return null;
  return ROLE_LABELS[role.toUpperCase()] ?? titleCase(role);
}

/** "$0.06" for ordinary amounts; four decimals below a cent so small payouts never read as $0.00. */
export function formatPayout(amount: number | string | null | undefined): string | null {
  if (amount === null || amount === undefined || amount === "") return null;
  const value = Number(amount);
  if (!Number.isFinite(value)) return null;
  return `$${value.toFixed(value > 0 && value < 0.01 ? 4 : 2)}`;
}

// A request can arrive before the Data page is on screen, so it waits here until that page takes it.
let pending: ImpactRequest | null = null;

export function requestImpactDetail(request: ImpactRequest) {
  if (!request.reference && !request.ledgerId) return;
  pending = request;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(IMPACT_REQUEST_EVENT));
}

export function consumeImpactRequest(): ImpactRequest | null {
  const request = pending;
  pending = null;
  return request;
}
