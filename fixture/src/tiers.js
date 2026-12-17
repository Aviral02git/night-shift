export function discountRateFor(customerTier) {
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
  return discountRate;
}
