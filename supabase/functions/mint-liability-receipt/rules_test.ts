import { assertEquals, assertNotEquals, assertRejects, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { resolveBuyer, saleHashes, saleReceiptId } from "../_shared/liabilityReceipt.ts";
import { getServiceKey, isServiceRequest, serviceClientOptions } from "../_shared/serviceKey.ts";
import { validateQueueRequest } from "./request.ts";
import { selectReceiptBatch } from "./queue.ts";

Deno.test("existing scheduler metadata is accepted but cannot control mint arguments", () => {
  assertEquals(validateQueueRequest('{"source":"cron","limit":10,"recipient":"ignored"}'), undefined);
  assertEquals(validateQueueRequest("{}"), undefined);
});
Deno.test("queue callback rejects non-object and malformed requests", () => {
  for (const body of ["null", "[]", "false", "invalid-json"]) assertThrows(() => validateQueueRequest(body));
});
Deno.test("queue callback bounds request size", () => {
  assertThrows(() => validateQueueRequest(JSON.stringify({ metadata: "x".repeat(8192) })), Error, "Request too large");
});
Deno.test("never-attempted receipts lead a bounded fair retry queue", async () => {
  const calls: unknown[] = [];
  const rows = [{ id: "sale-1" }];
  const query = {
    select() { return query; },
    or() { return query; },
    not() { return query; },
    order(column: string, options: { ascending: boolean; nullsFirst?: boolean }) {
      calls.push([column, options.ascending, options.nullsFirst]);
      return query;
    },
    limit(value: number) { calls.push(value); return Promise.resolve({ data: rows, error: null }); },
  };
  const db = { from() { return query; } };
  assertEquals(await selectReceiptBatch(db), rows);
  assertEquals(calls, [
    ["nft_mint_attempted_at", true, true],
    ["settled_at", true, undefined],
    10,
  ]);
});

const buyerId = "00000000-0000-4000-8000-000000000001";
const clientId = "00000000-0000-4000-8000-000000000002";
const acaId = "00000000-0000-4000-8000-000000000003";
const hashA = `0x${"a".repeat(64)}`;
const hashB = `0x${"b".repeat(64)}`;

Deno.test("one deterministic receipt ID per sale, independent of buyer/contributor", () => {
  assertEquals(saleReceiptId(buyerId), saleReceiptId(buyerId));
  assertNotEquals(saleReceiptId(buyerId), saleReceiptId(clientId));
});
Deno.test("receipt includes all ACA hashes across UUID and hash references", () => {
  assertEquals(saleHashes([acaId, hashB], [{ id: acaId, aca_hash_key: hashA }, { id: clientId, aca_hash_key: hashB }]), [hashA, hashB]);
});
Deno.test("missing ACA must not silently mint a partial receipt", () => {
  assertThrows(() => saleHashes([acaId, hashB], [{ id: acaId, aca_hash_key: hashA }]), Error, "unresolved_aca_records");
});
Deno.test("missing sale ACA must remain unminted", () => {
  assertThrows(() => saleHashes([], []), Error, "no_aca_records");
});
Deno.test("unprefixed ACA hex preserves original hash bytes", () => {
  assertEquals(saleHashes([acaId], [{ id: acaId, aca_hash_key: "a".repeat(64) }]), [hashA]);
});

function database(responses: { data: any; error?: unknown }[]) {
  const calls: string[] = [];
  const db = { from(table: string) {
    calls.push(table);
    const query = { select() { return query; }, or(value: string) { calls.push(value); return query; },
      eq(column: string, value: string) { calls.push(`${column}:${value}`); return query; },
      async maybeSingle() { return responses.shift() || { data: null }; } };
    return query;
  } };
  return { db, calls };
}
Deno.test("recipient is egress buyer, never ACA owner", async () => {
  const { db, calls } = database([{ data: { id: buyerId, wallet_address: "buyer-wallet" } }]);
  assertEquals(await resolveBuyer(db, { user_id: buyerId, client_id: clientId }), { id: buyerId, wallet_address: "buyer-wallet" });
  assertEquals(calls, ["profiles", `id.eq.${buyerId},user_id.eq.${buyerId},platform_guid.eq.${buyerId}`]);
});
Deno.test("buyer without wallet does not fall back to another recipient", async () => {
  const { db, calls } = database([{ data: { id: buyerId, wallet_address: null } }]);
  assertEquals((await resolveBuyer(db, { user_id: buyerId, client_id: clientId }))?.wallet_address, null);
  assertEquals(calls.length, 2);
});
Deno.test("client-only sale resolves API client owner", async () => {
  const { db } = database([{ data: null }, { data: { user_id: buyerId } }, { data: { id: buyerId, wallet_address: "buyer-wallet" } }]);
  assertEquals((await resolveBuyer(db, { user_id: null, client_id: clientId }))?.id, buyerId);
});
Deno.test("ambiguous buyer resolution fails closed", async () => {
  const { db } = database([{ data: null, error: { message: "multiple rows" } }]);
  await assertRejects(() => resolveBuyer(db, { user_id: buyerId, client_id: null }), Error, "buyer_lookup_failed");
});
Deno.test("new secret name wins, legacy name remains fallback", () => {
  assertEquals(getServiceKey((name) => name === "IDIA_SECRET_KEY" ? "current-test-key" : "legacy-test-key"), "current-test-key");
  assertEquals(getServiceKey((name) => name === "SUPABASE_SERVICE_ROLE_KEY" ? "legacy-test-key" : undefined), "legacy-test-key");
});
Deno.test("service authentication accepts apikey and rejects public or missing keys", () => {
  assertEquals(isServiceRequest(new Request("https://example.test", { headers: { apikey: "test-key" } }), "test-key"), true);
  assertEquals(isServiceRequest(new Request("https://example.test"), "test-key"), false);
  assertEquals(isServiceRequest(new Request("https://example.test", { headers: { apikey: "public-key" } }), "test-key"), false);
  assertEquals(isServiceRequest(new Request("https://example.test"), ""), false);
});
Deno.test("opaque service key is sent only in apikey, not bearer header", async () => {
  const original = globalThis.fetch;
  let observed = new Headers();
  globalThis.fetch = (_input, init) => { observed = new Headers(init?.headers); return Promise.resolve(new Response("ok")); };
  try {
    await serviceClientOptions("sb_secret_test_fixture").global.fetch("https://example.test", { headers: { Authorization: "Bearer sb_secret_test_fixture" } });
    assertEquals(observed.get("Authorization"), null);
    assertEquals(observed.get("apikey"), "sb_secret_test_fixture");
  } finally { globalThis.fetch = original; }
});
import { encodeAbiParameters, pad, toHex, keccak256, toBytes } from "https://esm.sh/viem@2.9.20";
import { tokenIdFromLogs } from "./logs.ts";
const C = "0x1111111111111111111111111111111111111111";
const RID = saleReceiptId("00000000-0000-4000-8000-000000000001");
const buyerTopic = pad("0x2222222222222222222222222222222222222222");
const minted = (id: bigint, rid = RID) => ({ address: C, data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [3n, 0n, 1n]),
  topics: [keccak256(toBytes("ReceiptMinted(uint256,address,bytes32,uint256,uint256,uint256)")), pad(toHex(id)), buyerTopic, rid] as `0x${string}`[] });
const transfer = (id: bigint, from = pad("0x00")) => ({ address: C, data: "0x" as `0x${string}`,
  topics: [keccak256(toBytes("Transfer(address,address,uint256)")), from, buyerTopic, pad(toHex(id))] as `0x${string}`[] });
Deno.test("token ID comes from ReceiptMinted for this sale", () => {
  assertEquals(tokenIdFromLogs([transfer(9n), minted(331n)], C, RID), 331n);
});
Deno.test("falls back to mint Transfer from zero address; ignores other contracts", () => {
  assertEquals(tokenIdFromLogs([{ ...minted(5n), address: "0x3333333333333333333333333333333333333333" }, transfer(332n)], C, RID), 332n);
  assertEquals(tokenIdFromLogs([transfer(7n, buyerTopic)], C, RID), null);
});
