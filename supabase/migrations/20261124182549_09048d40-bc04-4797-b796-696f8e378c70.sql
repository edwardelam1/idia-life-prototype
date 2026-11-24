DROP FUNCTION IF EXISTS public.burn_vote_idia();
ALTER TABLE public.dao_votes ALTER COLUMN credits_spent SET DEFAULT 0;