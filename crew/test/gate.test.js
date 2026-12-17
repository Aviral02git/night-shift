import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readGate, gateLine } from '../lib/gate.mjs';

function dirWith(content) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-gate-'));
    if (content !== undefined) {
        fs.writeFileSync(path.join(dir, 'sonar-gate.json'), content, 'utf8');
    }
    return dir;
}

test('readGate reports not recorded when the pass has no scanner result', () => {
    const gate = readGate(dirWith(undefined));
    assert.equal(gate.status, 'not recorded');
    assert.match(gateLine(gate), /not recorded/);
});

test('readGate reads a passing gate', () => {
    const dir = dirWith(JSON.stringify({ projectStatus: { status: 'OK', conditions: [] } }));
    const gate = readGate(dir);
    assert.equal(gate.status, 'OK');
    assert.deepEqual(gate.failedConditions, []);
    assert.match(gateLine(gate), /^SonarQube quality gate: OK$/);
});

test('readGate names the conditions that failed', () => {
    const dir = dirWith(JSON.stringify({
        projectStatus: {
            status: 'FAILED',
            analysedAt: '2026-12-17T09:30:33+0000',
            conditions: [
                { metricKey: 'new_coverage', status: 'ERROR', actualValue: '41.2', comparator: 'LT', errorThreshold: '80' },
                { metricKey: 'new_bugs', status: 'OK', actualValue: '0' }
            ]
        }
    }));
    const gate = readGate(dir);
    assert.equal(gate.status, 'FAILED');
    assert.equal(gate.failedConditions.length, 1);
    assert.match(gate.failedConditions[0], /new_coverage: 41\.2/);
    assert.match(gateLine(gate), /FAILED failing: new_coverage/);
});

test('readGate reports an unreadable result instead of throwing', () => {
    const gate = readGate(dirWith('{oops'));
    assert.equal(gate.status, 'unreadable');
    assert.match(gateLine(gate), /unreadable/);
});
