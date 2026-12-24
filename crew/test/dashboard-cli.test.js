import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveRunDirectory, runDirectories, RUN_NAME } from '../dashboard.mjs';

const CLI = path.resolve('crew/dashboard.mjs');

function tempProject({ withRun = true } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-cli-'));
    const runDir = path.join(dir, 'runs', 'run-test');
    if (withRun) {
        const pass = path.join(runDir, 'pass-001');
        fs.mkdirSync(pass, { recursive: true });
        fs.writeFileSync(path.join(pass, 'state.json'), JSON.stringify({ completed: ['scout', 'fixer', 'checker', 'reporter'] }), 'utf8');
        fs.writeFileSync(path.join(pass, 'tests.txt'), '# tests 6\n# pass 6\n# fail 0\n', 'utf8');
        fs.writeFileSync(path.join(pass, 'night-shift.log'), '2026-12-24T06:40:12.104Z scout found 1 block\n', 'utf8');
    }
    return { dir, runDir };
}

test('a run directory is matched against the directories that exist', () => {
    const { dir, runDir } = tempProject();
    assert.deepEqual(runDirectories(path.join(dir, 'runs')), [runDir]);
    assert.equal(resolveRunDirectory(runDir, path.join(dir, 'runs')), runDir);
    assert.equal(resolveRunDirectory(path.join(dir, 'runs', 'run-missing'), path.join(dir, 'runs')), null);
});

test('a path that climbs out of runs is refused', () => {
    const { dir } = tempProject();
    const runsRoot = path.join(dir, 'runs');
    assert.equal(resolveRunDirectory(path.join(runsRoot, '..', 'elsewhere'), runsRoot), null);
    assert.equal(resolveRunDirectory('../../etc', runsRoot), null);
    assert.equal(resolveRunDirectory('', runsRoot), null);
    assert.equal(resolveRunDirectory(undefined, runsRoot), null);
});

test('a directory whose name is not a run name is not offered', () => {
    const { dir } = tempProject();
    fs.mkdirSync(path.join(dir, 'runs', 'notes'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'runs', 'run with spaces'), { recursive: true });
    assert.deepEqual(runDirectories(path.join(dir, 'runs')).map(entry => path.basename(entry)), ['run-test']);
    assert.ok(RUN_NAME.test('run-2026-12-24T07-10-02-114-ka2p'));
    assert.ok(!RUN_NAME.test('../run-x'));
});

test('the command writes the night pages for a run it found', () => {
    const { dir, runDir } = tempProject();
    const result = spawnSync(process.execPath, [CLI, runDir], { cwd: dir, encoding: 'utf8' });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /dashboard written for 1 passes/);
    assert.ok(fs.existsSync(path.join(runDir, 'dashboard.html')));
    assert.ok(fs.existsSync(path.join(runDir, 'digest.html')));
});

test('the command refuses a path outside runs and writes nothing', () => {
    const { dir } = tempProject();
    const outside = path.join(dir, 'elsewhere');
    fs.mkdirSync(outside, { recursive: true });

    const result = spawnSync(process.execPath, [CLI, outside], { cwd: dir, encoding: 'utf8' });

    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage: node crew\/dashboard\.mjs/);
    assert.deepEqual(fs.readdirSync(outside), []);
});

test('the command says what it knows when there is nothing to report on', () => {
    const { dir } = tempProject({ withRun: false });
    const result = spawnSync(process.execPath, [CLI, 'runs/run-test'], { cwd: dir, encoding: 'utf8' });

    assert.equal(result.status, 1);
    assert.match(result.stderr, /No run directories found under runs\//);
});
