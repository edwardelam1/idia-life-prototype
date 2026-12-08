/** Never-attempted sales run first; each attempted sale rotates behind the others. */
export async function selectReceiptBatch(db: any) {
  const { data, error } = await db.from("egress_logs")
    .select("id, user_id, client_id, aca_record_references, metadata, settled_at")
    .or("nft_minted.is.null,nft_minted.eq.false").not("settled_at", "is", null)
    .order("nft_mint_attempted_at", { ascending: true, nullsFirst: true })
    .order("settled_at", { ascending: true })
    .limit(10);
  if (error) throw new Error("sale_query_failed");
  return data || [];
}
