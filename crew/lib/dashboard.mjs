// One static page for a pass, or for a whole night: what each pass did, what it
// fixed, and whether the tests and the quality gate held. Plain HTML with inline
// CSS and no script, so it opens from disk with no server and no network.

import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml, testLine, gateLineOf, changeLines, gateWithProject } from './digest.mjs';

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

function readText(file) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch {
        return '';
    }
}

function stamps(logText) {
    return logText
        .split('\n')
        .map(line => (line.match(/^(\d{4}-\d{2}-\d{2}T\S+)\s/) || [])[1])
        .filter(Boolean);
}

// Everything a row needs comes from the pass's own files, the same ones the morning
// report reads. A pass with no report is shown as unfinished rather than blank.
export function collectPassRow(workdir, { id = path.basename(workdir) } = {}) {
    const state = readJson(path.join(workdir, 'state.json')) || { completed: [] };
    const completed = Array.isArray(state.completed) ? state.completed : [];
    const tests = readText(path.join(workdir, 'tests.txt'));
    const counts = {
        tests: (tests.match(/^# tests (\d+)$/m) || [])[1] ?? null,
        pass: (tests.match(/^# pass (\d+)$/m) || [])[1] ?? null,
        fail: (tests.match(/^# fail (\d+)$/m) || [])[1] ?? null
    };
    const numbered = value => (value === null ? null : Number(value));
    const gate = readJson(path.join(workdir, 'gate-result.json'));
    // The reporter records the facts behind its report; when it ran, its change list
    // is the honest answer to "what changed" for this pass.
    const recorded = readJson(path.join(workdir, 'report-facts.json'));
    const fixer = readJson(path.join(workdir, 'fixer-result.json')) || {};
    const log = readText(path.join(workdir, 'night-shift.log'));
    const hasReport = fs.existsSync(path.join(workdir, 'morning-report.md'));
    const times = stamps(log);
    const startedAt = times[0] || null;
    const endedAt = times[times.length - 1] || null;
    const durationSeconds = startedAt && endedAt
        ? Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 100) / 10
        : null;

    const steps = {};
    for (const step of ['scout', 'fixer', 'checker', 'reporter']) {
        steps[step] = completed.includes(step) ? 'done' : 'not reached';
    }

    const changed = recorded && recorded.change ? changeLines(recorded.change) : [];
    if (fixer.headBefore && fixer.headAfter && fixer.headBefore !== fixer.headAfter) {
        changed.push('the worker moved HEAD (see the log)');
    }
    const created = readJson(path.join(workdir, 'findings.json'));
    if (created && created.blockCount === 0) changed.push('nothing to fix in this target');
    if (changed.length === 0) changed.push('no file change recorded for this pass');

    const failedLine = log.split('\n').find(line => /failed|blocked|MISMATCH|timeout/i.test(line));
    let status = 'done';
    let reason = null;
    if (gate && gate.status === 'ERROR') {
        status = 'blocked';
        reason = `quality gate failed${Array.isArray(gate.failedConditions) && gate.failedConditions.length ? `: ${gate.failedConditions.join('; ')}` : ''}`;
    } else if (counts.fail !== null && numbered(counts.fail) > 0) {
        status = 'blocked';
        reason = `the test suite failed (${counts.fail} failing)`;
    } else if (!completed.includes('reporter') && !hasReport) {
        status = 'failed';
        reason = failedLine ? failedLine.replace(/^\S+\s+/, '') : 'the pass did not reach the reporter';
    } else if (!completed.includes('reporter')) {
        status = 'done with a warning';
        reason = 'the report was written but the checkpoint does not record the reporter';
    } else if (failedLine) {
        status = 'done with a warning';
        reason = failedLine.replace(/^\S+\s+/, '');
    }

    return {
        id,
        startedAt,
        durationSeconds,
        status,
        reason,
        steps,
        changed,
        tests: { tests: numbered(counts.tests), pass: numbered(counts.pass), fail: numbered(counts.fail) },
        gate: gateWithProject(gate),
        hasReport
    };
}

// A pass described by the Reporter's own facts, for the one-pass dashboard.
export function rowFromFacts(facts) {
    return {
        id: facts.pass || 'pass',
        startedAt: facts.startedAt,
        durationSeconds: facts.durationSeconds,
        status: facts.status || 'done',
        reason: facts.statusReason || null,
        steps: facts.steps || {},
        changed: changeLines(facts.change),
        tests: facts.tests,
        gate: facts.gate
    };
}

function statusColour(status) {
    if (/^done$/i.test(status)) return { bar: '#1a7f37', tint: '#dafbe1' };
    if (/done with a warning|blocked/i.test(status)) return { bar: '#9a6700', tint: '#fff8c5' };
    return { bar: '#b42318', tint: '#ffebe9' };
}

// The dashboard is about one project, so the gate cell gives the verdict and any
// failing condition; the project and branch stay in the morning report.
export function gateCell(gate) {
    const line = gateLineOf(gateWithProject(gate));
    return line.replace(/^Quality gate: /, '').replace(/ on [^,]+, branch \w+$/, '');
}

function cell(step) {
    const done = step === 'done';
    const colour = done ? '#1a7f37' : '#8c959f';
    return `<td style="padding:6px 8px;font-size:12px;color:${colour};">${done ? 'done' : 'not reached'}</td>`;
}

export function buildDashboard({ title = 'Night Shift', subtitle = '', rows = [], totals = null, generatedAt = new Date().toISOString(), notes = [] }) {
    const counted = rows.length;
    const done = rows.filter(row => /^done$/i.test(row.status)).length;
    const warn = rows.filter(row => /warning|blocked/i.test(row.status)).length;
    const failed = counted - done - warn;
    const fixed = rows.reduce((sum, row) => sum + (row.changed ? row.changed.length : 0), 0);

    const tableRows = rows.map(row => {
        const colour = statusColour(row.status);
        const change = row.changed && row.changed.length ? row.changed.join('; ') : 'no file changed';
        return `<tr style="border-top:1px solid #d0d7de;">
      <td style="padding:8px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;white-space:nowrap;">${escapeHtml(row.id)}</td>
      <td style="padding:8px;"><span style="display:inline-block;padding:1px 8px;border-radius:10px;background:${colour.tint};color:${colour.bar};font-size:12px;font-weight:600;white-space:nowrap;">${escapeHtml(row.status)}</span></td>
      ${cell(row.steps && row.steps.scout)}${cell(row.steps && row.steps.fixer)}${cell(row.steps && row.steps.checker)}${cell(row.steps && row.steps.reporter)}
      <td style="padding:8px;font-size:12px;color:#1f2328;max-width:240px;">${escapeHtml(change)}</td>
      <td style="padding:8px;font-size:12px;white-space:nowrap;">${escapeHtml(testLine(row.tests))}</td>
      <td style="padding:8px;font-size:12px;">${escapeHtml(gateCell(row.gate))}</td>
      <td style="padding:8px;font-size:12px;color:#57606a;max-width:220px;">${escapeHtml(row.reason || '')}</td>
    </tr>`;
    }).join('\n');

    const card = (label, value, colour) => `<div style="flex:1 1 120px;background:#ffffff;border:1px solid #d0d7de;border-radius:8px;padding:12px 14px;">
      <p style="margin:0;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:#57606a;">${escapeHtml(label)}</p>
      <p style="margin:4px 0 0 0;font-size:22px;font-weight:600;color:${colour};">${escapeHtml(value)}</p>
    </div>`;

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:28px;background:#f6f8fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1f2328;">
<main style="max-width:1100px;margin:0 auto;">
  <p style="margin:0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#57606a;">Night Shift</p>
  <h1 style="margin:4px 0 2px 0;font-size:24px;">${escapeHtml(title)}</h1>
  <p style="margin:0 0 18px 0;color:#57606a;font-size:13px;">${escapeHtml(subtitle)}</p>

  <section style="display:flex;gap:12px;flex-wrap:wrap;margin:0 0 20px 0;">
    ${card('Passes', String(counted), '#1f2328')}
    ${card('Completed', String(done), '#1a7f37')}
    ${card('Failed or blocked', String(failed + warn), failed + warn ? '#b42318' : '#1f2328')}
    ${card('Files changed', String(fixed), '#1f2328')}
  </section>

  <section style="background:#ffffff;border:1px solid #d0d7de;border-radius:8px;overflow:auto;">
    <table style="border-collapse:collapse;width:100%;">
      <thead>
        <tr style="background:#f6f8fa;text-align:left;">
          <th style="padding:8px;font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#57606a;white-space:nowrap;">Pass</th>
          <th style="padding:8px;font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#57606a;;white-space:nowrap;">Status</th>
          <th style="padding:8px;font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#57606a;;white-space:nowrap;">Scout</th>
          <th style="padding:8px;font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#57606a;;white-space:nowrap;">Fixer</th>
          <th style="padding:8px;font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#57606a;;white-space:nowrap;">Checker</th>
          <th style="padding:8px;font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#57606a;;white-space:nowrap;">Reporter</th>
          <th style="padding:8px;font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#57606a;;white-space:nowrap;">What changed</th>
          <th style="padding:8px;font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#57606a;;white-space:nowrap;">Tests</th>
          <th style="padding:8px;font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#57606a;;white-space:nowrap;">Gate</th>
          <th style="padding:8px;font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#57606a;;white-space:nowrap;">Why not done</th>
        </tr>
      </thead>
      <tbody>
${tableRows || '<tr><td style="padding:16px;font-size:13px;color:#57606a;">No pass directories were found.</td></tr>'}
      </tbody>
    </table>
  </section>

  ${notes.length ? `<section style="margin:16px 0 0 0;font-size:13px;color:#57606a;">${notes.map(note => `<p style="margin:4px 0;">${escapeHtml(note)}</p>`).join('')}</section>` : ''}
  <p style="margin:18px 0 0 0;font-size:12px;color:#57606a;">Generated ${escapeHtml(generatedAt)} from the pass files. Nothing was merged; every change is left in the working tree for a human.</p>
</main>
</body>
</html>
`;
}

// Every pass directory under a run, oldest first.
export function passDirectories(runDir) {
    if (!fs.existsSync(runDir)) return [];
    return fs.readdirSync(runDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && /^pass-\d+$/.test(entry.name))
        .map(entry => path.join(runDir, entry.name))
        .sort();
}

export function collectRunRows(runDir) {
    return passDirectories(runDir).map(workdir => collectPassRow(workdir, { id: path.basename(workdir) }));
}

export function writeDashboard(file, dashboard) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, dashboard, 'utf8');
    return file;
}
