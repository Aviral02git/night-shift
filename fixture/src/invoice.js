import { round2, formatMoney } from "./money.js";
import { discountRateFor } from "./tiers.js";

// Month-end invoice run. Same tier rules as checkout, written separately.
export function invoiceTotal(lines, customerTier) {
  const amounts = lines.map((line) => line.unitPrice * line.quantity);
  const subtotal = amounts.reduce((sum, amount) => sum + amount, 0);

  const discountRate = discountRateFor(customerTier);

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
