import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readGate, gateLine, fetchGate, resolveGate } from '../lib/gate.mjs';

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
    assert.match(gateLine(gate), /^SonarQube quality gate: OK \[recorded file\]$/);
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

test('fetchGate asks the API for the branch verdict and summarises it', async () => {
    const seen = [];
    const fetchImpl = async (url, options) => {
        seen.push({ url, options });
        return {
            ok: true,
            json: async () => ({ projectStatus: { status: 'OK', conditions: [{ metricKey: 'new_coverage', status: 'OK', actualValue: '91.0' }] } })
        };
    };
    const gate = await fetchGate({ projectKey: 'Aviral02git_night-shift', branch: 'main', token: 't', fetchImpl });

    assert.equal(gate.status, 'OK');
    assert.equal(gate.source, 'sonarqube-api');
    assert.match(seen[0].url, /project_status\?projectKey=Aviral02git_night-shift&branch=main/);
    assert.equal(seen[0].options.headers.Authorization, 'Bearer t');
});

test('fetchGate reads a public project without a token and reports a bad answer', async () => {
    const seen = [];
    const fetchImpl = async (url, options) => {
        seen.push({ url, options });
        return { ok: true, json: async () => ({ projectStatus: { status: 'OK', conditions: [] } }) };
    };
    const gate = await fetchGate({ projectKey: 'public-project', fetchImpl });
    assert.equal(gate.status, 'OK');
    assert.deepEqual(seen[0].options.headers, {});

    await assert.rejects(() => fetchGate({ fetchImpl }), /needs a projectKey/);
    const failing = async () => ({ ok: false, status: 401 });
    await assert.rejects(() => fetchGate({ projectKey: 'p', token: 't', fetchImpl: failing }), /answered 401/);
});

test('resolveGate prefers the live verdict and falls back to the recorded one', async () => {
    const dir = dirWith(JSON.stringify({ projectStatus: { status: 'FAILED', conditions: [] } }));
    const live = await resolveGate({ workdir: dir, projectKey: 'p', token: 't', fetchImpl: async () => ({ ok: true, json: async () => ({ projectStatus: { status: 'OK', conditions: [] } }) }) });
    assert.equal(live.status, 'OK');
    assert.equal(live.source, 'sonarqube-api');

    const recorded = await resolveGate({ workdir: dir });
    assert.equal(recorded.status, 'FAILED');
    assert.equal(recorded.source, 'recorded file');

    const fallback = await resolveGate({ workdir: dir, projectKey: 'p', token: 't', fetchImpl: async () => ({ ok: false, status: 500 }) });
    assert.equal(fallback.status, 'FAILED');
    assert.match(fallback.source, /live fetch failed/);
});

test('gateLine names where the verdict came from', () => {
    assert.equal(gateLine({ status: 'OK', failedConditions: [], source: 'sonarqube-api' }), 'SonarQube quality gate: OK [sonarqube-api]');
});
