import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../scout.mjs';
import { createTarget } from '../workload.mjs';

function setup() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-scout-'));
    const target = createTarget(root, 1);
    const workdir = path.join(root, 'work');
    return { root, target, workdir };
}

test('scout finds the duplicated block with the deterministic tool and records agent triage', async () => {
    const { target, workdir } = setup();
    const calls = [];
    const agent = async (args) => {
        calls.push(args);
        return { ok: true, stdout: JSON.stringify({ pick: 0, why: 'extract the tier chain', risks: ['rounding'] }) };
    };
    const findings = await run({ target, workdir, agent });

    assert.ok(findings.blockCount >= 1);
    assert.equal(findings.triage.source, 'omega-agent');
    assert.equal(findings.triage.pick, 0);
    assert.deepEqual(findings.triage.risks, ['rounding']);
    assert.equal(calls.length, 1);
    assert.match(calls[0].prompt, /deterministic scanner produced these duplicate blocks/);
    assert.ok(fs.existsSync(path.join(workdir, 'findings.json')));
    assert.ok(fs.existsSync(path.join(workdir, 'scout-agent.txt')));
});

test('scout falls back to its own pick when the agent answer is unusable', async () => {
    const { target, workdir } = setup();
    const agent = async () => ({ ok: true, stdout: 'I think the second one is best.' });
    const findings = await run({ target, workdir, agent });

    assert.match(findings.triage.source, /deterministic-default/);
    assert.equal(findings.triage.pick, 0);
    assert.match(findings.triage.agentReply, /second one/);
});

test('scout does not call the agent when there is nothing to fix', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-scout-empty-'));
    const target = path.join(root, 'clean');
    fs.mkdirSync(path.join(target, 'src'), { recursive: true });
    fs.writeFileSync(path.join(target, 'src', 'only.js'), 'export const one = () => 1;\n', 'utf8');
    const workdir = path.join(root, 'work');
    let called = false;
    const agent = async () => { called = true; return { ok: true, stdout: '{}' }; };

    const findings = await run({ target, workdir, agent });
    assert.equal(findings.blockCount, 0);
    assert.equal(called, false);
});
