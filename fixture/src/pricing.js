import { round2, formatMoney } from "./money.js";

// Quote totals for the checkout screen.
export function quoteTotal(lines, customerTier) {
  let subtotal = 0;
  for (const line of lines) {
    subtotal += line.unitPrice * line.quantity;
  }

  let discountRate = 0;
  if (customerTier === "gold") {
    discountRate = 0.15;
  } else if (customerTier === "silver") {
    discountRate = 0.1;
  } else if (customerTier === "bronze") {
    discountRate = 0.05;
  } else {
    discountRate = 0;
  }

  const discount = subtotal * discountRate;
  const taxable = subtotal - discount;
  const tax = taxable * 0.18;
  const total = round2(taxable + tax);

  return {
    subtotal: round2(subtotal),
    discount: round2(discount),
    tax: round2(tax),
    total,
    label: formatMoney(total),
  };
}
