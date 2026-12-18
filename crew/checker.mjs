import fs from 'node:fs';
import path from 'node:path';
import { runCapture } from './lib/proc.mjs';
import { runOmegaAgent } from './lib/omega.mjs';
import { logLine, safeEnv } from './lib/state.mjs';
import { isQuotaText, recordQuota } from './lib/quota.mjs';

function runSuite(target) {
    // process.execPath is this exact node binary, so no PATH lookup is involved.
    const result = runCapture({ bin: process.execPath, args: ['--test'], cwd: target, env: safeEnv(), timeoutMs: 180000 });
    return {
        status: result.timedOut ? 1 : result.status,
        timedOut: result.timedOut,
        output: (result.stdout || '') + (result.stderr || '') + (result.timedOut ? '\n# suite timed out after 180s\n' : '')
    };
}

function summaryLines(output) {
    return output.split('\n').filter(line => /^# (tests|pass|fail)/.test(line)).join('\n');
}

// The Checker agent reviews the captured suite output and states a verdict and the
// risks it sees. The orchestrator's own run stays the gate: the agent cannot make
// a red suite green.
export async function run({ target, workdir, agent = runOmegaAgent, suite = runSuite }) {
    const direct = suite(target);
    const summary = summaryLines(direct.output);

    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'tests.txt'), direct.output, 'utf8');

    const prompt = [
        'You are the Checker on a code maintainability crew.',
        'Do not run shell commands and do not edit any file.',
        'Evidence from the orchestrator:',
        JSON.stringify({ exitStatus: direct.status, summary: summary }),
        'Answer in exactly this shape and nothing else:',
        'VERDICT: pass',
        'COUNTS: <the # tests / # pass / # fail numbers>',
        'RISKS: <up to three short risks, separated by semicolons>'
    ].join('\n');

    let reply = await agent({ prompt, workspace: process.cwd() });
    // The model sometimes returns an empty turn; one retry, then record it and move on.
    if (!/VERDICT:/i.test(reply.stdout || '')) {
        reply = await agent({ prompt, workspace: process.cwd() });
    }
    fs.writeFileSync(path.join(workdir, 'checker-agent.txt'), reply.stdout + '\n', 'utf8');
    const checkerText = [reply.stdout, reply.stderr, reply.error].filter(Boolean).join('\n');
    if (isQuotaText(checkerText)) {
        recordQuota(workdir, { text: checkerText, source: 'checker/omega' });
        logLine(workdir, 'checker', 'provider quota exhausted on the review call');
    }

    const verdict = /VERDICT:\s*(pass|fail)/i.exec(reply.stdout || '');
    const agentPass = verdict ? verdict[1].toLowerCase() === 'pass' : null;
    const orchestratorPass = direct.status === 0;
    const agree = agentPass === orchestratorPass;

    logLine(workdir, 'checker', `orchestrator-exit=${direct.status} agent=${agentPass === null ? 'no-verdict' : agentPass ? 'pass' : 'fail'} agreement=${agree ? 'match' : 'MISMATCH'}`);

    if (!orchestratorPass) {
        throw new Error('tests failed (orchestrator exit ' + direct.status + ')');
    }
    return { direct, agentPass, agree };
}
