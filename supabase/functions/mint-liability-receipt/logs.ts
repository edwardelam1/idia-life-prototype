import { decodeEventLog } from "https://esm.sh/viem@2.9.20";

export const RECEIPT_ABI = [{
  name: "mintReceipt", type: "function", stateMutability: "nonpayable",
  inputs: [
    { name: "dataBuyer", type: "address" }, { name: "acaHashes", type: "bytes32[]" },
    { name: "purchaseAmount", type: "uint256" }, { name: "synapseReceiptId", type: "bytes32" },
    { name: "dataBundleRef", type: "string" },
  ], outputs: [{ name: "tokenId", type: "uint256" }],
}, {
  name: "getReceiptBySynapseId", type: "function", stateMutability: "view",
  inputs: [{ name: "synapseReceiptId", type: "bytes32" }], outputs: [{ name: "", type: "uint256" }],
}, {
  name: "ReceiptMinted", type: "event", inputs: [
    { name: "tokenId", type: "uint256", indexed: true }, { name: "dataBuyer", type: "address", indexed: true },
    { name: "synapseReceiptId", type: "bytes32", indexed: true }, { name: "acaCount", type: "uint256", indexed: false },
    { name: "purchaseAmount", type: "uint256", indexed: false }, { name: "timestamp", type: "uint256", indexed: false },
  ],
}, {
  name: "Transfer", type: "event", inputs: [
    { name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true },
    { name: "tokenId", type: "uint256", indexed: true },
  ],
}] as const;

export type MintLog = { address: string; topics: readonly `0x${string}`[] | `0x${string}`[]; data: `0x${string}` };
/** Token ID from this contract's ReceiptMinted (preferred) or mint Transfer (from zero) log. */
export function tokenIdFromLogs(logs: MintLog[], contract: string, receiptId: string): bigint | null {
  let transferId: bigint | null = null;
  for (const log of logs) {
    if (log.address.toLowerCase() !== contract.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: RECEIPT_ABI, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] });
      if (ev.eventName === "ReceiptMinted" && String(ev.args.synapseReceiptId).toLowerCase() === receiptId.toLowerCase()) return ev.args.tokenId;
      if (ev.eventName === "Transfer" && /^0x0{40}$/i.test(ev.args.from) && transferId === null) transferId = ev.args.tokenId;
    } catch { /* unrelated log */ }
  }
  return transferId;
}
