import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../fixer.mjs';

function workdir(findings) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-fixer-'));
    if (findings !== undefined) {
        fs.writeFileSync(path.join(dir, 'findings.json'), JSON.stringify(findings), 'utf8');
    }
    return dir;
}

test('fixer hands the narrow task to the tirion worker and records the result', async () => {
    const dir = workdir({ blockCount: 1, blocks: [{ lineCount: 10, occurrences: [{ path: 'src/pricing.js', startLine: 10 }], text: 'x' }] });
    const seen = [];
    const worker = async (args) => {
        seen.push(args);
        return { ok: true, workerStatus: 'succeeded', sessionId: 'subagent_session_test', status: 0 };
    };

    const result = await run({ target: 'fixture', workdir: dir, worker });

    assert.equal(result.ok, true);
    assert.equal(seen.length, 1);
    assert.match(seen[0].task, /fixture\/src\/tiers\.js/);
    assert.match(seen[0].task, /Do not run any git command/);
    assert.equal(seen[0].timeoutMs, 120000);
    const recorded = JSON.parse(fs.readFileSync(path.join(dir, 'fixer-result.json'), 'utf8'));
    assert.equal(recorded.workerStatus, 'succeeded');
    assert.match(fs.readFileSync(path.join(dir, 'night-shift.log'), 'utf8'), /fixer .*status=succeeded/);
});

test('fixer throws when the worker fails, so the pass cannot look green', async () => {
    const dir = workdir({ blockCount: 0, blocks: [] });
    const worker = async () => ({ ok: false, workerStatus: 'failed', status: 1, error: 'worker exploded' });

    await assert.rejects(() => run({ target: 'fixture', workdir: dir, worker }), /tirion worker failed/);
    const recorded = JSON.parse(fs.readFileSync(path.join(dir, 'fixer-result.json'), 'utf8'));
    assert.equal(recorded.ok, false);
});

test('fixer still runs when the pass has no findings file yet', async () => {
    const dir = workdir(undefined);
    let task = null;
    const worker = async (args) => { task = args.task; return { ok: true, workerStatus: 'succeeded', status: 0 }; };

    await run({ target: 'fixture', workdir: dir, worker });
    assert.match(task, /Findings:/);
});
