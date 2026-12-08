import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { loadApnsConfig, sendApns } from "../_shared/apns.ts";
import { hasActiveHat, MAX_ATTEMPTS, retryable } from "./rules.ts";

const json = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const bearer = req.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
  if (!bearer) return json({ error: "Unauthorized" }, 401);
  if (bearer !== service) {
    // Accept only a token the database itself honours as service role.
    const probe = createClient(url, bearer, { auth: { persistSession: false } });
    const { error } = await probe.from("push_notification_queue").select("id").limit(1);
    if (error) return json({ error: "Unauthorized" }, 401);
  }
  console.log("[PUSH_DISPATCH][BEGIN]");
  const admin = createClient(url, service);
  try {
    const { data: items, error } = await admin.from("push_notification_queue")
      .select("*").eq("status", "pending").order("created_at").limit(200);
    if (error) return json({ error: "Queue unavailable" }, 500);
    if (!items?.length) return json({ sent: 0 });
    const cfg = await loadApnsConfig();
    if (!cfg) return json({ error: "Apple settings are incomplete" }, 503);

    let sent = 0, skipped = 0, failed = 0;
    for (const item of items) {
      const { data: claimed } = await admin.from("push_notification_queue")
        .update({ status: "sending", attempts: item.attempts + 1, updated_at: new Date().toISOString() })
        .eq("id", item.id).eq("status", "pending").select("id").maybeSingle();
      if (!claimed) continue;
      const finish = (status: string) =>
        admin.from("push_notification_queue").update({ status, updated_at: new Date().toISOString() }).eq("id", item.id);

      if (!(await stillEligible(admin, item))) { await finish("skipped"); skipped++; continue; }

      const { data: pref } = await admin.from("user_preferences").select("push_notifications")
        .eq("user_id", item.user_id).maybeSingle();
      if (pref?.push_notifications !== true) { await finish("skipped"); skipped++; continue; }

      const { data: devices } = await admin.from("push_tokens").select("id,token,updated_at")
        .eq("user_id", item.user_id).eq("platform", "ios");
      const valid = (devices ?? []).filter((d) => /^[a-f0-9]+$/i.test(d.token));
      if (!valid.length) { await finish("skipped"); skipped++; continue; }

      const payload = {
        aps: { alert: { title: item.title, body: item.body }, sound: "default" },
        category: item.category, route: item.route, reference_id: item.reference_id,
      };
      let anyOk = false, retry = false;
      for (const d of valid) {
        const r = await sendApns(cfg, d.token, payload, item.dedupe_key);
        if (r.status === 200) { anyOk = true; continue; }
        console.error("[PUSH_DISPATCH][APPLE_REJECTION]", JSON.stringify({ category: item.category, status: r.status, reason: r.reason }));
        if (retryable(r.status)) retry = true;
        if (r.status === 410 && r.reason === "Unregistered" && r.timestamp !== undefined && Date.parse(d.updated_at) <= r.timestamp) {
          await admin.from("push_tokens").delete().eq("id", d.id).eq("user_id", item.user_id).eq("updated_at", d.updated_at);
        }
      }
      if (anyOk) { await finish("sent"); sent++; }
      else { await finish(retry && item.attempts + 1 < MAX_ATTEMPTS ? "pending" : "failed"); failed++; }
    }
    return json({ sent, skipped, failed });
  } catch {
    console.error("[PUSH_DISPATCH][ERROR] dispatch failed");
    return json({ error: "Dispatch failed" }, 500);
  } finally {
    console.log("[PUSH_DISPATCH][END]");
  }
});

// Re-check permissions at send time so revoked seats or completed actions never alert.
async function stillEligible(admin: any, item: any): Promise<boolean> {
  if (item.category === "health_sync_warning") {
    // Auto-resolve: never alert once the link is off or real records have arrived.
    const { data: conn } = await admin.from("data_connections").select("is_active")
      .eq("user_id", item.user_id).eq("connection_type", "apple_health").maybeSingle();
    if (conn?.is_active !== true) return false;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count, error } = await admin.from("staged_health_data").select("id", { count: "exact", head: true })
      .eq("user_id", item.user_id).gte("created_at", since);
    console.log("[PUSH_DISPATCH][HEALTH_WATCHDOG]", JSON.stringify({ rows_last_24h: count ?? null, checked: !error }));
    return !error && (count ?? 0) === 0;
  }
  if (!["vote_open", "endorse_needed", "escalation_ready"].includes(item.category)) return true;
  const { data: p } = await admin.from("dao_proposals").select("id,status,lifecycle_phase,committee_id")
    .eq("id", item.reference_id).maybeSingle();
  if (!p) return false;
  const { data: hats } = await admin.from("dao_hats").select("hat_type")
    .eq("user_id", item.user_id).eq("eligibility_status", "active").is("revoked_at", null);
  const h = hats ?? [];
  if (item.category === "vote_open") {
    if (p.status !== "active" || !hasActiveHat(h)) return false;
    const { count } = await admin.from("dao_votes").select("id", { count: "exact", head: true })
      .eq("user_id", item.user_id).or(`proposal_ref.eq.${p.id},proposal_id.eq.${p.id}`);
    return (count ?? 0) === 0;
  }
  if (item.category === "endorse_needed") {
    if (p.lifecycle_phase !== "draft" || !hasActiveHat(h, p.committee_id)) return false;
    const { count } = await admin.from("proposal_signatures").select("id", { count: "exact", head: true })
      .eq("proposal_id", p.id).eq("signer_id", item.user_id);
    return (count ?? 0) === 0;
  }
  return p.lifecycle_phase === "draft" && h.some((x: any) => x.hat_type === "oversight_chair" || x.hat_type === "tophat");
}
