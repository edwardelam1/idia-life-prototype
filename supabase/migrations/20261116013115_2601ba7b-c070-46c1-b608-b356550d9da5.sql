CREATE TABLE public.push_notification_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  category text NOT NULL,
  reference_id text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  title text NOT NULL,
  body text NOT NULL,
  route text NOT NULL DEFAULT '/',
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.push_notification_queue TO service_role;
ALTER TABLE public.push_notification_queue ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service role only" ON public.push_notification_queue FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX push_notification_queue_pending_idx ON public.push_notification_queue (status, created_at);

CREATE OR REPLACE FUNCTION public.enqueue_push(p_user uuid, p_category text, p_ref text, p_key text, p_title text, p_body text, p_route text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_user IS NULL THEN RETURN; END IF;
  INSERT INTO public.push_notification_queue (user_id, category, reference_id, dedupe_key, title, body, route)
  VALUES (p_user, p_category, p_ref, p_key, p_title, p_body, p_route)
  ON CONFLICT (dedupe_key) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.enqueue_push(uuid,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;

-- Royalties: only completed Synapse royalty yield rows
CREATE OR REPLACE FUNCTION public.push_on_royalty() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.transaction_type::text = 'idia_royalty_yield' AND NEW.status::text = 'completed'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    PERFORM public.enqueue_push(NEW.user_id, 'royalty', NEW.id::text, 'royalty:' || NEW.id,
      'Royalty received',
      'You earned ' || trim(to_char(COALESCE(NEW.amount,0), 'FM999999990.00')) || ' IDIA from Synapse credit consumption.',
      '/wallet');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_push_on_royalty AFTER INSERT OR UPDATE OF status ON public.synapse_credit_ledger
FOR EACH ROW EXECUTE FUNCTION public.push_on_royalty();

-- Governance proposal lifecycle
CREATE OR REPLACE FUNCTION public.push_on_proposal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_title text := left(COALESCE(NEW.title,'A proposal'), 80); v_author uuid := COALESCE(NEW.author_id, NEW.proposer_id);
BEGIN
  IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'active') THEN
    FOR r IN SELECT DISTINCT h.user_id FROM public.dao_hats h
      WHERE h.revoked_at IS NULL AND h.eligibility_status = 'active' AND h.user_id IS DISTINCT FROM v_author
        AND NOT EXISTS (SELECT 1 FROM public.dao_votes v WHERE v.user_id = h.user_id AND (v.proposal_ref = NEW.id OR v.proposal_id = NEW.id::text))
    LOOP
      PERFORM public.enqueue_push(r.user_id, 'vote_open', NEW.id::text, 'vote_open:' || NEW.id || ':' || r.user_id,
        'Governance vote open', '"' || v_title || '" is ready for your vote.', '/governance');
    END LOOP;
  END IF;

  IF NEW.lifecycle_phase = 'draft' AND NEW.committee_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR OLD.lifecycle_phase IS DISTINCT FROM 'draft') THEN
    FOR r IN SELECT DISTINCT h.user_id FROM public.dao_hats h
      WHERE h.revoked_at IS NULL AND h.eligibility_status = 'active' AND h.hat_type = NEW.committee_id
        AND h.user_id IS DISTINCT FROM v_author
    LOOP
      PERFORM public.enqueue_push(r.user_id, 'endorse_needed', NEW.id::text, 'endorse:' || NEW.id || ':' || r.user_id,
        'Motion ready for endorsement', '"' || v_title || '" needs your committee review.', '/governance');
    END LOOP;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status IN ('passed','succeeded','failed','defeated','awaiting_execution','executed','vetoed') THEN
    PERFORM public.enqueue_push(v_author, 'outcome', NEW.id::text, 'outcome:' || NEW.id || ':' || NEW.status,
      'Governance update', '"' || v_title || '" is now ' || replace(NEW.status,'_',' ') || '.', '/governance');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_push_on_proposal AFTER INSERT OR UPDATE OF status, lifecycle_phase ON public.dao_proposals
FOR EACH ROW EXECUTE FUNCTION public.push_on_proposal();

-- Endorsement quorum reached → Oversight Chairs / Protocol Stewards
CREATE OR REPLACE FUNCTION public.push_on_signature() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p record; n int; r record;
BEGIN
  IF NEW.signature_type <> 'endorse' THEN RETURN NEW; END IF;
  SELECT id, title, lifecycle_phase, COALESCE(committee_quorum_required,3) q INTO p FROM public.dao_proposals WHERE id = NEW.proposal_id;
  IF p.id IS NULL OR p.lifecycle_phase <> 'draft' THEN RETURN NEW; END IF;
  SELECT count(*) INTO n FROM public.proposal_signatures WHERE proposal_id = p.id AND signature_type = 'endorse';
  IF n < p.q THEN RETURN NEW; END IF;
  FOR r IN SELECT DISTINCT user_id FROM public.dao_hats
    WHERE revoked_at IS NULL AND eligibility_status = 'active' AND hat_type IN ('oversight_chair','tophat')
  LOOP
    PERFORM public.enqueue_push(r.user_id, 'escalation_ready', p.id::text, 'escalate:' || p.id || ':' || r.user_id,
      'Motion ready for escalation', '"' || left(COALESCE(p.title,'A motion'),80) || '" met committee quorum.', '/governance');
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_push_on_signature AFTER INSERT ON public.proposal_signatures
FOR EACH ROW EXECUTE FUNCTION public.push_on_signature();

-- Committee seat granted
CREATE OR REPLACE FUNCTION public.push_on_hat() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.eligibility_status = 'active' AND NEW.revoked_at IS NULL
     AND (TG_OP = 'INSERT' OR OLD.eligibility_status IS DISTINCT FROM 'active') THEN
    PERFORM public.enqueue_push(NEW.user_id, 'hat_granted', NEW.id::text, 'hat:' || NEW.id || ':' || COALESCE(NEW.granted_at, NEW.created_at),
      'Governance seat granted', 'You now hold a ' || replace(NEW.hat_type,'_',' ') || ' seat.', '/governance');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_push_on_hat AFTER INSERT OR UPDATE OF eligibility_status ON public.dao_hats
FOR EACH ROW EXECUTE FUNCTION public.push_on_hat();

REVOKE ALL ON FUNCTION public.push_on_royalty(), public.push_on_proposal(), public.push_on_signature(), public.push_on_hat() FROM PUBLIC, anon, authenticated;

-- Wake the sender once per enqueue statement (no polling)
CREATE OR REPLACE FUNCTION public.wake_push_dispatch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM net.http_post(
    url := 'https://zxyngqciipcvveigrzqt.supabase.co/functions/v1/push-dispatch',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || public.get_service_role_key()),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.wake_push_dispatch() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_wake_push_dispatch AFTER INSERT ON public.push_notification_queue
FOR EACH STATEMENT EXECUTE FUNCTION public.wake_push_dispatch();