import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { logLine } from './lib/state.mjs';

export async function run({ target, workdir }) {
    let findings = {};
    try {
        findings = JSON.parse(fs.readFileSync(path.join(workdir, 'findings.json'), 'utf8'));
    } catch {}

    let testsOutput = '';
    try {
        testsOutput = fs.readFileSync(path.join(workdir, 'tests.txt'), 'utf8');
    } catch {}

    let fixerStatus = 'not recorded';
    try {
        const raw = fs.readFileSync(path.join(workdir, 'fixer-result.json'), 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed.status !== undefined) {
            fixerStatus = parsed.status;
        }
    } catch {}

    const blocks = findings.blocks || [];
    let blocksMd = '';
    for (const b of blocks) {
        const occ = (b.occurrences || []).map(o => `${o.path}:${o.startLine}`).join(', ');
        blocksMd += `- Block (${b.lineCount} lines) at ${occ}:\n\`\`\`js\n${b.text}\n\`\`\`\n`;
    }
    if (!blocksMd) {
        blocksMd = 'No duplicate blocks found.\n';
    }

    const filteredTestLines = testsOutput
        ? testsOutput.split('\n').filter(line => /^# (tests|pass|fail)/.test(line)).join('\n')
        : '';

    const reportContent = `# Morning Report

## Summary
Found ${blocks.length} duplicate blocks. Fixer status: ${fixerStatus}.

## Duplicate Blocks
${blocksMd}

## Test Result Lines
\`\`\`
${filteredTestLines || 'No test output recorded.'}
\`\`\`

## Needs a human
- Review extracted tiers module integration and ensure correctness across all edge cases.
`;

    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'morning-report.md'), reportContent, 'utf8');
    logLine(workdir, 'reporter', 'report written');
}
