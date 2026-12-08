import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildAppleHealthSyncMessage,
  connectionActivatedAt,
  reportedProcessedCount,
  shouldAlertZeroIngestion,
} from "./appleHealthSync.ts";

const HOUR = 60 * 60 * 1000;
const now = Date.parse("2026-12-08T16:00:00Z");

test("every user-initiated Apple Health sync forces the full window", () => {
  const msg = buildAppleHealthSyncMessage({
    userId: "u1", authToken: "tok", acaHash: "abc", sessionId: "s1",
    dataTypes: ["HKQuantityTypeIdentifierStepCount"],
  });
  assert.equal(msg.force_full_window, true);
  assert.equal(msg.user_id, "u1");
  assert.equal(msg.auth_token, "tok");
  assert.equal(msg.aca_hash_key, "abc");
  assert.deepEqual(msg.requestedDataTypes, { HKQuantityTypeIdentifierStepCount: true });
});

test("a sync is never dispatched without its consent hash", () => {
  assert.throws(() => buildAppleHealthSyncMessage({ userId: "u1", authToken: "tok", acaHash: "", sessionId: "s" }));
});

test("a reported count of zero stays zero", () => {
  assert.equal(reportedProcessedCount({ processed_count: 0 }), 0);
  assert.equal(reportedProcessedCount(undefined), 0);
  assert.equal(reportedProcessedCount({ processed_count: 533 }), 533);
});

test("alert fires only after 24 hours active with no records", () => {
  const base = { isActive: true, recentRows: 0, now };
  assert.equal(shouldAlertZeroIngestion({ ...base, activatedAt: now - 24 * HOUR }), true);
  assert.equal(shouldAlertZeroIngestion({ ...base, activatedAt: now - 23 * HOUR }), false);
  assert.equal(shouldAlertZeroIngestion({ ...base, activatedAt: now - 48 * HOUR, recentRows: 1 }), false);
  assert.equal(shouldAlertZeroIngestion({ ...base, activatedAt: now - 48 * HOUR, isActive: false }), false);
});

test("a reconnect restarts the 24-hour clock", () => {
  const row = { created_at: "2026-11-01T00:00:00Z", metadata: { activated_at: "2026-12-08T10:00:00Z" } };
  assert.equal(connectionActivatedAt(row), Date.parse("2026-12-08T10:00:00Z"));
  assert.equal(connectionActivatedAt({ created_at: "2026-11-01T00:00:00Z", metadata: {} }), Date.parse("2026-11-01T00:00:00Z"));
});
