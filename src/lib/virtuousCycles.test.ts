import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buyerRoleLabel,
  buyerTypeLabel,
  consumeImpactRequest,
  findImpact,
  formatPayout,
  payoutReference,
  requestImpactDetail,
} from "./virtuousCycles.ts";

test("a payout's sale reference is read from its ledger description", () => {
  assert.equal(payoutReference("Pro-rata USDC yield for Ref: SYN-00881463"), "SYN-00881463");
  assert.equal(payoutReference("1:1 IDIA royalty yield for Ref: SYN-00881463"), "SYN-00881463");
  assert.equal(payoutReference("Synapse Gas: chat"), null);
  assert.equal(payoutReference(null), null);
});

test("the impact shown for a payout is the one with the same reference", () => {
  const impacts = [{ reference_id: "SYN-1" }, { reference_id: "SYN-2" }];
  assert.equal(findImpact(impacts, "SYN-2"), impacts[1]);
  assert.equal(findImpact(impacts, "SYN-9"), null);
  assert.equal(findImpact(impacts, null), null);
});

test("buyer type and questionnaire role are shown in plain words", () => {
  assert.equal(buyerTypeLabel("business"), "Business");
  assert.equal(buyerTypeLabel("individual"), "Individual");
  assert.equal(buyerRoleLabel("TRADING_DESK"), "Trading desk");
  assert.equal(buyerRoleLabel("COMPLIANCE_OFFICER"), "Compliance and risk");
  assert.equal(buyerRoleLabel(null), null);
});

test("payout amounts never round a real payout to $0.00", () => {
  assert.equal(formatPayout(0.0563), "$0.06");
  assert.equal(formatPayout(0.0042), "$0.0042");
  assert.equal(formatPayout(1.5), "$1.50");
  assert.equal(formatPayout(null), null);
});

test("an impact request is held until the Data page takes it, once", () => {
  requestImpactDetail({ ledgerId: "abc" });
  assert.deepEqual(consumeImpactRequest(), { ledgerId: "abc" });
  assert.equal(consumeImpactRequest(), null);
  requestImpactDetail({});
  assert.equal(consumeImpactRequest(), null);
});
