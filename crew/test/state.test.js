import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadState, saveState, logLine, safeEnv, SAFE_PATH } from '../lib/state.mjs';

function tmp() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'crew-state-'));
}

test('loadState returns an empty record when nothing was saved', () => {
    const dir = tmp();
    assert.deepEqual(loadState(dir), { completed: [] });
});

test('saveState then loadState round-trips completed steps', () => {
    const dir = tmp();
    saveState(dir, { completed: ['scout', 'fixer'] });
    assert.deepEqual(loadState(dir).completed, ['scout', 'fixer']);
});

test('loadState ignores a corrupt state file instead of throwing', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'state.json'), '{not json', 'utf8');
    assert.deepEqual(loadState(dir), { completed: [] });
});

test('logLine appends one timestamped line per call', () => {
    const dir = tmp();
    logLine(dir, 'scout', 'first');
    logLine(dir, 'fixer', 'second');
    const lines = fs.readFileSync(path.join(dir, 'night-shift.log'), 'utf8').trim().split('\n');
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^\d{4}-\d{2}-\d{2}T[\d:.]+Z scout first$/);
    assert.match(lines[1], / fixer second$/);
});

test('safeEnv pins PATH to the fixed list and keeps other variables', () => {
    const env = safeEnv({ EXTRA: 'yes' });
    assert.equal(env.PATH, SAFE_PATH);
    assert.equal(env.EXTRA, 'yes');
    assert.equal(SAFE_PATH, '/usr/local/bin:/usr/bin:/bin');
});
