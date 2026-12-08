import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";
import { resyncAppleHealthNow } from "@/lib/appleHealthWatchdog";
import { reportedProcessedCount } from "@/lib/appleHealthSync";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const STEPS = [
  {
    title: "Turn on Motion & Fitness",
    note: "Needed if you use an iPhone without an Apple Watch.",
    path: "iPhone Settings → Privacy & Security → Motion & Fitness → turn ON Fitness Tracking",
  },
  {
    title: "Check Apple Health permissions",
    path: "iPhone Settings → Health → Data Access & Devices → Life by IDIA → tap “Turn On All”",
  },
  {
    title: "Confirm Apple Health has data",
    path: "Open the Apple Health app and check that Steps or Activity are being recorded.",
  },
];

type Phase = "idle" | "sending" | "sent" | "done" | "problem";

const AppleHealthTroubleshootDialog = ({ open, onOpenChange }: Props) => {
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) { setPhase("idle"); setMessage(null); }
  }, [open]);

  // While a retry is in flight, report exactly what the phone says came back.
  useEffect(() => {
    if (phase !== "sent") return;
    const onComplete = (e: Event) => {
      const count = reportedProcessedCount((e as CustomEvent).detail);
      console.log(`[END: AppleHealth.Resync] phone reported processed_count=${count}`);
      setPhase("done");
      setMessage(
        count > 0
          ? `${count.toLocaleString()} health records received.`
          : "Your iPhone reported no new health records. Please re-check the steps above.",
      );
    };
    const onError = (e: Event) => {
      console.error("[ERROR: AppleHealth.Resync] phone reported a sync error", (e as CustomEvent).detail);
      setPhase("problem");
      setMessage("Your iPhone could not complete the sync. Please re-check the steps above and try again.");
    };
    window.addEventListener("health:sync-complete", onComplete);
    window.addEventListener("health:sync-error", onError);
    return () => {
      window.removeEventListener("health:sync-complete", onComplete);
      window.removeEventListener("health:sync-error", onError);
    };
  }, [phase]);

  const handleRetry = async () => {
    setPhase("sending");
    setMessage(null);
    const result = await resyncAppleHealthNow();
    if (result.ok === true) {
      setPhase("sent");
      setMessage("Re-sync started — your iPhone is pulling the last 48 hours in the background.");
      return;
    }
    setPhase("problem");
    setMessage(
      result.reason === "not_ios"
        ? "Open Life by IDIA on your iPhone to re-sync."
        : result.reason === "signed_out"
          ? "Please sign in again, then retry."
          : result.reason === "no_consent"
            ? "No Apple Health consent was found. Reconnect Apple Health from the Data tab."
            : "The re-sync could not be started. Please try again.",
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md rounded-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-foreground">
            <img src="/lovable-uploads/8f82179a-e516-4c98-8c9f-aae3ee45c242.png" alt="" className="w-6 h-6" />
            <span>Apple Health Data Not Syncing</span>
          </DialogTitle>
          <DialogDescription>
            Your connection is active, but no health records have arrived in the past 24 hours. Check these on your
            iPhone, then re-sync.
          </DialogDescription>
        </DialogHeader>

        <ol className="space-y-3">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-3">
              <span className="w-6 h-6 shrink-0 rounded-full bg-primary/10 text-primary text-xs font-semibold flex items-center justify-center">
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{step.title}</p>
                {step.note && <p className="text-xs text-muted-foreground">{step.note}</p>}
                <p className="text-xs text-muted-foreground mt-0.5 break-words">{step.path}</p>
              </div>
            </li>
          ))}
        </ol>

        {message && (
          <p
            role="status"
            className={`text-xs rounded-md p-2 border ${
              phase === "problem"
                ? "text-destructive bg-destructive/10 border-destructive/20"
                : "text-foreground bg-muted/50 border-border"
            }`}
          >
            {message}
          </p>
        )}

        <div className="flex flex-col gap-2">
          <Button onClick={handleRetry} disabled={phase === "sending" || phase === "sent"}>
            <RefreshCw className={`w-4 h-4 mr-2 ${phase === "sending" || phase === "sent" ? "animate-spin" : ""}`} />
            Re-Sync Apple Health Now
          </Button>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default AppleHealthTroubleshootDialog;
