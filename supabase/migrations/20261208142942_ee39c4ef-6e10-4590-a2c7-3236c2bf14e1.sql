ALTER TABLE public.egress_logs
  ADD COLUMN IF NOT EXISTS nft_mint_attempted_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS egress_logs_receipt_retry_queue_idx
  ON public.egress_logs (nft_mint_attempted_at ASC NULLS FIRST, settled_at ASC)
  WHERE nft_minted IS NOT TRUE AND settled_at IS NOT NULL;