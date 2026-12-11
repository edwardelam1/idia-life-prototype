import { useEffect, useState } from "react";
import { ArrowRight, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import {
  buyerRoleLabel,
  buyerTypeLabel,
  findImpact,
  formatPayout,
  payoutReference,
  type ImpactRequest,
  type VirtuousCycleImpact,
} from "@/lib/virtuousCycles";

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

const ImpactBody = ({ impact }: { impact: VirtuousCycleImpact }) => {
  const role = buyerRoleLabel(impact.buyer_role);
  const payout = formatPayout(impact.payout_amount);
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold leading-snug text-foreground">{impact.impact_summary}</p>

      <div className="flex flex-wrap gap-1.5">
        <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
          {buyerTypeLabel(impact.buyer_type)}
          {role ? ` · ${role}` : ""}
        </span>
        {impact.buyer_industries.map((industry) => (
          <span
            key={industry}
            className="rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-[10px] font-medium text-muted-foreground"
          >
            {industry}
          </span>
        ))}
      </div>

      {impact.potential_uses.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground">
            What your data could be used for
          </p>
          <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-foreground marker:text-primary">
            {impact.potential_uses.map((use) => (
              <li key={use}>{use}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex items-end justify-between gap-3 border-t border-border pt-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Payout</p>
          <p className="text-base font-black text-foreground">{payout ?? "—"}</p>
        </div>
        <p className="text-right text-[11px] text-muted-foreground">{formatDate(impact.created_at)}</p>
      </div>
    </div>
  );
};

interface TabProps {
  impacts: VirtuousCycleImpact[];
  loading: boolean;
  error: boolean;
  onOpen: (impact: VirtuousCycleImpact) => void;
}

export const VirtuousCyclesTab = ({ impacts, loading, error, onOpen }: TabProps) => {
  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground" role="status">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
        <span className="sr-only">Loading your impacts</span>
      </div>
    );
  }
  if (error) {
    return (
      <p role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
        Your impacts could not be loaded. Please try again shortly.
      </p>
    );
  }
  if (impacts.length === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-border bg-muted/20 p-8 text-center">
        <RefreshCw className="mx-auto mb-3 h-7 w-7 text-primary" aria-hidden />
        <p className="text-sm font-semibold text-foreground">No impacts yet</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Each time a buyer pays for data you contributed, the impact appears here: who bought it, what it could be
          used for and what you earned.
        </p>
      </div>
    );
  }
  return (
    <ul className="space-y-3">
      {impacts.map((impact) => (
        <li key={impact.id}>
          <button
            type="button"
            onClick={() => onOpen(impact)}
            className="w-full rounded-3xl border border-border bg-card p-4 text-left shadow-sm transition-all active:scale-[0.99]"
          >
            <ImpactBody impact={impact} />
          </button>
        </li>
      ))}
    </ul>
  );
};

interface DialogProps {
  /** The impact to show; null closes the view. */
  request: ImpactRequest | null;
  impacts: VirtuousCycleImpact[];
  impactsLoading: boolean;
  userId: string | null;
  onClose: () => void;
  onViewAll: () => void;
}

/** Detail view of one payout's impact, opened from the list or from a tapped payout notification. */
export const VirtuousCycleImpactDialog = ({ request, impacts, impactsLoading, userId, onClose, onViewAll }: DialogProps) => {
  const [reference, setReference] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    let active = true;
    setReference(request?.reference ?? null);
    if (!request || request.reference || !request.ledgerId || !userId) {
      setResolving(!!request && !request.reference && !!request.ledgerId && !userId);
      return;
    }
    // A notification carries the payout's ledger row; its description names the sale.
    setResolving(true);
    void supabase
      .from("synapse_credit_ledger")
      .select("description")
      .eq("id", request.ledgerId)
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return;
        setReference(payoutReference(data?.description));
        setResolving(false);
      });
    return () => {
      active = false;
    };
  }, [request, userId]);

  const impact = findImpact(impacts, reference);
  const waiting = resolving || (impactsLoading && !impact);

  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md rounded-3xl">
        <DialogHeader>
          <DialogTitle className="text-foreground">Virtuous Cycle impact</DialogTitle>
          <DialogDescription className="text-[10px] uppercase tracking-widest text-muted-foreground">
            {reference ? `Sale ${reference}` : "Your payout"}
          </DialogDescription>
        </DialogHeader>

        {waiting ? (
          <div className="flex justify-center py-8 text-muted-foreground" role="status">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            <span className="sr-only">Loading this impact</span>
          </div>
        ) : impact ? (
          <ImpactBody impact={impact} />
        ) : (
          <p className="text-sm leading-relaxed text-muted-foreground">
            No impact has been recorded for this payout. Impacts are recorded for new payouts as buyers purchase your data.
          </p>
        )}

        <Button variant="outline" className="w-full rounded-full" onClick={onViewAll}>
          View all Virtuous Cycles <ArrowRight className="ml-1 h-4 w-4" aria-hidden />
        </Button>
      </DialogContent>
    </Dialog>
  );
};
