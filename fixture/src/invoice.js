import { round2, formatMoney } from "./money.js";

// Month-end invoice run. Same tier rules as checkout, written separately.
export function invoiceTotal(lines, customerTier) {
  const amounts = lines.map((line) => line.unitPrice * line.quantity);
  const subtotal = amounts.reduce((sum, amount) => sum + amount, 0);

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

  const roundedLines = amounts.map((amount) => round2(amount * (1 - discountRate)));
  const taxable = roundedLines.reduce((sum, amount) => sum + amount, 0);
  const tax = taxable * 0.18;
  const total = round2(taxable + tax);

  return {
    subtotal: round2(subtotal),
    discount: round2(subtotal - taxable),
    tax: round2(tax),
    total,
    label: formatMoney(total),
  };
}
