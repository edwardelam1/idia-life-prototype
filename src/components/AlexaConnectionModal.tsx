import { useState, useEffect, useCallback, useRef } from "react";
import { getCachedUser } from "@/lib/authUser";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CheckCircle, Zap, Mic, BellRing, ShieldCheck, RefreshCw, Fingerprint } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { eventTracker } from "@/utils/EventTracker";
import { generateACAHash } from "@/utils/acaGenerator";
import { recordACA } from "@/utils/acaLedger";
import { ALEXA_CONSENT_SCOPES, ALEXA_REVOKE_SCOPES, ALEXA_SOURCE_ID } from "@/config/consent";
import { ALEXA_RETURNED_EVENT, alexaFailureMessage, type AlexaLinkResult } from "@/lib/alexaLinking";
import alexaLogoAsset from "@/assets/alexa-logo.png.asset.json";

interface AlexaConnectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onComplete: () => void;
  existingConnection?: any;
  onDisconnect?: () => void;
}

interface AlexaLinkStatus {
  last_synced_at: string | null;
  reminders_permission_granted: boolean;
  last_error: string | null;
}

const AlexaConnectionModal = ({
  isOpen,
  onClose,
  onComplete,
  existingConnection,
  onDisconnect,
}: AlexaConnectionModalProps) => {
  const [isConnecting, setIsConnecting] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [connected, setConnected] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [linkStatus, setLinkStatus] = useState<AlexaLinkStatus | null>(null);
  const { toast } = useToast();

  const autoCloseTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const connectionTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const syncSessionIdRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);
  const onCloseRef = useRef(onClose);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCloseRef.current = onClose;
    onCompleteRef.current = onComplete;
  }, [onClose, onComplete]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const getUser = async () => {
      const {
        data: { user },
      } = await getCachedUser();
      if (user && isMountedRef.current) setCurrentUserId(user.id);
    };
    getUser();
  }, []);

  const clearAllTimers = useCallback(() => {
    if (autoCloseTimeoutRef.current) clearTimeout(autoCloseTimeoutRef.current);
    if (connectionTimeoutRef.current) clearTimeout(connectionTimeoutRef.current);
    autoCloseTimeoutRef.current = null;
    connectionTimeoutRef.current = null;
  }, []);

  const closeAndReset = useCallback(
    (e?: React.MouseEvent) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      clearAllTimers();
      syncSessionIdRef.current = null;
      setIsConnecting(false);
      setConnected(false);
      onCloseRef.current?.();
    },
    [clearAllTimers],
  );

  useEffect(() => {
    if (!isOpen) closeAndReset();
  }, [isOpen, closeAndReset]);

  useEffect(() => {
    return () => clearAllTimers();
  }, [clearAllTimers]);

  // Last sync time and reminders permission come from the person's own Alexa link row.
  const loadLinkStatus = useCallback(async () => {
    if (!currentUserId) return;
    console.log("[ALEXA_MODAL][BEGIN: LoadStatus]");
    const { data, error } = await (supabase as any)
      .from("alexa_connections")
      .select("last_synced_at, reminders_permission_granted, last_error")
      .eq("user_id", currentUserId)
      .maybeSingle();
    if (error) {
      console.error("--- BEGIN ERROR HANDLING: Alexa status ---");
      console.error("[ALEXA_MODAL][ERROR: LoadStatus]", error.message);
      console.error("--- END ERROR HANDLING: Alexa status ---");
    } else if (isMountedRef.current) {
      setLinkStatus(data ?? null);
    }
    console.log("[ALEXA_MODAL][END: LoadStatus]");
  }, [currentUserId]);

  useEffect(() => {
    if (isOpen && existingConnection) loadLinkStatus();
  }, [isOpen, existingConnection, loadLinkStatus]);

  const handleLedgerVerification = useCallback(() => {
    console.log("[ALEXA_MODAL][ACTION: Verification] Alexa link verified by ledger.");
    clearAllTimers();
    setConnected(true);
    setIsConnecting(false);
    onCompleteRef.current?.();

    autoCloseTimeoutRef.current = setTimeout(() => {
      closeAndReset();
    }, 2000);
  }, [clearAllTimers, closeAndReset]);

  // ── Recovery net: Realtime + polling + link-return event ─────────────
  useEffect(() => {
    if (!currentUserId || !syncSessionIdRef.current) return;
    const sessionId = syncSessionIdRef.current;
    console.log(`[ALEXA_MODAL][BEGIN: RecoveryNet] Watchers armed for session ${sessionId}`);

    const verifyDatabaseRow = async () => {
      const { data } = await supabase
        .from("data_connections")
        .select("is_active")
        .eq("user_id", currentUserId)
        .eq("connection_type", "alexa")
        .limit(1);
      if (data?.[0]?.is_active === true) handleLedgerVerification();
    };

    const channel = supabase
      .channel(`alexa_sync_watch_${sessionId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "data_connections", filter: `user_id=eq.${currentUserId}` },
        (payload) => {
          const newRow = payload.new as { connection_type?: string; is_active?: boolean } | null;
          if (newRow && newRow.connection_type === "alexa" && newRow.is_active === true) handleLedgerVerification();
        },
      )
      .subscribe();

    const pollInterval = setInterval(() => {
      if (isMountedRef.current && syncSessionIdRef.current === sessionId) verifyDatabaseRow();
    }, 3000);

    const onReturned = (event: Event) => {
      const result = (event as CustomEvent<AlexaLinkResult>).detail;
      console.log("[ALEXA_MODAL][ACTION: RecoveryNet] Link return received.");
      if (result && !result.ok) {
        clearAllTimers();
        syncSessionIdRef.current = null;
        setIsConnecting(false);
        return;
      }
      verifyDatabaseRow();
    };
    window.addEventListener(ALEXA_RETURNED_EVENT, onReturned);

    // The iOS shell reports a dismissed sign-in sheet with this message.
    const onNativeMessage = (event: MessageEvent) => {
      if (event?.data?.type !== "IDIA_AUTH_CANCELLED") return;
      console.log("[ALEXA_MODAL][ACTION: RecoveryNet] Native sign-in cancelled.");
      clearAllTimers();
      syncSessionIdRef.current = null;
      setIsConnecting(false);
      toast({ title: "Alexa linking cancelled", description: "You can try again whenever you're ready." });
    };
    window.addEventListener("message", onNativeMessage);

    const onVisible = () => {
      if (document.visibilityState === "visible") verifyDatabaseRow();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      console.log(`[ALEXA_MODAL][END: RecoveryNet] Watchers disarmed for session ${sessionId}`);
      clearInterval(pollInterval);
      window.removeEventListener(ALEXA_RETURNED_EVENT, onReturned);
      window.removeEventListener("message", onNativeMessage);
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(channel);
    };
  }, [currentUserId, isConnecting, handleLedgerVerification, clearAllTimers, toast]);

  const handleSyncNow = async (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (isSyncing) return;
    setIsSyncing(true);
    console.log("[ALEXA_MODAL][BEGIN: SyncNow]");
    try {
      const { data, error } = await supabase.functions.invoke("alexa-sync", { body: { trigger: "manual" } });
      if (error) throw error;
      if (data?.requested) {
        toast({ title: "Sync requested", description: "Alexa is sending your latest reminders." });
        setTimeout(() => {
          if (isMountedRef.current) loadLinkStatus();
        }, 4000);
      } else if (data?.pending === "awaiting_first_alexa_event") {
        toast({
          title: "Waiting for Alexa",
          description: 'Say "Alexa, open Life by IDIA" once so Alexa can start sending your data.',
        });
      } else {
        throw new Error(data?.error ?? "Sync could not be started");
      }
      console.log("[ALEXA_MODAL][END: SyncNow]");
    } catch (error: any) {
      console.error("--- BEGIN ERROR HANDLING: Alexa sync ---");
      console.error("[ALEXA_MODAL][ERROR: SyncNow]", error?.message ?? error);
      console.error("--- END ERROR HANDLING: Alexa sync ---");
      toast({ title: "Sync failed", description: "Alexa could not be reached. Please try again.", variant: "destructive" });
    } finally {
      if (isMountedRef.current) setIsSyncing(false);
    }
  };

  const handleDisconnect = async (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!currentUserId || !existingConnection) return;

    try {
      console.log("[ALEXA_MODAL][BEGIN: Disconnect] Revoking Alexa connection non-destructively.");
      eventTracker.trackFeatureUsage({ feature: "alexa_connection", action: "disconnect_initiated", success: false });

      const { hash, payload } = await generateACAHash(currentUserId, "alexa_connection_revoke", ALEXA_REVOKE_SCOPES);

      const { error } = await supabase
        .from("data_connections")
        .update({ is_active: false })
        .eq("user_id", currentUserId)
        .eq("connection_type", "alexa");
      if (error) throw error;

      await recordACA({
        userId: currentUserId,
        sourceId: "alexa_revoke",
        consentType: "data_connection_revoke",
        hash,
        payload,
      });

      eventTracker.trackFeatureUsage({ feature: "alexa_connection", action: "disconnected", success: true });
      onDisconnect?.();
      closeAndReset();
      toast({ title: "Disconnected", description: "Alexa sharing has been revoked and recorded." });
      console.log("[ALEXA_MODAL][END: Disconnect] Revocation complete.");
    } catch (error: any) {
      console.error("--- BEGIN ERROR HANDLING: Alexa disconnect ---");
      console.error("[ALEXA_MODAL][ERROR: Disconnect]", error?.message ?? error);
      console.error("--- END ERROR HANDLING: Alexa disconnect ---");
      if (!error?.message?.includes("cancelled")) {
        toast({
          title: "Disconnect Failed",
          description: error?.message || "Failed to disconnect",
          variant: "destructive",
        });
      }
    }
  };

  const handleConnect = useCallback(
    async (e?: React.MouseEvent) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (!currentUserId) {
        toast({ title: "Error", description: "Please log in to connect Alexa.", variant: "destructive" });
        return;
      }

      eventTracker.trackFeatureUsage({ feature: "alexa_connection", action: "connect_initiated", success: false });
      setIsConnecting(true);

      const sessionId = Math.random().toString(36).substring(7);
      syncSessionIdRef.current = sessionId;

      connectionTimeoutRef.current = setTimeout(() => {
        if (syncSessionIdRef.current === sessionId && isMountedRef.current) {
          toast({
            title: "Timeout",
            description: "Connection timed out at the biometric consent step. Please retry.",
            variant: "destructive",
          });
          setIsConnecting(false);
          clearAllTimers();
        }
      }, 45000);

      try {
        console.log("[ALEXA_MODAL][BEGIN: Connect] Requesting biometric consent for a fresh Alexa ACA.");
        const { hash, payload } = await generateACAHash(currentUserId, "alexa_connection_auth", ALEXA_CONSENT_SCOPES);

        console.log("[ALEXA_MODAL][BEGIN: Connect.Start] Requesting linking addresses.");
        const { data: startData, error: startError } = await supabase.functions.invoke("alexa-oauth-start", {
          body: {},
        });
        if (startError) {
          let reason = startError.message || "Unknown error";
          try {
            const body = await (startError as any).context?.json?.();
            if (body?.error) reason = String(body.error);
          } catch { /* keep the message */ }
          throw new Error(reason);
        }
        if (!startData?.alexaAppUrl || !startData?.lwaFallbackUrl || !startData?.state) {
          throw new Error(startData?.error ?? "No linking address received from server");
        }
        console.log("[ALEXA_MODAL][END: Connect.Start]");

        eventTracker.trackFeatureUsage({ feature: "alexa_connection", action: "oauth_url_retrieved", success: true });

        await recordACA({
          userId: currentUserId,
          sourceId: ALEXA_SOURCE_ID,
          consentType: "data_connection_auth",
          hash,
          payload,
        });

        // Strict select → insert/update (no upserts)
        console.log("[ALEXA_MODAL][BEGIN: Connect.Seed] Validating data_connections row for Alexa.");
        const { data: seedRow, error: selectError } = await supabase
          .from("data_connections")
          .select("id")
          .eq("user_id", currentUserId)
          .eq("connection_type", "alexa")
          .limit(1);
        if (selectError) console.error("[ALEXA_MODAL][ERROR: Connect.Seed] Select failed:", selectError);

        if (!seedRow || seedRow.length === 0) {
          const { error: insertError } = await supabase.from("data_connections").insert({
            user_id: currentUserId,
            connection_type: "alexa",
            connection_name: "Alexa",
            is_active: false,
          });
          if (insertError) console.error("[ALEXA_MODAL][ERROR: Connect.Seed] Insert failed:", insertError);
        } else {
          const { error: updateError } = await supabase
            .from("data_connections")
            .update({ is_active: false, connection_name: "Alexa" })
            .eq("id", seedRow[0].id);
          if (updateError) console.error("[ALEXA_MODAL][ERROR: Connect.Seed] Update failed:", updateError);
        }
        console.log("[ALEXA_MODAL][END: Connect.Seed]");

        if (syncSessionIdRef.current !== sessionId) return;

        clearAllTimers();
        connectionTimeoutRef.current = setTimeout(() => {
          if (syncSessionIdRef.current === sessionId && isMountedRef.current) {
            toast({
              title: "Timeout",
              description: "Connection timed out during the Alexa sign-in. Please retry.",
              variant: "destructive",
            });
            setIsConnecting(false);
            clearAllTimers();
          }
        }, 300000);

        const handoff = { alexaAppUrl: startData.alexaAppUrl, lwaFallbackUrl: startData.lwaFallbackUrl, state: startData.state };
        const iosBridge = (window as any).webkit?.messageHandlers?.launchAlexaLinking;
        if (iosBridge) {
          console.log("[ALEXA_MODAL][END: Connect] Handing off to the iOS shell (Alexa app first).");
          iosBridge.postMessage(handoff);
          return;
        }

        try {
          const { Capacitor } = await import("@capacitor/core");
          if (Capacitor.isNativePlatform()) {
            const { Browser } = await import("@capacitor/browser");
            console.log("[ALEXA_MODAL][END: Connect] Handing off to the system browser.");
            await Browser.open({ url: handoff.lwaFallbackUrl, presentationStyle: "popover" });
            return;
          }
        } catch (browserError) {
          console.error("[ALEXA_MODAL][ERROR: Connect] System browser handoff failed:", browserError);
        }
        console.log("[ALEXA_MODAL][END: Connect] Redirecting to Login with Amazon.");
        window.location.href = handoff.lwaFallbackUrl;
      } catch (error: any) {
        console.error("--- BEGIN ERROR HANDLING: Alexa connect ---");
        console.error("[ALEXA_MODAL][ERROR: Connect]", error?.message ?? error);
        console.error("--- END ERROR HANDLING: Alexa connect ---");
        if (syncSessionIdRef.current !== sessionId) return;
        clearAllTimers();
        setIsConnecting(false);

        if (error?.message?.includes("cancelled") || error?.message?.includes("aborted")) {
          toast({ title: "Verification Cancelled", description: "Biometric authentication was cancelled." });
        } else {
          toast({
            title: "Connection Failed",
            description: alexaFailureMessage(error?.message),
            variant: "destructive",
          });
        }
      }
    },
    [currentUserId, clearAllTimers, toast],
  );

  const dataCategories = [
    { icon: BellRing, label: "Routine Adherence" },
    { icon: Mic, label: "Voice Check-Ins" },
  ];

  if (connected) {
    return (
      <Dialog
        open={isOpen}
        onOpenChange={(open) => {
          if (!open) closeAndReset();
        }}
      >
        <DialogContent className="max-w-sm text-center py-6">
          <div className="w-12 h-12 bg-cyan-100 rounded-full flex items-center justify-center mx-auto mb-3">
            <CheckCircle className="w-6 h-6 text-cyan-600" />
          </div>
          <h3 className="text-lg font-bold text-foreground mb-1">Alexa Linked!</h3>
          <p className="text-xs text-muted-foreground">Say "Alexa, open Life by IDIA" to log your first check-in.</p>
        </DialogContent>
      </Dialog>
    );
  }

  const lastSync = linkStatus?.last_synced_at
    ? new Date(linkStatus.last_synced_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "Not yet";

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) closeAndReset();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader className="pb-1">
          <DialogTitle className="flex items-center space-x-2.5">
            <img src={alexaLogoAsset.url} alt="Alexa" className="h-5 w-auto object-contain" />
            <span>{existingConnection ? "Alexa" : "Connect Alexa"}</span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3.5 pt-1">
          {existingConnection ? (
            <div className="space-y-3">
              <div className="text-center py-2">
                <img src={alexaLogoAsset.url} alt="Alexa" className="h-7 w-auto mx-auto mb-2 object-contain" />
                <h3 className="font-medium text-sm text-cyan-800 dark:text-cyan-300">Alexa Active</h3>
                <p className="text-xs text-muted-foreground">Routine adherence and voice check-ins</p>
              </div>

              <div className="bg-cyan-50/70 dark:bg-cyan-950/30 p-3 rounded-lg border border-cyan-100 dark:border-cyan-900 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Last sync</span>
                  <span className="font-medium text-foreground">{lastSync}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Reminders permission</span>
                  <span className="font-medium text-foreground">
                    {linkStatus?.reminders_permission_granted ? "Granted" : "Not granted"}
                  </span>
                </div>
              </div>

              {linkStatus && !linkStatus.reminders_permission_granted && (
                <p className="text-[11px] text-muted-foreground leading-tight">
                  To share routine adherence, allow Reminders for Life by IDIA in the Alexa app under Skill settings.
                </p>
              )}

              <Button type="button" variant="outline" size="sm" className="w-full" onClick={handleSyncNow} disabled={isSyncing}>
                <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${isSyncing ? "animate-spin" : ""}`} />
                {isSyncing ? "Syncing..." : "Sync Now"}
              </Button>

              <div className="flex space-x-2 pt-1">
                <Button type="button" variant="outline" size="sm" className="flex-1" onClick={closeAndReset}>
                  Close
                </Button>
                <Button type="button" variant="destructive" size="sm" className="flex-1" onClick={handleDisconnect}>
                  <Fingerprint className="w-3.5 h-3.5 mr-1.5" /> Disconnect
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="bg-cyan-50/80 dark:bg-cyan-950/30 p-2.5 rounded-lg border border-cyan-100 dark:border-cyan-900 text-xs text-cyan-950 dark:text-cyan-100 flex items-start space-x-2">
                <Zap className="w-4 h-4 text-cyan-600 shrink-0 mt-0.5" />
                <p className="leading-snug">Share your routines and voice check-ins anonymously from Alexa.</p>
              </div>

              <div>
                <p className="text-[11px] text-muted-foreground mb-2 leading-tight">What Alexa shares with your vault:</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {dataCategories.map(({ icon: Icon, label }) => (
                    <div
                      key={label}
                      className="flex items-center space-x-2 p-1.5 rounded-md bg-muted/40 text-[11px] font-medium text-foreground"
                    >
                      <Icon className="w-3.5 h-3.5 text-cyan-600 shrink-0" />
                      <span className="truncate">{label}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-start space-x-2 text-[10.5px] text-muted-foreground leading-tight">
                <ShieldCheck className="w-3.5 h-3.5 text-cyan-600 shrink-0 mt-0.5" />
                <p>
                  Zero-PII: the words of your reminders are never saved. Each one is reduced to a category such as
                  Medication or Fitness, and your Amazon name and email are never stored.
                </p>
              </div>

              <div className="flex space-x-2 pt-1">
                <Button type="button" variant="outline" className="flex-1" onClick={closeAndReset} disabled={isConnecting}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  className="flex-1 bg-cyan-600 hover:bg-cyan-700 text-white"
                  onClick={handleConnect}
                  disabled={isConnecting}
                >
                  {isConnecting ? (
                    <div className="flex items-center space-x-1.5">
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Connecting...</span>
                    </div>
                  ) : (
                    <>
                      <Fingerprint className="w-4 h-4 mr-1.5" />
                      Connect Alexa
                    </>
                  )}
                </Button>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default AlexaConnectionModal;
