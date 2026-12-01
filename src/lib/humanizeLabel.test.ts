import { test } from "node:test";
import assert from "node:assert/strict";
import { humanizeLabel } from "./humanizeLabel";

test("turns metric keys into readable titles", () => {
  assert.equal(humanizeLabel("hrv_ms_trend"), "HRV");
  assert.equal(humanizeLabel("walking_asymmetry_pct_avg"), "Walking Asymmetry");
  assert.equal(humanizeLabel("steps_avg"), "Steps");
});

test("keeps already readable text", () => {
  assert.equal(humanizeLabel("Resting heart rate"), "Resting heart rate");
});
