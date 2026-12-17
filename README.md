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
<!-- filled in as the crew is built: Scout, Fixer, Checker, Reporter, in that order. -->

## The pull-the-plug test
Start a shift, kill the process mid-step, start it again. The crew resumes from its last saved
step and does not repeat finished work. `runs/` holds the log for both takes.

## Tools used
- Tirion by Sonar: the main build tool. Every file under `crew/` was written by Tirion, and at run time the crew hands its code changes back to Tirion.
- Omega by Future AGI: the agent runtime used to run and supervise the crew.
- Model provider: Google Gemini API, free tier, through both tools. No paid usage.
- `fixture/` is a small sample app written for this entry before the crew existed. It is the target the crew reads and fixes, not agent code.

## SonarQube
Project link: <!-- added once the SonarQube Cloud project exists -->
The quality gate on `main` is the event's gate, unchanged.

## License
MIT. See LICENSE.
