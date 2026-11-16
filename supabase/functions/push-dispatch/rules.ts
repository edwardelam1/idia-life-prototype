export const MAX_ATTEMPTS = 3;
export function retryable(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}
export function hasActiveHat(hats: { hat_type: string }[], committee?: string | null): boolean {
  return committee ? hats.some((h) => h.hat_type === committee) : hats.length > 0;
}
