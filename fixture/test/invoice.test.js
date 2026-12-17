import test from "node:test";
import assert from "node:assert/strict";
import { invoiceTotal } from "../src/invoice.js";

const lines = [
  { sku: "A-1", unitPrice: 31.5, quantity: 3 },
  { sku: "B-2", unitPrice: 10, quantity: 1 },
];

test("invoiceTotal applies no discount for unknown tiers", () => {
  const result = invoiceTotal(lines, "guest");
  assert.equal(result.subtotal, 104.5);
  assert.equal(result.discount, 0);
  assert.equal(result.total, 123.31);
});

test("invoiceTotal rounds each discounted line before summing", () => {
  const result = invoiceTotal(lines, "silver");
  assert.equal(result.discount, 10.45);
  assert.equal(result.tax, 16.93);
  assert.equal(result.total, 110.98);
});
