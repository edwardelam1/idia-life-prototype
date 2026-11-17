CREATE OR REPLACE FUNCTION public.push_on_proposal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_title text := left(COALESCE(NEW.title,'A proposal'), 80); v_author uuid := COALESCE(NEW.author_id, NEW.proposer_id);
BEGIN
  IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'active') THEN
    FOR r IN SELECT DISTINCT h.user_id FROM public.dao_hats h
      WHERE h.revoked_at IS NULL AND h.eligibility_status = 'active' AND h.user_id IS DISTINCT FROM v_author
        AND NOT EXISTS (SELECT 1 FROM public.dao_votes v WHERE v.user_id = h.user_id AND (v.proposal_ref::text = NEW.id::text OR v.proposal_id::text = NEW.id::text))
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