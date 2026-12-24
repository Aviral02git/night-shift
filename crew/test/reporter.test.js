import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, diffAgainstBase, testCounts } from '../reporter.mjs';

const LADDER = [
    'let discountRate = 0;',
    'if (customerTier === "gold") {',
    '  discountRate = 0.15;',
    '} else if (customerTier === "silver") {',
    '  discountRate = 0.1;',
    '} else {',
    '  discountRate = 0;',
    '}'
].join('\n');

const TIERS = ['export function discountRateFor(customerTier) {', '  let discountRate = 0;', '  return discountRate;', '}'].join('\n');

function workspace({ gate, agentOutput, quota, fixer = {} } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-reporter-'));
    const base = path.join(root, 'base');
    const target = path.join(root, 'target');
    const workdir = path.join(root, 'runs', 'run-2026-12-22T00-00-00-000Z-abcd', 'pass-101');
    for (const dir of [path.join(base, 'src'), path.join(target, 'src'), workdir]) fs.mkdirSync(dir, { recursive: true });

    fs.writeFileSync(path.join(base, 'src', 'pricing.js'), `${LADDER}\nexport const x = 1;\n`, 'utf8');
    fs.writeFileSync(path.join(base, 'src', 'invoice.js'), `${LADDER}\nexport const y = 2;\n`, 'utf8');
    fs.writeFileSync(path.join(target, 'src', 'tiers.js'), TIERS + '\n', 'utf8');
    fs.writeFileSync(path.join(target, 'src', 'pricing.js'), "import { discountRateFor } from './tiers.js';\nexport const x = 1;\n", 'utf8');
    fs.writeFileSync(path.join(target, 'src', 'invoice.js'), "import { discountRateFor } from './tiers.js';\nexport const y = 2;\n", 'utf8');

    fs.writeFileSync(path.join(workdir, 'findings.json'), JSON.stringify({
        blockCount: 1,
        blocks: [{
            lineCount: 8,
            text: LADDER,
            occurrences: [
                { path: path.join(target, 'src', 'invoice.js'), startLine: 1 },
                { path: path.join(target, 'src', 'pricing.js'), startLine: 1 }
            ]
        }],
        triage: { pick: 0, why: 'the largest duplicate block', risks: ['tier edge cases'], source: 'omega-agent' }
    }), 'utf8');
    fs.writeFileSync(path.join(workdir, 'tests.txt'), '# tests 6\n# suites 0\n# pass 6\n# fail 0\n# cancelled 0\n# duration_ms 12.5\n', 'utf8');
    fs.writeFileSync(path.join(workdir, 'checker-agent.txt'), 'VERDICT: pass\nCOUNTS: 6 6 0\nRISKS: edge cases\n', 'utf8');
    fs.writeFileSync(path.join(workdir, 'fixer-result.json'), JSON.stringify({
        workerStatus: 'succeeded',
        sessionId: 'subagent_session_abc123',
        headBefore: 'a983d42',
        headAfter: 'a983d42',
        ...fixer
    }), 'utf8');
    fs.writeFileSync(path.join(workdir, 'state.json'), JSON.stringify({ completed: ['scout', 'fixer', 'checker', 'reporter'] }), 'utf8');
    fs.writeFileSync(path.join(workdir, 'night-shift.log'), [
        '2026-12-22T00:01:00.000Z scout 1 duplicate blocks, triage=omega-agent, pick=0',
        '2026-12-22T00:01:01.000Z fixer omega subagent tirion status=succeeded session=subagent_session_abc123',
        '2026-12-22T00:01:30.000Z checker orchestrator-exit=0 agent=pass agreement=match',
        '2026-12-22T00:01:31.000Z checker SonarQube quality gate: OK [sonarqube-api]'
    ].join('\n') + '\n', 'utf8');
    if (gate !== undefined) fs.writeFileSync(path.join(workdir, 'gate-result.json'), JSON.stringify(gate), 'utf8');
    if (quota) fs.writeFileSync(path.join(workdir, 'quota.json'), JSON.stringify(quota), 'utf8');

    const agent = async () => ({ ok: true, stdout: agentOutput === undefined ? '' : agentOutput });
    return { root, base, target, workdir, agent };
}

const GOOD_ANSWER = JSON.stringify({ subject: 'customer tier discount logic' });

test('a full pass produces a report with the gate line, the test counts and the real files', async () => {
    const gate = {
        status: 'OK',
        failedConditions: [],
        analysedAt: '2026-12-22T00:00:30+0000',
        source: 'sonarqube-api',
        conditions: [
            { metricKey: 'new_reliability_rating', status: 'OK', actualValue: '1' },
            { metricKey: 'new_coverage', status: 'OK', actualValue: '90.2' }
        ]
    };
    const { base, target, workdir, agent } = workspace({ gate, agentOutput: GOOD_ANSWER });

    const result = await run({ target, workdir, agent, base });
    const report = fs.readFileSync(path.join(workdir, 'morning-report.md'), 'utf8');

    assert.equal(result.complete, true);
    assert.match(report, /^# Morning Report/);
    assert.match(report, /## Quality gate/);
    assert.match(report, /SonarQube quality gate: OK/);
    assert.match(report, /new_reliability_rating 1 OK/);
    assert.match(report, /# tests 6/);
    assert.match(report, /# pass 6/);
    assert.match(report, /# fail 0/);
    assert.match(report, /src\/invoice\.js:1/);
    assert.match(report, /Created src\/tiers\.js/);
    assert.match(report, /Edited src\/pricing\.js/);
    assert.match(report, /Tirion wrote the edit/);
    assert.match(report, /Pass 101 of run-2026-12-22T00-00-00-000Z-abcd/);
    assert.match(report, /subagent_session_abc123/);
    // The counts and the gate verdict in the summary are the Reporter's own line,
    // and the agent only names the code, so it cannot invent a cause or a risk.
    assert.match(report, /customer tier discount logic written twice/);
    assert.match(report, /The suite is 6 tests, 6 pass, 0 fail, and the SonarQube gate for main is OK\./);
    assert.match(report, /The Checker flagged: edge cases/);
    assert.match(report, /Start 2026-12-22T00:01:00\.000Z, end \d{4}-\d{2}-\d{2}T[\d:.]+Z, \d+(\.\d+)? s\./);
    assert.doesNotMatch(report, /not recorded \(no sonar-gate\.json/);
    assert.match(fs.readFileSync(path.join(workdir, 'night-shift.log'), 'utf8'), /report written by omega agent/);
});

test('a pass with no gate result says so plainly and does not imply a pass', async () => {
    const { base, target, workdir, agent } = workspace({ agentOutput: GOOD_ANSWER });

    await run({ target, workdir, agent, base });
    const report = fs.readFileSync(path.join(workdir, 'morning-report.md'), 'utf8');

    assert.match(report, /quality gate: not recorded/);
    assert.match(report, /No gate result was written for this pass/);
    assert.doesNotMatch(report, /Conditions checked/);
});

test('a recorded but unreadable gate is reported, not treated as a pass', async () => {
    const { base, target, workdir, agent } = workspace({
        gate: { status: 'not recorded', detail: 'no sonar-gate.json in this pass' },
        agentOutput: GOOD_ANSWER
    });

    await run({ target, workdir, agent, base });
    const report = fs.readFileSync(path.join(workdir, 'morning-report.md'), 'utf8');

    assert.match(report, /quality gate: not recorded/);
    assert.match(report, /could not read a verdict/);
});

test('an agent answer that invents a number is thrown away', async () => {
    const invented = JSON.stringify({ subject: 'the 19 tier branches' });
    const { base, target, workdir, agent } = workspace({ agentOutput: invented });

    const result = await run({ target, workdir, agent, base });
    const report = fs.readFileSync(path.join(workdir, 'morning-report.md'), 'utf8');

    assert.equal(result.complete, false);
    assert.doesNotMatch(report, /19 tier branches/);
    assert.match(report, /6 tests, 6 pass, 0 fail/);
    assert.match(fs.readFileSync(path.join(workdir, 'night-shift.log'), 'utf8'), /deterministic template/);
});

test('an agent answer that claims a gate verdict is thrown away', async () => {
    const claimsGate = JSON.stringify({ subject: 'quality gate status logic' });
    const { base, target, workdir, agent } = workspace({ agentOutput: claimsGate });

    const result = await run({ target, workdir, agent, base });

    assert.equal(result.complete, false);
});

test('an agent subject that asserts a cause the crew cannot see is thrown away', async () => {
    const invented = JSON.stringify({ subject: 'rounding discrepancy between the modules' });
    const { base, target, workdir, agent } = workspace({ agentOutput: invented });

    const result = await run({ target, workdir, agent, base });
    const report = fs.readFileSync(path.join(workdir, 'morning-report.md'), 'utf8');

    assert.equal(result.complete, false);
    assert.doesNotMatch(report, /discrepancy/);
    assert.match(report, /discount ladder written twice/);
});

test('a pass that hit a quota limit records it instead of a clean night', async () => {
    const { base, target, workdir, agent } = workspace({
        agentOutput: GOOD_ANSWER,
        quota: { detectedAt: '2026-12-22T00:05:00.000Z', source: 'fixer/tirion', retryAfterMs: 1800000 }
    });

    await run({ target, workdir, agent, base });
    const report = fs.readFileSync(path.join(workdir, 'morning-report.md'), 'utf8');

    assert.match(report, /hit a quota limit during fixer\/tirion/);
    assert.match(report, /waited 30 minutes/);
    assert.doesNotMatch(report, /Nothing failed, timed out or was skipped/);
});

test('a pass writes the digest and the dashboard beside the report and names them', async () => {
    const gate = { status: 'OK', failedConditions: [], conditions: [], source: 'sonarqube-api' };
    const { base, target, workdir, agent } = workspace({ gate, agentOutput: GOOD_ANSWER });

    await run({ target, workdir, agent, base, env: {} });
    const report = fs.readFileSync(path.join(workdir, 'morning-report.md'), 'utf8');

    for (const name of ['digest.html', 'digest.txt', 'dashboard.html']) {
        assert.ok(fs.existsSync(path.join(workdir, name)), `${name} was written`);
    }
    assert.match(report, /## Report formats/);
    assert.match(report, /digest saved as digest\.html \(no mail settings/);
    assert.match(report, /This pass directory holds `digest\.html`, `digest\.txt` and `dashboard\.html`/);
    // The digest carries the same numbers as the report, because both read one set
    // of facts.
    const digest = fs.readFileSync(path.join(workdir, 'digest.txt'), 'utf8');
    assert.match(digest, /Tests: 6 tests, 6 pass, 0 fail/);
    assert.match(digest, /Quality gate: OK/);
    assert.match(digest, /Created src\/tiers\.js/);
    assert.match(fs.readFileSync(path.join(workdir, 'night-shift.log'), 'utf8'), /report formats: digest saved as digest\.html/);
});

test('a failed delivery is written into the report and does not stop it', async () => {
    const { base, target, workdir, agent } = workspace({ agentOutput: GOOD_ANSWER });
    const deliver = async () => {
        throw new Error('mail host is down');
    };

    const result = await run({ target, workdir, agent, base, env: {}, deliver });
    const report = fs.readFileSync(path.join(workdir, 'morning-report.md'), 'utf8');

    assert.equal(result.complete, true);
    assert.match(report, /## Report formats/);
    assert.match(report, /digest mail failed: mail host is down/);
    assert.match(fs.readFileSync(path.join(workdir, 'night-shift.log'), 'utf8'), /report delivery failed: mail host is down/);
});

test('a blocked pass still leaves a digest that says it was blocked', async () => {
    const gate = { status: 'ERROR', failedConditions: ['new_coverage: 61.0 (needs 80)'], conditions: [] };
    const { base, target, workdir, agent } = workspace({ gate, agentOutput: GOOD_ANSWER });

    await run({ target, workdir, agent, base, env: {} });
    const digest = fs.readFileSync(path.join(workdir, 'digest.txt'), 'utf8');
    const dashboard = fs.readFileSync(path.join(workdir, 'dashboard.html'), 'utf8');

    assert.match(digest, /Quality gate: ERROR failing: new_coverage/);
    assert.match(dashboard, /blocked/);
});

test('diffAgainstBase names created and edited files with line counts', () => {
    const { base, target } = workspace();
    const change = diffAgainstBase(target, base);

    assert.equal(change.available, true);
    assert.deepEqual(change.created.map(file => file.path), ['src/tiers.js']);
    assert.equal(change.created[0].lines, 4);
    assert.deepEqual(change.modified.map(file => file.path).sort(), ['src/invoice.js', 'src/pricing.js']);
    assert.equal(change.modified[0].added, 1);
    assert.equal(change.modified[0].removed, 8);
    // Each changed file carries its own patch, so the digest can show the diff.
    assert.match(change.created[0].patch, /^\+\+\+ b\/src\/tiers\.js$/m);
    assert.match(change.modified[0].patch, /^--- a\/src\/(invoice|pricing)\.js$/m);
});

test('testCounts reads the runner summary and ignores everything else', () => {
    const counts = testCounts('# tests 6\n# pass 6\n# fail 0\n# duration_ms 12.5\nok 1 - a test\n');
    assert.deepEqual(counts.lines, ['# tests 6', '# pass 6', '# fail 0']);
    assert.equal(counts.tests, 6);
    assert.equal(counts.fail, 0);
});
