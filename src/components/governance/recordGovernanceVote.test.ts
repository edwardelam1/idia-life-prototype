import { test } from "node:test";
import assert from "node:assert/strict";
import { recordGovernanceVote } from "./recordGovernanceVote";

test("standard and override votes spend zero credits and only write the vote ledger", async () => {
  for (const voteWeight of [1, 850]) {
    const operations: unknown[] = [];
    const client = {
      from(table: "dao_votes") {
        operations.push(table);
        return {
          async insert(row: Record<string, unknown>) {
            operations.push(row);
            return { error: null };
          },
        };
      },
      async rpc() {
        assert.fail("Voting must never call a wallet deduction RPC");
      },
    };
    await recordGovernanceVote(client, { vote_weight: voteWeight, credits_spent: 1 });
    assert.deepEqual(operations, ["dao_votes", { vote_weight: voteWeight, credits_spent: 0 }]);
  }
});