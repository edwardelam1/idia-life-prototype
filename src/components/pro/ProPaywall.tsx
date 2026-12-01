import { useState } from "react";
import { Crown, Brain, Zap, Shield, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { SubscriptionTier, TIER_RANK } from "@/hooks/useSubscription";
import { toast } from "@/hooks/use-toast";

const tiers = [
  {
    id: "pro" as SubscriptionTier,
    name: "Life Pro",
    price: "$9.99",
    period: "/mo",
    subtitle: "Workforce Optimization",
    icon: Zap,
    color: "from-[hsl(178,42%,32%)] to-[hsl(178,42%,42%)]",
    border: "border-[hsl(178,42%,32%)/0.3]",
    features: ["Human Reliability Index", "Performance Tools", "Cognitive Alerts"],
  },
  {
    id: "pro_plus" as SubscriptionTier,
    name: "Life Pro+",
    price: "$49.99",
    period: "/mo",
    subtitle: "Cognitive Performance",
    icon: Brain,
    color: "from-[hsl(178,42%,32%)] to-[hsl(178,42%,42%)]",
    border: "border-[hsl(178,42%,32%)/0.3]",
    popular: true,
    features: ["Everything in Pro", "Pro+ Dashboard", "40Hz Gamma Trigger", "Memory Anchoring"],
  },
  {
    id: "pure_alpha" as SubscriptionTier,
    name: "Pure Alpha",
    price: "$99.99",
    period: "/mo",
    subtitle: "Executive Sovereignty",
    icon: Crown,
    color: "from-[hsl(178,42%,32%)] to-[hsl(178,42%,42%)]",
    border: "border-[hsl(178,42%,32%)/0.3]",
    features: ["Everything in Pro+", "P&L Fusion", "Ghost Protocol"],
  },
];

interface ProPaywallProps {
  currentTier: SubscriptionTier;
  onSubscribe: (tier: SubscriptionTier) => Promise<boolean>;
  embedded?: boolean;
}

const ProPaywall = ({ currentTier, onSubscribe, embedded = false }: ProPaywallProps) => {
  const [confirmTier, setConfirmTier] = useState<(typeof tiers)[0] | null>(null);
  const [subscribing, setSubscribing] = useState(false);

  const handleConfirm = async () => {
    if (!confirmTier) return;
    setSubscribing(true);
    const ok = await onSubscribe(confirmTier.id);
    setSubscribing(false);
    if (ok) {
      toast({ title: "Plan Updated", description: `You are now on ${confirmTier.name}.` });
      setConfirmTier(null);
    }
  };

  return (
    <div className={embedded ? "flex flex-col space-y-4" : "flex flex-col space-y-5 bg-background min-h-screen p-4 pb-24 overflow-x-hidden animate-in fade-in duration-700"}>
      {!embedded && (
      <div className="bg-gradient-to-br from-[hsl(178,42%,32%)] to-[hsl(178,42%,42%)] text-white border-none shadow-xl rounded-[2.5rem] overflow-hidden shrink-0 p-7">
        <div className="flex justify-between items-start gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <p className="text-[10px] font-black uppercase tracking-[0.3em] text-teal-100/60">IDIA Pro Access</p>
            <h1 className="text-2xl sm:text-3xl font-black leading-tight break-words">Unlock Your Edge</h1>
          </div>
          <Shield className="w-8 h-8 text-orange-400 drop-shadow-lg shrink-0" />
        </div>

        <div className="mt-6 flex items-center gap-2 border-t border-white/10 pt-4">
          <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-orange-400 animate-pulse" />
          <span className="text-[9px] font-black uppercase tracking-widest text-teal-50 truncate">
            Preview · Advanced Cognitive &amp; Financial Tools
          </span>
        </div>
      </div>
      )}

      <h2 className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2 px-2">
        <Crown size={14} className="text-orange-500" /> Access Tiers
      </h2>

      <div className="space-y-2.5">
        {tiers.map((t) => {
          const isActive = currentTier === t.id;
          const currentRank = TIER_RANK[String(currentTier)] || 0;
          const targetRank = TIER_RANK[String(t.id)];
          const isUpgrade = targetRank > currentRank;

          return (
            <div
              key={t.id}
              aria-disabled={isActive}
              className={`relative rounded-2xl border p-4 bg-card shadow-sm transition-colors ${isActive ? "border-[hsl(178,42%,32%)] opacity-50 pointer-events-none" : "border-border"}`}
             >

              <div className="flex items-center justify-between mb-2.5">
                <div className="flex items-center gap-2">
                  <div className={`w-9 h-9 rounded-full bg-gradient-to-br ${t.color} flex items-center justify-center shadow-sm`}>
                    <t.icon className="w-4 h-4 text-white" />
                  </div>
                  <div>
                    <h3 className="font-black text-[13px] leading-tight uppercase tracking-tight text-foreground">
                      {t.name}
                    </h3>
                    <p className="text-[9px] font-black uppercase tracking-widest text-muted-foreground leading-tight">
                      {t.subtitle}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[9px] font-black uppercase tracking-widest leading-[11px] mb-1 whitespace-nowrap">
                    {isActive ? (
                      <span className="text-emerald-500">Current</span>
                    ) : (t as any).popular ? (
                      <span className="text-orange-500">Popular</span>
                    ) : (
                      <span className="invisible">Spacer</span>
                    )}
                  </div>
                  <div className="text-[10px] font-black uppercase tracking-widest text-foreground whitespace-nowrap">
                    {t.price}
                    <span className="text-muted-foreground">{t.period}</span>
                  </div>
                  <div className="mt-1.5 inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-[3px]">
                    <span className="text-[8px] font-black uppercase tracking-widest text-amber-600 whitespace-nowrap">
                      Free Beta
                    </span>
                  </div>
                </div>
              </div>
              <ul className="grid grid-cols-2 gap-x-2 gap-y-1 mb-3">
                {t.features.map((f) => (
                  <li
                    key={f}
                    className="flex items-center gap-1 text-[9px] font-black uppercase tracking-widest text-muted-foreground"
                  >
                    <Check className="w-2.5 h-2.5 text-[hsl(178,42%,42%)] shrink-0" />
                    <span className="truncate">{f}</span>
                  </li>
                ))}
              </ul>
              <Button
                size="sm"
                variant={isActive ? "outline" : "default"}
                className={`w-full h-9 text-[10px] font-black uppercase tracking-widest rounded-full ${isActive ? "" : `bg-gradient-to-r ${t.color} border-0 text-white hover:opacity-90`}`}
                onClick={() => setConfirmTier(t)}
                disabled={isActive || subscribing}
              >
                {isActive ? "Current" : isUpgrade ? "Upgrade" : "Downgrade"}
              </Button>

            </div>
          );
        })}
      </div>

      <Dialog open={!!confirmTier} onOpenChange={() => setConfirmTier(null)}>
        <DialogContent className="max-w-sm backdrop-blur-xl bg-card/95">
          <DialogHeader>
            <DialogTitle>Confirm Plan Change</DialogTitle>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmTier(null)}>
              Cancel
            </Button>
            <Button
              className={`bg-gradient-to-r ${confirmTier?.color} text-white`}
              onClick={handleConfirm}
              disabled={subscribing}
            >
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ProPaywall;
