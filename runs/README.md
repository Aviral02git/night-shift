# Run logs

`night-shift.log` is one line per step: ISO timestamp, role, action, outcome.

```
2026-12-17T02:14:03+05:30 scout   scan fixture/src      found 2 duplicated blocks, 1 drift
2026-12-17T02:41:12+05:30 fixer   tirion patch          +18 -34 in 2 files
```

A resumed run appends to the same file and never rewrites earlier lines.

## morning-report.md

`morning-report.md` is the Reporter's own output, copied verbatim. It is the report from the last
completed pass of the 21 December run (pass 101, 20:02 UTC), so it describes one pass rather than
summarising the night. The Reporter writes one report per pass, into that pass's own directory, and
those per-pass directories are not committed.

Until this copy, the file held the report from a controlled pipeline check rather than from a real
night.
