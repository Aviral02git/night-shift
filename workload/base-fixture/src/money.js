export function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatMoney(value) {
  return `${value.toFixed(2)} INR`;
}
