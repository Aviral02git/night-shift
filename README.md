# Night Shift - Tech Debt Night Crew

One maintainability chore, done overnight by a small team of agents, with the work left where a
human can check it in the morning.

The crew finds duplicated business rules in a codebase, hands the fix to Tirion, runs the tests,
reads the SonarQube result, and writes a morning report. Nothing is merged automatically.

## Quickstart
```bash
npm install                      # Node 22.18 or later
cp .env.example .env             # fill in the model credentials
npm test                         # crew unit tests
node crew/main.js --target ./fixture   # one night shift
```

## What the agents do
Scout scans the target with a deterministic duplicate finder, then runs as an Omega agent to pick which block the crew should fix first and why.
Fixer hands a narrow, one-file task to Tirion through `omega subagent run`, so the code is authored by the build tool rather than by the crew.
Checker runs the suite itself and then runs as an Omega agent to review the captured output, state a verdict and list the risks it sees. A red suite stays red: the agent cannot overrule the run.
Reporter runs as an Omega agent and writes the morning report from the recorded findings, test counts and fixer status.

## Unattended night run
```bash
node crew/run-night.mjs --hours 6
```
This queues a fresh copy of the controlled fixture for every pass and keeps going until the deadline, one checkpointed pass at a time. Each pass appends to `runs/night-shift.log`; a failed pass is logged and the run moves to the next target instead of stopping.

## The pull-the-plug test
Start a shift, kill the process mid-step, start it again. The crew resumes from its last saved
step and does not repeat finished work. `runs/` holds the log for both takes.

## Tools used
- Tirion by Sonar: the main build tool. Tirion wrote the duplication finder (`crew/lib/find-duplication.mjs`) and its tests, and at run time the crew hands every code change to Tirion. The orchestration and role files around it were written with an AI coding assistant and reviewed by the entrant.
- Omega by Future AGI: the agent runtime. Scout, Checker and Reporter each run as Omega agent sessions (`omega agents run`), and the Fixer hands its code change to Tirion through an Omega supervised worker (`omega subagent run`).
- Model provider: Google Gemini API, free tier, through both tools. No paid usage.
- `fixture/` is a small sample app written for this entry before the crew existed. It is the target the crew reads and fixes, not agent code.

## SonarQube
Project link: <!-- added once the SonarQube Cloud project exists -->
The quality gate on `main` is the event's gate, unchanged.

## License
MIT. See LICENSE.
