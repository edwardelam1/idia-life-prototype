import { useState } from "react";
import { ArrowUpDown } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSubscription, type SubscriptionTier } from "@/hooks/useSubscription";
import ProPaywall from "./ProPaywall";

/** "Upgrade / Downgrade" link shown under the status line in each Pro tier panel. */
const ChangePlanControl = () => {
  const { tier, subscribe } = useSubscription();
  const [open, setOpen] = useState(false);

  const handleSubscribe = async (t: SubscriptionTier) => {
    const ok = await subscribe(t);
    if (ok) setOpen(false);
    return ok;
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2 flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-teal-50/80 hover:text-white transition-colors"
      >
        <ArrowUpDown className="w-3 h-3" /> Upgrade / Downgrade
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm max-h-[85vh] overflow-y-auto backdrop-blur-xl bg-card/95">
          <DialogHeader>
            <DialogTitle>Change Plan</DialogTitle>
          </DialogHeader>
          <ProPaywall embedded currentTier={tier} onSubscribe={handleSubscribe} />
        </DialogContent>
      </Dialog>
    </>
  );
};

export default ChangePlanControl;
