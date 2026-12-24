# Run logs

`night-shift.log` is one line per step: ISO timestamp, role, action, outcome.

```
2026-12-17T02:14:03+05:30 scout   scan fixture/src      found 2 duplicated blocks, 1 drift
2026-12-17T02:41:12+05:30 fixer   tirion patch          +18 -34 in 2 files
```

A resumed run appends to the same file and never rewrites earlier lines.

## morning-report.md

`morning-report.md` is the Reporter's own output, copied verbatim. This copy is the report from pass 001
of run `run-2026-12-22T07-27-45-293-l9yg`, written at 07:28 UTC on 22 December 2026 by the rewritten
Reporter, which writes every number, path and verdict in it from that pass's own recorded files. It
describes one pass rather than a night: the Reporter writes one report per pass, into that pass's own
directory, and those per-pass directories are not committed.

Before this copy the file held the report from pass 101 of the 21 December run, and before that the
report from a controlled pipeline check rather than from a real night.

## digest.html, digest.txt and dashboard.html

Each pass directory also holds the digest and the one-page dashboard the Reporter wrote from the same
files as `morning-report.md`, and `delivery.json` says whether the digest was mailed or posted and what
the host answered. A run directory (`runs/run-.../`) holds one `dashboard.html` and one `digest.html` for
the whole night, written when the night run ends.
