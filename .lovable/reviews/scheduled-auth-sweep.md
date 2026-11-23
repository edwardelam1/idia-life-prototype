# Scheduled-call authentication review

## Rule
Background jobs must reach their intended action using the current server key in `apikey`, without putting an opaque secret in a Bearer header. Already-paid, sent, closed, or minted records must not be rewritten.

## Completed scope
The requested migration changed only job IDs 69–72, with matching names. Their schedules and enabled states are unchanged. Their callback authentication code and shared key handling were read again during this review.

| Job | Saved command | Receiver authentication |
| --- | --- | --- |
| 69 — dao-hat-eligibility-daily | Current-key lookup in apikey; no Authorization | Compatible; includes existing authorized-user path |
| 70 — dao-proposal-tally-10min | Current-key lookup in apikey; no Authorization | Compatible |
| 71 — dao-timelock-sweep-15min | Current-key lookup in apikey; no Authorization | Compatible |
| 72 — mint-liability-receipt | Current-key lookup in apikey; no Authorization | Compatible; accepts bounded existing scheduler metadata without letting it choose mint recipients |

The real scheduled receipt run minted tokens 322–330. Each transaction minted exactly one token, ownership matched the buyer, and on-chain ACA counts matched all nine sales. The queue is empty. Those receipts were created from pending sales, not by rewriting historical receipts. Fifteen receipt/key/request tests passed.

An actual hat-renewal transition and an actual timelock transition were not exercised. Saved configuration and receiver authentication were inspected; a successful scheduler request alone does not prove those business transitions.

## Related internal flow and screens

- `pending-wallet-recovery`: code read; forwards to the canonical minter using apikey and the preferred key fallback. Compatible for this rule. Actual pending payout recovery was not run.
- Shared `serviceKey.ts`: code read; prefers IDIA_SECRET_KEY, falls back to SUPABASE_SERVICE_ROLE_KEY, and strips only an opaque service key from the SDK's Authorization header.
- Governance Hats Wardrobe: account-scoped database-read code inspected; it does not send a service credential or invoke the scheduler callback. No change needed for this rule.
- Source searches found no frontend caller of the four scheduler functions. Their user-facing effects are receipts and governance results, rather than a screen sending a secret itself. Wallet/receipt and proposal screens were not exhaustively reviewed for unrelated behavior.
- Data refresh: receiver and internal source-dispatch code read. The scheduled service path still expects a Bearer service key and reads only SUPABASE_SERVICE_ROLE_KEY. Its downstream function calls also use the SDK's default service authorization. This is a related compatibility risk, not changed here.
- Notifications: push-dispatch authentication code read; it requires a Bearer token and initializes its service client from SUPABASE_SERVICE_ROLE_KEY. Its database wake function still supplies the current secret through Authorization. Related compatibility risk, not changed here.

## All other live HTTP schedules

These live command definitions were inspected for header/key-lookup patterns without exposing credentials. A static key is not automatically proof of failure; it may be a supported publishable key. Where receiver source is absent, end-to-end behavior remains unverified.

| Job | Findings | Source inspection |
| --- | --- | --- |
| 45 — usdc-reconcile-5min | apikey, no dynamic lookup; validity unverified | Receiver absent from checkout |
| 49 — idia-event-indexer | Both apikey and Authorization, no dynamic lookup; review needed | Receiver absent |
| 64 — seed-marketplace-catalog-6h | Current-key lookup through Authorization; same transport mismatch | Receiver absent |
| 65 — synapse-purchase-listener | No apikey or Authorization; receiver reads legacy key name | Receiver initialization and request entry read; not run |
| 68 — team-vesting-push | No apikey or Authorization; receiver prefers legacy key over IDIA_SECRET_KEY | Receiver initialization and request entry read; not run |
| 76 — data-source-refresh-6h | Both headers, no dynamic lookup; receiver expects Bearer service key | Receiver and dispatch code read; not run |
| 77 — nft-radio-daily-sync | apikey, no dynamic lookup; validity unverified | Receiver absent |
| 79 — crazy-8-security-sweep-30min | Current-key lookup through Authorization; same transport mismatch | Receiver authentication read; accepts service keys through Bearer only |
| 80 — vulture-notarization-hourly | Current-key lookup through Authorization; same transport mismatch | Receiver absent |
| 81 — protocol-webhook-dispatch-hourly | Current-key lookup through Authorization; same transport mismatch | Receiver absent |

## Database-originated HTTP calls

Live public function definitions were inspected through SQL for header and key-lookup patterns. This is a transport-pattern inspection, not a full review or execution of each function.

The following functions use `get_service_role_key` and Authorization without apikey, so they share the opaque-key transport mismatch:

- fn_call_synapse_engine
- fn_trigger_best_friend_ai
- handle_dao_treasury_ingest_sync
- invoke_synapse_engine
- notify_crazy_friend_sentinel
- process_staged_data
- process_stuck_raw_data
- safe_health_processing_trigger
- safe_reward_processing_trigger
- settle_system_bonus
- trigger_bundle_generation
- trigger_business_data_processing
- trigger_daily_apple_health_sync
- trigger_lifestyle_data_processing
- trigger_staged_health_reward_processing
- trigger_universal_data_processing
- wake_push_dispatch

The following have Authorization without a detected current-key lookup; their actual credential source and receiver requirements need further inspection before deciding on a fix:

- fn_dispatch_settlement_queue
- fn_route_telemetry_beacon
- fn_trigger_synapse_autonomous
- vulture_dispatch_sanitization

`handle_new_health_data` contains an HTTP call without either detected header; whether its receiver intentionally permits that remains unverified.

`get_service_role_key` is the getter used by the repaired jobs. Its credential-bearing internals were not displayed or fully inspected. The successful authenticated receipt execution establishes that the current lookup worked for that call; it is not a general review of the getter's permissions.

## Limits and next decision

No further jobs, database functions, permissions, preferences, example data, or settled records were changed in this sweep. The four-job limit is preserved. Health-related functions are identified above only; no Health code was changed.

There are also 166 pre-existing security findings reported during the migration; these were not introduced or addressed by this repair.

Further repairs require an expanded scope. The safest next step is to inspect each additional receiver before changing its callers, keeping user-token authorization intact and leaving all completed records untouched.