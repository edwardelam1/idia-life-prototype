import { useState, useEffect } from "react";
import { getCachedUser } from "@/lib/authUser";
import { supabase } from "@/integrations/supabase/client";

export type SubscriptionTier = "pro" | "pro_plus" | "pure_alpha" | null;

// Ranking for upgrade/downgrade logic
export const TIER_RANK: Record<string, number> = {
  null: 0,
  pro: 1,
  pro_plus: 2,
  pure_alpha: 3,
};

export const TIER_CHANGED_EVENT = "pro:tier-changed";

export const useSubscription = () => {
  // Defaulting to 'pro' for development to ensure no gating
  const [tier, setTier] = useState<SubscriptionTier>(() => {
    return (localStorage.getItem("idia_dev_tier") as SubscriptionTier) || "pro";
  });
  const [loading, setLoading] = useState(true);

  const fetchSubscription = async () => {
    try {
      const {
        data: { user },
      } = await getCachedUser();
      if (user) {
        const { data } = await (supabase
          .from("user_subscriptions" as any)
          .select("tier")
          .eq("user_id", user.id)
          .eq("status", "active")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle() as any);

        if (data?.tier) {
          setTier(data.tier);
          localStorage.setItem("idia_dev_tier", data.tier);
        }
      }
    } catch (e) {
      console.error("Subscription fetch error:", e);
    } finally {
      setLoading(false);
    }
  };

  const subscribe = async (selectedTier: SubscriptionTier) => {
    if (!selectedTier) return false;
    const {
      data: { user },
    } = await getCachedUser();
    if (!user) return false;

    const expires_at = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    // One row per user (unique user_id): scoped SELECT, then UPDATE or INSERT.
    const { data: existing, error: selErr } = await (supabase
      .from("user_subscriptions" as any)
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle() as any);
    if (selErr) {
      console.error("Subscription lookup error:", selErr);
      return false;
    }
    const { error } = existing?.id
      ? await supabase
          .from("user_subscriptions" as any)
          .update({ tier: selectedTier, status: "active", expires_at, updated_at: new Date().toISOString() } as any)
          .eq("id", existing.id)
          .eq("user_id", user.id)
      : await supabase
          .from("user_subscriptions" as any)
          .insert({ user_id: user.id, tier: selectedTier, status: "active", expires_at } as any);
    if (error) {
      console.error("Subscription save error:", error);
      return false;
    }

    setTier(selectedTier);
    localStorage.setItem("idia_dev_tier", selectedTier);
    window.dispatchEvent(new CustomEvent(TIER_CHANGED_EVENT, { detail: selectedTier }));
    return true;
  };

  useEffect(() => {
    fetchSubscription();
    const onChanged = (e: Event) => setTier((e as CustomEvent).detail as SubscriptionTier);
    window.addEventListener(TIER_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(TIER_CHANGED_EVENT, onChanged);
  }, []);

  return { tier, loading, subscribe, refetch: fetchSubscription };
};
