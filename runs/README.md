# Run logs

`night-shift.log` is one line per step: ISO timestamp, role, action, outcome.

```
2026-12-17T02:14:03+05:30 scout   scan fixture/src      found 2 duplicated blocks, 1 drift
2026-12-17T02:41:12+05:30 fixer   tirion patch          +18 -34 in 2 files
```

A resumed run appends to the same file and never rewrites earlier lines.
