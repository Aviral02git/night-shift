import test from 'node:test';
import assert from 'node:assert/strict';
import { webhookTargets, channelOf, buildPayload, postWebhook, postNotifications, notificationBody, truncate, SLACK_TEXT_LIMIT, DISCORD_TEXT_LIMIT } from '../lib/notify.mjs';

const FACTS = {
    run: 'run-2026-12-22T07-27-45-293-l9yg',
    pass: 'pass-001',
    summary: 'Found one duplicated block of 10 lines at src/invoice.js:8 and src/pricing.js:10.',
    change: {
        available: true,
        created: [{ path: 'src/tiers.js', lines: 13 }],
        modified: [{ path: 'src/invoice.js', added: 2, removed: 10 }],
        deleted: []
    },
    tests: { tests: 6, pass: 6, fail: 0 },
    gate: { status: 'OK', projectKey: 'Aviral02git_night-shift', branch: 'main', conditions: [], failedConditions: [] },
    trouble: [],
    links: {}
};

test('a webhook target is read from the environment, and absent settings mean no target', () => {
    assert.deepEqual(webhookTargets({}), []);
    const targets = webhookTargets({
        CREW_SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T/B/X',
        CREW_DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/abc'
    });
    assert.deepEqual(targets.map(target => target.name), ['slack', 'discord']);
});

test('the payload key follows the host, because the wrong key is a silent no-op', () => {
    assert.equal(channelOf('https://discord.com/api/webhooks/1/abc'), 'discord');
    assert.equal(channelOf('https://hooks.slack.com/services/T/B/X'), 'slack');
    assert.deepEqual(buildPayload('https://hooks.slack.com/services/T/B/X', 'hi'), { text: 'hi' });
    assert.deepEqual(buildPayload('https://discord.com/api/webhooks/1/abc', 'hi'), { content: 'hi' });
});

test('a message longer than the host allows is cut with a note, not silently dropped', () => {
    const long = 'x'.repeat(DISCORD_TEXT_LIMIT + 500);
    const payload = buildPayload('https://discord.com/api/webhooks/1/abc', long);
    assert.ok(payload.content.length <= DISCORD_TEXT_LIMIT);
    assert.match(payload.content, /message cut at 1900 characters/);
    assert.ok(truncate('short', SLACK_TEXT_LIMIT) === 'short');
});

test('the message states what changed, the tests, the gate and what failed', () => {
    const body = notificationBody(FACTS);
    assert.match(body, /Night Shift pass 001/);
    assert.match(body, /Tests: 6 tests, 6 pass, 0 fail/);
    assert.match(body, /Quality gate: OK on Aviral02git_night-shift/);
    assert.match(body, /Changed: src\/tiers\.js \(created\), src\/invoice\.js/);
    assert.match(body, /Failed or skipped: nothing/);
    assert.match(body, /Report: https:\/\/github\.com\/Aviral02git\/night-shift/);
});

test('a failed pass is named in the chat message too', () => {
    const body = notificationBody({ ...FACTS, trouble: ['checker tests failed (orchestrator exit 1)'], tests: { tests: 6, pass: 5, fail: 1 } });
    assert.match(body, /Tests: 6 tests, 5 pass, 1 fail/);
    assert.match(body, /Failed or skipped: checker tests failed/);
    assert.doesNotMatch(body, /Failed or skipped: nothing/);
});

test('a posted webhook reports the status the host answered', async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
        calls.push({ url, body: JSON.parse(options.body) });
        return { ok: true, status: 200, text: async () => 'ok' };
    };
    const result = await postWebhook({ url: 'https://hooks.slack.com/services/T/B/X', body: 'hello', fetchImpl });
    assert.equal(result.status, 'posted');
    assert.equal(result.httpStatus, 200);
    assert.equal(calls[0].body.text, 'hello');
});

test('a webhook that answers with an error is a failure with the host’s own words', async () => {
    const fetchImpl = async () => ({ ok: false, status: 404, text: async () => 'no_service' });
    const result = await postWebhook({ url: 'https://discord.com/api/webhooks/1/abc', body: 'hello', fetchImpl });
    assert.equal(result.status, 'failed');
    assert.match(result.error, /404/);
    assert.match(result.error, /no_service/);
});

test('a webhook that cannot be reached is a failure, not an exception', async () => {
    const fetchImpl = async () => {
        throw new Error('getaddrinfo ENOTFOUND hooks.invalid');
    };
    const result = await postWebhook({ url: 'https://hooks.invalid/services/x', body: 'hello', fetchImpl });
    assert.equal(result.status, 'failed');
    assert.match(result.error, /ENOTFOUND/);
});

test('a webhook url that cannot be parsed is still reported by name', async () => {
    const results = await postNotifications({
        targets: [{ name: 'slack', url: 'not a url' }],
        body: 'night',
        fetchImpl: async () => ({ ok: true, status: 200, text: async () => 'ok' })
    });
    assert.equal(results[0].host, 'unparseable webhook url');
});

test('every target is tried even when the first one fails', async () => {
    const seen = [];
    const fetchImpl = async (url) => {
        seen.push(url);
        if (url.includes('slack')) throw new Error('slack is down');
        return { ok: true, status: 204, text: async () => '' };
    };
    const results = await postNotifications({
        targets: [
            { name: 'slack', url: 'https://hooks.slack.com/services/T/B/X' },
            { name: 'discord', url: 'https://discord.com/api/webhooks/1/abc' }
        ],
        body: 'night',
        fetchImpl
    });
    assert.equal(seen.length, 2);
    assert.deepEqual(results.map(result => result.status), ['failed', 'posted']);
    assert.equal(results[1].name, 'discord');
    assert.equal(results[0].host, 'hooks.slack.com');
});
