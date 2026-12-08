import { test } from "node:test";
import assert from "node:assert/strict";
import { quickSyncStart } from "./healthSyncWindow.ts";

test("quick sync starts at local midnight instead of aggregating 48 hours", () => {
  const now = new Date(2026, 11, 3, 18, 30, 0, 0);
  assert.equal(quickSyncStart(now).getTime(), new Date(2026, 11, 3, 0, 0, 0, 0).getTime());
});
