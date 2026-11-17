import { test } from "node:test";
import assert from "node:assert/strict";
import { canMountProtectedContent, entryModeAfterCheck } from "./entryGateRules";

test("spotlight and protected children cannot mount before identity verification", () => {
  for (const mode of ["checking", "shield", "mfa"] as const) {
    assert.equal(canMountProtectedContent(true, mode), false);
  }
  assert.equal(canMountProtectedContent(true, "verified"), true);
});

test("native entry waits for biometrics unless MFA is already validated", () => {
  assert.equal(entryModeAfterCheck(false, true), "shield");
  assert.equal(entryModeAfterCheck(true, true), "verified");
});

test("browser entry waits for MFA validation", () => {
  assert.equal(entryModeAfterCheck(false, false), "mfa");
  assert.equal(entryModeAfterCheck(true, false), "verified");
});

test("signed-out authentication remains reachable", () => {
  assert.equal(canMountProtectedContent(false, "checking"), true);
});