import { test } from "node:test";
import assert from "node:assert/strict";
import { beginWelcomeLogin, completeWelcomeLogin, clearPendingWelcome, consumePendingWelcome, getPendingWelcome } from "./pendingWelcome";

test("welcome waits until the verified app is ready, then appears only once", () => {
  completeWelcomeLogin(beginWelcomeLogin(), "user-a");
  // MFA, consent, hidden session shield, and welcome onboarding all keep appReady false.
  assert.equal(consumePendingWelcome("user-a", false), false);
  assert.equal(getPendingWelcome(), "user-a");
  assert.equal(consumePendingWelcome("user-a", true), true);
  assert.equal(consumePendingWelcome("user-a", true), false);
});

test("welcome cannot be consumed by a different or missing account", () => {
  completeWelcomeLogin(beginWelcomeLogin(), "user-a");
  assert.equal(consumePendingWelcome("user-b", true), false);
  assert.equal(consumePendingWelcome(undefined, true), false);
  assert.equal(consumePendingWelcome("user-a", true), true);
});

test("sign-out clears the welcome and invalidates an unfinished login", () => {
  const login = beginWelcomeLogin();
  clearPendingWelcome();
  completeWelcomeLogin(login, "user-a");
  assert.equal(consumePendingWelcome("user-a", true), false);
  completeWelcomeLogin(beginWelcomeLogin(), "user-a");
  clearPendingWelcome();
  assert.equal(consumePendingWelcome("user-a", true), false);
});

test("a new login invalidates the previous pending welcome", () => {
  const oldLogin = beginWelcomeLogin();
  const newLogin = beginWelcomeLogin();
  completeWelcomeLogin(oldLogin, "user-a");
  assert.equal(getPendingWelcome(), null);
  completeWelcomeLogin(newLogin, "user-b");
  assert.equal(consumePendingWelcome("user-b", true), true);
});