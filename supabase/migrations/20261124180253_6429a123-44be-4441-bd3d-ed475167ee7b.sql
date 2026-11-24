CREATE OR REPLACE FUNCTION public.burn_vote_idia()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  UPDATE public.wallets
  SET governance_tokens = coalesce(governance_tokens, 0) - 1
  WHERE user_id = auth.uid();
END;
$$;
REVOKE ALL ON FUNCTION public.burn_vote_idia() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.burn_vote_idia() TO authenticated, service_role;