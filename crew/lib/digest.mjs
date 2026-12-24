// The morning report as something a person can read away from the repository: a
// short plain-text body and the same body as HTML, either of which can be mailed
// or saved. Every line is copied from the pass record; when a pass failed, the
// digest says so in the same words the report uses.

import { passPatch } from './diff.mjs';

export const DEFAULT_REPO_URL = 'https://github.com/Aviral02git/night-shift';
export const DEFAULT_SONAR_PROJECT_KEY = 'Aviral02git_night-shift';
export const SONAR_URL = 'https://sonarcloud.io/project/overview?id=';

// A gate result is a verdict for one project; the report names which one even when
// the run did not set SONAR_PROJECT_KEY, so the link and the line agree.
export function gateWithProject(gate) {
    if (!gate) return gate;
    return { ...gate, projectKey: gate.projectKey || DEFAULT_SONAR_PROJECT_KEY, branch: gate.branch || 'main' };
}

export function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function list(values) {
    return Array.isArray(values) ? values.filter(Boolean) : [];
}

export function changeLines(change) {
    if (!change || !change.available) return ['The changed files were not recorded for this pass.'];
    const lines = [];
    for (const file of list(change.created)) lines.push(`Created ${file.path} (${file.lines} lines)`);
    for (const file of list(change.modified)) lines.push(`Edited ${file.path} (-${file.removed} +${file.added})`);
    for (const file of list(change.deleted)) lines.push(`Deleted ${file.path}`);
    if (lines.length === 0) lines.push('No file changed in this pass.');
    return lines;
}

export function testLine(tests) {
    if (!tests || tests.tests === null || tests.tests === undefined) return 'No test output was recorded for this pass.';
    return `${tests.tests} tests, ${tests.pass} pass, ${tests.fail} fail`;
}

export function gateLineOf(gate) {
    if (!gate) return 'The quality gate was not recorded for this pass.';
    if (gate.status === 'not recorded' || gate.status === 'unreadable') {
        return `Quality gate: ${gate.status} (${gate.detail || 'no verdict in this pass'})`;
    }
    const failed = list(gate.failedConditions).length ? ` failing: ${gate.failedConditions.join('; ')}` : '';
    const where = gate.projectKey ? ` on ${gate.projectKey}, branch ${gate.branch || 'main'}` : '';
    return `Quality gate: ${gate.status}${failed}${where}`;
}

export function linksOf(facts) {
    const repo = (facts.links && facts.links.repo) || DEFAULT_REPO_URL;
    const projectKey = (facts.gate && facts.gate.projectKey) || DEFAULT_SONAR_PROJECT_KEY;
    return {
        repo,
        log: `${repo}/blob/main/runs/night-shift.log`,
        report: `${repo}/blob/main/runs/morning-report.md`,
        sonar: projectKey ? `${SONAR_URL}${encodeURIComponent(projectKey)}` : ''
    };
}

export function digestSubject(facts) {
    const change = facts.change || {};
    const created = list(change.created).length;
    const edited = list(change.modified).length;
    const files = created + edited;
    const gate = facts.gate && facts.gate.status ? facts.gate.status : 'not recorded';
    const tests = facts.tests && facts.tests.tests !== null ? `${facts.tests.pass || 0}/${facts.tests.tests} tests` : 'no test output';
    const who = facts.pass ? `pass ${String(facts.pass).replace('pass-', '')}` : 'a pass';
    return `Night Shift ${who}: ${files} file${files === 1 ? '' : 's'} changed, ${tests}, gate ${gate}`;
}

function troubleOf(facts) {
    const lines = list(facts.trouble);
    if (facts.quota) {
        const wait = facts.quota.retryAfterMs ? `waited ${Math.round(facts.quota.retryAfterMs / 60000)} minutes` : 'waited for the allowance';
        lines.unshift(`The provider hit a quota limit during ${facts.quota.source || 'a step'} and the run ${wait}.`);
    }
    if (lines.length === 0) return ['Nothing failed, timed out or was skipped in this pass.'];
    return lines;
}

export function buildDigest(facts) {
    const change = changeLines(facts.change);
    const trouble = troubleOf(facts);
    const checks = list(facts.checks);
    const links = linksOf(facts);
    const patch = passPatch(facts.change || {}, { maxLines: 160 });
    const started = facts.startedAt || 'start not recorded';
    const duration = facts.durationSeconds === null || facts.durationSeconds === undefined
        ? ''
        : `, ${facts.durationSeconds} s`;

    const textLines = [
        `Night Shift${facts.pass ? ` - pass ${String(facts.pass).replace('pass-', '')}` : ''}${facts.run ? ` of ${facts.run}` : ''}`,
        `Started ${started}${duration}`,
        '',
        facts.summary || '',
        '',
        'What changed',
        ...change.map(line => `- ${line}`),
        '',
        `Tests: ${testLine(facts.tests)}`,
        gateLineOf(gateWithProject(facts.gate)),
        '',
        'What failed or was skipped',
        ...trouble.map(line => `- ${line}`),
        '',
        'What a human should check',
        ...(checks.length ? checks.map(line => `- ${line}`) : ['- Nothing was flagged for a human in this pass.']),
        '',
        'Links',
        `- Run log: ${links.log}`,
        `- Morning report: ${links.report}`,
        ...(links.sonar ? [`- SonarQube: ${links.sonar}`] : []),
        '',
        patch.text
            ? `Diff (the crew does not commit; this is the pass's working tree)\n\n${patch.text}`
            : 'Diff: no file changed in this pass.'
    ];

    const html = renderDigestHtml({ facts, change, trouble, checks, links, patch, started, duration });
    return { subject: digestSubject(facts), text: textLines.join('\n'), html };
}

function badge(status) {
    const value = String(status || 'unknown');
    const colour = /^(ok|pass|passed|done|succeeded)$/i.test(value)
        ? '#1a7f37'
        : /not recorded|unknown|skipped/i.test(value)
            ? '#8a6d00'
            : '#b42318';
    return `<span style="display:inline-block;padding:1px 8px;border-radius:10px;background:${colour};color:#ffffff;font-size:12px;font-weight:600;letter-spacing:0.02em;">${escapeHtml(value)}</span>`;
}

function htmlList(items) {
    return `<ul style="margin:6px 0 0 0;padding-left:18px;">${items.map(item => `<li style="margin:2px 0;">${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function renderDigestHtml({ facts, change, trouble, checks, links, patch, started, duration }) {
    const gate = gateWithProject(facts.gate);
    const gateWhere = gate && gate.projectKey ? `, ${gate.projectKey}, branch ${gate.branch}` : '';
    const row = (label, value) => `<tr><td style="padding:4px 12px 4px 0;color:#57606a;vertical-align:top;white-space:nowrap;">${escapeHtml(label)}</td><td style="padding:4px 0;color:#1f2328;">${value}</td></tr>`;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(digestSubject(facts))}</title>
</head>
<body style="margin:0;padding:24px;background:#f6f8fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1f2328;">
<div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #d0d7de;border-radius:8px;padding:24px;">
  <p style="margin:0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#57606a;">Night Shift</p>
  <h1 style="margin:4px 0 2px 0;font-size:20px;">Morning report${facts.pass ? ` - pass ${escapeHtml(String(facts.pass).replace('pass-', ''))}` : ''}</h1>
  <p style="margin:0 0 16px 0;color:#57606a;font-size:13px;">${escapeHtml(started)}${escapeHtml(duration)}${facts.run ? ` · ${escapeHtml(facts.run)}` : ''}</p>

  <p style="margin:0 0 18px 0;font-size:15px;line-height:1.5;">${escapeHtml(facts.summary || '')}</p>

  <table style="border-collapse:collapse;font-size:14px;margin:0 0 18px 0;">
    ${row('Tests', escapeHtml(testLine(facts.tests)))}
    ${row('Quality gate', `${badge(facts.gate && facts.gate.status ? facts.gate.status : 'not recorded')}<span style="color:#57606a;font-size:13px;">${escapeHtml(gateWhere)}</span>`)}
  </table>

  <h2 style="font-size:14px;margin:18px 0 0 0;color:#1f2328;">What changed</h2>
  ${htmlList(change)}

  <h2 style="font-size:14px;margin:18px 0 0 0;color:#1f2328;">What failed or was skipped</h2>
  ${htmlList(trouble)}

  <h2 style="font-size:14px;margin:18px 0 0 0;color:#1f2328;">What a human should check</h2>
  ${htmlList(checks.length ? checks : ['Nothing was flagged for a human in this pass.'])}

  <h2 style="font-size:14px;margin:18px 0 0 0;color:#1f2328;">Links</h2>
  <p style="margin:6px 0 0 0;font-size:14px;line-height:1.7;">
    <a href="${escapeHtml(links.log)}" style="color:#0969da;">Run log</a> ·
    <a href="${escapeHtml(links.report)}" style="color:#0969da;">Morning report</a>${links.sonar ? ` · <a href="${escapeHtml(links.sonar)}" style="color:#0969da;">SonarQube</a>` : ''}
  </p>

  <h2 style="font-size:14px;margin:18px 0 0 0;color:#1f2328;">Diff</h2>
  <p style="margin:6px 0 0 0;font-size:13px;color:#57606a;">The crew does not commit. This is the change in the pass's working tree.</p>
  <pre style="margin:8px 0 0 0;padding:12px;background:#f6f8fa;border:1px solid #d0d7de;border-radius:6px;overflow-x:auto;font-size:12px;line-height:1.45;white-space:pre-wrap;word-break:break-word;">${escapeHtml(patch.text || 'No file changed in this pass.')}</pre>

  <p style="margin:20px 0 0 0;font-size:12px;color:#57606a;">Written from this pass's own recorded files. Nothing was merged.</p>
</div>
</body>
</html>
`;
}

// The night's own digest: one message for the whole run, so a six-hour night does
// not mail a hundred of them. Same honesty rule: the totals count the passes that
// failed and the passes that timed out.
export function buildNightDigest(night) {
    const rows = list(night.rows);
    const failed = rows.filter(row => row.status !== 'done');
    const change = rows.map(row => `${row.id}: ${row.changed.length ? row.changed.join('; ') : 'no file changed'}`);
    const trouble = failed.length
        ? failed.map(row => `${row.id} ${row.status}${row.reason ? `: ${row.reason}` : ''}`)
        : ['Nothing failed, timed out or was skipped in this night.'];
    const links = linksOf(night);
    const text = [
        `Night Shift night run ${night.run || ''}`.trim(),
        `${rows.length} passes attempted, ${rows.length - failed.length} completed, ${failed.length} failed or timed out`,
        '',
        'Passes',
        ...change.map(line => `- ${line}`),
        '',
        'What failed or was skipped',
        ...trouble.map(line => `- ${line}`),
        '',
        'Links',
        `- Run log: ${links.log}`,
        ...(links.sonar ? [`- SonarQube: ${links.sonar}`] : [])
    ].join('\n');

    const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(`Night Shift night run ${night.run || ''}`)}</title></head>
<body style="margin:0;padding:24px;background:#f6f8fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1f2328;">
<div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #d0d7de;border-radius:8px;padding:24px;">
  <p style="margin:0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#57606a;">Night Shift</p>
  <h1 style="margin:4px 0 2px 0;font-size:20px;">Night run${night.run ? ` ${escapeHtml(night.run)}` : ''}</h1>
  <p style="margin:0 0 16px 0;color:#57606a;font-size:13px;">${rows.length} passes attempted, ${rows.length - failed.length} completed, ${failed.length} failed or timed out</p>
  <h2 style="font-size:14px;margin:18px 0 0 0;">What failed or was skipped</h2>
  ${htmlList(trouble)}
  <h2 style="font-size:14px;margin:18px 0 0 0;">Passes</h2>
  ${htmlList(change)}
  <p style="margin:20px 0 0 0;font-size:14px;"><a href="${escapeHtml(links.log)}" style="color:#0969da;">Run log</a>${links.sonar ? ` · <a href="${escapeHtml(links.sonar)}" style="color:#0969da;">SonarQube</a>` : ''}</p>
</div>
</body>
</html>
`;
    return {
        subject: `Night Shift night run: ${rows.length - failed.length}/${rows.length} passes completed`,
        text,
        html
    };
}
