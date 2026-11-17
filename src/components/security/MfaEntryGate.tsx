import { useCallback, useEffect, useState, type ReactNode } from "react";
import MfaPanel from "./MfaPanel";
import SessionLockShield from "@/components/SessionLockShield";
import { supabase } from "@/integrations/supabase/client";
import { hasBiometricHardware, setBiometricsAvailable } from "@/lib/identityVerification";
import { canMountProtectedContent, entryModeAfterCheck, type EntryMode } from "./entryGateRules";

/**
 * App entry gate. Native app: biometrics-first lock shield (Face ID prompt,
 * manual "Use MFA" fallback). Browser: Authenticator code required.
 */
export default function MfaEntryGate({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [needed, setNeeded] = useState<EntryMode>("checking");
  const markVerified = useCallback(() => setNeeded("verified"), []);

  useEffect(() => {
    if (!enabled) return;
    setNeeded("checking");
    let alive = true;
    (async () => {
      console.log("[MFA_ENTRY_GATE][START]");
      let pass = false;
      try {
        const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        pass = !error && data?.currentLevel === "aal2";
      } catch {
        // A failed assurance check must never mount protected content.
      }
      if (!alive) return;
      const mode = entryModeAfterCheck(pass, hasBiometricHardware());
      console.log(`[MFA_ENTRY_GATE][END] mode=${mode}`);
      setNeeded(mode);
    })();
    return () => {
      alive = false;
    };
  }, [enabled]);

  if (canMountProtectedContent(enabled, needed)) return <>{children}</>;
  if (needed === "checking") return <div role="status" aria-label="Verifying identity" className="fixed inset-0 z-[400] bg-background" />;
  if (needed === "shield") return <SessionLockShield onVerified={markVerified} />;
  return (
    <div className="fixed inset-0 z-[400] flex items-center justify-center bg-background/95 p-4 backdrop-blur-2xl">
      <MfaPanel
        reason="Enter the code from your authenticator app to keep your account safe."
        onVerified={() => {
          setBiometricsAvailable(false);
          markVerified();
        }}
        onSignOut={() => supabase.auth.signOut({ scope: "local" })}
      />
    </div>
  );
}
