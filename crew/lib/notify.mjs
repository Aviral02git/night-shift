// A compact message for a chat channel, posted to a webhook the operator already
// has. The payload shape is the only thing that differs between Slack and Discord;
// the text is the same summary the digest carries, including anything that failed.

import { testLine, gateLineOf, linksOf } from './digest.mjs';

export const SLACK_TEXT_LIMIT = 3900;
export const DISCORD_TEXT_LIMIT = 1900;

function list(values) {
    return Array.isArray(values) ? values.filter(Boolean) : [];
}

export function webhookTargets(env = process.env) {
    const targets = [];
    if (env.CREW_SLACK_WEBHOOK_URL) targets.push({ name: 'slack', url: String(env.CREW_SLACK_WEBHOOK_URL).trim() });
    if (env.CREW_DISCORD_WEBHOOK_URL) targets.push({ name: 'discord', url: String(env.CREW_DISCORD_WEBHOOK_URL).trim() });
    return targets;
}

export function channelOf(url) {
    return /discord(app)?\.com/i.test(String(url || '')) ? 'discord' : 'slack';
}

export function truncate(text, limit) {
    const value = String(text || '');
    if (value.length <= limit) return value;
    const note = `\n... message cut at ${limit} characters`;
    return `${value.slice(0, Math.max(0, limit - note.length))}${note}`;
}

export function notificationBody(facts) {
    const change = list(facts.change && facts.change.created).map(file => `${file.path} (created)`)
        .concat(list(facts.change && facts.change.modified).map(file => file.path));
    const failed = list(facts.trouble);
    const links = linksOf(facts);
    const who = facts.pass ? `pass ${String(facts.pass).replace('pass-', '')}` : 'a pass';
    const lines = [
        `*Night Shift ${who}*${facts.run ? ` (${facts.run})` : ''}`,
        facts.summary || '',
        '',
        `Tests: ${testLine(facts.tests)}`,
        gateLineOf(facts.gate),
        change.length ? `Changed: ${change.join(', ')}` : 'Changed: no file changed in this pass',
        failed.length ? `Failed or skipped: ${failed.join(' | ')}` : 'Failed or skipped: nothing',
        `Report: ${links.report}`
    ];
    return lines.filter((line, index) => !(line === '' && index === 1)).join('\n');
}

// Slack reads "text"; Discord reads "content". Sending the wrong key is a silent
// no-op on some hosts, so the shape follows the URL rather than a guess.
export function buildPayload(url, body) {
    const channel = channelOf(url);
    const limit = channel === 'discord' ? DISCORD_TEXT_LIMIT : SLACK_TEXT_LIMIT;
    const text = truncate(body, limit);
    return channel === 'discord' ? { content: text } : { text };
}

export async function postWebhook({ url, body, fetchImpl = globalThis.fetch, timeoutMs = 15000 }) {
    const payload = buildPayload(url, body);
    try {
        const response = await fetchImpl(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(timeoutMs)
        });
        const detail = await response.text().catch(() => '');
        if (!response.ok) {
            return { status: 'failed', httpStatus: response.status, error: `the webhook answered ${response.status} ${detail.slice(0, 200)}`.trim() };
        }
        return { status: 'posted', httpStatus: response.status };
    } catch (err) {
        return { status: 'failed', error: err.message };
    }
}

// Every target is tried even when one fails, and each result names its own host, so
// a broken webhook is visible instead of quietly missing.
export async function postNotifications({ targets, body, fetchImpl = globalThis.fetch }) {
    const results = [];
    for (const target of targets) {
        const outcome = await postWebhook({ url: target.url, body, fetchImpl });
        results.push({ name: target.name, host: safeHost(target.url), ...outcome });
    }
    return results;
}

function safeHost(url) {
    try {
        return new URL(url).host;
    } catch {
        return 'unparseable webhook url';
    }
}
