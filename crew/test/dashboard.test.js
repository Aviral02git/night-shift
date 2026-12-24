import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDashboard, collectPassRow, collectRunRows, passDirectories } from '../lib/dashboard.mjs';

// A pass directory laid out the way crew/main.js leaves one.
function passDir({ name = 'pass-001', completed = ['scout', 'fixer', 'checker', 'reporter'], tests = '# tests 6\n# pass 6\n# fail 0\n', gate = { status: 'OK', conditions: [], failedConditions: [] }, log, report = true, facts = null } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-dash-'));
    const workdir = path.join(root, 'run-test', name);
    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'state.json'), JSON.stringify({ completed }), 'utf8');
    fs.writeFileSync(path.join(workdir, 'tests.txt'), tests, 'utf8');
    if (gate) fs.writeFileSync(path.join(workdir, 'gate-result.json'), JSON.stringify(gate), 'utf8');
    fs.writeFileSync(path.join(workdir, 'night-shift.log'), (log || [
        '2026-12-22T00:01:00.000Z scout 1 duplicate blocks, triage=omega-agent, pick=0',
        '2026-12-22T00:01:01.000Z fixer omega subagent tirion status=succeeded',
        '2026-12-22T00:01:30.000Z checker orchestrator-exit=0 agent=pass agreement=match',
        '2026-12-22T00:01:31.000Z reporter report written by omega agent'
    ]).join('\n') + '\n', 'utf8');
    if (report) fs.writeFileSync(path.join(workdir, 'morning-report.md'), '# Morning Report\n', 'utf8');
    if (facts) fs.writeFileSync(path.join(workdir, 'report-facts.json'), JSON.stringify(facts), 'utf8');
    return { root, workdir };
}

test('a finished pass reads as done, with its steps, tests and gate', () => {
    const { workdir } = passDir();
    const row = collectPassRow(workdir);

    assert.equal(row.id, 'pass-001');
    assert.equal(row.status, 'done');
    assert.deepEqual(row.steps, { scout: 'done', fixer: 'done', checker: 'done', reporter: 'done' });
    assert.deepEqual(row.tests, { tests: 6, pass: 6, fail: 0 });
    assert.equal(row.gate.status, 'OK');
    assert.equal(row.durationSeconds, 31);
});

test('a pass that never reached the reporter is not shown as done', () => {
    const { workdir } = passDir({
        completed: ['scout', 'fixer'],
        report: false,
        log: [
            '2026-12-22T00:01:00.000Z scout 1 duplicate blocks',
            '2026-12-22T00:01:40.000Z fixer tirion worker failed: exit 1'
        ]
    });
    const row = collectPassRow(workdir);

    assert.equal(row.status, 'failed');
    assert.match(row.reason, /tirion worker failed/);
    assert.equal(row.steps.reporter, 'not reached');
});

test('a pass whose reporter ran but whose checkpoint missed it is flagged, not failed', () => {
    const { workdir } = passDir({ completed: ['scout', 'fixer', 'checker'] });
    const row = collectPassRow(workdir);
    assert.equal(row.status, 'done with a warning');
    assert.equal(row.steps.reporter, 'not reached');
});

test('a worker that moved HEAD is called out on the row', () => {
    const { workdir } = passDir();
    fs.writeFileSync(path.join(workdir, 'fixer-result.json'), JSON.stringify({ headBefore: 'a243051', headAfter: 'b4758e1' }), 'utf8');
    const row = collectPassRow(workdir);
    assert.ok(row.changed.includes('the worker moved HEAD (see the log)'));
});

test('a pass that finished with a failure in its log is marked, not hidden', () => {
    const { workdir } = passDir({
        log: [
            '2026-12-24T06:40:12.104Z scout 1 duplicate blocks',
            '2026-12-24T06:41:02.447Z checker orchestrator-exit=0 agent=pass agreement=MISMATCH',
            '2026-12-24T06:41:30.004Z reporter report written by omega agent'
        ]
    });
    const row = collectPassRow(workdir);
    assert.equal(row.status, 'done with a warning');
    assert.match(row.reason, /MISMATCH/);
});

test('the change list comes from the facts the reporter recorded', () => {
    const { workdir } = passDir({
        facts: { change: { available: true, created: [{ path: 'src/tiers.js', lines: 13 }], modified: [{ path: 'src/pricing.js', added: 2, removed: 10 }], deleted: [] } }
    });
    const row = collectPassRow(workdir);
    assert.deepEqual(row.changed, ['Created src/tiers.js (13 lines)', 'Edited src/pricing.js (-10 +2)']);
});

test('a red test suite blocks the pass in the dashboard', () => {
    const { workdir } = passDir({ tests: '# tests 6\n# pass 5\n# fail 1\n' });
    const row = collectPassRow(workdir);
    assert.equal(row.status, 'blocked');
    assert.match(row.reason, /test suite failed \(1 failing\)/);
});

test('a red quality gate blocks the pass and names the failing condition', () => {
    const { workdir } = passDir({
        gate: { status: 'ERROR', conditions: [], failedConditions: ['new_coverage: 61.0 (needs 80)'] }
    });
    const row = collectPassRow(workdir);
    assert.equal(row.status, 'blocked');
    assert.match(row.reason, /new_coverage/);
});

test('the dashboard is one self-contained page with a row per pass', () => {
    const rows = [
        { ...collectPassRow(passDir().workdir, { id: 'pass-001' }), changed: ['Created src/tiers.js (13 lines)'] },
        { ...collectPassRow(passDir({ name: 'pass-002', completed: ['scout'], log: ['2026-12-22T00:02:00.000Z fixer failed exit=1'] }).workdir, { id: 'pass-002' }), changed: [] }
    ];
    const html = buildDashboard({ title: 'Night Shift - run-test', subtitle: '2 passes', rows, generatedAt: '2026-12-24T08:00:00.000Z' });

    assert.match(html, /^<!doctype html>/);
    assert.match(html, /<title>Night Shift - run-test<\/title>/);
    assert.match(html, /pass-001/);
    assert.match(html, /pass-002/);
    assert.match(html, /Created src\/tiers\.js \(13 lines\)/);
    assert.match(html, /6 tests, 6 pass, 0 fail/);
    // Totals: two passes, one completed, one not.
    assert.match(html, /Completed<\/p>\s*<p[^>]*>1<\/p>/);
    assert.match(html, /Failed or blocked<\/p>\s*<p[^>]*>1<\/p>/);
    // No script, no remote stylesheet: it opens from disk with no server.
    assert.doesNotMatch(html, /<script|<link|url\(http/);
});

test('anything a pass recorded is escaped in the page', () => {
    const rows = [{ id: 'pass-001', status: 'failed', reason: '<img src=x onerror=alert(1)>', steps: {}, changed: [], tests: { tests: null }, gate: null }];
    const html = buildDashboard({ title: 'Night Shift', rows });
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('an empty run still produces a page that says so', () => {
    const html = buildDashboard({ title: 'Night Shift', rows: [] });
    assert.match(html, /No pass directories were found\./);
});

test('a run directory is read in pass order', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-run-'));
    for (const name of ['pass-002', 'pass-001']) {
        fs.mkdirSync(path.join(root, name), { recursive: true });
        fs.writeFileSync(path.join(root, name, 'state.json'), JSON.stringify({ completed: [] }), 'utf8');
    }
    fs.mkdirSync(path.join(root, 'notes'), { recursive: true });

    assert.deepEqual(passDirectories(root).map(dir => path.basename(dir)), ['pass-001', 'pass-002']);
    assert.deepEqual(collectRunRows(root).map(row => row.id), ['pass-001', 'pass-002']);
});
