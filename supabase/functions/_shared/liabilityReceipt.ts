import { keccak256, toBytes } from "https://esm.sh/viem@2.9.20";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function saleReceiptId(saleId: string): `0x${string}` {
  return keccak256(toBytes(`liability-sale:${saleId}`));
}

export function saleHashes(references: string[], records: { id: string; aca_hash_key: string | null }[]): `0x${string}`[] {
  if (!references.length) throw new Error("no_aca_records");
  const hashes = references.map((reference) => {
    const record = records.find((r) => UUID.test(reference) ? r.id === reference : r.aca_hash_key === reference);
    if (!record?.aca_hash_key) throw new Error("unresolved_aca_records");
    const hash = record.aca_hash_key;
    if (/^(0x)?[0-9a-f]{64}$/i.test(hash)) return (hash.startsWith("0x") ? hash : `0x${hash}`) as `0x${string}`;
    return keccak256(toBytes(hash));
  });
  return [...new Set(hashes)];
}

// Never substitute a contributor's wallet or fall back when the buyer lacks a wallet.
export async function resolveBuyer(db: any, sale: { user_id: string | null; client_id: string | null }) {
  let identity = sale.user_id || sale.client_id;
  if (!identity || !UUID.test(identity)) return null;
  let result = await db.from("profiles").select("id, wallet_address")
    .or(`id.eq.${identity},user_id.eq.${identity},platform_guid.eq.${identity}`).maybeSingle();
  if (result.error) throw new Error("buyer_lookup_failed");
  if (result.data || sale.user_id) return result.data;
  const client = await db.from("api_keys").select("user_id").eq("id", identity).maybeSingle();
  if (client.error) throw new Error("buyer_lookup_failed");
  identity = client.data?.user_id;
  if (!identity || !UUID.test(identity)) return null;
  result = await db.from("profiles").select("id, wallet_address")
    .or(`id.eq.${identity},user_id.eq.${identity},platform_guid.eq.${identity}`).maybeSingle();
  if (result.error) throw new Error("buyer_lookup_failed");
  return result.data;
}