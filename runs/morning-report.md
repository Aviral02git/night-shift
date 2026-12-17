# Morning Report

## Summary
Found 1 duplicate blocks. Fixer status: 0.

## Duplicate Blocks
- Block (10 lines) at fixture/src/invoice.js:8, fixture/src/pricing.js:10:
```js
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
```


## Test Result Lines
```
# tests 6
# pass 6
# fail 0
```

## Needs a human
- Review extracted tiers module integration and ensure correctness across all edge cases.
