import fs from 'node:fs';
import path from 'node:path';
import { runOmegaAgent } from './lib/omega.mjs';
import { resolveGate, gateLine } from './lib/gate.mjs';
import { logLine } from './lib/state.mjs';

const REQUIRED_HEADINGS = ['## Summary', '## Duplicate Blocks', '## Test Result Lines', '## Needs a human'];

function readIfExists(p) {
    try {
        return fs.readFileSync(p, 'utf8');
    } catch {
        return '';
    }
}

function template({ blocks, testsOutput, fixerStatus, gate }) {
    let blocksMd = '';
    for (const b of blocks) {
        const occ = (b.occurrences || []).map(o => `${o.path}:${o.startLine}`).join(', ');
        blocksMd += `- Block (${b.lineCount} lines) at ${occ}:\n\`\`\`js\n${b.text}\n\`\`\`\n`;
    }
    if (!blocksMd) blocksMd = 'No duplicate blocks found.\n';
    const filtered = testsOutput
        ? testsOutput.split('\n').filter(line => /^# (tests|pass|fail)/.test(line)).join('\n')
        : '';

    return `# Morning Report

## Summary
Found ${blocks.length} duplicate blocks. Fixer status: ${fixerStatus}.
${gateLine(gate)}

## Duplicate Blocks
${blocksMd}

## Test Result Lines
\`\`\`
${filtered || 'No test output recorded.'}
\`\`\`

## Needs a human
- Review the extracted tiers module and confirm behaviour is unchanged.
`;
}

export async function run({ target, workdir, agent = runOmegaAgent }) {
    const findings = JSON.parse(readIfExists(path.join(workdir, 'findings.json')) || '{}');
    const testsOutput = readIfExists(path.join(workdir, 'tests.txt'));
    const fixer = JSON.parse(readIfExists(path.join(workdir, 'fixer-result.json')) || '{}');
    const blocks = findings.blocks || [];
    const fixerStatus = fixer.workerStatus || fixer.status || 'not recorded';
    // The real verdict: from SonarQube when the run has a token, otherwise the
    // result this pass recorded.
    // The Checker already resolved the gate for this pass; reuse that verdict so the
    // report states what blocked the pass rather than asking again.
    const recordedGate = path.join(workdir, 'gate-result.json');
    const gate = fs.existsSync(recordedGate)
        ? { ...JSON.parse(fs.readFileSync(recordedGate, 'utf8')), source: 'checker gate check' }
        : await resolveGate({
            workdir,
            projectKey: process.env.SONAR_PROJECT_KEY,
            branch: process.env.SONAR_BRANCH || 'main',
            token: process.env.SONAR_TOKEN
        });

    const evidence = {
        duplicateBlocks: blocks.map(b => ({
            lineCount: b.lineCount,
            at: (b.occurrences || []).map(o => `${o.path}:${o.startLine}`)
        })),
        tests: testsOutput.split('\n').filter(line => /^# (tests|pass|fail)/.test(line)),
        fixerStatus,
        sonarQualityGate: gateLine(gate)
    };

    const prompt = [
        'You are the Reporter on a code maintainability crew.',
        'Do not run shell commands and do not edit any file. Write the report from the evidence below.',
        'Reply with the markdown report only, using exactly these headings in this order:',
        '# Morning Report, then ## Summary, ## Duplicate Blocks, ## Test Result Lines, ## Needs a human.',
        'Keep it short and factual. The Fixer has already applied the extraction, so ## Needs a human is what a reviewer should check before merging, not whether to do the work.',
        'Repeat the SonarQube quality gate line from the evidence exactly as given, in ## Summary.',
        `Evidence JSON: ${JSON.stringify(evidence)}`
    ].join(' ');

    const reply = await agent({ prompt, workspace: process.cwd() });
    const candidate = reply.stdout || '';
    const complete = REQUIRED_HEADINGS.every(h => candidate.includes(h));

    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'reporter-agent.txt'), candidate + '\n', 'utf8');

    let report = complete ? candidate.trim() + '\n' : template({ blocks, testsOutput, fixerStatus, gate });
    // The gate line is a fact, not a model choice: put it back if the agent dropped it.
    const gateText = gateLine(gate);
    if (!report.includes(gateText)) {
        report = report.replace('## Summary', '## Summary\n' + gateText);
    }
    fs.writeFileSync(path.join(workdir, 'morning-report.md'), report, 'utf8');
    logLine(workdir, 'reporter', `report written by ${complete ? 'omega agent' : 'deterministic template'}; ${gateLine(gate)}`);
    return { complete };
}
