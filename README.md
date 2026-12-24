# Night Shift - Tech Debt Night Crew
[![Listed in ToolIndex](https://toolindex.org/badges/toolindex.svg)](https://toolindex.org/tools/night-shift/)

One maintainability chore, done overnight by a small team of agents, with the work left where a
human can check it in the morning.

The crew finds duplicated business rules in a codebase, hands the fix to Tirion, runs the tests,
reads the SonarQube result, and writes a morning report. Nothing is merged automatically.

This is the entry for the WeMakeDevs Night Shift hackathon, built with Tirion and Omega.

## Quickstart
```bash
npm install                      # Node 22.18 or later
cp .env.example .env             # CREW_MODEL plus your provider key
npm test                         # crew unit tests
node --env-file=.env crew/main.js --target ./workload/base-fixture   # one night shift
```

## What the agents do
Scout scans the target with a deterministic duplicate finder, then runs as an Omega agent to pick which block the crew should fix first and why.
Fixer hands a narrow, one-file task to Tirion through `omega subagent run`, so the code is authored by the build tool rather than by the crew.
Checker runs the suite itself and then runs as an Omega agent to review the captured output, state a verdict and list the risks it sees. A red suite stays red: the agent cannot overrule the run.
Reporter runs as an Omega agent and writes the morning report from the recorded findings, test counts and fixer status, then turns the same facts into a digest and a one-page dashboard.

## Unattended night run
```bash
node crew/run-night.mjs --hours 6
```
This queues a fresh copy of the controlled fixture for every pass and keeps going until the deadline, one checkpointed pass at a time. Each pass appends to [`runs/night-shift.log`](runs/night-shift.log); a failed pass is logged and the run moves to the next target instead of stopping.

`runs/night-shift.log` holds every run to date, not only one, oldest first. The six-hour run of
21 December is the last block in the file and the one quoted first below; the run of 18 December is the
block before it. Pass numbering restarts in each run, so pass numbers repeat across the file, and the
file-wide totals are larger than that run's own summary. A failed pass records `exit=1` and nothing more:
the per-pass detail, including the provider error behind each failure, lives in the per-pass result files
under `runs/pass-NNN/`, which are not committed.

## Pacing the night
```bash
node crew/run-night.mjs --hours 6 --min-interval 210
```
`--min-interval` (seconds, off by default) keeps at least that long between pass starts, so the night
spends its provider allowance evenly instead of burning it in the first hour. A pass costs about four
model requests, and a free daily allowance is about 500, so the ceiling is roughly 125 passes a day:
at 210 seconds a six-hour window holds about 100 pass slots and stays under it.

Quota errors are handled as waiting, not as failure. When a stage reports a provider quota error, the
pass records it in `runs/pass-NNN/quota.json` and the night run waits for the allowance the provider
named (or `QUOTA_WAIT_MS`, 30 minutes by default, when it names none) before the next pass. If the
allowance comes back after the window closes, the run ends cleanly and says so.

### The two recorded runs

The paced run of 21 December, six hours at `--min-interval 210`:

```
2026-12-21T14:06:11.807Z night pass 1 start target=runs/queue/fixture-001
...
2026-12-21T20:05:23.740Z night pass 102 quota stop (fixer/tirion), allowance returns after the window ends; night ended
2026-12-21T20:05:23.740Z night night run finished passes=102 ok=100 failed=2 timed_out=0 quota_waits=9
```

102 passes attempted, 100 logged as completed, 2 failed, none timed out, and nine waits for the
provider's allowance instead of a burst of failures. Forty-six of those 100 did real work. The other 54
skipped every stage in under a second: their pass directories were left from the 18 December run and
their checkpoints still said the work was done. Re-seeding the queue fixed the target copy; the pass
checkpoint needs the same treatment, and that is the next change.

The run of 18 December, recorded before any pacing, for comparison. Its first lines, its last completed
pass, its first failed pass and its summary:

```
2026-12-18T09:36:39.622Z night pass 1 start target=runs/queue/fixture-001
2026-12-18T09:36:39.673Z night pass 1 done
...
2026-12-18T10:16:11.469Z night pass 54 done
2026-12-18T10:16:34.993Z night pass 55 failed exit=1
...
2026-12-18T15:36:39.892Z night night run finished passes=1824 ok=54 failed=1770 timed_out=0
```

That run was not paced: every completed pass landed in the first forty minutes, and after that it kept
attempting passes it could not complete for the rest of the window. Eleven of its 54 finished in under a
second, on queue copies an earlier run had already fixed, so 43 of them did real work.

## Report formats
A pass leaves four things in its own directory, all built from the same recorded facts, so the digest and
the dashboard cannot say something the report does not.

| File | What it is |
| --- | --- |
| `morning-report.md` | the full report: summary, what was found, what changed, tests, gate, what a human should check, what failed |
| `digest.txt`, `digest.html` | a short message for reading away from the repo: what changed, tests, gate, what failed, links, and the patch itself |
| `dashboard.html` | one static page: per-pass status for the night, what each pass changed, test and gate results |
| `delivery.json` | what was sent where, and what could not be sent |

Mail it with any SMTP host you already have, with no service account and no dependency:

```bash
CREW_SMTP_URL=smtp://user:password@smtp.example.com:587   # or SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS
CREW_DIGEST_FROM=crew@example.com
CREW_DIGEST_TO=you@example.com
```

A chat message goes to a webhook you already have: `CREW_SLACK_WEBHOOK_URL` or `CREW_DISCORD_WEBHOOK_URL`.
With no mail or webhook settings, nothing is sent and the files are simply written.

A night run writes one dashboard and one digest for the whole night into `runs/<run>/`, and sends that one
summary rather than a message per pass; the per-pass digests stay on disk. Rebuild a night's pages from its
pass directories with `node crew/dashboard.mjs runs/<run>`. `CREW_DIGEST_SEND=0` turns sending off.

The crew does not commit, so there is no diff to link to: the digest carries the patch, marked as the
working tree rather than a commit. A step that failed, a pass that timed out and a gate that could not be
read all appear in every format, and `CREW_REPO_URL` points the links at a fork.

## The pull-the-plug test
Start a shift, kill the process mid-step, start it again. The crew resumes from its last saved
step and does not repeat finished work. Each pass keeps its checkpoint in `runs/pass-NNN/state.json`,
and `crew/test/main.test.js` covers both the checkpoint and the skip of finished steps.

## Tools used
- Tirion by Sonar: the main build tool. Tirion wrote the duplication finder (`crew/lib/find-duplication.mjs`) and its tests, and at run time the crew hands every code change to Tirion.
- Omega by Future AGI: the agent runtime. Scout, Checker and Reporter each run as Omega agent sessions (`omega agents run`), and the Fixer hands its code change to Tirion through an Omega supervised worker (`omega subagent run`).
- Model provider: Google Gemini API, free tier, through both tools. No paid usage.
- `fixture/` is a small sample app written for this entry before the crew existed. It is the target the crew reads and fixes, not agent code.

## Switching model provider
The crew reads its provider from the environment, so a different vendor needs no code change and no
key in the repo. Nothing below is needed for the default Google setup.
```bash
# one-time: store the key with the build tool, not in the repo
tirion auth set groq
# then, for every run
export CREW_MODEL=groq:openai/gpt-oss-120b
export CREW_PROVIDER_PROFILE=groq
export CREW_BASE_MODEL=openai/gpt-oss-120b
export GROQ_API_KEY=...   # Omega's own copy of the key
```
`CREW_MODEL` is the model Omega's agents run on, `CREW_PROVIDER_PROFILE` and `CREW_BASE_MODEL` are the
provider and model Tirion builds with. A key belongs in `tirion auth set`, your shell, or your local
`.env`; it never goes in a tracked file.

Groq's free tier cannot serve this crew: it allows 8,000 tokens a minute for `openai/gpt-oss-120b` and
a Tirion turn needs about 11,000, so the build stops with a 413 before it starts. Groq needs a paid
Dev Tier for that model.

## SonarQube
Project: https://sonarcloud.io/project/overview?id=Aviral02git_night-shift

As of 21 December 2026, opened signed out: quality gate passed, all conditions OK, coverage 90.2%,
duplicated lines 0.0%, one open issue. The quality gate on `main` is the event's gate, unchanged.

## License
MIT. See LICENSE.
