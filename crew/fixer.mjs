import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runTirionWorker } from './lib/omega.mjs';
import { logLine, safeEnv } from './lib/state.mjs';
import { isQuotaText, recordQuota } from './lib/quota.mjs';

// git is resolved from fixed absolute locations rather than from PATH.
function gitBinary() {
    for (const candidate of ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git']) {
        if (fs.existsSync(candidate)) return candidate;
    }
    return null;
}

function gitHead() {
    const git = gitBinary();
    if (!git) return 'unknown';
    const r = spawnSync(git, ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', env: safeEnv() });
    return (r.stdout || '').trim() || 'unknown';
}

// The Fixer does not hand-write code. It hands a narrow task to Tirion, and Omega
// supervises that worker run (omega subagent run --command tirion).
export async function run({ target, workdir, worker = runTirionWorker }) {
    // A worker that starts looping must fail the pass quickly rather than eat the
    // whole night: the loop logs the failure and moves to the next target.
    const workerTimeoutMs = Number(process.env.FIXER_TIMEOUT_MS || 120000);
    const findingsPath = path.join(workdir, 'findings.json');
    let findingsText = '';
    if (fs.existsSync(findingsPath)) {
        findingsText = fs.readFileSync(findingsPath, 'utf8');
    }

    const relTarget = path.relative(process.cwd(), path.resolve(target)) || '.';
    const task = [
        `In this workspace, extract the duplicated discount-tier block reported in the findings below into ${relTarget}/src/tiers.js,`,
        'exporting discountRateFor(customerTier).',
        `Then import it in both ${relTarget}/src/pricing.js and ${relTarget}/src/invoice.js without changing behaviour.`,
        `Run \`node --test\` inside ${relTarget} and keep the suite green.`,
        'Change only those three files. Add no comments beyond one short line per exported function.',
        'Do not run any git command: no add, commit, stash, checkout or reset. Leave the changes in the working tree; the crew commits them.',
        `Findings:\n${findingsText}`
    ].join('\n');

    const headBefore = gitHead();
    const result = await worker({ task, cwd: process.cwd(), timeoutMs: workerTimeoutMs });
    const headAfter = gitHead();
    result.headBefore = headBefore;
    result.headAfter = headAfter;
    result.workerCommitted = headBefore !== headAfter;
    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'fixer-result.json'), JSON.stringify(result, null, 2), 'utf8');
    logLine(workdir, 'fixer', `omega subagent tirion status=${result.workerStatus || result.status} session=${result.sessionId || 'n/a'} head=${headAfter}${result.workerCommitted ? ' WARNING worker moved HEAD' : ''}`);

    if (!result.ok) {
        const text = [result.stdout, result.stderr, result.error].filter(Boolean).join('\n');
        if (isQuotaText(text)) {
            recordQuota(workdir, { text, source: 'fixer/tirion' });
            logLine(workdir, 'fixer', 'provider quota exhausted, pass recorded for the night run to pace');
        }
        throw new Error('tirion worker failed: ' + (result.error || result.workerStatus || result.status));
    }
    return result;
}
