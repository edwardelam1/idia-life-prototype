CREATE OR REPLACE FUNCTION public.get_synapse_balance(uid uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  RETURN (
    SELECT COALESCE(SUM(amount), 0)
    FROM public.synapse_credit_ledger
    WHERE user_id = uid
      AND status IN ('settled'::public.idia_transaction_status, 'completed'::public.idia_transaction_status)
      AND (transaction_type IS NULL
           OR transaction_type::text NOT IN ('data_sale_payout', 'idia_royalty_yield'))
  );
END;
$function$;