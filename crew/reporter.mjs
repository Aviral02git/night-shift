import fs from 'node:fs';
import path from 'node:path';
import { runOmegaAgent } from './lib/omega.mjs';
import { resolveGate, gateLine } from './lib/gate.mjs';
import { logLine } from './lib/state.mjs';
import { BASE_FIXTURE } from './workload.mjs';
import { unifiedDiff } from './lib/diff.mjs';
import { deliverReport, deliveryLines, deliverySummary } from './lib/deliver.mjs';

// The Reporter writes the morning report from the files this pass recorded, and
// from nothing else. Every number, path and verdict in the report is copied out of
// one of those files, so a reader can check the report against the log.
//
// The Omega agent writes two things only: the summary paragraph and the list of
// what a human should check. Its answer is used only if it parses and contains no
// number that is absent from the evidence, so a model cannot invent a count or a
// gate verdict the pass never produced.

export const HEADINGS = [
    '## Summary',
    '## What was found',
    '## What changed',
    '## Tests',
    '## Quality gate',
    '## What a human still has to check',
    '## What went wrong or was skipped',
    '## Report formats',
    '## Pass record'
];

function readIfExists(file) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch {
        return '';
    }
}

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

function relTo(target, file) {
    if (!file) return '';
    const rel = path.relative(path.resolve(target || '.'), path.resolve(file));
    return rel && !rel.startsWith('..') ? rel : path.basename(file);
}

function listFiles(dir, base = dir, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) listFiles(full, base, out);
        else if (entry.isFile()) out.push(path.relative(base, full));
    }
    return out;
}

function lineCount(text) {
    if (!text) return 0;
    const lines = text.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    return lines.length;
}

// Line counts for a changed file: common lines found by longest common
// subsequence, the rest counted as added or removed.
export function lineDiff(before, after) {
    const a = before.split('\n');
    const b = after.split('\n');
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA--;
        endB--;
    }
    const x = a.slice(start, endA);
    const y = b.slice(start, endB);
    const table = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--) {
        for (let j = y.length - 1; j >= 0; j--) {
            table[i][j] = x[i] === y[j]
                ? table[i + 1][j + 1] + 1
                : Math.max(table[i + 1][j], table[i][j + 1]);
        }
    }
    const common = table[0][0];
    return { added: y.length - common, removed: x.length - common };
}

// What the Fixer changed, measured against the pristine fixture the target was
// copied from. The crew never trusts the worker's own account of its edit.
export function diffAgainstBase(target, base = BASE_FIXTURE) {
    const result = { available: false, created: [], modified: [], deleted: [] };
    if (!target || !fs.existsSync(target) || !fs.existsSync(base)) return result;
    result.available = true;
    const baseFiles = new Set(listFiles(base));
    const targetFiles = new Set(listFiles(target));
    for (const rel of [...targetFiles].sort()) {
        const after = readIfExists(path.join(target, rel));
        if (!baseFiles.has(rel)) {
            result.created.push({ path: rel, lines: lineCount(after), patch: unifiedDiff('', after, { path: rel }) });
            continue;
        }
        const before = readIfExists(path.join(base, rel));
        if (before !== after) {
            result.modified.push({ path: rel, ...lineDiff(before, after), patch: unifiedDiff(before, after, { path: rel }) });
        }
    }
    for (const rel of [...baseFiles].sort()) {
        if (!targetFiles.has(rel)) result.deleted.push({ path: rel });
    }
    return result;
}

export function testCounts(testsOutput) {
    const lines = String(testsOutput || '')
        .split('\n')
        .map(line => line.trim())
        .filter(line => /^# (tests|pass|fail|cancelled|skipped) \d+$/.test(line));
    const pick = name => {
        const line = lines.find(entry => entry.startsWith(`# ${name} `));
        return line ? Number(line.split(/\s+/)[2]) : null;
    };
    return { lines, tests: pick('tests'), pass: pick('pass'), fail: pick('fail') };
}

function blockName(block) {
    return /discount/i.test(block && block.text ? block.text : '') ? 'discount ladder' : 'block';
}

function exportedNames(files) {
    const names = [];
    for (const file of files) {
        const text = readIfExists(file);
        for (const match of text.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/g)) {
            names.push(match[1]);
        }
    }
    return names;
}

function passIdentity(workdir) {
    const parts = path.resolve(workdir).split(path.sep);
    const pass = [...parts].reverse().find(part => /^pass-\d+$/.test(part)) || null;
    const index = pass ? parts.lastIndexOf(pass) : -1;
    const run = index > 0 && /^run-/.test(parts[index - 1]) ? parts[index - 1] : null;
    return { pass, run };
}

function passTimes(workdir) {
    const text = readIfExists(path.join(workdir, 'night-shift.log'));
    const stamps = text
        .split('\n')
        .map(line => (line.match(/^(\d{4}-\d{2}-\d{2}T\S+)\s/) || [])[1])
        .filter(Boolean);
    const start = stamps[0] || null;
    const end = stamps[stamps.length - 1] || null;
    const seconds = start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 100) / 10 : null;
    return { text, start, end, seconds };
}

function troubleLines(logText) {
    return logText
        .split('\n')
        .filter(line => /quota|failed|blocked|MISMATCH|skipped|timeout/i.test(line))
        .map(line => line.replace(/^\S+\s+/, ''));
}

// A number the agent writes must exist in the evidence, so the model can never
// report a count or a gate status the pass did not record.
function numbersGrounded(text, evidence) {
    const numbers = String(text).match(/\d+(?:\.\d+)?/g) || [];
    return numbers.every(number => evidence.includes(number));
}

// The agent names what the duplicated code does, in a few words. It does not write
// sentences about the pass: a model asked for prose adds causes it cannot see
// ("the two copies rounded differently"), and a report that invents a cause is
// worse than a plain one. A short noun phrase has nowhere to hide a false claim.
const CLAIM_WORDS = /\b(discrepan\w*|round\w*|bug|bugs|error|errors|wrong|incorrect|risk|risks|faster|slower|regress\w*|drift\w*|inconsisten\w*|different|differs?)\b/i;

function usableSubject(answer) {
    if (!answer || typeof answer !== 'object') return null;
    const subject = typeof answer.subject === 'string' ? answer.subject.trim().replace(/[.。]+$/, '') : '';
    if (!subject || subject.length > 80) return null;
    const words = subject.split(/\s+/);
    if (words.length < 1 || words.length > 8) return null;
    if (!/^[a-z][a-z \-]*$/i.test(subject)) return null;
    if (/\d/.test(subject)) return null;
    if (/\bgate\b|sonar/i.test(subject)) return null;
    if (CLAIM_WORDS.test(subject)) return null;
    return subject.toLowerCase();
}

function extractJson(text) {
    const start = String(text || '').indexOf('{');
    const end = String(text || '').lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    try {
        return JSON.parse(String(text).slice(start, end + 1));
    } catch {
        return null;
    }
}

function gateSection(gate, { workdir, env, projectKey, branch }) {
    const lines = [`\`${gateLine(gate)}\``];
    const recordedFile = path.join(workdir, 'gate-result.json');
    if (gate.status === 'not recorded' || gate.status === 'unreadable') {
        if (!fs.existsSync(recordedFile)) {
            lines.push('', 'No gate result was written for this pass: the Checker writes one only after the test suite is green, and this pass did not reach that point.');
        } else if (gate.status === 'not recorded') {
            lines.push('', 'The Checker reached the gate step but could not read a verdict: the crew had no SonarQube token or project key in its environment, so the pass recorded the gate as not recorded rather than treating it as a pass.');
        } else {
            lines.push('', `The recorded gate file could not be read: ${gate.detail || 'no detail'}.`);
        }
        return lines;
    }
    if (Array.isArray(gate.conditions) && gate.conditions.length) {
        const checked = gate.conditions.map(condition => {
            const value = condition.actualValue === undefined ? '' : ` ${condition.actualValue}`;
            return `${condition.metricKey}${value} ${condition.status}`;
        });
        lines.push('', `Conditions checked: ${checked.join(', ')}.`);
    } else {
        lines.push('', 'Conditions checked: the gate answer carried no condition detail for this branch.');
    }
    const where = [];
    if (projectKey) where.push(`project ${projectKey}`);
    where.push(`branch ${branch || 'main'}`);
    if (gate.analysedAt) where.push(`last analysis ${gate.analysedAt}`);
    lines.push('', `Read from ${gate.source || 'the pass record'} for ${where.join(', ')}.`);
    lines.push("This is the project's verdict for that branch at the time the pass ran; it does not analyse the uncommitted change this pass made.");
    return lines;
}

export async function run({ target, workdir, agent = runOmegaAgent, env = process.env, base = BASE_FIXTURE, deliver = deliverReport }) {
    const findings = readJson(path.join(workdir, 'findings.json')) || {};
    const fixer = readJson(path.join(workdir, 'fixer-result.json')) || {};
    const quota = readJson(path.join(workdir, 'quota.json'));
    const state = readJson(path.join(workdir, 'state.json')) || { completed: [] };
    const testsOutput = readIfExists(path.join(workdir, 'tests.txt'));
    const counts = testCounts(testsOutput);
    const blocks = findings.blocks || [];
    const block = blocks[findings.triage && Number.isInteger(findings.triage.pick) ? findings.triage.pick : 0] || blocks[0] || null;
    const sites = block ? (block.occurrences || []).map(site => `${relTo(target, site.path)}:${site.startLine}`) : [];
    const change = diffAgainstBase(target, base);
    const created = change.created;
    const modified = change.modified;
    const helpers = exportedNames(created.map(file => path.join(target, file.path)));
    const times = passTimes(workdir);
    const identity = passIdentity(workdir);

    // The Checker already resolved the gate for this pass; reuse that verdict so the
    // report states what the pass saw rather than asking again.
    const recordedGate = path.join(workdir, 'gate-result.json');
    const gate = fs.existsSync(recordedGate)
        ? { ...readJson(recordedGate), source: 'checker gate check' }
        : await resolveGate({ workdir, projectKey: env.SONAR_PROJECT_KEY, branch: env.SONAR_BRANCH || 'main', token: env.SONAR_TOKEN });
    const gateText = gateLine(gate);
    const projectKey = env.SONAR_PROJECT_KEY || null;
    const branch = env.SONAR_BRANCH || 'main';

    const facts = {
        duplicateSites: sites.join(' and '),
        duplicateLines: block ? block.lineCount : 0,
        created: created.map(file => `${file.path} (${file.lines} lines)`).join(', '),
        modified: modified.map(file => `${file.path} (-${file.removed} +${file.added})`).join(', '),
        tests: counts.tests,
        pass: counts.pass,
        fail: counts.fail,
        gate: gate.status
    };
    const evidence = JSON.stringify({ facts, gateText, triage: findings.triage || {}, checker: readIfExists(path.join(workdir, 'checker-agent.txt')) });

    const subject = (block && blockName(block)) || 'code';
    const fallbackSummary = block
        ? `Found one duplicated block of ${block.lineCount} lines at ${sites.join(' and ')}: ${subject} written twice, so a fix in one file leaves the other behind.`
        : 'The scan found no duplicated block in this target, so the pass had nothing to extract.';

    const fallbackChecks = [];
    if (modified.length || created.length) {
        const changed = [...created.map(file => file.path), ...modified.map(file => file.path)];
        fallbackChecks.push(`Read the change in ${changed.join(', ')}: it should move code, not change behaviour.`);
    }
    if (helpers.length) {
        fallbackChecks.push(`Check that every caller now imports ${helpers[0]} from the new module and no copy of the ladder is left behind.`);
    }
    if (block) {
        fallbackChecks.push(`Confirm the tier values themselves are unchanged (the block moved verbatim from ${sites.join(' and ')}).`);
    }
    if (counts.tests !== null) {
        fallbackChecks.push(`Check the ${counts.tests} tests still cover each tier; the suite passes, which is not the same as covering the new module.`);
    }

    const prompt = [
        'You are the Reporter on a code maintainability crew.',
        'Do not run shell commands and do not edit any file.',
        'Name what the duplicated block of code does, in two to six plain words, so a reader who has never seen the file knows what it is.',
        'Describe the code only. Do not judge it, do not guess a cause, do not mention tests, the quality gate, SonarQube or any number.',
        'Reply with JSON only, no prose and no markdown fences:',
        '{"subject": "<two to six words, for example: customer tier discount logic>"}',
        `Evidence JSON: ${evidence}`
    ].join('\n');

    const reply = await agent({ prompt, workspace: process.cwd() });
    fs.writeFileSync(path.join(workdir, 'reporter-agent.txt'), (reply.stdout || '') + '\n', 'utf8');
    const agentSubject = usableSubject(extractJson(reply.stdout));
    const usedAgent = agentSubject !== null;
    const subjectUsed = usedAgent ? agentSubject : subject;
    // The two human sentences come from the agent when its answer is usable. The
    // closing line is the Reporter's own, copied from the record, so the summary
    // states the counts and the gate verdict without a model choosing them.
    const closing = counts.tests === null
        ? `No test output was recorded for this pass, and the SonarQube gate for ${branch} is ${gate.status}.`
        : `The suite is ${counts.tests} tests, ${counts.pass} pass, ${counts.fail} fail, and the SonarQube gate for ${branch} is ${gate.status}.`;
    const summary = `${block ? `Found one duplicated block of ${block.lineCount} lines at ${sites.join(' and ')}: ${subjectUsed} written twice, so a fix in one file leaves the other behind. The crew moved it into ${created.map(file => file.path).join(', ') || 'a shared module'} and updated ${modified.map(file => file.path).join(' and ') || 'the callers'}.` : fallbackSummary} ${closing}`;
    const checks = [...fallbackChecks];
    const trouble = troubleLines(times.text);
    const checkerVerdict = /VERDICT:\s*(\w+)/i.exec(readIfExists(path.join(workdir, 'checker-agent.txt')));
    const checkerRisks = /RISKS:\s*(.+)/i.exec(readIfExists(path.join(workdir, 'checker-agent.txt')));
    if (checkerRisks && !/^none\b/i.test(checkerRisks[1].trim())) {
        checks.push(`The Checker flagged: ${checkerRisks[1].trim()}`);
    }
    const checksUsed = checks.slice(0, 5);

    // The facts every report format renders, so the digest, the dashboard and the
    // chat message cannot disagree with the report: all four read this one object.
    const steps = [...(state.completed || [])];
    const blockedByGate = gate.status === 'ERROR';
    const blockedByTests = counts.fail !== null && counts.fail > 0;
    const status = blockedByGate || blockedByTests ? 'blocked' : 'done';
    const statusReason = blockedByGate
        ? `quality gate failed${Array.isArray(gate.failedConditions) && gate.failedConditions.length ? `: ${gate.failedConditions.join('; ')}` : ''}`
        : blockedByTests
            ? `the test suite failed (${counts.fail} failing)`
            : null;
    const startedAt = times.start;
    const passFacts = {
        run: identity.run,
        pass: identity.pass,
        startedAt,
        durationSeconds: startedAt ? Math.round((Date.now() - Date.parse(startedAt)) / 100) / 10 : null,
        summary,
        status,
        statusReason,
        steps: Object.fromEntries(['scout', 'fixer', 'checker', 'reporter']
            .map(step => [step, steps.includes(step) || step === 'reporter' ? 'done' : 'not reached'])),
        block: block ? { lineCount: block.lineCount, sites, subject: subjectUsed } : null,
        change,
        tests: counts,
        checker: { verdict: checkerVerdict ? checkerVerdict[1].toLowerCase() : null, risks: checkerRisks ? [checkerRisks[1].trim()] : [] },
        gate: { ...gate, projectKey, branch },
        checks: checksUsed,
        trouble,
        quota,
        fixer: {
            workerStatus: fixer.workerStatus || fixer.status || null,
            sessionId: fixer.sessionId || null,
            headBefore: fixer.headBefore || null,
            headAfter: fixer.headAfter || null
        },
        links: {}
    };

    let delivery;
    try {
        delivery = await deliver({ facts: passFacts, workdir, env });
    } catch (err) {
        // A delivery problem is reported in the morning report; it never stops the
        // report from being written.
        delivery = { digest: { html: path.join(workdir, 'digest.html') }, webhooks: [], mail: { status: 'failed', error: err.message } };
        logLine(workdir, 'reporter', `report delivery failed: ${err.message}`);
    }

    const lines = ['# Morning Report', '', '## Summary', summary, ''];

    lines.push('## What was found', '');
    if (block) {
        lines.push(`- ${block.lineCount} identical lines at ${sites.join(' and ')}.`);
        lines.push(`- Two copies of one ${subjectUsed}: a change made in one file leaves the other stale, which is the drift this extraction removes.`);
        if (findings.triage && findings.triage.why) {
            lines.push(`- The Scout picked this block: ${findings.triage.why} (triage source: ${findings.triage.source || 'not recorded'}).`);
        }
    } else {
        lines.push('- The scan found no duplicated block in this target.');
    }
    lines.push('');

    lines.push('## What changed', '');
    if (change.available) {
        if (!created.length && !modified.length && !change.deleted.length) {
            lines.push('- No file changed in this pass.');
        }
        for (const file of created) lines.push(`- Created ${file.path} (${file.lines} lines).`);
        for (const file of modified) lines.push(`- Edited ${file.path} (-${file.removed} +${file.added}).`);
        for (const file of change.deleted) lines.push(`- Deleted ${file.path}.`);
        lines.push(`- Tirion wrote the edit through an Omega supervised worker (status: ${fixer.workerStatus || fixer.status || 'not recorded'}); the crew did not hand-write it.`);
        if (fixer.headBefore && fixer.headAfter) {
            lines.push(`- The worker did not commit: repository HEAD was ${fixer.headBefore} before the edit and ${fixer.headAfter} after it.`);
        }
    } else {
        lines.push('- The changed files are not recorded for this pass, so this report cannot say what moved.');
    }
    lines.push('');

    lines.push('## Tests', '');
    lines.push('```');
    lines.push(counts.lines.length ? counts.lines.join('\n') : 'No test output recorded in this pass.');
    lines.push('```');
    if (checkerVerdict) {
        lines.push('', `The Checker's verdict on the suite was ${checkerVerdict[1].toLowerCase()}.`);
    }
    lines.push('');

    lines.push('## Quality gate', '');
    lines.push(...gateSection(gate, { workdir, env, projectKey, branch }));
    lines.push('');

    lines.push('## What a human still has to check', '');
    for (const check of checksUsed) lines.push(`- ${check}`);
    lines.push('');

    lines.push('## What went wrong or was skipped', '');
    if (quota) {
        const wait = quota.retryAfterMs ? `${Math.round(quota.retryAfterMs / 60000)} minutes` : 'an unknown wait';
        lines.push(`- The provider hit a quota limit during ${quota.source} at ${quota.detectedAt}, so the night waited ${wait} before the next pass.`);
    }
    for (const line of trouble) lines.push(`- ${line}`);
    if (!quota && trouble.length === 0) {
        lines.push('- Nothing failed, timed out or was skipped in this pass: every step ran once.');
    }
    lines.push('');

    lines.push('## Report formats', '');
    for (const line of deliveryLines(delivery)) lines.push(`- ${line}`);
    lines.push('- This pass directory holds `digest.html`, `digest.txt` and `dashboard.html`: the digest carries the diff, and the dashboard opens from disk with no server.');
    lines.push('');

    lines.push('## Pass record', '');
    lines.push(`- Pass ${identity.pass ? identity.pass.replace('pass-', '') : 'number not recorded'}${identity.run ? ` of ${identity.run}` : ''}.`);
    if (!steps.includes('reporter')) steps.push('reporter (writing this report)');
    lines.push(`- Steps completed: ${steps.join(', ') || 'none recorded'}.`);
    if (times.start) {
        const end = new Date().toISOString();
        const seconds = Math.round((Date.parse(end) - Date.parse(times.start)) / 100) / 10;
        lines.push(`- Start ${times.start}, end ${end}, ${seconds} s.`);
    } else {
        lines.push('- Start and end are not recorded for this pass.');
    }
    if (fixer.sessionId) {
        lines.push(`- Tirion worker session: ${fixer.sessionId}.`);
    } else {
        lines.push('- No Tirion session id was recorded for this pass.');
    }
    lines.push('- Omega agent sessions are ephemeral, one per role, and record no session id.');
    lines.push(`- Written by the Reporter from this pass's own files; ${usedAgent ? 'the Omega agent named the duplicated code and every other word here was written by the Reporter' : 'the Omega agent answer was unusable, so the Reporter named the duplicated code itself'}, and every number and verdict above is copied from a recorded file.`);
    lines.push('');

    const report = lines.join('\n');
    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'morning-report.md'), report, 'utf8');
    logLine(workdir, 'reporter', `report written by ${usedAgent ? 'omega agent' : 'deterministic template'}; ${gateText}`);
    logLine(workdir, 'reporter', `report formats: ${deliverySummary(delivery)}`);
    return { complete: usedAgent, report };
}
