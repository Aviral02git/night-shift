# Tech Debt Night Crew - build plan (in-window, started 17 Dec 2026)

Entry for WeMakeDevs Night Shift. Build tool: Tirion. Runtime: Omega.

## Chore
One ordinary maintainability job: duplicated business rules. The tier-to-discount chain is
copied in `fixture/src/pricing.js` and `fixture/src/invoice.js` (11 identical lines), and the
two copies already disagree on how the discount is applied:

- `quoteTotal` discounts the subtotal, then rounds the total once.
- `invoiceTotal` rounds each discounted line, then sums.

Same inputs can produce different totals, which is the drift the crew has to surface rather
than paper over. Scope is maintainability only: deduplicate the rule, keep behaviour pinned by
tests, and let a human decide which rounding is correct. No security work of any kind.

## Crew (four Omega roles)
1. Scout: reads the fixture, finds duplicated blocks and the drift, writes findings with
   file:line evidence to `runs/findings.json`.
2. Fixer: hands one finding to Tirion through `omega subagent run --command tirion`, which
   proposes the minimal patch (extract the shared rule into one module).
3. Checker: runs `node --test` in the fixture and `tirion vortex status`; refuses a patch that
   changes behaviour or breaks the gate.
4. Reporter: writes `runs/morning-report.md` with before/after, the diff, test results, the
   SonarQube gate state, what needs a human, and timestamps.

Every step appends a timestamped line to `runs/night-shift.log`. Progress is checkpointed so a
killed process resumes from its last saved step without repeating finished work.

## What is fixture and what is the entry
- `fixture/` is the controlled sample the crew operates on. It is a small app with tests, not
  the agent code.
- `crew/` is the entry itself and is built with Tirion inside the window.

## Rules this plan holds to
- Tirion is the main build tool; every other AI tool actually used is listed in the README.
- Repo public with an open-source license, README, and no secrets (`.env` is ignored,
  `.env.example` is committed).
- SonarQube Cloud project on the same repo; the quality gate is never edited or weakened.
- One continuous unattended run of 6h+ with a log, kept separate from the pull-the-plug demo.
- No vulnerability triage, no exploit work, no offensive automation, no auto-merge.
