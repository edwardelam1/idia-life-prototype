/** BUYER-RECIPIENT edition: one soulbound receipt per settled sale, all sale ACA hashes. */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { privateKeyToAccount } from "https://esm.sh/viem@2.9.20/accounts";
import { base } from "https://esm.sh/viem@2.9.20/chains";
import { createWalletClient, createPublicClient, http, isAddress } from "https://esm.sh/viem@2.9.20";
import { getServiceKey, isServiceRequest, serviceClientOptions } from "../_shared/serviceKey.ts";
import { UUID, resolveBuyer, saleHashes, saleReceiptId } from "../_shared/liabilityReceipt.ts";
import { validateQueueRequest } from "./request.ts";
import { MintLog, RECEIPT_ABI, tokenIdFromLogs } from "./logs.ts";


const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const key = getServiceKey();
  if (!isServiceRequest(req, key)) return reply({ error: "Unauthorized" }, 401);
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  // Only a bounded queue sweep; callers cannot choose recipients or alter sale data.
  const body = await req.text();
  try {
    validateQueueRequest(body);
  } catch { return reply({ error: "Expected a bounded JSON object" }, 400); }
  console.info("[BEGIN: LiabilityReceipt]");
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const relayerKey = Deno.env.get("RELAYER_PRIVATE_KEY");
    const contract = Deno.env.get("LIABILITY_RECEIPT_ADDRESS");
    if (!url || !relayerKey || !contract || !isAddress(contract)) return reply({ error: "Receipt configuration unavailable" }, 503);
    const db = createClient(url, key, serviceClientOptions(key));
    const formattedKey = relayerKey.trim().startsWith("0x") ? relayerKey.trim() : `0x${relayerKey.trim()}`;
    const account = privateKeyToAccount(formattedKey as `0x${string}`);
    const rpc = Deno.env.get("ALCHEMY_BASE_RPC_URL") || Deno.env.get("BASE_RPC_URL") || "https://mainnet.base.org";
    const chain = createPublicClient({ chain: base, transport: http(rpc) });
    const wallet = createWalletClient({ account, chain: base, transport: http(rpc) });
    const { data: sales, error } = await db.from("egress_logs")
      .select("id, user_id, client_id, aca_record_references, metadata, settled_at")
      .or("nft_minted.is.null,nft_minted.eq.false").not("settled_at", "is", null)
      .order("settled_at", { ascending: true }).limit(10);
    if (error) throw new Error("sale_query_failed");
    let minted = 0, skipped = 0, failed = 0;
    const save = async (id: string, done: boolean, note: string, mint?: { tokenId: bigint | null; txHash: string | null }) => {
      const patch: Record<string, unknown> = { nft_minted: done, nft_mint_note: note };
      if (mint) {
        patch.on_chain_status = "MINTED";
        if (mint.tokenId !== null) patch.nft_token_id = mint.tokenId.toString();
        if (mint.txHash) patch.nft_mint_tx_hash = mint.txHash;
      }
      const { error } = await db.from("egress_logs").update(patch).eq("id", id);
      if (error) throw new Error("receipt_status_write_failed");
    };
    const lookup = async (receiptId: `0x${string}`): Promise<bigint | null> => {
      try {
        return await chain.readContract({ address: contract as `0x${string}`, abi: RECEIPT_ABI, functionName: "getReceiptBySynapseId", args: [receiptId] }) as bigint;
      } catch { return null; }
    };
    for (const sale of sales || []) {
      try {
        const buyer = await resolveBuyer(db, sale);
        if (!buyer?.wallet_address || !isAddress(buyer.wallet_address) || /^0x0{40}$/i.test(buyer.wallet_address)) {
          await save(sale.id, false, buyer ? "pending_buyer_wallet" : "pending_buyer_resolution");
          skipped++;
          continue;
        }
        const references: string[] = sale.aca_record_references || [];
        const ids = references.filter((r) => UUID.test(r));
        const keys = references.filter((r) => !UUID.test(r));
        const records: { id: string; aca_hash_key: string | null }[] = [];
        // Page explicitly: every referenced ACA must resolve, including sales over 1,000 references.
        for (const [column, values] of [["id", ids], ["aca_hash_key", keys]] as const) {
          for (let offset = 0; offset < values.length; offset += 100) {
            const { data, error } = await db.from("user_aca_records").select("id, aca_hash_key")
              .in(column, values.slice(offset, offset + 100));
            if (error) throw new Error("aca_lookup_failed");
            records.push(...(data || []));
          }
        }
        const hashes = saleHashes(references, records);
        const ref = sale.metadata?.bundle_id || sale.metadata?.bundle_title || "direct";
        const receiptId = saleReceiptId(sale.id);
        try {
          const hash = await wallet.writeContract({
            address: contract as `0x${string}`, abi: RECEIPT_ABI, functionName: "mintReceipt",
            args: [buyer.wallet_address as `0x${string}`, hashes, 0n, receiptId, String(ref)],
          });
          const receipt = await chain.waitForTransactionReceipt({ hash, confirmations: 1 });
          if (receipt.status !== "success") throw new Error("receipt_reverted");
          const tokenId = tokenIdFromLogs(receipt.logs as MintLog[], contract, receiptId) ?? await lookup(receiptId);
          if (tokenId === null) console.error("[LiabilityReceipt] Token ID unresolved", sale.id);
          await save(sale.id, true, `buyer_minted:${hash}`, { tokenId, txHash: hash });
          minted++;
        } catch (error) {
          // The contract enforces this same sale ID even after timeout or failed write-back.
          if (error instanceof Error && error.message.includes("Receipt already minted for this Synapse ID")) {
            await save(sale.id, true, "buyer_already_minted", { tokenId: await lookup(receiptId), txHash: null });
            skipped++;
          } else throw error;
        }
      } catch (error) {
        const note = error instanceof Error && ["no_aca_records", "unresolved_aca_records"].includes(error.message)
          ? error.message : "buyer_mint_pending";
        // Do not erase another invocation's successful write-back.
        const { error: noteError } = await db.from("egress_logs").update({ nft_mint_note: note })
          .eq("id", sale.id).or("nft_minted.is.null,nft_minted.eq.false");
        if (noteError) console.error("[LiabilityReceipt] Pending status write failed");
        failed++;
        console.error("[LiabilityReceipt] Sale remains pending", sale.id, note);
      }
    }
    return reply({ processed: sales?.length || 0, minted, skipped, failed });
  } catch {
    console.error("[LiabilityReceipt] Queue processing failed");
    return reply({ error: "Receipt processing failed" }, 500);
  } finally { console.info("[END: LiabilityReceipt]"); }
});
