// Delivery of a finished pass: the digest and the dashboard are always written into
// the pass directory, and are mailed or posted only when the operator has put
// settings in the environment. A delivery that fails is recorded and reported; it
// never turns a green pass red and never disappears from the report.

import fs from 'node:fs';
import path from 'node:path';
import { buildDigest, buildNightDigest, DEFAULT_REPO_URL } from './digest.mjs';
import { buildDashboard, collectRunRows, writeDashboard, rowFromFacts } from './dashboard.mjs';
import { smtpConfigFromEnv, buildMessage, sendMail } from './smtp.mjs';
import { webhookTargets, notificationBody, postNotifications } from './notify.mjs';

export function repoUrl(env = process.env) {
    return String(env.CREW_REPO_URL || DEFAULT_REPO_URL).replace(/\/$/, '');
}

export function sendDisabled(env) {
    return String(env.CREW_DIGEST_SEND === undefined ? '' : env.CREW_DIGEST_SEND) === '0';
}

async function mailDigest({ digest, env, mailer }) {
    if (sendDisabled(env)) return { status: 'skipped', reason: 'sending is off for this run (CREW_DIGEST_SEND=0)' };
    const config = smtpConfigFromEnv(env);
    if (!config.configured) return { status: 'not configured', missing: config.missing };
    const message = buildMessage({
        from: config.from,
        to: config.to,
        subject: digest.subject,
        text: digest.text,
        html: digest.html
    });
    const timeoutMs = Number(env.CREW_SMTP_TIMEOUT_MS || 20000);
    const result = await mailer(config, message, { timeoutMs });
    if (result && result.sent) {
        return { status: 'sent', to: config.to, host: config.host, messageId: message.messageId };
    }
    return { status: 'failed', host: config.host, error: (result && result.error) || 'the mail host did not accept the message' };
}

export async function deliverReport({ facts, workdir, env = process.env, fetchImpl = globalThis.fetch, mailer = sendMail }) {
    fs.mkdirSync(workdir, { recursive: true });
    const withRepo = { ...facts, links: { ...(facts.links || {}), repo: repoUrl(env) } };

    const digest = buildDigest(withRepo);
    const digestHtml = path.join(workdir, 'digest.html');
    const digestText = path.join(workdir, 'digest.txt');
    fs.writeFileSync(digestHtml, digest.html, 'utf8');
    fs.writeFileSync(digestText, digest.text, 'utf8');

    const dashboardPath = path.join(workdir, 'dashboard.html');
    writeDashboard(dashboardPath, buildDashboard({
        title: `Night Shift - pass ${String(withRepo.pass || '').replace('pass-', '') || 'record'}`,
        subtitle: [withRepo.run, withRepo.startedAt, withRepo.durationSeconds === null || withRepo.durationSeconds === undefined ? '' : `${withRepo.durationSeconds} s`]
            .filter(Boolean)
            .join(' · '),
        rows: [rowFromFacts(withRepo)],
        notes: ['One pass. A whole night has its own dashboard, written when the night run ends.']
    }));

    const results = {
        subject: digest.subject,
        digest: { html: digestHtml, text: digestText },
        dashboard: dashboardPath,
        mail: { status: 'not configured', missing: [] },
        webhooks: []
    };

    const targets = webhookTargets(env);
    if (targets.length) {
        results.webhooks = await postNotifications({ targets, body: notificationBody(withRepo), fetchImpl });
    }
    results.mail = await mailDigest({ digest, env, mailer });

    fs.writeFileSync(path.join(workdir, 'delivery.json'), JSON.stringify(results, null, 2), 'utf8');
    // The facts behind the report, so a later dashboard can say what this pass
    // changed without re-reading the target.
    fs.writeFileSync(path.join(workdir, 'report-facts.json'), JSON.stringify(withRepo, null, 2), 'utf8');
    return results;
}

// One summary for the whole night, written and sent once when the run ends. The
// per-pass digests stay on disk; a six-hour night should not mail a hundred times.
export async function finishNight({ runDir, env = process.env, fetchImpl = globalThis.fetch, mailer = sendMail, log = () => {} }) {
    const rows = collectRunRows(runDir);
    const run = path.basename(path.resolve(runDir));
    const dashboardPath = path.join(runDir, 'dashboard.html');
    writeDashboard(dashboardPath, buildDashboard({
        title: `Night Shift - ${run}`,
        subtitle: `${rows.length} passes`,
        rows
    }));

    const night = { run, rows, links: { repo: repoUrl(env) } };
    const digest = buildNightDigest(night);
    fs.writeFileSync(path.join(runDir, 'digest.html'), digest.html, 'utf8');
    fs.writeFileSync(path.join(runDir, 'digest.txt'), digest.text, 'utf8');

    const results = { dashboard: dashboardPath, digest: { html: path.join(runDir, 'digest.html') }, mail: { status: 'not configured' }, webhooks: [] };
    const targets = webhookTargets(env);
    if (targets.length) {
        results.webhooks = await postNotifications({ targets, body: digest.text, fetchImpl });
    }
    results.mail = await mailDigest({ digest, env, mailer });
    fs.writeFileSync(path.join(runDir, 'delivery.json'), JSON.stringify(results, null, 2), 'utf8');

    log(`dashboard written for ${rows.length} passes: ${dashboardPath}`);
    log(deliverySummary(results));
    return results;
}

// One line per delivery outcome, in the words the report uses.
export function deliveryLines(results) {
    const parts = [];
    if (results.mail.status === 'sent') parts.push(`digest mailed to ${results.mail.to.join(', ')} via ${results.mail.host}`);
    else if (results.mail.status === 'failed') parts.push(`digest mail failed: ${results.mail.error}`);
    else if (results.mail.status === 'skipped') parts.push(`digest not mailed: ${results.mail.reason}`);
    else parts.push(`digest saved as ${path.basename((results.digest && results.digest.html) || 'digest.html')} (no mail settings: needs ${(results.mail.missing || []).join(', ') || 'SMTP settings'})`);
    for (const webhook of results.webhooks) {
        if (webhook.status === 'posted') parts.push(`${webhook.name} message posted to ${webhook.host}`);
        else parts.push(`${webhook.name} message failed at ${webhook.host}: ${webhook.error}`);
    }
    return parts;
}

export function deliverySummary(results) {
    return deliveryLines(results).join('; ');
}
