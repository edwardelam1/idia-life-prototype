// Presentation state only: never used to authorize app access.
let request = 0;
let pendingUserId: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach(listener => listener());
}

export function beginWelcomeLogin() {
  pendingUserId = null;
  emit();
  return ++request;
}

export function completeWelcomeLogin(loginRequest: number, userId: string) {
  if (loginRequest !== request) return;
  pendingUserId = userId;
  emit();
}

export function clearPendingWelcome() {
  ++request;
  pendingUserId = null;
  emit();
}

export function getPendingWelcome() {
  return pendingUserId;
}

export function subscribePendingWelcome(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function consumePendingWelcome(userId: string | undefined, appReady: boolean) {
  if (!appReady || !userId || pendingUserId !== userId) return false;
  pendingUserId = null;
  emit();
  return true;
}