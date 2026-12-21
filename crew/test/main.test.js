import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runPipeline, parseArgs } from '../main.js';

function workdir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'crew-main-'));
}

function fakeSteps(calls, { blockCount = 1, failOn = null } = {}) {
    return async (name) => ({
        run: async ({ target, workdir: dir }) => {
            calls.push({ name, target, dir });
            if (name === failOn) throw new Error('step exploded');
            if (name === 'scout') return { blockCount };
            return {};
        }
    });
}

test('parseArgs reads target and workdir', () => {
    assert.deepEqual(parseArgs(['--target', 'fixture', '--workdir', 'runs/x']), { target: 'fixture', workdir: 'runs/x' });
    assert.deepEqual(parseArgs([]), { target: null, workdir: null });
});

test('runPipeline runs every step in order and checkpoints after each', async () => {
    const dir = workdir();
    const calls = [];
    const result = await runPipeline({ target: 'fixture', workdir: dir, loadStep: fakeSteps(calls) });

    assert.deepEqual(calls.map(c => c.name), ['scout', 'fixer', 'checker', 'reporter']);
    assert.deepEqual(result.completed, ['scout', 'fixer', 'checker', 'reporter']);
    assert.equal(result.stopped, null);
    const state = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    assert.deepEqual(state.completed, ['scout', 'fixer', 'checker', 'reporter']);
});

test('runPipeline skips steps already recorded in the checkpoint', async () => {
    const dir = workdir();
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ completed: ['scout'] }), 'utf8');
    const calls = [];
    const result = await runPipeline({ target: 'fixture', workdir: dir, loadStep: fakeSteps(calls) });

    assert.deepEqual(calls.map(c => c.name), ['fixer', 'checker', 'reporter']);
    assert.deepEqual(result.completed, ['scout', 'fixer', 'checker', 'reporter']);
    assert.match(fs.readFileSync(path.join(dir, 'night-shift.log'), 'utf8'), /scout skipped/);
});

test('runPipeline stops after the scout when there is nothing to fix', async () => {
    const dir = workdir();
    const calls = [];
    const result = await runPipeline({ target: 'fixture', workdir: dir, loadStep: fakeSteps(calls, { blockCount: 0 }) });

    assert.deepEqual(calls.map(c => c.name), ['scout']);
    assert.equal(result.stopped, 'no-work');
    assert.deepEqual(result.completed, ['scout']);
});

test('runPipeline lets a failing step stop the pass', async () => {
    const dir = workdir();
    const calls = [];
    await assert.rejects(
        () => runPipeline({ target: 'fixture', workdir: dir, loadStep: fakeSteps(calls, { failOn: 'fixer' }) }),
        /step exploded/
    );
    assert.deepEqual(calls.map(c => c.name), ['scout', 'fixer']);
    const state = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    assert.deepEqual(state.completed, ['scout']);
});

test('a checker failure still writes the morning report before the pass fails', async () => {
    const dir = workdir();
    const calls = [];
    const loadStep = async (name) => ({
        run: async ({ workdir: d }) => {
            calls.push(name);
            if (name === 'checker') throw new Error('sonarqube gate failed on main: new_coverage: 62.1');
            if (name === 'scout') return { blockCount: 1 };
            if (name === 'reporter') fs.writeFileSync(path.join(d, 'morning-report.md'), '# Morning Report\n');
            return {};
        }
    });
    await assert.rejects(
        () => runPipeline({ target: 'fixture', workdir: dir, loadStep }),
        /sonarqube gate failed on main/
    );
    assert.deepEqual(calls, ['scout', 'fixer', 'checker', 'reporter']);
    assert.ok(fs.existsSync(path.join(dir, 'morning-report.md')), 'report written despite the blocked pass');
    assert.match(fs.readFileSync(path.join(dir, 'night-shift.log'), 'utf8'), /checker blocked the pass/);
});
