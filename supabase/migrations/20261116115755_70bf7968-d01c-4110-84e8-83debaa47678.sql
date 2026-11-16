CREATE OR REPLACE FUNCTION public.push_on_royalty() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ref text; v_usdc numeric; v_body text;
BEGIN
  IF NEW.transaction_type::text = 'idia_royalty_yield' AND NEW.status::text = 'completed'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    v_ref := substring(COALESCE(NEW.description,'') from 'Ref: ([A-Za-z0-9_-]+)');
    IF v_ref IS NOT NULL THEN
      SELECT l.amount INTO v_usdc FROM public.synapse_credit_ledger l
       WHERE l.user_id = NEW.user_id AND l.transaction_type::text = 'data_sale_payout'
         AND l.status::text = 'completed' AND l.description LIKE '%Ref: ' || v_ref
       ORDER BY l.created_at DESC LIMIT 1;
    END IF;
    IF v_usdc IS NOT NULL THEN
      v_body := 'You earned ' || trim(to_char(v_usdc, 'FM999999990.00####')) || ' USDC and '
        || trim(to_char(COALESCE(NEW.amount,0), 'FM999999990.00####')) || ' IDIA from Synapse credit consumption.';
    ELSE
      v_body := 'You earned ' || trim(to_char(COALESCE(NEW.amount,0), 'FM999999990.00####')) || ' IDIA from Synapse credit consumption.';
    END IF;
    PERFORM public.enqueue_push(NEW.user_id, 'royalty', NEW.id::text, 'royalty:' || NEW.id,
      'Royalty received', v_body, '/wallet');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.push_on_royalty() FROM PUBLIC, anon, authenticated;