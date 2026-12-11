import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { getCachedUser } from "@/lib/authUser";
import type { VirtuousCycleImpact } from "@/lib/virtuousCycles";

const COLUMNS =
  "id, reference_id, buyer_type, buyer_industries, buyer_role, data_category, intent_type, potential_uses, impact_summary, payout_amount, created_at";

/** The signed-in user's impacts from the Hub-written table, newest first, kept live. */
export function useVirtuousCycles() {
  const queryClient = useQueryClient();
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getCachedUser().then(({ data }) => {
      if (active) setUserId(data?.user?.id ?? null);
    });
    return () => {
      active = false;
    };
  }, []);

  const query = useQuery({
    queryKey: ["virtuous-cycle-impacts", userId],
    enabled: !!userId,
    queryFn: async (): Promise<VirtuousCycleImpact[]> => {
      const { data, error } = await supabase
        .from("virtuous_cycle_impacts")
        .select(COLUMNS)
        .eq("user_id", userId as string)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as VirtuousCycleImpact[];
    },
  });

  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`virtuous-cycles-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "virtuous_cycle_impacts", filter: `user_id=eq.${userId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ["virtuous-cycle-impacts", userId] });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, queryClient]);

  return {
    impacts: query.data ?? [],
    loading: !userId || query.isLoading,
    error: query.isError,
    userId,
  };
}
