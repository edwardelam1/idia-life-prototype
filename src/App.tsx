import { useState, useEffect, type ReactNode } from "react";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { supabase } from "@/integrations/supabase/client";
import { initAuthUserCache, revalidateUser } from "@/lib/authUser";
import AnalyticsTracker from "@/components/AnalyticsTracker";


// PAGE IMPORTS
import Auth from "./pages/Auth";
import Index from "./pages/Index";

import Settings from "./pages/Settings";
import IdentityLedger from "./pages/IdentityLedger";
import NotFound from "./pages/NotFound";
import SecureVault from "./pages/SecureVault";
import RecoveryPhrase from "./pages/RecoveryPhrase";
import TermsOfService from "./pages/TermsOfService";
import AuthorityOfRecord from "./pages/AuthorityOfRecord";
import AgeVerification from "./pages/AgeVerification";
import AlexaCallback from "./pages/AlexaCallback";
import { parseAlexaCallback, publishAlexaCallback } from "@/lib/alexaLinking";

// NFC PAYMENT IMPORTS
import { usePaymentDeepLink } from "@/hooks/usePaymentDeepLink";
import NfcPaymentModal from "@/components/NfcPaymentModal";
import HubAuthorizationGate from "@/components/wallet/HubAuthorizationGate";
import { startPushBootstrap } from "@/utils/pushBootstrap";
import ConsentGate from "@/components/ConsentGate";
import { useSessionSentinel } from "@/hooks/useSessionSentinel";
import SessionLockShield from "@/components/SessionLockShield";
import MfaEntryGate from "@/components/security/MfaEntryGate";
import MfaPromptHost from "@/components/security/MfaPromptHost";
import ConsentModalHost from "@/components/ConsentModalHost";
import { IdentityViewportContext } from "@/components/security/IdentityViewport";
import { clearPendingWelcome } from "@/lib/pendingWelcome";

/**
 * Session Sentinel — mounted inside the router so it can navigate on logout.
 * Armed only while a session exists.
 */
const SessionSentinel = ({ enabled, children }: { enabled: boolean; children: ReactNode }) => {
  const navigate = useNavigate();
  const { locked, unlock } = useSessionSentinel({
    enabled,
    onLogout: () => navigate("/auth", { replace: true }),
  });

  return (
    <IdentityViewportContext.Provider value={!locked}>
      <div hidden={locked} aria-hidden={locked ? true : undefined}>{children}</div>
      {locked && <SessionLockShield onVerified={unlock} />}
    </IdentityViewportContext.Provider>
  );
};

// Architectural Note: Defined outside to prevent re-instantiation on re-renders
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      refetchOnWindowFocus: false,
    },
  },
});

const App = () => {
  const [session, setSession] = useState<any>(null);
  const [isFetched, setIsFetched] = useState(false);

  // ── NFC Payment Deep Link ──
  const { paymentRequest, clearPayment } = usePaymentDeepLink();
  const [showNfcPaymentModal, setShowNfcPaymentModal] = useState(false);

  // Auto-open the NFC payment modal when a deep link arrives
  useEffect(() => {
    if (paymentRequest) {
      setShowNfcPaymentModal(true);
    }
  }, [paymentRequest]);

  useEffect(() => {
    console.log("[START] App Lifecycle: Initializing Sovereign Routing & Auth Manifest...");
    startPushBootstrap();

    // ── One-shot stale-session guard (post legacy-JWT rotation) ──
    console.log("[AUTH_SESSION_GUARD][CHECK][START] Validating current user session keys against rotated JWT secrets.");
    supabase.auth.getSession().then(({ data: { session: guardSession }, error: guardError }) => {
      const looksLegacy = !!guardSession?.access_token?.startsWith("eyJhbGciOiJIUzI1NiI");
      if (guardError || looksLegacy) {
        console.warn("🚨 [AUTH_SESSION_GUARD][INVALID_KEY]: Stale or compromised token detected from legacy platform configuration. Initiating local state purge.");
        supabase.auth.signOut({ scope: 'local' }).then(() => {
          console.log("[AUTH_SESSION_GUARD][PURGE][END:OK] Compromised local storage markers cleared safely. Redirecting client to authentication gate.");
          window.location.reload();
        });
        return;
      }
      console.log("[AUTH_SESSION_GUARD][CHECK][END:OK] Session keys authenticated successfully under current perimeter.");
    });

    // Prime the shared auth-user cache once (local read, no network).
    initAuthUserCache();

    supabase.auth.getSession().then(({ data: { session } }) => {
      console.log(`[INFO] Session Sync: ${session ? "Active Session Detected" : "No Session Found"}`);
      setSession(session);
      setIsFetched(true);
      // Exactly ONE server-side user verification per session.
      if (session) void revalidateUser();
    });



    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      console.log(`[EVENT] Auth State Change: ${_event}`);
      if (_event === "SIGNED_OUT") clearPendingWelcome();
      setSession(session);
    });

    // Deep link handler for OAuth callbacks on native (Android/iOS)
    // Supabase redirects to idialife://auth-callback#access_token=...
    // The MainActivity intent-filter routes that URL to our app.
    let deepLinkListener: any = null;
    const setupDeepLinks = async () => {
      try {
        const { Capacitor } = await import("@capacitor/core");
        if (!Capacitor.isNativePlatform()) return;

        const { App: CapacitorApp } = await import("@capacitor/app");
        deepLinkListener = await CapacitorApp.addListener("appUrlOpen", async (event: any) => {
          console.log("[DeepLink] Received URL:", event.url);

          const url = event.url;

          // ── Payment URIs: handled by usePaymentDeepLink hook ──
          // Don't process these in the OAuth flow
          if (url.startsWith("idialife://pay") || url.startsWith("ethereum:")) {
            console.log("[DeepLink] Payment URI detected, deferring to usePaymentDeepLink");
            return;
          }

          // ── Ford returns from the system browser: close it and notify the app ──
          // ── The IDIA Hub asks Life to authorize the wallet for credit purchases ──
          if (url.startsWith("idialife://authorize-relayer")) {
            console.log("[DeepLink] Hub authorization request received");
            window.dispatchEvent(
              new CustomEvent("idia:authorize-relayer", { detail: { url } }),
            );
            return;
          }

          // ── Ford returns from the system browser: close it and notify the app ──
          if (url.startsWith("idialife://ford-callback")) {
            console.log("[DeepLink] Ford callback received, closing system browser");
            try {
              const { Browser } = await import("@capacitor/browser");
              await Browser.close();
            } catch (closeError) {
              console.warn("[DeepLink] Browser.close failed", closeError);
            }
            window.dispatchEvent(new CustomEvent("ford:oauth-returned"));
            return;
          }

          // ── Strava returns from the system browser: close it and notify the app ──
          if (url.startsWith("idialife://strava-callback")) {
            console.log("[DeepLink] Strava callback received, closing system browser");
            try {
              const { Browser } = await import("@capacitor/browser");
              await Browser.close();
            } catch (closeError) {
              console.warn("[DeepLink] Browser.close failed", closeError);
            }
            window.dispatchEvent(new CustomEvent("strava:oauth-returned"));
            return;
          }

          // ── Nest returns from the system browser: close it and notify the app ──
          if (url.startsWith("idialife://nest-callback")) {
            console.log("[DeepLink] Nest callback received, closing system browser");
            try {
              const { Browser } = await import("@capacitor/browser");
              await Browser.close();
            } catch (closeError) {
              console.warn("[DeepLink] Browser.close failed", closeError);
            }
            window.dispatchEvent(new CustomEvent("nest:oauth-returned"));
            return;
          }

          // ── Alexa returns from the system browser: close it and finish linking ──
          if (url.startsWith("idialife://alexa-callback")) {
            console.log("[DeepLink] Alexa callback received, closing system browser");
            try {
              const { Browser } = await import("@capacitor/browser");
              await Browser.close();
            } catch (closeError) {
              console.warn("[DeepLink] Browser.close failed", closeError);
            }
            publishAlexaCallback({ ...parseAlexaCallback(url), source: "android_deep_link" });
            return;
          }

          const fragmentIndex = url.indexOf("#");
          if (fragmentIndex === -1) {
            console.log("[DeepLink] No URL fragment, ignoring");
            return;
          }

          const fragment = url.substring(fragmentIndex + 1);
          const params = new URLSearchParams(fragment);
          const access_token = params.get("access_token");
          const refresh_token = params.get("refresh_token");

          if (access_token && refresh_token) {
            console.log("[DeepLink] Setting Supabase session from OAuth callback");
            const { data, error } = await supabase.auth.setSession({
              access_token,
              refresh_token,
            });

            if (error) console.error("[DeepLink] Failed to set session:", error);
            else console.log("[DeepLink] Session established:", data.session?.user.email);
          }
        });
      } catch (e) {
        console.error("[DeepLink] Setup failed:", e);
      }
    };
    setupDeepLinks();

    return () => {
      subscription.unsubscribe();
      if (deepLinkListener) deepLinkListener.remove();
    };
  }, []);

  if (!isFetched) return null;

  // MARK: - IDIA Protocol: Unified Entry Point (Hydrated)
  // Stripped Wagmi/RainbowKit to route logic natively through the secure wallet architecture
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        enableSystem={false}
        themes={["light", "dark"]}
        disableTransitionOnChange
      >
        <TooltipProvider>
          <Sonner />
          <BrowserRouter>
            <AnalyticsTracker />
            <MfaEntryGate key={session?.user?.id ?? "signed-out"} enabled={!!session}>
            <SessionSentinel enabled={!!session}>
            <MfaPromptHost />
            <ConsentModalHost session={session}>
            <Routes>
              <Route path="/auth" element={session ? <Navigate to="/" replace /> : <Auth />} />
              <Route path="/" element={<Index />} />
              {/* Amazon returns here; reachable signed out because the sign-in can run in a system browser */}
              <Route path="/alexa-callback" element={<AlexaCallback />} />
              <Route path="/dashboard" element={session ? <ConsentGate><Index /></ConsentGate> : <Navigate to="/auth" replace />} />

              {/* Consent screens are reachable while signed-in without the gate — they're the gate targets */}
              <Route path="/age-verification" element={session ? <AgeVerification /> : <Navigate to="/auth" replace />} />
              <Route path="/terms" element={session ? <TermsOfService /> : <Navigate to="/auth" replace />} />
              <Route path="/authority-of-record" element={session ? <AuthorityOfRecord /> : <Navigate to="/auth" replace />} />

              <Route path="/recovery-phrase" element={session ? <ConsentGate><RecoveryPhrase /></ConsentGate> : <Navigate to="/auth" replace />} />
              <Route path="/settings" element={session ? <ConsentGate><Settings /></ConsentGate> : <Navigate to="/auth" replace />} />
              <Route path="/settings/ledger" element={session ? <ConsentGate><IdentityLedger /></ConsentGate> : <Navigate to="/auth" replace />} />
              <Route path="/secure-vault" element={session ? <ConsentGate><SecureVault /></ConsentGate> : <Navigate to="/auth" replace />} />
              <Route path="/secure_vault" element={<Navigate to="/secure-vault" replace />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          {/* ── Hub → Life wallet authorization hand-off ── */}
          {session && <HubAuthorizationGate />}

          {/* ── NFC Payment Modal (root level — catches deep links regardless of route) ── */}
          <NfcPaymentModal
            isOpen={!!session && showNfcPaymentModal}
            onClose={() => setShowNfcPaymentModal(false)}
            paymentRequest={paymentRequest}
            onClearPayment={clearPayment}
          />
            </ConsentModalHost>
            </SessionSentinel>
            </MfaEntryGate>
          </BrowserRouter>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
};

export default App;