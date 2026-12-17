import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../reporter.mjs';

const headings = '# Morning Report\n\n## Summary\nClean.\n\n## Duplicate Blocks\nNone.\n\n## Test Result Lines\n6 pass.\n\n## Needs a human\n- Review the extraction.\n';

function setup({ gate, agentOutput }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-reporter-'));
    fs.writeFileSync(path.join(dir, 'findings.json'), JSON.stringify({
        blockCount: 1,
        blocks: [{ lineCount: 10, occurrences: [{ path: 'src/pricing.js', startLine: 10 }], text: 'block' }]
    }), 'utf8');
    fs.writeFileSync(path.join(dir, 'tests.txt'), '# tests 6\n# pass 6\n# fail 0\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'fixer-result.json'), JSON.stringify({ workerStatus: 'succeeded' }), 'utf8');
    if (gate !== undefined) {
        fs.writeFileSync(path.join(dir, 'sonar-gate.json'), gate, 'utf8');
    }
    const agent = async () => ({ ok: true, stdout: agentOutput });
    return { dir, agent };
}

test('reporter uses the agent report and forces the gate line back in', async () => {
    const gate = JSON.stringify({ projectStatus: { status: 'OK', conditions: [] } });
    const { dir, agent } = setup({ gate, agentOutput: headings });

    const result = await run({ target: 'fixture', workdir: dir, agent });
    const report = fs.readFileSync(path.join(dir, 'morning-report.md'), 'utf8');

    assert.equal(result.complete, true);
    assert.match(report, /^# Morning Report/);
    assert.match(report, /SonarQube quality gate: OK/);
    assert.match(fs.readFileSync(path.join(dir, 'night-shift.log'), 'utf8'), /report written by omega agent/);
});

test('reporter falls back to its own template when the agent answer is incomplete', async () => {
    const gate = JSON.stringify({ projectStatus: { status: 'FAILED', conditions: [{ metricKey: 'new_coverage', status: 'ERROR', actualValue: '41.2', comparator: 'LT', errorThreshold: '80' }] } });
    const { dir, agent } = setup({ gate, agentOutput: 'Summary: all good' });

    const result = await run({ target: 'fixture', workdir: dir, agent });
    const report = fs.readFileSync(path.join(dir, 'morning-report.md'), 'utf8');

    assert.equal(result.complete, false);
    assert.match(report, /## Duplicate Blocks/);
    assert.match(report, /src\/pricing\.js:10/);
    assert.match(report, /SonarQube quality gate: FAILED failing: new_coverage/);
    assert.match(fs.readFileSync(path.join(dir, 'night-shift.log'), 'utf8'), /deterministic template/);
});

test('reporter says the gate was not recorded when the pass has no scanner result', async () => {
    const { dir, agent } = setup({ agentOutput: headings });
    await run({ target: 'fixture', workdir: dir, agent });

    assert.match(fs.readFileSync(path.join(dir, 'morning-report.md'), 'utf8'), /quality gate: not recorded/);
});
