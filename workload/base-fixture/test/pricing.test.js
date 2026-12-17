import test from "node:test";
import assert from "node:assert/strict";
import { quoteTotal } from "../src/pricing.js";

const lines = [
  { sku: "A-1", unitPrice: 31.5, quantity: 3 },
  { sku: "B-2", unitPrice: 10, quantity: 1 },
];

test("quoteTotal applies no discount for unknown tiers", () => {
  const result = quoteTotal(lines, "guest");
  assert.equal(result.subtotal, 104.5);
  assert.equal(result.discount, 0);
  assert.equal(result.tax, 18.81);
  assert.equal(result.total, 123.31);
  assert.equal(result.label, "123.31 INR");
});

test("quoteTotal applies the gold tier discount", () => {
  const result = quoteTotal(lines, "gold");
  assert.equal(result.discount, 15.68);
  assert.equal(result.tax, 15.99);
  assert.equal(result.total, 104.81);
});
