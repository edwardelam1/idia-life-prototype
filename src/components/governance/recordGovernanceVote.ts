interface VoteLedgerClient {
  from(table: "dao_votes"): {
    insert(row: Record<string, unknown>): PromiseLike<{
      error: { code?: string; message: string } | null;
    }>;
  };
}

// The chain-confirmed mirror only writes a vote; it never modifies a wallet.
export function recordGovernanceVote(client: VoteLedgerClient, row: Record<string, unknown>) {
  return client.from("dao_votes").insert({ ...row, credits_spent: 0 });
}