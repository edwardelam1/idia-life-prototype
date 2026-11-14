export type EntryMode = "checking" | "verified" | "shield" | "mfa";

export function entryModeAfterCheck(assuranceVerified: boolean, nativeBridge: boolean): EntryMode {
  return assuranceVerified ? "verified" : nativeBridge ? "shield" : "mfa";
}

export function canMountProtectedContent(enabled: boolean, mode: EntryMode): boolean {
  return !enabled || mode === "verified";
}