CREATE OR REPLACE FUNCTION public.apple_health_zero_ingestion_sweep()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_activated timestamptz;
  v_rows bigint;
  v_cycle bigint;
  v_key text;
  v_checked int := 0;
  v_zero int := 0;
  v_enqueued int := 0;
BEGIN
  RAISE LOG '[BEGIN: ahwatch.Sweep] window=24h';
  FOR r IN
    SELECT dc.id, dc.user_id, dc.created_at, dc.metadata
    FROM public.data_connections dc
    WHERE dc.connection_type = 'apple_health' AND dc.is_active = true
  LOOP
    BEGIN
      BEGIN
        v_activated := COALESCE(NULLIF(r.metadata->>'activated_at', '')::timestamptz, r.created_at);
      EXCEPTION WHEN OTHERS THEN
        v_activated := r.created_at;
      END;
      IF v_activated IS NULL OR v_activated > now() - interval '24 hours' THEN
        CONTINUE;
      END IF;
      v_checked := v_checked + 1;

      SELECT
        (SELECT count(*) FROM public.staged_health_data s
          WHERE s.user_id = r.user_id AND s.created_at >= now() - interval '24 hours')
        + (SELECT count(*) FROM public.raw_health_data w
          WHERE w.user_id = r.user_id AND w.created_at >= now() - interval '24 hours')
      INTO v_rows;

      IF v_rows > 0 THEN
        CONTINUE;
      END IF;
      v_zero := v_zero + 1;

      v_cycle := floor(extract(epoch FROM (now() - v_activated)) / 86400)::bigint;
      v_key := 'apple_health_zero_sync:' || r.user_id || ':' || extract(epoch FROM v_activated)::bigint || ':' || v_cycle;

      IF NOT EXISTS (SELECT 1 FROM public.push_notification_queue q WHERE q.dedupe_key = v_key) THEN
        PERFORM public.enqueue_push(
          r.user_id,
          'health_sync_warning',
          r.id::text,
          v_key,
          'Apple Health Data Not Syncing',
          'Your Apple Health connection is active, but no health records have arrived in the past 24 hours. Tap to check your iPhone Privacy & Security settings and retry.',
          '/'
        );
        v_enqueued := v_enqueued + 1;
        RAISE LOG '[INFO: ahwatch.Sweep] alert queued user=% connection=% cycle=% rows_last_24h=0', r.user_id, r.id, v_cycle;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE LOG '[ERROR: ahwatch.Sweep] connection=% reason=%', r.id, SQLERRM;
    END;
  END LOOP;
  RAISE LOG '[END: ahwatch.Sweep] checked=% zero_ingestion=% enqueued=%', v_checked, v_zero, v_enqueued;
  RETURN jsonb_build_object('checked', v_checked, 'zero_ingestion', v_zero, 'enqueued', v_enqueued);
END $$;

REVOKE EXECUTE ON FUNCTION public.apple_health_zero_ingestion_sweep() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apple_health_zero_ingestion_sweep() TO service_role;