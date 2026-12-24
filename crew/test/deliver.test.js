import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deliverReport, deliveryLines, finishNight, repoUrl } from '../lib/deliver.mjs';

const LADDER = [
    'let discountRate = 0;',
    'if (customerTier === "gold") {',
    '  discountRate = 0.15;',
    '} else {',
    '  discountRate = 0;',
    '}'
].join('\n');

function facts(overrides = {}) {
    return {
        run: 'run-2026-12-22T07-27-45-293-l9yg',
        pass: 'pass-001',
        startedAt: '2026-12-22T07:28:02.469Z',
        durationSeconds: 38,
        summary: 'Found one duplicated block and moved it.',
        status: 'done',
        statusReason: null,
        steps: { scout: 'done', fixer: 'done', checker: 'done', reporter: 'done' },
        change: {
            available: true,
            created: [{ path: 'src/tiers.js', lines: 4, patch: '--- a/src/tiers.js\n+++ b/src/tiers.js\n@@ -0,0 +1,1 @@\n+export const x = 1;' }],
            modified: [{ path: 'src/pricing.js', added: 1, removed: 6, patch: '--- a/src/pricing.js\n+++ b/src/pricing.js\n@@ -1,6 +1,1 @@\n-let rate = 0;\n+import { x } from "./tiers.js";' }],
            deleted: []
        },
        tests: { tests: 6, pass: 6, fail: 0, lines: [] },
        gate: { status: 'OK', projectKey: 'Aviral02git_night-shift', branch: 'main', conditions: [], failedConditions: [] },
        checks: [],
        trouble: [],
        quota: null,
        links: {},
        ...overrides
    };
}

function workdir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'crew-deliver-'));
}

test('with no settings the three formats are still written into the pass directory', async () => {
    const dir = workdir();
    const results = await deliverReport({ facts: facts(), workdir: dir, env: {} });

    for (const name of ['digest.html', 'digest.txt', 'dashboard.html', 'delivery.json']) {
        assert.ok(fs.existsSync(path.join(dir, name)), `${name} was written`);
    }
    assert.equal(results.mail.status, 'not configured');
    assert.deepEqual(results.webhooks, []);
    const digest = fs.readFileSync(path.join(dir, 'digest.txt'), 'utf8');
    assert.match(digest, /Tests: 6 tests, 6 pass, 0 fail/);
    assert.match(fs.readFileSync(path.join(dir, 'dashboard.html'), 'utf8'), /pass-001/);
    const summary = deliveryLines(results).join(' ');
    assert.match(summary, /digest saved as digest\.html/);
    assert.match(summary, /needs CREW_SMTP_URL or SMTP_HOST/);
});

test('with mail settings the digest is handed to the mailer and the outcome is recorded', async () => {
    const dir = workdir();
    let sent = null;
    const mailer = async (config, message) => {
        sent = { config, message };
        return { sent: true, transcript: ['< 250 OK'] };
    };
    const env = {
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_USER: 'crew@example.com',
        SMTP_PASS: 'secret',
        CREW_DIGEST_TO: 'dev@example.com'
    };

    const results = await deliverReport({ facts: facts(), workdir: dir, env, mailer });

    assert.equal(results.mail.status, 'sent');
    assert.deepEqual(results.mail.to, ['dev@example.com']);
    assert.equal(sent.config.host, 'smtp.example.com');
    assert.match(sent.message.message, /^Subject: Night Shift pass 001: 2 files changed, 6\/6 tests, gate OK$/m);
    assert.match(sent.message.message, /Content-Type: text\/html; charset=utf-8/);
    assert.match(deliveryLines(results).join(' '), /digest mailed to dev@example\.com via smtp\.example\.com/);
});

test('a mail host that refuses the message is recorded as a failure', async () => {
    const dir = workdir();
    const mailer = async () => ({ sent: false, error: 'smtp login rejected: 535 bad credentials' });
    const env = { SMTP_HOST: 'smtp.example.com', CREW_DIGEST_TO: 'dev@example.com', CREW_DIGEST_FROM: 'crew@example.com' };

    const results = await deliverReport({ facts: facts(), workdir: dir, env, mailer });

    assert.equal(results.mail.status, 'failed');
    assert.match(deliveryLines(results).join(' '), /digest mail failed: smtp login rejected/);
});

test('a webhook is posted with the same honest content', async () => {
    const dir = workdir();
    let posted = null;
    const fetchImpl = async (url, options) => {
        posted = { url, payload: JSON.parse(options.body) };
        return { ok: true, status: 200, text: async () => 'ok' };
    };
    const env = { CREW_SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T/B/X' };

    const results = await deliverReport({ facts: facts({ trouble: ['checker tests failed (orchestrator exit 1)'] }), workdir: dir, env, fetchImpl });

    assert.equal(posted.url, 'https://hooks.slack.com/services/T/B/X');
    assert.match(posted.payload.text, /Failed or skipped: checker tests failed/);
    assert.equal(results.webhooks[0].status, 'posted');
    assert.match(deliveryLines(results).join(' '), /slack message posted to hooks\.slack\.com/);
});

test('a broken webhook is named in the delivery summary and does not stop the digest', async () => {
    const dir = workdir();
    const fetchImpl = async () => ({ ok: false, status: 404, text: async () => 'no_service' });
    const env = { CREW_DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/abc' };

    const results = await deliverReport({ facts: facts(), workdir: dir, env, fetchImpl });

    assert.equal(results.webhooks[0].status, 'failed');
    assert.match(deliveryLines(results).join(' '), /discord message failed at discord\.com: .*404/);
    assert.ok(fs.existsSync(path.join(dir, 'digest.html')));
});

test('sending can be turned off for a run, and the digest is still written', async () => {
    const dir = workdir();
    const env = { CREW_DIGEST_SEND: '0', SMTP_HOST: 'smtp.example.com', CREW_DIGEST_TO: 'dev@example.com' };
    const results = await deliverReport({ facts: facts(), workdir: dir, env, mailer: async () => ({ sent: true }) });

    assert.equal(results.mail.status, 'skipped');
    assert.match(deliveryLines(results).join(' '), /digest not mailed: sending is off for this run/);
    assert.ok(fs.existsSync(path.join(dir, 'digest.html')));
});

test('the repository link can be pointed at a fork', async () => {
    assert.equal(repoUrl({}), 'https://github.com/Aviral02git/night-shift');
    assert.equal(repoUrl({ CREW_REPO_URL: 'https://github.com/someone/night-shift/' }), 'https://github.com/someone/night-shift');
    const dir = workdir();
    const results = await deliverReport({ facts: facts(), workdir: dir, env: { CREW_REPO_URL: 'https://github.com/someone/night-shift' } });
    const digest = fs.readFileSync(path.join(dir, 'digest.txt'), 'utf8');
    assert.match(digest, /https:\/\/github\.com\/someone\/night-shift\/blob\/main\/runs\/night-shift\.log/);
    assert.equal(results.digest.html, path.join(dir, 'digest.html'));
});

test('a night sends its one summary to the webhook it was given', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-night-hook-'));
    const runDir = path.join(root, 'run-hook');
    fs.mkdirSync(path.join(runDir, 'pass-001'), { recursive: true });
    fs.writeFileSync(path.join(runDir, 'pass-001', 'state.json'), JSON.stringify({ completed: ['scout', 'fixer', 'checker', 'reporter'] }), 'utf8');
    let posted = null;
    const fetchImpl = async (url, options) => {
        posted = JSON.parse(options.body);
        return { ok: true, status: 200, text: async () => 'ok' };
    };

    const results = await finishNight({
        runDir,
        env: { CREW_DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/abc' },
        fetchImpl,
        log: () => {}
    });

    assert.equal(results.webhooks[0].status, 'posted');
    assert.match(posted.content, /1 passes attempted, 1 completed, 0 failed/);
});

test('a night ends with one dashboard and one digest for all its passes', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-night-report-'));
    const runDir = path.join(root, 'run-abc');
    for (const name of ['pass-001', 'pass-002']) {
        const dir = path.join(runDir, name);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ completed: ['scout', 'fixer', 'checker', 'reporter'] }), 'utf8');
        fs.writeFileSync(path.join(dir, 'tests.txt'), '# tests 6\n# pass 6\n# fail 0\n', 'utf8');
        fs.writeFileSync(path.join(dir, 'night-shift.log'), '2026-12-22T00:01:00.000Z scout found 1 block\n', 'utf8');
    }
    const lines = [];
    const results = await finishNight({ runDir, env: {}, log: line => lines.push(line) });

    assert.ok(fs.existsSync(path.join(runDir, 'dashboard.html')));
    assert.ok(fs.existsSync(path.join(runDir, 'digest.html')));
    assert.match(fs.readFileSync(path.join(runDir, 'dashboard.html'), 'utf8'), /pass-002/);
    assert.match(fs.readFileSync(path.join(runDir, 'digest.txt'), 'utf8'), /2 passes attempted, 2 completed, 0 failed/);
    assert.equal(results.mail.status, 'not configured');
    assert.ok(lines.some(line => /dashboard written for 2 passes/.test(line)));
});
