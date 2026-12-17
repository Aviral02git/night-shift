import test from "node:test";
import assert from "node:assert/strict";
import { round2, formatMoney } from "../src/money.js";

test("round2 rounds half away from the float noise", () => {
  assert.equal(round2(1.005), 1.01);
  assert.equal(round2(2.675), 2.68);
});

test("formatMoney prints two decimals with the currency", () => {
  assert.equal(formatMoney(12.5), "12.50 INR");
});
