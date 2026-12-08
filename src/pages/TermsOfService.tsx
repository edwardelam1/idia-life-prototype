import { useEffect, useState, useRef } from "react";
import { getCachedUser } from "@/lib/authUser";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Download, ShieldCheck, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { REQUIRED_TOS_VERSION, termsProfilePatch } from "@/config/consent";
import { requireActiveSession } from "@/lib/authUser";

const TOS_PDF_URL = "/legal/IDIA_Protocol_Terms_of_Service.pdf";

const TermsOfService = ({ embedded = false, onComplete }: { embedded?: boolean; onComplete?: () => void }) => {
  const [hasScrolledToBottom, setHasScrolledToBottom] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isReAcceptance, setIsReAcceptance] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    getCachedUser().then(({ data: { user } }) => {
      const meta = (user?.user_metadata as any) || {};
      // Belt-and-braces: block direct /terms access before age verification.
      if (meta.age_verified !== true) {
        navigate("/age-verification", { replace: true });
        return;
      }
      const prior = meta.tos_version;
      if (prior && prior !== REQUIRED_TOS_VERSION) setIsReAcceptance(true);
    });
  }, [navigate]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    if (scrollTop + clientHeight >= scrollHeight - 20 && !hasScrolledToBottom) {
      console.log("[TOS_UI] Bottom reached: Acceptance button enabled.");
      setHasScrolledToBottom(true);
    }
  };

  const handleAcceptance = async (e?: React.MouseEvent) => {
    if (!hasScrolledToBottom || isLoading) return;
    // 🚨 SEAL THE EVENT: Prevent phantom form submissions/reloads
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }

    setIsLoading(true);
    console.log("[BEGIN: TOS_FLOW] Processing consent (no biometric).");

    try {
      console.log("[BEGIN: TOS_FLOW.GetUser] Fetching cached identity.");
      const user = await requireActiveSession("TermsOfService.accept");

      if (!user) {
        throw new Error("Identity verification failed.");
      }
      console.log(`[END: TOS_FLOW.GetUser] Identity Confirmed: ${user.id}`);

      console.log("[BEGIN: TOS_FLOW.LogDeviceEvent] Writing to device_events ledger.");
      const { error: deviceError } = await (supabase as any).from("device_events").insert({
        user_id: user.id,
        event_type: "tos_acceptance_ack",
        json_payload: {
          surface: "onboarding",
          feature: "terms_of_service",
          document: "IDIA_Protocol_Terms_of_Service",
          version: REQUIRED_TOS_VERSION,
          acknowledgement: "I_ACCEPT",
        },
      });
      if (deviceError) {
        console.error("🚨 [ERROR: TOS_FLOW.LogDeviceEvent] Ledger write rejected:", deviceError);
        throw new Error(`Device event rejected: ${deviceError.message}`);
      }
      console.log("[END: TOS_FLOW.LogDeviceEvent] Event securely logged.");

      console.log("[BEGIN: TOS_FLOW.UpdateAuth] Stamping user metadata.");
      const acceptedAt = new Date().toISOString();
      const { error: authError } = await supabase.auth.updateUser({
        data: { tos_accepted_at: acceptedAt, tos_version: REQUIRED_TOS_VERSION },
      });
      if (authError) {
        console.error("🚨 [ERROR: TOS_FLOW.UpdateAuth] Metadata update rejected:", authError);
        throw new Error(`Auth metadata rejected: ${authError.message}`);
      }
      console.log("[END: TOS_FLOW.UpdateAuth] Auth Metadata Updated.");

      console.log("[BEGIN: TOS_FLOW.MirrorProfile] Recording acceptance on profile.");
      // Mirror without upsert; the Auth acceptance stamp remains authoritative.
      try {
        const { data: profile, error: profileLookupError } = await (supabase as any).from("profiles")
          .select("id").eq("user_id", user.id).maybeSingle();
        if (profileLookupError) throw profileLookupError;
        if (!profile) {
          console.warn("⚠️ [WARNING: TOS_FLOW.MirrorProfile] No profile row found; acceptance not mirrored.");
        } else {
          const { error: profileError } = await (supabase as any).from("profiles")
            .update(termsProfilePatch(acceptedAt)).eq("id", profile.id).eq("user_id", user.id);
          if (profileError) throw profileError;
        }
      } catch (e) {
        console.warn("⚠️ [WARNING: TOS_FLOW.MirrorProfile] Profile mirror failed (Non-fatal):", e);
      }
      console.log("[END: TOS_FLOW.MirrorProfile] Profile step cleared.");

      console.log("[BEGIN: TOS_FLOW.MirrorRegistry] Mirroring consent_registry.");
      // Mirror without upsert; the Auth acceptance stamp remains authoritative.
      try {
        const consentType = `TOS_${REQUIRED_TOS_VERSION.toUpperCase()}`;
        const { data: existing, error: lookupError } = await (supabase as any).from("consent_registry")
          .select("id").eq("user_id", user.id).eq("consent_type", consentType).maybeSingle();
        if (lookupError) throw lookupError;
        const row = { user_id: user.id, consent_type: consentType, decision: "accepted", document_version: REQUIRED_TOS_VERSION };
        const { error: registryError } = existing
          ? await (supabase as any).from("consent_registry").update(row).eq("id", existing.id).eq("user_id", user.id)
          : await (supabase as any).from("consent_registry").insert(row);

        if (registryError) {
          console.warn("⚠️ [WARNING: TOS_FLOW.MirrorRegistry] Registry mirror failed (Non-fatal):", registryError);
        }
      } catch (e) {
        console.warn("⚠️ [WARNING: TOS_FLOW.MirrorRegistry] Registry mirror exception (Non-fatal):", e);
      }
      console.log("[END: TOS_FLOW.MirrorRegistry] Registry step cleared.");

      toast.success("Identity Ledger Updated: ToS Accepted");
      if (onComplete) onComplete();
      else navigate("/authority-of-record", { replace: true });
    } catch (error: any) {
      console.error(`🚨 [FATAL: TOS_FLOW.Execution] Pipeline stalled:`, error);

      toast.error("Could not save your consent. Please try again.", {
        description: error.message || "Unknown error", duration: 8000,
      });
    } finally {
      setIsLoading(false);
      console.log("[END: TOS_FLOW] Flow attempt finalized.");
    }
  };

  return (
    <div className={embedded ? "flex min-h-0 flex-1 flex-col" : "fixed inset-0 z-[200] bg-background/95 backdrop-blur-xl flex items-center justify-center p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"}>
      <div className={embedded ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "w-full max-w-2xl h-full max-h-[90vh] flex flex-col rounded-2xl border border-border bg-card shadow-2xl overflow-hidden"}>
        {/* Header */}
        <div className="shrink-0 p-4 border-b border-border bg-gradient-to-br from-primary/5 to-transparent flex items-center gap-3">
          <div className="p-2 bg-primary/10 rounded-lg">
            <ShieldCheck className="w-6 h-6 text-primary" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight">IDIA Protocol — Terms of Service</h1>
            <p className="text-xs text-muted-foreground">Scroll to the bottom to enable acceptance.</p>
          </div>
        </div>

        {isReAcceptance && (
          <div className="px-6 py-3 bg-amber-500/10 border-b border-amber-500/30 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Our Terms have been updated. Please review and re-accept to continue using IDIA.
            </p>
          </div>
        )}

        {/* Scrollable Document View */}
        <div ref={scrollContainerRef} onScroll={handleScroll} className="min-h-0 flex-1 overflow-y-auto bg-muted/20" tabIndex={0} aria-label="Terms of Service document">
          <div className="flex flex-col items-center gap-4 py-4 px-3 bg-muted/20">
            {Array.from({ length: 11 }, (_, i) => {
              const n = String(i + 1).padStart(2, "0");
              return (
                <img
                  key={n}
                  src={`/legal/tos-pages/page-${n}.jpg`}
                  alt={`IDIA Protocol Terms of Service — Page ${i + 1}`}
                  loading={i < 2 ? "eager" : "lazy"}
                  width={1275}
                  height={1650}
                  className="w-full max-w-[760px] rounded-md shadow-md border border-border bg-white"
                />
              );
            })}
          </div>
          <div className="px-6 py-4 text-center bg-white border-t border-border">
            <p className="text-xs text-muted-foreground mb-2">Prefer the original PDF?</p>
            <a
              href={TOS_PDF_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline text-sm font-semibold"
            >
              Open Terms of Service in new tab
            </a>
          </div>
          <div className="h-8" />
        </div>

        {/* Action Footer */}
        <div className="shrink-0 p-4 border-t border-border bg-background/60 flex flex-col items-center gap-3">
          <Button
            type="button" // 🚨 Override default submit behavior
            onClick={handleAcceptance}
            disabled={!hasScrolledToBottom || isLoading}
            className="w-full max-w-sm h-12 text-base font-semibold transition-all duration-300 disabled:opacity-30"
          >
            {isLoading ? "Capturing Consent..." : "I Accept"}
          </Button>

          <a
            href={TOS_PDF_URL}
            download
            className="flex items-center gap-2 text-[11px] text-muted-foreground hover:text-foreground transition-colors uppercase tracking-widest"
          >
            <Download size={14} />
            Download PDF Copy
          </a>
        </div>
      </div>
    </div>
  );
};

export default TermsOfService;
