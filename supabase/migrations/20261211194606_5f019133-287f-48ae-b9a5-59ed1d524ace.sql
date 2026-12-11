-- ── Alexa: single-use OAuth state (app-initiated linking) ─────────────
CREATE TABLE public.alexa_oauth_states (
  state text PRIMARY KEY,
  user_id uuid NOT NULL,
  platform_guid uuid NOT NULL,
  code_verifier text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
GRANT ALL ON public.alexa_oauth_states TO service_role;
ALTER TABLE public.alexa_oauth_states ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service only: alexa oauth states" ON public.alexa_oauth_states
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX alexa_oauth_states_user_idx ON public.alexa_oauth_states (user_id);

-- ── Alexa: single-use IDIA authorization codes exchanged by Amazon ────
CREATE TABLE public.alexa_oauth_codes (
  auth_code_hash text PRIMARY KEY,
  user_id uuid NOT NULL,
  platform_guid uuid NOT NULL,
  redirect_uri text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
GRANT ALL ON public.alexa_oauth_codes TO service_role;
ALTER TABLE public.alexa_oauth_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service only: alexa oauth codes" ON public.alexa_oauth_codes
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX alexa_oauth_codes_user_idx ON public.alexa_oauth_codes (user_id);

-- ── Alexa: per-user link state and token vault ───────────────────────
CREATE TABLE public.alexa_connections (
  user_id uuid PRIMARY KEY,
  platform_guid uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled', 'error')),
  alexa_user_id_hash text,
  alexa_user_id_enc text,
  access_token_hash text UNIQUE,
  access_token_expires_at timestamptz,
  refresh_token_hash text UNIQUE,
  alexa_api_endpoint text,
  reminders_permission_granted boolean NOT NULL DEFAULT false,
  last_synced_at timestamptz,
  last_sync_requested_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Signed-in people may read their own status fields only; token and account fields stay server-side.
GRANT SELECT (user_id, platform_guid, status, alexa_api_endpoint, reminders_permission_granted,
              last_synced_at, last_sync_requested_at, last_error, created_at, updated_at)
  ON public.alexa_connections TO authenticated;
GRANT ALL ON public.alexa_connections TO service_role;
ALTER TABLE public.alexa_connections ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users view their own Alexa link" ON public.alexa_connections
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Service manages Alexa links" ON public.alexa_connections
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX alexa_connections_user_hash_idx ON public.alexa_connections (alexa_user_id_hash);

CREATE OR REPLACE FUNCTION public.alexa_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER tr_alexa_connections_updated_at
  BEFORE UPDATE ON public.alexa_connections
  FOR EACH ROW EXECUTE FUNCTION public.alexa_touch_updated_at();

-- ── Alexa: Zero-PII telemetry ────────────────────────────────────────
CREATE TABLE public.alexa_telemetry_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  platform_guid uuid NOT NULL,
  event_dedupe_hash text NOT NULL UNIQUE,
  alert_token_hash text,
  event_source text NOT NULL CHECK (event_source IN ('REMINDER_POLL', 'REMINDER_WEBHOOK', 'VOICE_CHECKIN')),
  routine_category text CHECK (routine_category IN ('MEDICATION', 'HYDRATION', 'FITNESS', 'SLEEP', 'FOCUS', 'OTHER')),
  adherence_status text,
  completion_delta_sec integer,
  recurrence_freq text,
  iana_timezone text,
  telemetry_type text CHECK (telemetry_type IN ('energy', 'mood', 'stress', 'focus', 'recovery')),
  metric_value smallint CHECK (metric_value BETWEEN 1 AND 10),
  context_tag text,
  recorded_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.alexa_telemetry_events TO authenticated;
GRANT ALL ON public.alexa_telemetry_events TO service_role;
ALTER TABLE public.alexa_telemetry_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users view their own Alexa telemetry" ON public.alexa_telemetry_events
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Service writes Alexa telemetry" ON public.alexa_telemetry_events
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX alexa_telemetry_user_recorded_idx ON public.alexa_telemetry_events (user_id, recorded_at DESC);
CREATE INDEX alexa_telemetry_alert_idx ON public.alexa_telemetry_events (alert_token_hash);