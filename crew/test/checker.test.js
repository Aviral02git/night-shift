import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../checker.mjs';

function workdir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'crew-checker-'));
}

const greenSuite = () => ({ status: 0, output: '# tests 6\n# pass 6\n# fail 0\n# duration_ms 1\n' });
const redSuite = () => ({ status: 1, output: '# tests 6\n# pass 5\n# fail 1\n' });

test('checker records the orchestrator run and the agent verdict', async () => {
    const dir = workdir();
    const agent = async () => ({ ok: true, stdout: 'VERDICT: pass\nCOUNTS: 6/6/0\nRISKS: none' });
    const result = await run({ target: 'unused', workdir: dir, agent, suite: greenSuite });

    assert.equal(result.direct.status, 0);
    assert.equal(result.agentPass, true);
    assert.equal(result.agree, true);
    assert.match(fs.readFileSync(path.join(dir, 'tests.txt'), 'utf8'), /# pass 6/);
    assert.match(fs.readFileSync(path.join(dir, 'checker-agent.txt'), 'utf8'), /VERDICT: pass/);
});

test('checker retries once when the agent returns an empty turn', async () => {
    const dir = workdir();
    let calls = 0;
    const agent = async () => {
        calls++;
        return calls === 1 ? { ok: true, stdout: '' } : { ok: true, stdout: 'VERDICT: pass' };
    };
    const result = await run({ target: 'unused', workdir: dir, agent, suite: greenSuite });

    assert.equal(calls, 2);
    assert.equal(result.agentPass, true);
    assert.equal(result.agree, true);
});

test('checker fails the pass when the orchestrator suite is red, whatever the agent says', async () => {
    const dir = workdir();
    const agent = async () => ({ ok: true, stdout: 'VERDICT: pass' });
    await assert.rejects(
        () => run({ target: 'unused', workdir: dir, agent, suite: redSuite }),
        /tests failed/
    );
    assert.match(fs.readFileSync(path.join(dir, 'tests.txt'), 'utf8'), /# fail 1/);
});

test('checker records a disagreement when the agent verdict is missing', async () => {
    const dir = workdir();
    const agent = async () => ({ ok: true, stdout: 'looks fine to me' });
    const result = await run({ target: 'unused', workdir: dir, agent, suite: greenSuite });

    assert.equal(result.agentPass, null);
    assert.equal(result.agree, false);
});
