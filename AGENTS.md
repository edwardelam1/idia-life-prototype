# Project architecture rules

- Queue password-login welcomes as account-scoped presentation state and consume once in visible MainApp after identity, consent, and onboarding; clear on sign-out so success notifications cannot appear over entry gates.

- Record chain-confirmed votes through `recordGovernanceVote` with zero expenditure and no wallet mutation; this isolates ledger mirroring from balance-changing operations.

- Share sale-based receipt IDs and complete ACA resolution across receipt processing; delegate wallet recovery to the canonical buyer-only minter so retries cannot create contributor receipts or duplicate sale tokens.
- Prefer IDIA_SECRET_KEY over SUPABASE_SERVICE_ROLE_KEY in receipt and DAO automation; accept service calls through apikey so new-format keys do not require legacy JWT headers.
- Accept bounded scheduler JSON metadata in the receipt callback but ignore it when selecting sales and constructing mints; existing callers remain compatible without giving them control over recipients.

- Mount protected routes and consent only after `MfaEntryGate` verifies the current account; keep returning-session content hidden and spotlight suspended under `SessionSentinel`, with security layers above consent and onboarding, so verification cannot be visually bypassed. Biometric timeouts remain locked and MFA fallback is manual.

- Keep the Life map's handcrafted vector terrain, shared road/node coordinate system, and presentation in `LifeChallengeMap`; keep completion queries in `useLifeChallengeProgress`, existing action dialogs in `LifeScreen`, and cross-tab navigation in `MainApp`. This guarantees seamless future extensions without bitmap replacement or duplicated workflows.
- Keep royalties video expansion inside its own dialog with one persistent video element; this preserves playback position and avoids native fullscreen dependencies or changes to shared dialog defaults.
- Gate all authenticated routes and root-level action dialogs in `ConsentModalHost` before mounting protected content; verify consent against Auth on entry and foreground return, and reuse the existing legal screens inside a non-dismissible dialog so routing and deep links cannot bypass missing consent.
- Share device-token persistence between push bootstrap and Settings, check database errors, and use scoped SELECT then INSERT/UPDATE; this prevents false registration success and duplicate workflows.
- Restrict push configuration checks and campaigns to authenticated server-verified administrators; never expose signing keys or device tokens in responses or logs.
- Keep the fixed Terms push campaign in its own APNs sender with server-only unique delivery claims and an accepted-device-test prerequisite; this prevents arbitrary alerts and accidental duplicate broadcasts.
- Log APNs rejection status and documented reason codes only, never raw response bodies or exceptions; this keeps device tokens and signing details out of diagnostics.
- Queue targeted pushes via database triggers into the service-only `push_notification_queue` and send them only from `push-dispatch`, which re-checks seats, votes, signatures and opt-in before delivery; this keeps alerts permission-scoped and avoids polling.
- Persist Pro tier changes with a scoped SELECT then UPDATE/INSERT on `user_subscriptions` (unique per user) and broadcast `pro:tier-changed`; failed saves must not switch the local tier, so a user is never dropped back to an older tier.
- Mirror each Terms acceptance onto the user's `profiles` row (scoped SELECT then UPDATE, non-fatal) right after the Auth stamp, using the same timestamp and version; Auth metadata stays authoritative for gating while the profile stays reportable.
- Build every user-initiated Apple Health sync message with `buildAppleHealthSyncMessage` (always `force_full_window`), and keep the zero-ingestion rule in `src/lib/appleHealthSync.ts` mirrored by `apple_health_zero_ingestion_sweep()` and the `push-dispatch` send-time re-check; this keeps first connect, retry and alerts consistent and stops alerts once records arrive.
- Change a user's first/last name only through `PhotoIdNameDialog` after `validate-id-name` returns verified; keep the document and matching rules in the function's `match.ts`, hold the ID image in memory only, log outcome codes only, and write names to Auth metadata and the on-device profile, never a public table; this keeps ID images and names out of storage, logs and Postgres.
- Score health records only in `health_data_quality_score(payload)`, applied by the `tr_score_staged_health_quality` trigger on `staged_health_data`; every insert path gets the same source-based score and no writer sets its own.

- Read Virtuous Cycle impacts only from the Hub-written `virtuous_cycle_impacts` table via `useVirtuousCycles` (owner-filtered, realtime INSERT); Life never derives impacts or copy itself, and payout taps resolve the sale reference with `payoutReference` and open through `requestImpactDetail`; this keeps Life and the Hub showing identical impacts.
- Resolve Alexa callers only from the opaque IDIA token or the hashed Amazon account in `alexa-skill-webhook`; keep request verification in its `verify.ts` and Zero-PII rules in `normalize.ts`, never store or log reminder text, tokens or Amazon ids, and request out-of-session pulls through `alexa-sync` skill messages; Amazon only issues a reminders token inside a skill request.
