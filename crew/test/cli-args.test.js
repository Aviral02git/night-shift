import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { safeRelativeDir, RUN_ID } from '../run-night.mjs';

const CLI = path.resolve('crew/run-night.mjs');

function run(args) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-night-args-'));
    const result = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', timeout: 20000 });
    return { result, dir };
}

test('a queue path may not climb out of the working directory', () => {
    assert.equal(safeRelativeDir('runs/queue'), 'runs/queue');
    assert.equal(safeRelativeDir('queue'), 'queue');
    assert.equal(safeRelativeDir('../elsewhere'), null);
    assert.equal(safeRelativeDir('runs/../../etc'), null);
    assert.equal(safeRelativeDir('/tmp/anywhere'), null);
    assert.equal(safeRelativeDir(''), null);
});

test('a run id is a plain name', () => {
    assert.ok(RUN_ID.test('run-2026-12-24T07-10-02-114-ka2p'));
    assert.ok(RUN_ID.test('run-a'));
    assert.ok(!RUN_ID.test('../../etc'));
    assert.ok(!RUN_ID.test('run-a/../../b'));
    assert.ok(!RUN_ID.test(''));
});

test('the night run refuses a queue path outside the project', () => {
    const { result } = run(['--hours', '0.001', '--queue', '../elsewhere']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--queue must be a relative path/);
});

test('the night run refuses a run id that is not a plain name', () => {
    const { result } = run(['--hours', '0.001', '--run-id', '../../etc']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--run-id must look like run-/);
});
